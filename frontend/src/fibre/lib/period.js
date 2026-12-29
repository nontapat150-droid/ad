const THAI_MONTHS = [
  ['ม.ค.', 'มกราคม'], ['ก.พ.', 'กุมภาพันธ์'], ['มี.ค.', 'มีนาคม'], ['เม.ย.', 'เมษายน'],
  ['พ.ค.', 'พฤษภาคม'], ['มิ.ย.', 'มิถุนายน'], ['ก.ค.', 'กรกฎาคม'], ['ส.ค.', 'สิงหาคม'],
  ['ก.ย.', 'กันยายน'], ['ต.ค.', 'ตุลาคม'], ['พ.ย.', 'พฤศจิกายน'], ['ธ.ค.', 'ธันวาคม'],
];

const bangkokMonthFormat = new Intl.DateTimeFormat('en', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
});

const bangkokDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Bangkok',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

export function bangkokPeriod(date = new Date()) {
  const parts = bangkokMonthFormat.formatToParts(date);
  return `${parts.find((p) => p.type === 'year').value}-${parts.find((p) => p.type === 'month').value}`;
}

export function bangkokToday(offsetDays = 0) {
  return bangkokDayFormat.format(new Date(Date.now() + offsetDays * 86_400_000));
}

export function bangkokYmd(value) {
  if (typeof value === 'number' && value > 20_000 && value < 2958466) {
    const wall = new Date(Math.round((value - 25569) * 86_400_000));
    const shifted = new Date(Date.UTC(
      wall.getUTCFullYear(),
      wall.getUTCMonth(),
      wall.getUTCDate(),
      wall.getUTCHours() - 7,
      wall.getUTCMinutes(),
      wall.getUTCSeconds(),
    ));
    return bangkokDayFormat.format(shifted);
  }
  if (typeof value === 'string') {
    const raw = value.trim();
    const isoPrefix = raw.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/u);
    if (isoPrefix) {
      if (raw.includes('T')) {
        const parsed = new Date(raw);
        if (!Number.isNaN(parsed.getTime())) return bangkokDayFormat.format(parsed);
      }
      return `${isoPrefix[1]}-${isoPrefix[2]}-${isoPrefix[3]}`;
    }
    const dmy = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2}|\d{4})(?:\s|\||$)/u);
    if (dmy) {
      let year = Number(dmy[3]);
      if (dmy[3].length === 2) year += 2500;
      if (year >= 2400) year -= 543;
      const month = Number(dmy[2]);
      const day = Number(dmy[1]);
      if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
        return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      }
    }
  }
  return '';
}

export const periodYear = (period) => Number(period.slice(0, 4));
export const periodMonth = (period) => Number(period.slice(5, 7));
export const monthLabel = (period) => THAI_MONTHS[periodMonth(period) - 1][0];
export const fullMonthLabel = (period) => THAI_MONTHS[periodMonth(period) - 1][1];
export const buddhistYear = (year) => year + 543;

export function monthlyTitle(period) {
  return `Follow ติดตั้ง ${monthLabel(period)}${String(buddhistYear(periodYear(period))).slice(-2)}`;
}

export function yearlyTitle(year) {
  return `Follow ติดตั้ง ${buddhistYear(year)}`;
}
