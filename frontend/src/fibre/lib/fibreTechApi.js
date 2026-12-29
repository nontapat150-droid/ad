import { useState, useCallback } from 'react';

/**
 * Dedicated API client for Fibre Tech LIFF routes (/api/fibre/*).
 * Deliberately uses native fetch with credentials: 'include' and NEVER imports
 * BO/ad's axios.js, so a 401 on /liff never wipes admin tokens or redirects to /login.
 */
export const FIBRE_API_BASE = '/api/fibre';

export class RequestFailure extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

export async function techApi(path, init = {}) {
  const url = path.startsWith('/api/') ? path : `${FIBRE_API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  let response;
  try {
    response = await fetch(url, {
      credentials: 'include',
      cache: 'no-store',
      ...init,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    if ((error instanceof DOMException || error instanceof Error) && error.name === 'TimeoutError') {
      throw new Error('การเชื่อมต่อช้าเกินไป กรุณาลองใหม่อีกครั้ง', { cause: error });
    }
    throw new Error('สัญญาณเน็ตขาดช่วง กรุณาตรวจสอบอินเทอร์เน็ตแล้วลองใหม่', { cause: error });
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new RequestFailure(data?.error ?? `เชื่อมต่อระบบไม่สำเร็จ (${response.status})`, response.status);
  }
  return data;
}

export function techPost(path, data = {}) {
  return techApi(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

export function useFibreMessage() {
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  const inform = useCallback((message) => {
    setError('');
    setNotice(message);
  }, []);

  const fail = useCallback((problem) => {
    setNotice('');
    setError(
      problem?.response?.data?.error
      || (problem instanceof Error ? problem.message : 'ดำเนินการไม่สำเร็จ')
    );
  }, []);

  const clear = useCallback(() => {
    setError('');
    setNotice('');
  }, []);

  return { notice, error, inform, fail, clear };
}

export async function lineToken(liffId, startLogin = true) {
  if (!liffId) throw new Error('ยังไม่ได้ตั้งค่า LIFF ID');
  const { default: liff } = await import('@line/liff');
  await liff.init({ liffId });
  if (!liff.isLoggedIn()) {
    if (!startLogin) throw new Error('เข้าสู่ระบบด้วย LINE ไม่สำเร็จ กรุณาลองใหม่');
    if (liff.isInClient()) throw new Error('ยืนยัน LINE ไม่สำเร็จ กรุณาเปิดจากปุ่มในกลุ่มอีกครั้ง');
    const redirect = new URL(window.location.pathname, window.location.origin);
    const params = new URLSearchParams(window.location.search);
    const view = params.get('view');
    const ticket = params.get('ticket');
    if (view === 'jobs' || view === 'help' || view === 'menu') redirect.searchParams.set('view', view);
    if (ticket && ticket.length <= 128) redirect.searchParams.set('ticket', ticket);
    liff.login({ redirectUri: redirect.toString() });
    return null;
  }
  const token = liff.getIDToken();
  if (!token) throw new Error('LINE ยังไม่ได้อนุญาตสิทธิ์ openid');
  return token;
}

export function fibreMediaUrl(jobId, evidenceId, retry = 0) {
  const base = `${FIBRE_API_BASE}/media/${encodeURIComponent(jobId)}/${encodeURIComponent(evidenceId)}`;
  return retry ? `${base}?r=${retry}` : base;
}

export function formatDate(value) {
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/u.test(value)) {
    return new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(new Date(value));
  }
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

export function formatAppointment(value) {
  let date = null;
  if (typeof value === 'number' && value > 20_000 && value < 2958466) {
    const wall = new Date(Math.round((value - 25569) * 86_400_000));
    date = new Date(Date.UTC(
      wall.getUTCFullYear(),
      wall.getUTCMonth(),
      wall.getUTCDate(),
      wall.getUTCHours() - 7,
      wall.getUTCMinutes(),
      wall.getUTCSeconds(),
    ));
  } else if (typeof value === 'string' && /^\d{4}-\d\d-\d\dT/u.test(value)) {
    date = new Date(value);
  }
  if (date && !Number.isNaN(date.getTime())) {
    const day = new Intl.DateTimeFormat('th-TH', { dateStyle: 'medium', timeZone: 'Asia/Bangkok' }).format(date);
    const time = new Intl.DateTimeFormat('th-TH', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Bangkok' }).format(date);
    return time === '00:00' ? day : `${day} ${time}`;
  }
  return value === null || value === undefined || value === '' ? '—' : String(value);
}
