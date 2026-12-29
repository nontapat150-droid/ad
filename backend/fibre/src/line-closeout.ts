export type PendingCloseout = {
  id: string; group: string; ownerName: string; non: string;
  installDate: string; submittedAt: string;
};

type CloseoutEnvironment = { LINE_TEST_GROUP_ID?: string; LINE_CLOSEOUT_NOTICES?: string };

export function closeoutGroup(environment: CloseoutEnvironment = {
  LINE_TEST_GROUP_ID: process.env.LINE_TEST_GROUP_ID, LINE_CLOSEOUT_NOTICES: process.env.LINE_CLOSEOUT_NOTICES,
}) {
  const group = environment.LINE_TEST_GROUP_ID;
  return environment.LINE_CLOSEOUT_NOTICES === 'true' && group && /^C[a-f0-9]{32}$/iu.test(group) ? group : undefined;
}
const bangkokClock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

function installationDay(value: string) {
  const text = value.trim().replace(/[๐-๙]/gu, digit => String(digit.charCodeAt(0) - 0x0e50));
  const local = text.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2}|\d{4})$/u);
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/u);
  if (!local && !iso) return null;
  const [dayText, monthText, yearText] = iso ? [iso[3], iso[2], iso[1]] : local!.slice(1);
  let year = Number(yearText);
  if (yearText.length === 2) year += 2500;
  if (year >= 2400) year -= 543;
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1921 || year > 2199) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day ? { year, month, day } : null;
}

export function closeoutTiming(installDate: string, submittedAt: string) {
  const installed = installationDay(installDate);
  const submitted = Date.parse(submittedAt);
  if (!installed || !Number.isFinite(submitted)) return 'ตรวจเวลาไม่ได้';
  // Noon in Bangkok is 05:00 UTC for the supported calendar dates.
  const deadline = Date.UTC(installed.year, installed.month - 1, installed.day + 1, 5);
  return submitted < deadline ? 'ตรงเวลา' : 'ล่าช้า';
}

export function lineCloseoutCard(data: { ownerName: string; non: string; installDate: string; submittedAt: string }) {
  const timing = closeoutTiming(data.installDate, data.submittedAt);
  const time = new Date(data.submittedAt);
  const parts = Number.isNaN(time.getTime()) ? null : Object.fromEntries(bangkokClock.formatToParts(time).map(part => [part.type, part.value]));
  const timestamp = parts ? parts.day + '/' + parts.month + '/' + (Number(parts.year) + 543) + ' เวลา ' + parts.hour + ':' + parts.minute + ' น.' : 'ไม่ทราบเวลา';
  return {
    type: 'flex', altText: 'ปิดงานสำเร็จ', contents: {
      type: 'bubble', size: 'kilo', body: {
        type: 'box', layout: 'vertical', spacing: 'xs', paddingAll: '12px', contents: [
          { type: 'text', text: 'ปิดงานสำเร็จ', weight: 'bold', size: 'md', color: '#17603D' },
          { type: 'text', text: 'ผู้ปิดงาน ' + data.ownerName, size: 'sm', wrap: true },
          { type: 'text', text: data.non ? 'เลข NON ' + data.non : 'ยังไม่พบเลข NON', size: 'sm', wrap: true },
          { type: 'text', text: 'สถานะ ' + timing, size: 'sm', weight: 'bold', color: timing === 'ล่าช้า' ? '#9C2C23' : '#273B48', wrap: true },
          { type: 'text', text: 'ปิดงานเมื่อ ' + timestamp, size: 'xs', color: '#445261', wrap: true },
        ],
      },
    },
  };
}

export async function pushLineMessage(recipient: string, token: string, retryKey: string,
  message: object, request: typeof fetch = fetch) {
  const result = await request('https://api.line.me/v2/bot/message/push', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', 'X-Line-Retry-Key': retryKey },
    body: JSON.stringify({ to: recipient, messages: [message] }), signal: AbortSignal.timeout(10_000),
  });
  if (result.status === 429) {
    const error = await result.json().catch(() => null) as { message?: unknown } | null;
    return typeof error?.message === 'string' && /monthly|quota|not enough messages/iu.test(error.message) ? 'unavailable' : 'retry';
  }
  await result.body?.cancel();
  if (result.ok || (result.status === 409 && result.headers.has('x-line-accepted-request-id'))) return 'accepted';
  if (result.status >= 500) return 'retry';
  return 'unavailable';
}
