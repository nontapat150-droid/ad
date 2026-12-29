import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import { PilotError, TAG_FIRST_MESSAGE } from './domain';
import { allowedLineActor } from './line';
import { LINE_USER_ID } from './line-admins';
import type { Actor } from './pilot';

export const TECH_COOKIE = 'fibre_pilot';
export const MEDIA_COOKIE = 'fibre_media';
const SESSION_TTL = 7 * 24 * 60 * 60; // 7 days
const demoSecret = randomBytes(32).toString('hex');
const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);

export const isDemo = () => (process.env.FIBRE_MODE ?? 'live') === 'demo';

export const demoActor = (role: 'admin' | 'tech'): Actor => ({
  id: 'demo-' + role,
  role,
  ...(role === 'tech' ? { displayName: 'ช่างทดสอบ' } : {}),
});

function parseCookies(header?: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const raw = part.slice(idx + 1).trim();
    if (!key) continue;
    try { out[key] = decodeURIComponent(raw); } catch { out[key] = raw; }
  }
  return out;
}

function localHostHeader(value: string) {
  try { return localHosts.has(new URL('http://' + value).hostname); }
  catch { return false; }
}

export function assertDemoLocal(req: Request) {
  const host = String(req.headers.host ?? '');
  const fwdHost = req.headers['x-forwarded-host'];
  const origHost = req.headers['x-original-host'];
  if (
    !isDemo() ||
    !localHostHeader(host) ||
    (fwdHost !== undefined && !localHostHeader(String(fwdHost))) ||
    (origHost !== undefined && !localHostHeader(String(origHost))) ||
    req.headers['cf-ray'] !== undefined
  ) {
    throw new PilotError('โหมดข้อมูลสมมติเปิดได้จากเครื่องนี้เท่านั้น', 403);
  }
}

function sessionSecret() {
  if (isDemo()) return demoSecret;
  const secret = process.env.SESSION_SECRET || process.env.JWT_SECRET;
  if (!secret || secret.length < 32) {
    throw new PilotError('ยังไม่ได้ตั้งค่าคีย์เซสชัน (SESSION_SECRET อย่างน้อย 32 ตัวอักษร)', 503);
  }
  return secret;
}

function sign(body: string) {
  return createHmac('sha256', sessionSecret()).update(body).digest();
}

function cookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: !isDemo(),
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds * 1_000,
  };
}

export function setTechSession(res: Response, actor: Actor, menuGroup?: string) {
  const payload = {
    ...actor,
    ...(menuGroup ? { menuGroup } : {}),
    expires: Date.now() + SESSION_TTL * 1_000,
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  res.cookie(TECH_COOKIE, data + '.' + sign(data).toString('base64url'), cookieOptions(SESSION_TTL));
}

export function clearTechSession(res: Response) {
  res.clearCookie(TECH_COOKIE, cookieOptions(0));
}

export function setAdminMediaSession(res: Response, actor: Actor) {
  const payload = {
    id: actor.id,
    role: 'admin' as const,
    displayName: actor.displayName,
    purpose: 'media' as const,
    expires: Date.now() + SESSION_TTL * 1_000,
  };
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  res.cookie(MEDIA_COOKIE, data + '.' + sign(data).toString('base64url'), cookieOptions(SESSION_TTL));
}

export function clearAdminMediaSession(res: Response) {
  res.clearCookie(MEDIA_COOKIE, cookieOptions(0));
}

function verifySignedCookie<T extends { expires?: unknown }>(raw: string | undefined): T | null {
  if (!raw || raw.length > 1024) return null;
  const dot = raw.indexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  if (!body || !sig) return null;
  const received = Buffer.from(sig, 'base64url');
  const expected = sign(body);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T;
    if (typeof parsed.expires !== 'number' || parsed.expires < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readTechActor(req: Request, activeMenuGroup?: string | null): Actor | null {
  if (isDemo()) assertDemoLocal(req);
  const cookies = parseCookies(req.headers.cookie);
  const data = verifySignedCookie<Actor & { expires: number; menuGroup?: string }>(cookies[TECH_COOKIE]);
  if (!data || data.role !== 'tech') return null;
  if (!isDemo()) {
    if (!LINE_USER_ID.test(data.id) || !data.menuGroup) return null;
    if (activeMenuGroup !== undefined && data.menuGroup !== activeMenuGroup) return null;
  } else {
    if (data.id !== demoActor('tech').id) return null;
  }
  return {
    id: data.id,
    role: 'tech',
    ...(typeof data.displayName === 'string' ? { displayName: data.displayName } : {}),
  };
}

export function readAdminMediaActor(req: Request): Actor | null {
  const cookies = parseCookies(req.headers.cookie);
  const data = verifySignedCookie<{ id: string; role: 'admin'; displayName?: string; purpose?: string; expires: number }>(cookies[MEDIA_COOKIE]);
  if (!data || data.role !== 'admin' || data.purpose !== 'media' || !data.id) return null;
  return {
    id: data.id,
    role: 'admin',
    ...(typeof data.displayName === 'string' ? { displayName: data.displayName } : {}),
  };
}

export function requireTechActor(req: Request, activeMenuGroup?: string | null): Actor {
  const actor = readTechActor(req, activeMenuGroup);
  if (!actor) throw new PilotError(TAG_FIRST_MESSAGE, 401);
  return actor;
}

export function allowedLineTech(id: string) {
  return allowedLineActor(id, 'tech');
}

export function checkOrigin(req: Request) {
  if (isDemo()) {
    assertDemoLocal(req);
    const origin = req.headers.origin;
    if (origin && (!localHostHeader(origin.replace(/^https?:\/\//u, '')) ||
        new URL(origin).host !== String(req.headers.host ?? ''))) {
      throw new PilotError('คำขอมาจากคนละเว็บไซต์', 403);
    }
    if (req.headers['sec-fetch-site'] === 'cross-site') {
      throw new PilotError('คำขอมาจากคนละเว็บไซต์', 403);
    }
    return;
  }
  const allowed = (process.env.PUBLIC_ORIGIN || process.env.FRONTEND_ORIGIN || '').replace(/\/$/u, '');
  const origin = req.headers.origin;
  const referer = typeof req.headers.referer === 'string' ? req.headers.referer : '';
  const sameOriginReferer = allowed.startsWith('https://') && (referer === allowed || referer.startsWith(allowed + '/'));
  if (!allowed.startsWith('https://') || (origin ? origin !== allowed : !sameOriginReferer)) {
    throw new PilotError('คำขอมาจากคนละเว็บไซต์ กรุณาเปิดเว็บจาก LINE อีกครั้ง', 403);
  }
}

export function mapBoAdminToActor(user: { id: number | string; username?: string; full_name?: string; role?: string; roles?: string[] }): Actor {
  const roles = Array.isArray(user.roles) ? user.roles : [user.role].filter(Boolean);
  return {
    id: 'bo-admin-' + String(user.id),
    role: 'admin',
    displayName: user.full_name || user.username || 'ผู้ดูแลระบบ',
    isOwner: user.role === 'super_admin' || roles.includes('super_admin'),
  };
}
