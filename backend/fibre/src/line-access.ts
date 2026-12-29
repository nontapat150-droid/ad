import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PilotError } from './domain';

const MENU_TTL_MS = 15 * 60_000;

function signature(purpose: string, id: string, group: string, expiry: string, nonce: string, secret: string) {
  return createHmac('sha256', secret).update(JSON.stringify([purpose, id, group, expiry, nonce])).digest();
}

function issue(purpose: string, id: string, group: string, secret: string | undefined, now: number) {
  if (!secret || secret.length < 32) throw new PilotError('ยังไม่ได้ตั้งค่าคีย์เซสชัน', 503);
  const expiry = String(now + MENU_TTL_MS);
  const nonce = randomBytes(16).toString('base64url');
  return expiry + '.' + nonce + '.' + signature(purpose, id, group, expiry, nonce, secret).toString('base64url');
}

function check(purpose: string, ticket: string | undefined, id: string, group: string, secret: string | undefined, now: number) {
  if (!ticket || !secret || secret.length < 32) return false;
  const parsed = /^(\d{13})\.([A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{43})$/u.exec(ticket);
  if (!parsed) return false;
  const [, expiry, nonce, mac] = parsed;
  if (Number(expiry) <= now || Number(expiry) > now + MENU_TTL_MS) return false;
  const received = Buffer.from(mac, 'base64url');
  return received.toString('base64url') === mac && timingSafeEqual(received, signature(purpose, id, group, expiry, nonce, secret));
}

export function issueTechnicianMenu(id: string, group: string, secret = process.env.SESSION_SECRET, now = Date.now()) {
  return issue('line-tech-menu-v1', id, group, secret, now);
}

export function checkTechnicianMenu(ticket: string | undefined, id: string, group = process.env.LINE_TEST_GROUP_ID,
  secret = process.env.SESSION_SECRET, now = Date.now()) {
  return !!group && check('line-tech-menu-v1', ticket, id, group, secret, now);
}

export function issueAdminRequest(id: string, secret = process.env.SESSION_SECRET, now = Date.now()) {
  return issue('line-admin-request-v1', id, '', secret, now);
}

export function checkAdminRequest(ticket: string | undefined, id: string, secret = process.env.SESSION_SECRET, now = Date.now()) {
  return check('line-admin-request-v1', ticket, id, '', secret, now);
}
