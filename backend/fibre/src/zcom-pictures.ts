import { randomUUID } from 'node:crypto';
import { IMAGE_BYTES, PilotError } from './domain';
import type { FileStore } from './storage';

export interface R2HotCache {
  get(key: string): Promise<{ arrayBuffer(): Promise<ArrayBuffer>; httpMetadata?: { contentType?: string } } | null>;
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
}
export interface EdgePhotoCache {
  match(key: string): Promise<Response | undefined>;
  put(key: string, response: Response): Promise<void>;
}
export type ZcomPhotoEnvironment = {
  ZCOM_PHOTO_ENDPOINT?: string;
  ZCOM_PHOTO_TOKEN?: string;
  PHOTO_CACHE?: R2HotCache;
  EDGE_CACHE?: EdgePhotoCache | null;
};
const prefix = 'zcom:';
const gateway = 'https://photos.bonusais.com/index.php';
const edgeCacheUrl = (id: string) => 'https://fibre-photo-cache.internal/' + encodeURIComponent(id);
const photoType = new Set(['image/jpeg', 'image/png', 'image/webp']);

function resolveEdgeCache(env: ZcomPhotoEnvironment): EdgePhotoCache | undefined {
  if (env.EDGE_CACHE !== undefined) return env.EDGE_CACHE ?? undefined;
  return (globalThis as { caches?: { default?: EdgePhotoCache } }).caches?.default;
}

const workerEnvironment = (): ZcomPhotoEnvironment => ({
  ZCOM_PHOTO_ENDPOINT: process.env.ZCOM_PHOTO_ENDPOINT,
  ZCOM_PHOTO_TOKEN: process.env.ZCOM_PHOTO_TOKEN,
});

export function zcomPhotoBinding(env = workerEnvironment()) {
  if (!env.ZCOM_PHOTO_ENDPOINT && !env.ZCOM_PHOTO_TOKEN) return 'cloudflare';
  try {
    const endpoint = new URL(env.ZCOM_PHOTO_ENDPOINT ?? '');
    if (endpoint.href === gateway &&
        /^[a-f0-9]{64}$/u.test(env.ZCOM_PHOTO_TOKEN ?? '')) return 'zcom';
  } catch { /* Report incomplete server configuration below. */ }
  return 'incomplete';
}

async function zcomRequest(search: URLSearchParams, env: ZcomPhotoEnvironment, request: typeof fetch,
  upload?: { mime: string; bytes: Buffer }) {
  const endpoint = new URL(gateway);
  endpoint.search = search.toString();
  const headers = new Headers({ 'X-Fibre-Photo-Token': env.ZCOM_PHOTO_TOKEN! });
  if (upload) headers.set('Content-Type', upload.mime);
  const timeoutMs = upload ? 25_000 : 30_000;
  const maxAttempts = upload ? 2 : 3;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const response = await request(endpoint.href, {
        method: upload ? 'POST' : 'GET', headers,
        body: upload ? new Uint8Array(upload.bytes) : undefined,
        cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
      });
      if (![502, 503, 504].includes(response.status) || attempt === maxAttempts) return response;
      await response.body?.cancel().catch(() => {});
    } catch (error) {
      if (attempt === maxAttempts) {
        if (error instanceof Error && error.name === 'TimeoutError') {
          throw new PilotError('Z.com ตอบกลับช้าเกินไป กรุณาลองใหม่', 503);
        }
        throw new PilotError('Cloudflare เชื่อมต่อ Z.com ไม่สำเร็จ กรุณาลองใหม่', 503);
      }
    }
    await new Promise(resolve => setTimeout(resolve, 350 * attempt));
  }
  throw new PilotError('Cloudflare เชื่อมต่อ Z.com ไม่สำเร็จ กรุณาลองใหม่', 503);
}

export async function checkZcomPhotoConnection(env = workerEnvironment(), request = fetch) {
  if (zcomPhotoBinding(env) !== 'zcom') throw new PilotError('ยังตั้งค่าที่เก็บรูป Z.com ไม่ครบ', 503);
  const response = await zcomRequest(new URLSearchParams({ health: '1' }), env, request);
  await response.body?.cancel().catch(() => {});
  if (response.status !== 204) throw new PilotError('Z.com ตอบกลับรหัส ' + response.status + ' ขณะตรวจการเชื่อมต่อ', 503);
  return { ok: true };
}

