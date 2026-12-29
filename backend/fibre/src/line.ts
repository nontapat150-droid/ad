import { createHmac, timingSafeEqual } from 'node:crypto';
import { PilotError, TAG_FIRST_MESSAGE } from './domain';
import { issueTechnicianMenu } from './line-access';
import { LINE_USER_ID } from './line-admins';
import { LINE_GROUP_ID, type LineGroup } from './line-groups';

type LineMention = { index: number; length: number; type?: string; isSelf?: boolean };
type LineText = { type: string; text?: string; mention?: { mentionees?: LineMention[] } };
type LineEvent = { type: string; mode?: string; replyToken?: string; message?: LineText; source?: { type: string; groupId?: string; userId?: string } };

export function verifyLineSignature(body: string, signature: string | null, channelSecret: string) {
  if (!signature || !channelSecret) return false;
  const expected = createHmac('sha256', channelSecret).update(body, 'utf8').digest();
  const actual = Buffer.from(signature, 'base64');
  return actual.length === expected.length && timingSafeEqual(expected, actual);
}

type LineIntent = 'menu' | 'new' | 'jobs' | 'help';

export function lineIntent(message: LineText): LineIntent | null {
  const mentions = message.mention?.mentionees?.filter(mention => mention.type === 'user' && mention.isSelf) ?? [];
  if (message.type !== 'text' || !message.text || !mentions.length) return null;
  let command = message.text;
  for (const mention of [...mentions].sort((a, b) => b.index - a.index)) {
    if (!Number.isInteger(mention.index) || !Number.isInteger(mention.length) || mention.index < 0 ||
        mention.length <= 0 || mention.index + mention.length > command.length) return null;
    command = command.slice(0, mention.index) + command.slice(mention.index + mention.length);
  }
  return commandIntent(command);
}

export function commandIntent(command: string): LineIntent | null {
  switch (command.trim().normalize('NFKC')) {
    case '': return 'menu';
    case 'เมนู': return 'menu';
    case 'ปิดงาน':
    case 'ปิดงานใหม่': return 'new';
    case 'งานของฉัน':
    case 'ดูงาน':
    case 'ดูงานทั้งหมด': return 'jobs';
    case 'วิธีใช้งาน': return 'help';
    default: return null;
  }
}

const technicianActions = {
  new: { label: 'ปิดงาน', query: '', backgroundColor: '#B6EB58', color: '#203412' },
  jobs: { label: 'ดูงานทั้งหมด', query: '?view=jobs', backgroundColor: '#E3F1FF', color: '#173E64' },
  help: { label: 'วิธีใช้', query: '?view=help', backgroundColor: '#FFF0CD', color: '#654619' },
} as const;

function directPublicOrigin() {
  const origin = (process.env.PUBLIC_ORIGIN || process.env.FRONTEND_ORIGIN || '').replace(/\/$/u, '');
  return origin.startsWith('https://') ? origin : '';
}

export function technicianMenu(liffId: string, intent: LineIntent, ticket: string) {
  const choices = intent === 'menu' ? Object.values(technicianActions) : [technicianActions[intent]];
  const publicOrigin = directPublicOrigin();
  const baseUri = publicOrigin ? publicOrigin + '/liff' : 'https://liff.line.me/' + liffId + '/liff';
  return {
    type: 'flex', altText: 'เมนูปิดงาน • สำหรับคนที่แท็กบอท', contents: {
      type: 'bubble', size: 'kilo',
      header: {
        type: 'box', layout: 'vertical', backgroundColor: '#193A27', paddingAll: '12px',
        contents: [{ type: 'text', text: 'เมนูปิดงาน', size: 'lg', weight: 'bold', color: '#FFFFFF', wrap: true, scaling: true }],
      },
      body: {
        type: 'box', layout: 'vertical', backgroundColor: '#FFFFFF', paddingAll: '12px', spacing: 'sm',
        contents: [
          { type: 'text', text: 'เปิดได้เฉพาะคนที่แท็กบอท', size: 'sm', color: '#44584A', wrap: true, scaling: true },
          {
            type: 'box', layout: 'vertical', spacing: '6px',
            contents: choices.map(({ label, query, backgroundColor, color }) => ({
              type: 'box', layout: 'vertical', backgroundColor, cornerRadius: '10px',
              paddingAll: '10px',
              action: { type: 'uri', label, uri: baseUri + query +
                (query ? '&' : '?') + 'ticket=' + encodeURIComponent(ticket) },
              contents: [{ type: 'text', text: label, size: 'md', weight: 'bold', align: 'center', color, wrap: true, scaling: true }],
            })),
          },
        ],
      },
    },
  };
}

