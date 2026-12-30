import express, { type Request, type Response, type RequestHandler } from 'express';
import multer from 'multer';
import { encode as encodeJpeg } from 'jpeg-js';
import type { Pool } from 'mysql2/promise';
import { z } from 'zod';
import { buildDemoWorkbook } from './demo-workbook';
import { EVIDENCE_TYPES, IMAGE_BYTES, IMPORT_BYTES, PilotError, TAG_FIRST_MESSAGE, repairMojibakeFilename, type NoteValues } from './domain';
import {
  assertDemoLocal,
  checkOrigin,
  clearAdminMediaSession,
  clearTechSession,
  demoActor,
  isDemo,
  mapBoAdminToActor,
  readAdminMediaActor,
  readTechActor,
  requireTechActor,
  setAdminMediaSession,
  setTechSession,
} from './express-auth';
import {
  analyzeGeminiImages,
  GEMINI_FALLBACK_TEST_MODEL,
  GEMINI_MODEL_NAME,
  GeminiError,
  geminiConfig,
  guessExcelColumnMap,
  mapExcelColumnsWithGemini,
  normalizeGeminiModels,
  verifyGeminiKey,
} from './gemini';
import { checkTechnicianMenu, verifyTechnicianTicket } from './line-access';
import { closeoutGroup, lineCloseoutCard, pushLineMessage } from './line-closeout';
import { emptyLineGroups, LINE_GROUP_ID, selectLineGroup, type LineGroupSettings, type LineGroups } from './line-groups';
import { allowedLineActor, lineGroupMemberName, lineGroupSummary, lineUserProfileName, lineWebhook, verifyLineId } from './line';
import { createMysqlFibreStorage, ensureFibreMysqlSchema } from './mysql-storage';
import { bangkokPeriod, monthlyTitle, yearlyTitle } from './period';
import { Pilot, publicJob, shouldAnalyzeGemini, type Actor } from './pilot';
import { settingsView } from './system-settings';
import { readSheetSample, XLSX_MIME } from './xlsx';
import { checkZcomPhotoConnection } from './zcom-pictures';

const NO_STORE_HEADERS = {
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
};

const uid = z.string().uuid();
const rowIdSchema = z.string().regex(/^[a-f0-9]{32}:\d+$/u);
const batchIdSchema = z.string().regex(/^[a-f0-9]{32}$/u);
const idsSchema = z.object({ rowId: rowIdSchema });
const draftInputSchema = z.object({
  id: uid,
  rawNote: z.string(),
  fields: z.record(z.string(), z.string()),
});
const categorySchema = z.enum(EVIDENCE_TYPES.map(([value]) => value) as [string, ...string[]]);
const geminiSettingsSchema = z.object({
  model: z.string().trim().regex(GEMINI_MODEL_NAME),
  models: z.array(z.string().trim().regex(GEMINI_MODEL_NAME).max(80)).max(10).optional(),
  mode: z.enum(['off', 'demo', 'production']),
  apiKey: z.string().trim().regex(/^\S{8,512}$/u).optional(),
  removeKey: z.boolean().optional(),
  billingConfirmed: z.boolean().optional(),
});

const photoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMAGE_BYTES + 64_000, files: 1 },
});
const excelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMPORT_BYTES + 24_000, files: 1 },
});

function setNoStore(res: Response) {
  for (const [k, v] of Object.entries(NO_STORE_HEADERS)) res.setHeader(k, v);
}

function sendJson(res: Response, body: unknown, status = 200) {
  setNoStore(res);
  res.status(status).json(body);
}

function sendWorkbook(res: Response, bytes: Buffer, filename: string) {
  setNoStore(res);
  res.setHeader('Content-Type', XLSX_MIME);
  res.setHeader('Content-Disposition', `attachment; filename="fibre.xlsx"; filename*=UTF-8''${encodeURIComponent(filename + '.xlsx')}`);
  res.status(200).send(bytes);
}

function handleError(res: Response, error: unknown) {
  if (error instanceof PilotError) {
    return sendJson(res, { error: error.message }, error.status);
  }
  if (error instanceof GeminiError) {
    return sendJson(res, { error: error.message }, 400);
  }
  if (error instanceof z.ZodError) {
    return sendJson(res, { error: 'ข้อมูลที่ส่งมาไม่ครบหรือรูปแบบไม่ถูกต้อง' }, 400);
  }
  if (error && typeof error === 'object' && 'code' in error && (error as { code?: string }).code === 'LIMIT_FILE_SIZE') {
    return sendJson(res, { error: 'ข้อมูลที่ส่งมีขนาดเกินกำหนด' }, 413);
  }
  console.error('Fibre API request failed:', error instanceof Error ? error.message : 'UnknownError');
  return sendJson(res, { error: 'ระบบบันทึกหรืออ่านข้อมูลไม่สำเร็จ กรุณาลองใหม่' }, 500);
}