export function withZcomPictures(cloud: FileStore, env = workerEnvironment(), request = fetch): FileStore {
  const provider = zcomPhotoBinding(env);
  const hotCache = env.PHOTO_CACHE;
  const edgeCache = resolveEdgeCache(env);

  async function warmEdge(id: string, mime: string, bytes: Uint8Array) {
    if (!edgeCache) return;
    try {
      await edgeCache.put(edgeCacheUrl(id), new Response(new Uint8Array(bytes), {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': 'public, max-age=604800, immutable',
        },
      }));
    } catch {}
  }

  async function remote(id: string, upload?: { mime: string; bytes: Buffer }) {
    if (provider !== 'zcom') throw new PilotError('ยังตั้งค่าที่เก็บรูป Z.com ไม่ครบ', 503);
    return zcomRequest(new URLSearchParams({ id: id.slice(prefix.length) }), env, request, upload);
  }

  return {
    async reserve(kind) {
      if (kind !== 'photo' || provider === 'cloudflare') return cloud.reserve(kind);
      if (provider === 'incomplete') throw new PilotError('ยังตั้งค่าที่เก็บรูป Z.com ไม่ครบ', 503);
      return prefix + randomUUID();
    },
    folder: (id, name) => cloud.folder(id, name),
    async put(id, name, parent, mime, bytes) {
      if (!id.startsWith(prefix)) return cloud.put(id, name, parent, mime, bytes);
      const response = await remote(id, { mime, bytes });
      if (response.status !== 204) {
        await response.body?.cancel().catch(() => {});
        if (response.status === 409) throw new PilotError('รูปที่ส่งซ้ำไม่ตรงกับรูปเดิม', 409);
        throw new PilotError('บันทึกรูปที่ Z.com ไม่สำเร็จ กรุณาลองใหม่', 503);
      }
      if (hotCache) {
        await hotCache.put(id, new Uint8Array(bytes), { httpMetadata: { contentType: mime } }).catch(() => {});
      }
      await warmEdge(id, mime, bytes);
    },
    async get(id) {
      if (!id.startsWith(prefix)) return cloud.get(id);
      if (hotCache) {
        try {
          const cached = await hotCache.get(id);
          const cachedMime = (cached?.httpMetadata?.contentType ?? '').split(';', 1)[0].trim().toLowerCase();
          if (cached && photoType.has(cachedMime)) {
            const cachedBytes = Buffer.from(await cached.arrayBuffer());
            if (cachedBytes.byteLength > 0 && cachedBytes.byteLength <= IMAGE_BYTES) {
              return { mime: cachedMime, bytes: cachedBytes };
            }
          }
        } catch {}
      }
      if (edgeCache) {
        try {
          const matched = await edgeCache.match(edgeCacheUrl(id));
          const edgeMime = (matched?.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
          if (matched?.ok && photoType.has(edgeMime)) {
            const edgeBytes = Buffer.from(await matched.arrayBuffer());
            if (edgeBytes.byteLength > 0 && edgeBytes.byteLength <= IMAGE_BYTES) {
              return { mime: edgeMime, bytes: edgeBytes };
            }
          }
        } catch {}
      }
      const response = await remote(id);
      const mime = (response.headers.get('content-type') ?? '').split(';', 1)[0].trim().toLowerCase();
      const reader = response.body?.getReader();
      if (!response.ok || !reader || !photoType.has(mime)) {
        await reader?.cancel().catch(() => {});
        if (response.status === 404) throw new PilotError('ไม่พบรูปหลักฐาน', 404);
        if (response.status === 401 || response.status === 403) throw new PilotError('Z.com ปฏิเสธสิทธิ์เปิดรูป กรุณาให้แอดมินตรวจคีย์เชื่อมต่อ', 503);
        throw new PilotError('เปิดรูปจาก Z.com ไม่สำเร็จ (' + response.status + ') กรุณาลองใหม่', 503);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > IMAGE_BYTES) {
            await reader.cancel().catch(() => {});
            throw new PilotError('รูปจาก Z.com มีขนาดเกินกำหนด', 503);
          }
          chunks.push(value);
        }
        if (!size) throw new PilotError('ไฟล์รูปที่ Z.com ว่างเปล่า', 503);
        const bytes = Buffer.concat(chunks, size);
        if (hotCache) {
          await hotCache.put(id, new Uint8Array(bytes), { httpMetadata: { contentType: mime } }).catch(() => {});
        }
        await warmEdge(id, mime, bytes);
        return { mime, bytes };
      } finally { reader.releaseLock(); }
    },
  };
}
