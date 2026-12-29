const THAI_MONTHS = [
  ['ม.ค.', 'มกราคม'], ['ก.พ.', 'กุมภาพันธ์'], ['มี.ค.', 'มีนาคม'], ['เม.ย.', 'เมษายน'],
  ['พ.ค.', 'พฤษภาคม'], ['มิ.ย.', 'มิถุนายน'], ['ก.ค.', 'กรกฎาคม'], ['ส.ค.', 'สิงหาคม'],
  ['ก.ย.', 'กันยายน'], ['ต.ค.', 'ตุลาคม'], ['พ.ย.', 'พฤศจิกายน'], ['ธ.ค.', 'ธันวาคม'],
] as const;

const bangkok = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Bangkok', year: 'numeric', month: '2-digit' });

export function bangkokPeriod(date = new Date()) {
  const parts = bangkok.formatToParts(date);
  return parts.find(part => part.type === 'year')!.value + '-' + parts.find(part => part.type === 'month')!.value;
}

export function isPeriod(period: string) {
  return /^(?:19|20|21|22)\d{2}-(?:0[1-9]|1[0-2])$/u.test(period);
}

export const periodYear = (period: string) => Number(period.slice(0, 4));
export const periodMonth = (period: string) => Number(period.slice(5, 7));
export const monthLabel = (period: string) => THAI_MONTHS[periodMonth(period) - 1][0];
export const fullMonthLabel = (period: string) => THAI_MONTHS[periodMonth(period) - 1][1];
export const buddhistYear = (year: number) => year + 543;

export function monthlyTitle(period: string) {
  return 'Follow ติดตั้ง ' + monthLabel(period) + String(buddhistYear(periodYear(period))).slice(-2);
}

export function yearlyTitle(year: number) {
  return 'Follow ติดตั้ง ' + buddhistYear(year);
}

function fromParts(month: number, year: string) {
  const value = Number(year);
  const gregorian = year.length === 2 ? value + 1957 : value >= 2400 ? value - 543 : value;
  const period = String(gregorian) + '-' + String(month).padStart(2, '0');
  return isPeriod(period) ? period : null;
}

const latinDigits = (value: string) => value.replace(/[๐-๙]/gu, number => String(number.charCodeAt(0) - 0x0e50));
const compact = (value: string) => latinDigits(value.normalize('NFKC')).replace(/[\s._-]+/gu, '');
const thaiPatterns = THAI_MONTHS.map(labels => new RegExp('(?:' + labels.map(compact).join('|') +
  ')(?:พศ)?(\\d{4}|\\d{2})(?!\\d)', 'u'));

export function periodFromLabel(value: string): string | null {
  const label = compact(value);
  for (const [index, pattern] of thaiPatterns.entries()) {
    const match = pattern.exec(label);
    if (match) return fromParts(index + 1, match[1]);
  }
  const iso = latinDigits(value).match(/(?:^|[^0-9])(\d{4})[-_/](0?[1-9]|1[0-2])(?!\d)/u);
  return iso ? fromParts(Number(iso[2]), iso[1]) : null;
}

export function periodFromAppointments(values: unknown[]) {
  const counts = new Map<string, number>();
  for (const value of values) {
    let period: string | null = null;
    if (typeof value === 'number' && value > 20_000 && value < 2958466) {
      const date = new Date(Math.round((value - 25569) * 86_400_000));
      period = fromParts(date.getUTCMonth() + 1, String(date.getUTCFullYear()));
    } else if (typeof value === 'string' && value.trim()) {
      const date = latinDigits(value).trim();
      const iso = date.match(/^(\d{4})-(\d{2})-\d{2}(?:T|\s|$)/u);
      const local = date.match(/^\d{1,2}[/-](\d{1,2})[/-](\d{4}|\d{2})(?:\s|$)/u);
      period = iso ? fromParts(Number(iso[2]), iso[1]) : local ? fromParts(Number(local[1]), local[2]) : periodFromLabel(date);
    }
    if (period) counts.set(period, (counts.get(period) ?? 0) + 1);
  }
  let best: string | null = null;
  let bestCount = 0;
  for (const [period, count] of counts) {
    if (count > bestCount || (count === bestCount && best && period > best)) {
      best = period;
      bestCount = count;
    }
  }
  return best;
}
