import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { PilotError } from './domain';
import { DEFAULT_GEMINI_MODEL, GEMINI_MODEL_NAME, GEMINI_ROTATION_MODELS, geminiConfig, normalizeGeminiModels, type GeminiSettings } from './gemini';
import { zcomPhotoBinding } from './zcom-pictures';

export type GoogleDestination = { rootFolderId: string; spreadsheetId: string };
type Settings = { storage?: GoogleDestination; gemini?: GeminiSettings };
type EncryptedSettings = { version: 1; iv: string; value: string; tag: string };
export interface SettingsPersistence {
  read(): Promise<string | null>;
  compareAndSet(previous: string | null, next: string): Promise<boolean>;
}

const isMissing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const googleId = /^[A-Za-z0-9_-]{8,160}$/u;

export function googleResourceId(input: string, kind: 'drive' | 'sheets') {
  const value = input.trim();
  if (googleId.test(value)) return value;
  let id: string | undefined;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port) {
      if (kind === 'drive' && url.hostname === 'drive.google.com') {
        id = url.pathname.match(/^\/drive(?:\/u\/\d+)?\/folders\/([^/]+)\/?$/u)?.[1];
      } else if (kind === 'sheets' && url.hostname === 'docs.google.com') {
        id = url.pathname.match(/^\/spreadsheets(?:\/u\/\d+)?\/d\/([^/]+)(?:\/.*)?$/u)?.[1];
      }
    }
  } catch { /* A plain ID is checked above. */ }
  if (id && googleId.test(id)) return id;
  throw new PilotError(kind === 'drive' ? 'ใส่ลิงก์โฟลเดอร์ Google Drive หรือ ID โฟลเดอร์' : 'ใส่ลิงก์ Google Sheets หรือ ID ของไฟล์');
}

export class SettingsStore {
  private pending: Promise<unknown> = Promise.resolve();
  private readonly persistence: SettingsPersistence;

  constructor(path: string | SettingsPersistence, private readonly secret: string) {
    this.persistence = typeof path === 'string' ? diskSettings(path) : path;
  }

  private key() {
    return createHash('sha256').update('Fibre system settings v1\0').update(this.secret).digest();
  }

  async read(): Promise<Settings> {
    return (await this.snapshot()).settings;
  }

  private async snapshot() {
    const raw = await this.persistence.read();
    return { raw, settings: this.decode(raw) };
  }

  decode(raw: string | null): Settings {
    try {
      if (raw === null) return {};
      const record = JSON.parse(raw) as EncryptedSettings;
      if (record.version !== 1) throw new Error('Unknown settings file version');
      const cipher = createDecipheriv('aes-256-gcm', this.key(), Buffer.from(record.iv, 'hex'));
      cipher.setAuthTag(Buffer.from(record.tag, 'hex'));
      return JSON.parse(Buffer.concat([cipher.update(Buffer.from(record.value, 'base64')), cipher.final()]).toString('utf8')) as Settings;
    } catch {
      throw new PilotError('เปิดไฟล์ตั้งค่าระบบไม่ได้ กรุณาตรวจคีย์เข้ารหัสบนเครื่อง', 503);
    }
  }

  change(update: (previous: Settings) => Settings | Promise<Settings>, publish = (persist: () => Promise<void>) => persist()) {
    const result = this.pending.then(async () => {
      const { raw, settings: previous } = await this.snapshot();
      const next = await update(previous);
      if (JSON.stringify(next) !== JSON.stringify(previous)) await publish(() => this.write(raw, next));
      return next;
    });
    this.pending = result.catch(() => {});
    return result;
  }

  private async write(previous: string | null, settings: Settings) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const value = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(settings), 'utf8')), cipher.final()]);
    const record: EncryptedSettings = { version: 1, iv: iv.toString('hex'), value: value.toString('base64'), tag: cipher.getAuthTag().toString('hex') };
    if (!await this.persistence.compareAndSet(previous, JSON.stringify(record))) {
      throw new PilotError('มีการแก้การตั้งค่าพร้อมกัน กรุณาเปิดหน้านี้ใหม่แล้วลองอีกครั้ง', 409);
    }
  }
}