function parseJsonField<T>(raw: unknown, fieldName: string): T | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined;
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new PilotError(`ข้อมูล ${fieldName} ไม่ใช่ JSON ที่ถูกต้อง`, 400);
  }
}

function lineGroupSettings(data: LineGroups, available: boolean): LineGroupSettings {
  return { ...data, available, activeId: data.activeId ?? process.env.LINE_TEST_GROUP_ID ?? null };
}

function asyncRoute(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler {
  return (req, res) => {
    Promise.resolve(handler(req, res)).catch((err) => handleError(res, err));
  };
}

function wrapMulter(middleware: RequestHandler): RequestHandler {
  return (req, res, next) => {
    middleware(req, res, (err: unknown) => {
      if (err) return handleError(res, err);
      next();
    });
  };
}

let geminiQueue = Promise.resolve();
const waitingForGemini = new Set<string>();

export interface FibreRouterOptions {
  pool: Pool;
  boAuth: RequestHandler;
  requireRole: (roles: string[]) => RequestHandler;
  verifyJwtUser?: (req: Request) => { id: number | string; username?: string; full_name?: string; role?: string; roles?: string[] } | null;
}

export async function ensureFibreSchema(pool: Pool) {
  await ensureFibreMysqlSchema(pool);
}

export function createFibreWebhookHandler({ pool }: { pool: Pool }): RequestHandler {
  const storage = createMysqlFibreStorage(pool);
  return asyncRoute(async (req, res) => {
    if (isDemo()) throw new PilotError('Webhook ใช้ในโหมดเชื่อม LINE', 404);
    await storage.ensureSchema();
    const rawBody = Buffer.isBuffer(req.body)
      ? req.body.toString('utf8')
      : typeof req.body === 'string'
        ? req.body
        : '';
    if (!rawBody) throw new PilotError('ข้อมูล webhook ว่างเปล่า', 400);
    const sigHeader = req.headers['x-line-signature'];
    const signature = Array.isArray(sigHeader) ? sigHeader[0] : (sigHeader ?? null);
    const groups = storage.lineGroups();
    const admins = storage.lineAdmins();
    const isApprovedAdmin = async (id: string) => (await admins.read(id))?.approvedAt !== undefined;
    await lineWebhook(rawBody, signature, groups, isApprovedAdmin);
    sendJson(res, { ok: true });
  });
}

export function createFibreRouter({ pool, boAuth, requireRole, verifyJwtUser }: FibreRouterOptions) {
  const router = express.Router();
  const storage = createMysqlFibreStorage(pool);
  const adminGuard: RequestHandler[] = [boAuth, requireRole(['super_admin', 'admin'])];

  const getPilot = () => new Pilot(storage.services());
  const getSettingsStore = () => storage.settings().store;
  const currentGemini = async () => geminiConfig((await getSettingsStore().read()).gemini);
  const activeLineGroup = () => storage.lineGroups().active();

  function getBoAdmin(req: Request): Actor {
    const user = (req as Request & { user?: { id: number | string; username?: string; full_name?: string; role?: string; roles?: string[] } }).user;
    if (!user) throw new PilotError('กรุณาเข้าสู่ระบบก่อน', 401);
    return mapBoAdminToActor(user);
  }

  function deferGemini(id: string, target: Pilot, retry = false) {
    if (waitingForGemini.has(id)) return;
    waitingForGemini.add(id);
    setImmediate(() => {
      geminiQueue = geminiQueue
        .then(async () => {
          const config = await currentGemini();
          if (config) {
            await target.analyzeEvidence(
              id,
              config.model,
              (images) => analyzeGeminiImages(config.apiKey, config.model, images, fetch, 95_000, config.models),
              retry,
            );
          }
          if (!isDemo() && process.env.LINE_CLOSEOUT_NOTICES === 'true' && process.env.LINE_CHANNEL_ACCESS_TOKEN) {
            const notice = await target.closeoutNotice(id).catch(() => null);
            if (notice) {
              const result = await pushLineMessage(
                notice.group,
                process.env.LINE_CHANNEL_ACCESS_TOKEN,
                notice.id,
                lineCloseoutCard(notice),
              );
              if (result !== 'accepted') console.warn('LINE closeout push status:', result);
            }
          }
        })
        .catch((err) => {
          console.error('Could not complete Gemini evidence analysis:', err instanceof Error ? err.message : 'UnknownError');
        })
        .finally(() => {
          waitingForGemini.delete(id);
        });
    });
  }

  async function getSettingsView() {
    const current = await getSettingsStore().read();
    return settingsView(current, null, isDemo() ? 'demo' : 'live', false, isDemo() ? 'local' : 'mysql');
  }

  async function saveGeminiSettings(input: unknown) {
    const values = geminiSettingsSchema.parse(input);
    if (values.mode === 'production' && isDemo()) {
      throw new PilotError('โหมดตรวจรูปนี้ใช้กับระบบปัจจุบันไม่ได้');
    }
    if (values.removeKey && values.mode !== 'off') {
      throw new PilotError('ปิดการตรวจรูปก่อนลบคีย์');
    }
    const store = getSettingsStore();
    const current = await store.read();
    const old = current.gemini;
    const candidateApiKey = values.removeKey ? null : values.apiKey ?? old?.apiKey;
    const effectiveKey = candidateApiKey === undefined ? process.env.GEMINI_API_KEY?.trim() : candidateApiKey;
    if (values.mode === 'production' && (!effectiveKey || (!values.billingConfirmed && (old?.mode !== 'production' || !!values.apiKey)))) {
      throw new PilotError('ใส่คีย์ Gemini สำหรับงานจริงและยืนยันว่าเปิดการเรียกเก็บเงินแล้ว');
    }
    if (values.mode !== 'off' && !effectiveKey) {
      throw new PilotError('ใส่คีย์ Gemini ก่อนเปิดตรวจรูป');
    }
    // Verify Gemini key OUTSIDE the settings CAS lock so network calls don't block other updates
    if (effectiveKey && (values.apiKey || (values.mode !== 'off' && values.model !== old?.model))) {
      await verifyGeminiKey(effectiveKey, values.model);
    }
    const updated = await store.change(async (previous) => {
      const prevOld = previous.gemini;
      const apiKey = values.removeKey ? null : values.apiKey ?? prevOld?.apiKey;
      const nextEffective = apiKey === undefined ? process.env.GEMINI_API_KEY?.trim() : apiKey;
      if (values.mode !== 'off' && !nextEffective) {
        throw new PilotError('ใส่คีย์ Gemini ก่อนเปิดตรวจรูป');
      }
      const nextModels = values.models !== undefined
        ? normalizeGeminiModels([values.model, ...values.models])
        : prevOld?.models
          ? normalizeGeminiModels([values.model, ...prevOld.models])
          : undefined;
      return {
        ...previous,
        gemini: {
          apiKey,
          model: values.model,
          ...(nextModels ? { models: nextModels } : {}),
          mode: values.mode,
        },
      };
    });
    return settingsView(updated, null, isDemo() ? 'demo' : 'live', false, isDemo() ? 'local' : 'mysql');
  }

  // ── Session (Tech LIFF / Demo) ─────────────────────────────────────────────
  router.get('/session', asyncRoute(async (req, res) => {
    const activeGroup = await activeLineGroup() ?? null;
    const techActor = readTechActor(req, activeGroup);
    sendJson(res, {
      mode: isDemo() ? 'demo' : 'live',
      actor: techActor,
      liffId: process.env.LINE_LIFF_ID ?? '',
    });
  }));

  router.post('/session/logout', asyncRoute(async (req, res) => {
    checkOrigin(req);
    clearTechSession(res);
    clearAdminMediaSession(res);
    sendJson(res, { ok: true });
  }));

  router.post('/session/identify', asyncRoute(async (req, res) => {
    checkOrigin(req);
    if (process.env.LINE_DISCOVERY !== 'true') {
      throw new PilotError('หน้านี้ใช้ระหว่างตั้งค่าบัญชีทดสอบ', 404);
    }
    const { idToken } = z.object({ idToken: z.string().max(8_000).min(1) }).parse(req.body);
    const { id } = await verifyLineId(idToken);
    sendJson(res, { id });
  }));

  router.post('/session', asyncRoute(async (req, res) => {
    checkOrigin(req);
    if (isDemo()) {
      assertDemoLocal(req);
      const { role } = z.object({ role: z.enum(['admin', 'tech']) }).parse(req.body);
      const actor = demoActor(role);
      setTechSession(res, actor);
      return sendJson(res, { actor });
    }
    const { idToken, ticket } = z.object({
      idToken: z.string().max(8_000).min(1).optional(),
      ticket: z.string().max(512).min(1).optional(),
    }).parse(req.body ?? {});
    const activeGroup = await activeLineGroup();

    // Fast passwordless / OAuth-less path: self-verifying v2 ticket from LINE Bot Flex card
    if (ticket) {
      const verified = verifyTechnicianTicket(ticket, activeGroup);
      if (verified) {
        let displayName: string | undefined;
        if (idToken) {
          const identity = await verifyLineId(idToken);
          if (identity.id !== verified.userId) {
            throw new PilotError(TAG_FIRST_MESSAGE, 403);
          }
          displayName = identity.displayName;
        }
        displayName = displayName ?? await lineUserProfileName(verified.userId, verified.groupId);
        const actor: Actor = { id: verified.userId, role: 'tech', ...(displayName ? { displayName } : {}) };
        setTechSession(res, actor, verified.groupId);
        return sendJson(res, { actor });
      }
      if (!idToken) throw new PilotError(TAG_FIRST_MESSAGE, 403);
    }

    if (!idToken) throw new PilotError(TAG_FIRST_MESSAGE, 403);

    // Legacy fallback: LINE LIFF idToken + v1 ticket (or LINE_TECH_IDS allowlist)
    const identity = await verifyLineId(idToken);
    const { id } = identity;

    if (!ticket) {
      const techFallback = allowedLineActor(id, 'tech');
      if (!techFallback) throw new PilotError(TAG_FIRST_MESSAGE, 403);
    } else if (!activeGroup || !checkTechnicianMenu(ticket, id, activeGroup)) {
      throw new PilotError(TAG_FIRST_MESSAGE, 403);
    }

    const displayName = identity.displayName ?? await lineGroupMemberName(id, activeGroup);
    const actor: Actor = { id, role: 'tech', ...(displayName ? { displayName } : {}) };
    setTechSession(res, actor, activeGroup);
    sendJson(res, { actor });
  }));

  // ── Media (Admin cookie OR BO/ad Bearer JWT OR Tech LIFF cookie) ───────────
  router.get('/media/:jobId/:evidenceId', asyncRoute(async (req, res) => {
    let actor: Actor | null = readAdminMediaActor(req);
    if (!actor && verifyJwtUser) {
      const jwtUser = verifyJwtUser(req);
      if (jwtUser) {
        const roles = Array.isArray(jwtUser.roles) ? jwtUser.roles : [jwtUser.role].filter(Boolean);
        if (roles.some((r) => r === 'admin' || r === 'super_admin')) {
          actor = mapBoAdminToActor(jwtUser);
        }
      }
    }
    if (!actor) {
      const activeGroup = await activeLineGroup() ?? null;
      actor = readTechActor(req, activeGroup);
    }
    if (!actor) throw new PilotError('กรุณาเข้าสู่ระบบก่อน', 401);

    const jobId = uid.parse(req.params.jobId);
    const evidenceId = uid.parse(req.params.evidenceId);
    const result = await getPilot().picture(actor, jobId, evidenceId);
    setNoStore(res);
    res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
    res.setHeader('Content-Type', result.mime);
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.status(200).send(result.bytes);
  }));

  // ── Technician Endpoints (/api/fibre/tech/*) ───────────────────────────────
  router.get('/tech/jobs', asyncRoute(async (req, res) => {
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    const query = z.string().trim().max(200).parse(String(req.query.q ?? ''));
    const date = z.string().trim().max(20).parse(String(req.query.date ?? ''));
    sendJson(res, await getPilot().myJobs(actor.id, query, date));
  }));

  router.get('/tech/jobs/:id', asyncRoute(async (req, res) => {
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    sendJson(res, await getPilot().job(uid.parse(req.params.id), actor.id, { allowAllNonDraft: true }));
  }));

  router.get('/tech/analysis/:id', asyncRoute(async (req, res) => {
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    sendJson(res, await getPilot().photoReview(actor.id, uid.parse(req.params.id), true) ?? null);
  }));

  router.get('/tech/closeout-mode', asyncRoute(async (req, res) => {
    requireTechActor(req, await activeLineGroup() ?? null);
    sendJson(res, { photoOnly: !!(await currentGemini()) });
  }));

  router.get('/tech/check-duplicate', asyncRoute(async (req, res) => {
    requireTechActor(req, await activeLineGroup() ?? null);
    const excludeIdRaw = String(req.query.excludeId ?? '').trim();
    const excludeId = excludeIdRaw ? uid.parse(excludeIdRaw) : undefined;
    const orderNo = z.string().trim().max(80).parse(String(req.query.orderNo ?? ''));
    const accessNumber = z.string().trim().max(80).parse(String(req.query.accessNumber ?? ''));
    sendJson(res, await getPilot().checkDuplicate({ excludeId, orderNo, accessNumber }));
  }));

  router.post('/tech/photo-draft', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    const { id } = z.object({ id: uid }).parse(req.body);
    sendJson(res, publicJob(await getPilot().savePhotoDraft(actor.id, id, actor.displayName)));
  }));

  router.post('/tech/analyze/:id', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    const { retry } = z.object({ retry: z.boolean().default(false) }).parse(req.body ?? {});
    const id = uid.parse(req.params.id);
    const target = getPilot();
    const job = await target.job(id, actor.id);
    if (!job.photoOnly || job.state !== 'draft' || !job.evidence.some((item) => item.state === 'ready')) {
      throw new PilotError('เปิดฉบับร่างที่แนบรูปแล้วก่อนให้ AI อ่านรูป', 409);
    }
    const previous = await target.photoReview(actor.id, id);
    if (previous?.state === 'complete' && !retry) return sendJson(res, previous);
    const config = await currentGemini();
    if (!config) throw new PilotError('ยังไม่ได้เปิด Gemini ตรวจรูป กรุณาให้แอดมินตรวจการตั้งค่า', 503);
    await target.markAnalysisQueued(actor.id, id);
    deferGemini(id, target, retry);
    sendJson(res, null, 202);
  }));

  router.post('/tech/reopen-photo-draft/:id', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    sendJson(res, publicJob(await getPilot().reopenPhotoDraft(actor.id, uid.parse(req.params.id))));
  }));

  router.post('/tech/draft', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    const input = draftInputSchema.parse(req.body);
    sendJson(res, publicJob(await getPilot().saveDraft(actor.id, input.id, input.rawNote, input.fields as NoteValues, actor.displayName)));
  }));

  router.post('/tech/submit/:id', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const activeGroup = await activeLineGroup();
    const actor = requireTechActor(req, activeGroup ?? null);
    const manualSchema = z.object({
      orderNo: z.string().max(80).optional(),
      accessNumber: z.string().max(80).optional(),
      U: z.number().finite().min(-100).max(100).optional(),
      AC: z.number().finite().min(-100).max(100).optional(),
      AD: z.string().max(80).optional(),
      T: z.number().finite().min(0).max(100_000).optional(),
      Q: z.number().finite().min(0).max(100_000).optional(),
    }).optional();
    const { confirmMissing, uploadFailed, manual } = z.object({
      confirmMissing: z.boolean(),
      uploadFailed: z.boolean().optional(),
      manual: manualSchema,
    }).parse(req.body);
    const target = getPilot();
    const group = !isDemo() && process.env.LINE_CLOSEOUT_NOTICES === 'true'
      ? closeoutGroup({ LINE_TEST_GROUP_ID: activeGroup, LINE_CLOSEOUT_NOTICES: process.env.LINE_CLOSEOUT_NOTICES })
      : undefined;
    const job = await target.submit(
      actor.id,
      uid.parse(req.params.id),
      confirmMissing,
      uploadFailed,
      { name: actor.displayName, required: !isDemo(), notifyGroup: group },
      manual,
    );
    const config = await currentGemini().catch(() => null);
    // Do NOT queue Gemini if submit() deleted a duplicate photoOnly draft
    if (!('duplicateDeleted' in job && job.duplicateDeleted) && config && shouldAnalyzeGemini(job.gemini, config.model)) {
      deferGemini(job.id, target);
    }
    sendJson(res, publicJob(job));
  }));

  router.post(
    '/tech/upload/:jobId/:evidenceId',
    wrapMulter(photoUpload.single('file')),
    asyncRoute(async (req, res) => {
      checkOrigin(req);
      const actor = requireTechActor(req, await activeLineGroup() ?? null);
      const file = req.file;
      if (!file) throw new PilotError('กรุณาเลือกรูปหลักฐาน');
      const cat = categorySchema.parse(req.body?.category ?? 'auto');
      sendJson(
        res,
        await getPilot().upload(
          actor.id,
          uid.parse(req.params.jobId),
          uid.parse(req.params.evidenceId),
          cat as Parameters<Pilot['upload']>[3],
          repairMojibakeFilename(file.originalname),
          file.mimetype,
          file.buffer,
        ),
      );
    }),
  );

  router.post('/tech/remove/:jobId/:evidenceId', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    sendJson(res, publicJob(await getPilot().removeEvidence(actor.id, uid.parse(req.params.jobId), uid.parse(req.params.evidenceId))));
  }));

  router.post('/tech/delete-draft/:id', asyncRoute(async (req, res) => {
    checkOrigin(req);
    const actor = requireTechActor(req, await activeLineGroup() ?? null);
    await getPilot().deleteDraft(actor.id, uid.parse(req.params.id));
    sendJson(res, { ok: true });
  }));

  // ── Admin Endpoints (/api/fibre/admin/*, guarded by BO/ad Admin JWT) ──────
  router.post('/admin/media-session', ...adminGuard, asyncRoute(async (req, res) => {
    setAdminMediaSession(res, getBoAdmin(req));
    sendJson(res, { ok: true });
  }));

  router.get('/admin/dashboard', ...adminGuard, asyncRoute(async (_req, res) => {
    sendJson(res, await getPilot().dashboard());
  }));

  router.get('/admin/settings', ...adminGuard, asyncRoute(async (_req, res) => {
    sendJson(res, await getSettingsView());
  }));

  router.get('/admin/settings/line-group', ...adminGuard, asyncRoute(async (_req, res) => {
    const available = !isDemo();
    sendJson(res, lineGroupSettings(available ? await storage.lineGroups().list() : emptyLineGroups(), available));
  }));

  router.post('/admin/settings/gemini-health', ...adminGuard, asyncRoute(async (req, res) => {
    const config = await currentGemini();
    if (!config) throw new PilotError('ยังไม่ได้เปิด Gemini ตรวจรูป', 503);
    const { compare, testPool, models: requestedModels } = z.object({
      compare: z.boolean().optional(),
      testPool: z.boolean().optional(),
      models: z.array(z.string().trim().regex(GEMINI_MODEL_NAME).max(80)).max(10).optional(),
    }).parse(req.body ?? {});
    const testImage = encodeJpeg({ width: 128, height: 128, data: Buffer.alloc(128 * 128 * 4, 255) }, 85).data;
    const poolModels = requestedModels?.length
      ? normalizeGeminiModels(requestedModels)
      : config.models?.length
        ? config.models
        : [config.model];
    const models = testPool
      ? [...new Set(poolModels)]
      : compare
        ? [...new Set([config.model, GEMINI_FALLBACK_TEST_MODEL])]
        : [config.model];
    const timeoutMs = testPool ? 25_000 : 30_000;
    const probeOne = async (model: string) => {
      try {
        const items = await analyzeGeminiImages(
          config.apiKey,
          model,
          [{ slot: 1, mime: 'image/jpeg', bytes: testImage }],
          fetch,
          timeoutMs,
          undefined,
          { strictSingleModel: true },
        );
        return { model, checked: items.length };
      } catch (error) {
        return {
          model,
          error: error instanceof GeminiError
            ? error.message
            : error instanceof Error && error.name === 'TimeoutError'
              ? `หมดเวลารอคำตอบจาก Gemini (${timeoutMs / 1000} วินาที)`
              : 'เชื่อมต่อ Gemini เพื่อทดสอบไม่สำเร็จ',
        };
      }
    };
    let results: ({ model: string; checked: number } | { model: string; error: string })[] = [];
    if (testPool && models.length > 2) {
      // Probe in small batches of 2 with a brief pause to avoid self-inflicted 429 RPM spikes
      for (let i = 0; i < models.length; i += 2) {
        const batch = await Promise.all(models.slice(i, i + 2).map(probeOne));
        results.push(...batch);
        if (i + 2 < models.length) await new Promise((resolve) => setTimeout(resolve, 250));
      }
    } else {
      results = await Promise.all(models.map(probeOne));
    }
    sendJson(res, { results });
  }));

  router.post('/admin/settings/photo-health', ...adminGuard, asyncRoute(async (_req, res) => {
    sendJson(res, await checkZcomPhotoConnection());
  }));

  router.post('/admin/settings/gemini', ...adminGuard, asyncRoute(async (req, res) => {
    sendJson(res, await saveGeminiSettings(req.body));
  }));

  router.post('/admin/settings/line-group', ...adminGuard, asyncRoute(async (req, res) => {
    if (isDemo()) throw new PilotError('ตั้งกลุ่ม LINE ได้บนเว็บที่ใช้งานจริง', 503);
    const { groupId } = z.object({ groupId: z.string().regex(LINE_GROUP_ID), confirmed: z.literal(true) }).parse(req.body);
    const groups = storage.lineGroups();
    selectLineGroup(await groups.list(), groupId);
    const selected = await groups.select(await lineGroupSummary(groupId));
    sendJson(res, lineGroupSettings(selected, true));
  }));

  router.get('/admin/job/:id', ...adminGuard, asyncRoute(async (req, res) => {
    const id = uid.parse(req.params.id);
    const target = getPilot();
    const detail = await target.detail(id);
    const config = await currentGemini().catch(() => null);
    const scheduled = !!config && detail.job.state !== 'draft' && shouldAnalyzeGemini(detail.gemini, config.model);
    if (scheduled) deferGemini(detail.job.id, target);
    sendJson(res, {
      ...detail,
      geminiEnabled: !!config,
      geminiPending: !!config && (scheduled || waitingForGemini.has(id) || detail.gemini?.state === 'running'),
    });
  }));

  router.get('/admin/row/:rowId', ...adminGuard, asyncRoute(async (req, res) => {
    sendJson(res, await getPilot().rowDetail(rowIdSchema.parse(decodeURIComponent(req.params.rowId))));
  }));

  router.get('/admin/test-workbook', ...adminGuard, asyncRoute(async (_req, res) => {
    const period = bangkokPeriod();
    sendWorkbook(res, await buildDemoWorkbook(period), monthlyTitle(period));
  }));

  router.get('/admin/export-year/:year', ...adminGuard, asyncRoute(async (req, res) => {
    const year = Number(z.string().regex(/^(?:19|20|21|22)\d{2}$/u).parse(req.params.year));
    sendWorkbook(res, await getPilot().exportYear(year), yearlyTitle(year));
  }));

  router.get('/admin/export-month/:period', ...adminGuard, asyncRoute(async (req, res) => {
    const period = z.string().regex(/^(?:19|20|21|22)\d{2}-(?:0[1-9]|1[0-2])$/u).parse(req.params.period);
    sendWorkbook(res, await getPilot().exportMonth(period), monthlyTitle(period));
  }));

  router.get('/admin/export/:batchId', ...adminGuard, asyncRoute(async (req, res) => {
    const batchId = batchIdSchema.parse(req.params.batchId);
    const { bytes, period } = await getPilot().exportBatchSingleSheet(batchId);
    sendWorkbook(res, bytes, monthlyTitle(period));
  }));

  router.post(
    '/admin/import-sheets',
    ...adminGuard,
    wrapMulter(excelUpload.single('file')),
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file || !file.originalname.toLowerCase().endsWith('.xlsx')) {
        throw new PilotError('กรุณาเลือกไฟล์ .xlsx');
      }
      sendJson(res, { sheets: await getPilot().listWorkbookSheets(file.buffer) });
    }),
  );

  router.post(
    '/admin/import-map-columns',
    ...adminGuard,
    wrapMulter(excelUpload.single('file')),
    asyncRoute(async (req, res) => {
      const file = req.file;
      const sheet = req.body?.sheet;
      if (!file || !file.originalname.toLowerCase().endsWith('.xlsx')) {
        throw new PilotError('กรุณาเลือกไฟล์ .xlsx');
      }
      if (typeof sheet !== 'string' || !sheet.trim()) {
        throw new PilotError('กรุณาเลือกแท็บ Excel ก่อน');
      }
      const sample = await readSheetSample(file.buffer, sheet.trim());
      const config = await currentGemini().catch(() => null);
      const mapped = config
        ? await mapExcelColumnsWithGemini(config, sample.columns)
        : { ...guessExcelColumnMap(sample.columns), usedAi: false };
      sendJson(res, { sheet: sample.sheet, sourceColumns: sample.columns, ...mapped });
    }),
  );

  router.post(
    '/admin/import-preview',
    ...adminGuard,
    wrapMulter(excelUpload.single('file')),
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file || !file.originalname.toLowerCase().endsWith('.xlsx')) {
        throw new PilotError('กรุณาเลือกไฟล์ .xlsx');
      }
      const sheet = typeof req.body?.sheet === 'string' ? req.body.sheet.trim() : undefined;
      const period = typeof req.body?.period === 'string' ? req.body.period.trim() : undefined;
      const parsedMap = parseJsonField<unknown>(req.body?.columnMap, 'columnMap');
      const columnMap = parsedMap !== undefined
        ? z.record(z.string().regex(/^[A-Z]{1,2}$/u), z.string().regex(/^[A-Z]{1,2}$/u)).parse(parsedMap)
        : undefined;
      sendJson(res, await getPilot().previewImportMerge(repairMojibakeFilename(file.originalname), file.buffer, sheet, period, columnMap));
    }),
  );

  router.post(
    '/admin/import',
    ...adminGuard,
    wrapMulter(excelUpload.single('file')),
    asyncRoute(async (req, res) => {
      const file = req.file;
      if (!file || !file.originalname.toLowerCase().endsWith('.xlsx')) {
        throw new PilotError('กรุณาเลือกไฟล์ .xlsx');
      }
      const sheet = typeof req.body?.sheet === 'string' ? req.body.sheet.trim() : undefined;
      const period = typeof req.body?.period === 'string' ? req.body.period.trim() : undefined;
      const parsedInclude = parseJsonField<unknown>(req.body?.includeRows, 'includeRows');
      const includeRows = parsedInclude !== undefined
        ? z.array(z.number().int().positive()).parse(parsedInclude)
        : undefined;
      const parsedMap = parseJsonField<unknown>(req.body?.columnMap, 'columnMap');
      const columnMap = parsedMap !== undefined
        ? z.record(z.string().regex(/^[A-Z]{1,2}$/u), z.string().regex(/^[A-Z]{1,2}$/u)).parse(parsedMap)
        : undefined;
      const updateExisting = req.body?.updateExisting === '1';
      const batch = await getPilot().importWorkbook(
        repairMojibakeFilename(file.originalname),
        file.buffer,
        sheet,
        period,
        includeRows,
        updateExisting,
        columnMap,
      );
      sendJson(res, {
        id: batch.id,
        rowCount: batch.rowCount,
        updatedCount: batch.updatedCount ?? 0,
        matchedCount: batch.matchedCount ?? 0,
        period: batch.period,
      });
    }),
  );

  router.post('/admin/activate/:batchId', ...adminGuard, asyncRoute(async (req, res) => {
    await getPilot().activateBatch(batchIdSchema.parse(req.params.batchId));
    sendJson(res, { ok: true });
  }));

  router.post('/admin/delete-batch/:batchId', ...adminGuard, asyncRoute(async (req, res) => {
    await getPilot().deleteBatch(batchIdSchema.parse(req.params.batchId));
    sendJson(res, { ok: true });
  }));

  router.post('/admin/delete-job/:jobId', ...adminGuard, asyncRoute(async (req, res) => {
    await getPilot().deleteJob(uid.parse(req.params.jobId));
    sendJson(res, { ok: true });
  }));

  router.post('/admin/delete-row/:rowId', ...adminGuard, asyncRoute(async (req, res) => {
    await getPilot().deleteRow(rowIdSchema.parse(decodeURIComponent(req.params.rowId)));
    sendJson(res, { ok: true });
  }));

  router.post('/admin/match/:jobId', ...adminGuard, asyncRoute(async (req, res) => {
    const input = idsSchema.parse(req.body);
    sendJson(res, publicJob(await getPilot().confirmMatch(uid.parse(req.params.jobId), input.rowId)));
  }));

  router.post('/admin/reject/:jobId', ...adminGuard, asyncRoute(async (req, res) => {
    const actor = getBoAdmin(req);
    const { reason } = z.object({ reason: z.string().trim().min(1).max(300) }).parse(req.body);
    sendJson(res, await getPilot().rejectJob(actor.id, uid.parse(req.params.jobId), reason));
  }));

  router.post('/admin/gemini/:jobId', ...adminGuard, asyncRoute(async (req, res) => {
    const actor = getBoAdmin(req);
    const config = await currentGemini();
    if (!config) throw new PilotError('ยังไม่ได้ตั้งค่า Gemini API key', 503);
    const { mode } = z.object({ mode: z.enum(['failed_only', 'full']).default('full') }).parse(req.body ?? {});
    const target = getPilot();
    const jobId = uid.parse(req.params.jobId);
    await target.requestAdminRerun(actor.id, jobId, mode);
    deferGemini(jobId, target, true);
    sendJson(res, { ok: true, mode }, 202);
  }));

  router.post('/admin/review/:jobId', ...adminGuard, asyncRoute(async (req, res) => {
    const actor = getBoAdmin(req);
    const values = z.record(z.string(), z.unknown());
    const input = z.object({ changes: values, baseline: values, approve: z.boolean().optional() }).parse(req.body);
    sendJson(res, await getPilot().saveReview(actor.id, uid.parse(req.params.jobId), input.changes, input.baseline, input.approve));
  }));

  return router;
}