export function lineIds(key: 'LINE_ADMIN_IDS' | 'LINE_TECH_IDS') {
  return (process.env[key] ?? '').split(',').map(value => value.trim()).filter(Boolean);
}

export function allowedLineActor(id: string, role?: 'admin' | 'tech') {
  if (typeof id !== 'string') return null;
  if (role !== 'tech' && process.env.FIBRE_CLOUDFLARE !== 'true' && lineIds('LINE_ADMIN_IDS').includes(id)) {
    return { id, role: 'admin' as const };
  }
  if (role !== 'admin' && lineIds('LINE_TECH_IDS').includes(id)) return { id, role: 'tech' as const };
  return null;
}

function profileName(value: unknown) {
  if (typeof value !== 'string') return undefined;
  const clean = value.replace(/[\u0000-\u001f\u007f]/gu, ' ').trim();
  return [...clean].slice(0, 100).join('') || undefined;
}

export async function lineGroupSummary(id: string): Promise<LineGroup> {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !LINE_GROUP_ID.test(id)) throw new PilotError('ยังไม่ได้ตั้งค่าบอท LINE หรือรหัสกลุ่มไม่ถูกต้อง', 503);
  const response = await fetch('https://api.line.me/v2/bot/group/' + id + '/summary', {
    headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(5_000), cache: 'no-store',
  }).catch(() => { throw new PilotError('ติดต่อ LINE เพื่อตรวจกลุ่มไม่ได้ กรุณาลองใหม่', 502); });
  if (!response.ok) {
    if (response.status === 404) throw new PilotError('LINE ไม่พบกลุ่มนี้ ตรวจว่าบอทยังอยู่ในกลุ่มแล้วลองใหม่', 404);
    throw new PilotError('LINE ตรวจข้อมูลกลุ่มไม่สำเร็จ กรุณาลองใหม่', 502);
  }
  const data = await response.json() as { groupId?: string; groupName?: unknown };
  const name = profileName(data.groupName);
  if (data.groupId !== id || !name) throw new PilotError('LINE ส่งข้อมูลกลุ่มมาไม่ครบ กรุณาลองใหม่', 502);
  return { id, name };
}

export async function lineGroupMemberName(id: string, group?: string) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!token || !group || !LINE_GROUP_ID.test(group) || !LINE_USER_ID.test(id)) return undefined;
  try {
    const url = 'https://api.line.me/v2/bot/group/' + encodeURIComponent(group) + '/member/' + encodeURIComponent(id);
    const response = await fetch(url, {
      headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(5_000), cache: 'no-store',
    });
    if (!response.ok) return undefined;
    const profile = await response.json() as { userId?: string; displayName?: unknown };
    return profile.userId === id ? profileName(profile.displayName) : undefined;
  } catch {
    return undefined;
  }
}

export async function lineUserProfileName(id: string, group?: string) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (token && LINE_USER_ID.test(id)) {
    try {
      const response = await fetch('https://api.line.me/v2/bot/profile/' + encodeURIComponent(id), {
        headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(5_000), cache: 'no-store',
      });
      if (response.ok) {
        const profile = await response.json() as { userId?: string; displayName?: unknown };
        const name = profile.userId === id ? profileName(profile.displayName) : undefined;
        if (name) return name;
      }
    } catch {}
  }
  return lineGroupMemberName(id, group);
}

export async function verifyLineId(idToken: string) {
  const channel = process.env.LINE_LOGIN_CHANNEL_ID;
  if (!channel) throw new PilotError('ยังไม่ได้ตั้งค่า LINE Login', 503);
  const response = await fetch('https://api.line.me/oauth2/v2.1/verify', {
    method: 'POST', body: new URLSearchParams({ id_token: idToken, client_id: channel }),
    signal: AbortSignal.timeout(10_000), cache: 'no-store',
  });
  if (!response.ok) throw new PilotError('ยืนยันบัญชี LINE ไม่สำเร็จ กรุณาเปิดฟอร์มใหม่', 401);
  const data = await response.json() as { sub?: string; aud?: string; name?: unknown };
  if (data.aud !== channel || typeof data.sub !== 'string' || !LINE_USER_ID.test(data.sub)) throw new PilotError('บัญชี LINE ไม่ถูกต้อง', 401);
  const displayName = profileName(data.name);
  return { id: data.sub, ...(displayName ? { displayName } : {}) };
}