function diskSettings(path: string): SettingsPersistence {
  return {
    async read() {
      try { return await readFile(/* turbopackIgnore: true */ path, 'utf8'); }
      catch (error) { if (isMissing(error)) return null; throw error; }
    },
    async compareAndSet(_previous, next) {
      await mkdir(dirname(path), { recursive: true });
      const pending = path + '.' + randomUUID() + '.tmp';
      try {
        await writeFile(pending, next, { mode: 0o600, flag: 'wx' });
        await rename(pending, path);
        return true;
      } finally { await rm(pending, { force: true }).catch(() => {}); }
    },
  };
}

let store: Promise<SettingsStore> | undefined;

export function systemSettingsStore(demo: boolean) {
  store ??= (async () => {
    const directory = resolve(/* turbopackIgnore: true */ (demo ? process.env.DEMO_DATA_PATH || '.pilot-data/demo' : process.env.FIBRE_MODE === 'pilot' ? '.pilot-data/pilot' : '.pilot-data'));
    const path = demo ? join(directory, 'system-settings.json') : resolve(/* turbopackIgnore: true */ process.env.SYSTEM_SETTINGS_PATH || join(directory, 'system-settings.json'));
    let secret = process.env.SYSTEM_SETTINGS_SECRET || (!demo ? process.env.SESSION_SECRET : undefined);
    if (!secret && demo) {
      const keyFile = join(directory, '.settings-key');
      await mkdir(directory, { recursive: true });
      try { await writeFile(keyFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
      secret = await readFile(/* turbopackIgnore: true */ keyFile, 'utf8');
    }
    if (!secret || secret.length < 32) throw new PilotError('ตั้งคีย์เข้ารหัสระบบบนเครื่องอย่างน้อย 32 ตัวอักษร', 503);
    return new SettingsStore(path, secret);
  })().catch(error => { store = undefined; throw error; });
  return store;
}

export function settingsView(
  settings: Settings,
  google: GoogleDestination | null,
  mode: 'demo' | 'live',
  native = false,
  storageKind?: 'mysql' | 'cloudflare' | 'local' | 'google',
) {
  const resolvedProvider = storageKind ?? (native ? 'cloudflare' : mode === 'demo' ? 'local' : 'google');
  const destination = native || resolvedProvider === 'mysql' ? null : settings.storage ?? google;
  const gemini = settings.gemini;
  const selectedKey = gemini?.apiKey === undefined ? process.env.GEMINI_API_KEY?.trim() : gemini.apiKey;
  const syntheticPilot = mode === 'live' && process.env.FIBRE_MODE === 'pilot';
  const enabled = !!geminiConfig(gemini, { ...process.env, FIBRE_MODE: syntheticPilot ? 'pilot' : mode });
  const zcomBinding = zcomPhotoBinding();
  const photoProvider = mode === 'demo'
    ? 'local' as const
    : (native || resolvedProvider === 'mysql')
      ? (zcomBinding === 'zcom' ? 'zcom' as const : zcomBinding === 'incomplete' ? 'incomplete' as const : resolvedProvider)
      : 'google' as const;
  const activeModel = gemini?.model || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  const savedModels = normalizeGeminiModels(gemini?.models);
  const models = savedModels.length
    ? normalizeGeminiModels([activeModel, ...savedModels])
    : normalizeGeminiModels([activeModel, ...GEMINI_ROTATION_MODELS]);
  return {
    mode, syntheticPilot,
    storage: {
      provider: resolvedProvider,
      photoProvider,
      connected: (resolvedProvider === 'mysql' || resolvedProvider === 'cloudflare') ? mode === 'live' : !!google && mode === 'live',
      driveUrl: destination ? 'https://drive.google.com/drive/folders/' + destination.rootFolderId : '',
      sheetsUrl: destination ? 'https://docs.google.com/spreadsheets/d/' + destination.spreadsheetId + '/edit' : '',
    },
    gemini: {
      keyConfigured: !!selectedKey,
      productionKeyConfigured: !!gemini?.apiKey,
      enabled,
      mode: gemini?.mode ?? (enabled ? 'demo' : 'off'),
      model: activeModel,
      models,
      presetModels: [...GEMINI_ROTATION_MODELS],
    },
  };
}

export type SettingsView = ReturnType<typeof settingsView>;
