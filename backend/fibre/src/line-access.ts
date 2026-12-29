import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PilotError } from './domain';
import { LINE_USER_ID } from './line-admins';
import { LINE_GROUP_ID } from './line-groups';

const MENU_TTL_MS = 24 * 60 * 60_000; // 24 hours
const TECH_MENU_V2_PURPOSE = 'line-tech-menu-v2';

type TechMenuV2Payload = {
  p: typeof TECH_MENU_V2_PURPOSE;
  uid: string;
  gid: string;
  exp: number;
  n: string;
};

function defaultSecret(secret?: string) {
  return secret ?? (process.env.SESSION_SECRET || process.env.JWT_SECRET);
}

function signature(purpose: string, id: string, group: string, expiry: string, nonce: string, secret: string) {
  return createHmac('sha256', secret).update(JSON.stringify([purpose, id, group, expiry, nonce])).digest();
}

function signV2(encodedPayload: string, secret: string) {
  return createHmac('sha256', secret).update('v2.' + encodedPayload).digest();
}

function issue(purpose: string, id: string, group: string, secret: string | undefined, now: number) {
  const key = defaultSecret(secret);
  if (!key || key.length < 32) throw new PilotError('ยังไม่ได้ตั้งค่าคีย์เซสชัน', 503);
  const expiry = String(now + MENU_TTL_MS);
  const nonce = randomBytes(16).toString('base64url');
  return expiry + '.' + nonce + '.' + signature(purpose, id, group, expiry, nonce, key).toString('base64url');
}

function check(purpose: string, ticket: string | undefined, id: string, group: string, secret: string | undefined, now: number) {
  const key = defaultSecret(secret);
  if (!ticket || !key || key.length < 32) return false;
  const parsed = /^(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/u.exec(ticket);
  if (!parsed) return false;
  const [, expiry, nonce, mac] = parsed;
  if (Number(expiry) <= now || Number(expiry) > now + MENU_TTL_MS) return false;
  const received = Buffer.from(mac, 'base64url');
  return received.toString('base64url') === mac && timingSafeEqual(received, signature(purpose, id, group, expiry, nonce, key));
}

export function issueTechnicianMenu(id: string, group: string, secret?: string, now = Date.now()) {
  const key = defaultSecret(secret);
  if (!key || key.length < 32) throw new PilotError('ยังไม่ได้ตั้งค่าคีย์เซสชัน', 503);
  const payload: TechMenuV2Payload = {
    p: TECH_MENU_V2_PURPOSE,
    uid: id,
    gid: group,
    exp: now + MENU_TTL_MS,
    n: randomBytes(8).toString('base64url'),
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = signV2(encoded, key).toString('base64url');
  return `v2.${encoded}.${sig}`;
}

export function verifyTechnicianTicket(
  ticket: string | undefined,
  activeGroup?: string,
  secret?: string,
  now = Date.now(),
): { userId: string; groupId: string } | null {
  const key = defaultSecret(secret);
  if (!ticket || !key || key.length < 32) return null;
  const parsed = /^v2\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/u.exec(ticket);
  if (!parsed) return null;
  const [, encoded, mac] = parsed;
  const received = Buffer.from(mac, 'base64url');
  const expected = signV2(encoded, key);
  if (received.length !== expected.length || received.toString('base64url') !== mac || !timingSafeEqual(received, expected)) {
    return null;
  }
  let payload: Partial<TechMenuV2Payload>;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<TechMenuV2Payload>;
  } catch {
    return null;
  }
  if (
    payload.p !== TECH_MENU_V2_PURPOSE ||
    typeof payload.uid !== 'string' || !LINE_USER_ID.test(payload.uid) ||
    typeof payload.gid !== 'string' || !LINE_GROUP_ID.test(payload.gid) ||
    typeof payload.exp !== 'number' || !Number.isFinite(payload.exp) ||
    payload.exp <= now || payload.exp > now + MENU_TTL_MS ||
    typeof payload.n !== 'string' || payload.n.length < 8
  ) {
    return null;
  }
  if (activeGroup !== undefined && payload.gid !== activeGroup) return null;
  return { userId: payload.uid, groupId: payload.gid };
}

export function checkTechnicianMenu(
  ticket: string | undefined,
  id: string,
  group = process.env.LINE_TEST_GROUP_ID,
  secret?: string,
  now = Date.now(),
) {
  if (!group) return false;
  const verified = verifyTechnicianTicket(ticket, group, secret, now);
  if (verified) return verified.userId === id && verified.groupId === group;
  return check('line-tech-menu-v1', ticket, id, group, secret, now);
}

export function issueAdminRequest(id: string, secret?: string, now = Date.now()) {
  return issue('line-admin-request-v1', id, '', secret, now);
}

export function checkAdminRequest(ticket: string | undefined, id: string, secret?: string, now = Date.now()) {
  return check('line-admin-request-v1', ticket, id, '', secret, now);
}