async function resolveGroupForDiscovery(groupId: string): Promise<LineGroup> {
  return lineGroupSummary(groupId).catch(() => ({
    id: groupId,
    name: 'กลุ่ม LINE ' + groupId.slice(-6),
  }));
}

export async function lineWebhook(body: string, signature: string | null, groups?: {
  active(): Promise<string | undefined>;
  discover(group: LineGroup): Promise<void>;
}, isApprovedAdmin?: (id: string) => Promise<boolean>) {
  if (!verifyLineSignature(body, signature, process.env.LINE_CHANNEL_SECRET ?? '')) {
    throw new PilotError('ยืนยัน LINE webhook ไม่สำเร็จ', 401);
  }
  let payload: { events?: LineEvent[] };
  try { payload = JSON.parse(body); } catch { throw new PilotError('ข้อมูล webhook อ่านไม่ได้'); }
  for (const event of payload.events ?? []) {
    const source = event.source;
    console.log(`[fibre-webhook] event=${event.type} source=${source?.type ?? 'unknown'}`);

    // Auto-discover any LINE group when the bot is invited (never auto-activates)
    if (event.type === 'join' && source?.type === 'group' && source.groupId && LINE_GROUP_ID.test(source.groupId) && groups) {
      await groups.discover(await resolveGroupForDiscovery(source.groupId));
      continue;
    }

    if (event.type !== 'message' || event.mode === 'standby' || !source?.userId || event.message?.type !== 'text') continue;
    const fromGroup = source.type === 'group';
    if (source.type !== 'user' && !fromGroup) continue;
    const group = source.groupId;
    const activeGroup = fromGroup ? (groups ? await groups.active() : process.env.LINE_TEST_GROUP_ID) : undefined;

    // Discover ANY group sending a message even from non-admin LINE users
    // (BO/ad admins log in via JWT and are not listed in fibre_line_admins).
    // Never auto-activates the group; admin selects it explicitly in Settings.
    if (fromGroup && group && group !== activeGroup && LINE_GROUP_ID.test(group) && groups) {
      await groups.discover(await resolveGroupForDiscovery(group));
    }

    if (!event.replyToken) continue;
    const requestAdmin = !!isApprovedAdmin && !fromGroup && LINE_USER_ID.test(source.userId) &&
      event.message.text?.trim().normalize('NFKC') === 'แอดมิน';
    const intent = fromGroup ? lineIntent(event.message) : event.message.text?.trim() ? commandIntent(event.message.text) : null;
    if (!requestAdmin && !intent) continue;
    const technician = allowedLineActor(source.userId, 'tech');
    const approvedAdmin = fromGroup && !!isApprovedAdmin && LINE_USER_ID.test(source.userId) &&
      await isApprovedAdmin(source.userId);
    const admin = fromGroup && (allowedLineActor(source.userId, 'admin') || approvedAdmin);
    if (fromGroup && intent && source.groupId && process.env.LINE_DISCOVERY === 'true' &&
        !process.env.LINE_TEST_GROUP_ID && admin) console.info('LINE_TEST_GROUP_ID=' + source.groupId);
    if (!requestAdmin && !intent) continue;
    if (fromGroup && (!group || !LINE_GROUP_ID.test(group) || group !== activeGroup || !LINE_USER_ID.test(source.userId))) continue;
    if (!fromGroup && !requestAdmin && !technician) continue;
    const id = process.env.LINE_LIFF_ID ?? '';
    const token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
    const hasMenuTarget = Boolean(directPublicOrigin() || id);
    if (!token || (fromGroup && !hasMenuTarget)) throw new PilotError('ยังไม่ได้ตั้งค่า LINE Messaging API', 503);
    const message = requestAdmin
      ? { type: 'text', text: 'ผู้ดูแลระบบสามารถเข้าสู่ระบบได้ที่ https://bonusais.com/login' }
      : fromGroup && group && hasMenuTarget && intent
      ? technicianMenu(id, intent, issueTechnicianMenu(source.userId, group))
      : { type: 'text', text: TAG_FIRST_MESSAGE };
    const result = await fetch('https://api.line.me/v2/bot/message/reply', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ replyToken: event.replyToken, messages: [message] }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!result.ok) {
      const failure = await result.json().catch(() => null) as { message?: string } | null;
      if (result.status === 400 && failure?.message === 'Invalid reply token') continue;
      throw new PilotError('LINE Reply ไม่สำเร็จ', 502);
    }
  }
}
