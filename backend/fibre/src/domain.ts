import type { JobStatus } from './job-state';

export const TAG_FIRST_MESSAGE = 'กรุณาแท็กบอทด้วยบัญชี LINE ของคุณในกลุ่ม แล้วกดปุ่มจากการ์ดที่บอทตอบคุณ';

export const NOTE_FIELDS = [
  ['installDate', 'วันที่ติดตั้ง'], ['accessNumber', 'ปิดเคสงาน'],
  ['orderNo', 'Order No'], ['ttNo', 'TT No'], ['orderType', 'Order type'], ['customerName', 'ชื่อ-สกุล'],
  ['package', 'แพ็กเกจหลัก'], ['soa', 'อุปกรณร์ปิดSOA'], ['playbox', 'Sn Playbox'],
  ['onu', 'Sn ONU'], ['non', 'เลข NON'], ['mesh', 'Sn Mesh'], ['rentalMesh', 'Sn Mesh เช่า'],
  ['sim', 'Sn Sim'], ['camera', 'Sn IP Camera'], ['splitter', 'Splitter'],
  ['port', 'ใช้ Port'], ['l3', 'ใช้ #L3 (ชื่อ)'], ['cable', 'ระยะสายจริง'],
  ['ref3bb', 'Ref ID 3bb'], ['connector', 'ตัวต่อscสีฟ้า'], ['initialFee', 'ค่าแรกเข้า'],
  ['remark', 'หมายเหตุ'],
] as const;

export type NoteField = (typeof NOTE_FIELDS)[number][0];
export type NoteValues = Record<NoteField, string>;
const normalizeLabel = (label: string) => label.normalize('NFKC').replace(/[\s.]+/gu, '').toLowerCase();
const fieldNames = new Map<string, NoteField>(NOTE_FIELDS.map(([key, label]) => [normalizeLabel(label), key]));
fieldNames.set(normalizeLabel('อุปกรณ์ปิดSOA'), 'soa');
fieldNames.set(normalizeLabel('ปิดเคส'), 'accessNumber');
fieldNames.set(normalizeLabel('Access Number'), 'accessNumber');
fieldNames.set(normalizeLabel('NON'), 'non');
fieldNames.set(normalizeLabel('NON บนอุปกรณ์'), 'non');

export function normalizeNonCode(value?: string | null) {
  const code = value?.normalize('NFKC').toUpperCase().replace(/[\s._-]/gu, '') ?? '';
  return /^[A-Z0-9]{1,60}$/u.test(code) ? code : '';
}

/**
 * Fix UTF-8 filenames mis-decoded as Latin-1 by multer/busboy
 * (e.g. "Follow à¸•à¸´à¸”à¸•à¸±à¹‰à¸‡ à¸˜.à¸„.69.xlsx" -> "Follow ติดตั้ง ธ.ค.69.xlsx").
 */
export function repairMojibakeFilename(value?: string | null): string {
  const raw = typeof value === 'string' ? value : '';
  if (!raw || !/[\u0080-\u00ff]/u.test(raw)) return raw;
  // Already contains valid Thai characters — leave untouched
  if (/[\u0E00-\u0E7F]/u.test(raw)) return raw;
  const decoded = Buffer.from(raw, 'latin1').toString('utf8');
  if (decoded.includes('\uFFFD')) return raw;
  return /[\u0E00-\u0E7F]/u.test(decoded) ? decoded : raw;
}

export function parseNote(text: string): NoteValues {
  const values = Object.fromEntries(NOTE_FIELDS.map(([key]) => [key, ''])) as NoteValues;
  let inRemark = false;
  for (const rawLine of text.replace(/^\uFEFF/u, '').split(/\r?\n/u)) {
    const line = rawLine.trim();
    const separator = line.search(/[:：]/u);
    const key = separator < 0 ? undefined : fieldNames.get(normalizeLabel(line.slice(0, separator)));
    if (key) {
      values[key] = line.slice(separator + 1).replace(/^\s*[:：]\s*/u, '').trim();
      inRemark = key === 'remark';
    } else if (inRemark && line) {
      values.remark = [values.remark, line].filter(Boolean).join('\n');
    }
  }
  return values;
}

export const HEADERS = [
  'ลำดับ', 'Appointment Date', 'Order.No', 'Access Number', 'Customer Name', 'Lat.', 'Long.',
  'Product Name', 'อำเภอ', 'ตำบล', 'Address', 'Customer Contact Phone', 'Internet Profile', 'ราคา',
  'PB', 'พื้นที่', 'ค่าแรกเข้า', 'งานภายใน', 'ppbord', 'สายRoll', 'ค่าL2', 'สายเดิม',
  'ปิดโน๊ตงานเกินกำหนดเวลา', 'ทีมช่าง', 'รูปเช็คอิน', 'เขียนNonบนอุปกรณ์', 'ชื่อ-รหัส WIFI',
  'ขาย', 'ค่าL3', 'L3', 'Patchcardภายใน', 'Patchcardภายนอก', 'Mesh wifi', 'IP Camera T3-C3',
  'S/N Playbox', 'ONU', 'Wifi Router', 'ATA / T3 Camera', 'ซิมการ์ด', 'เบอร์โทรศัพท์',
  'งานส่วนกลาง', '3BB Existing', 'จ่ายบิลฟรี 1 บิล', 'หมายเหตุ', 'อุปกรณ์ส่งคืน',
] as const;

export function columnName(index: number): string {
  const remainder = (index - 1) % 26;
  return (index > 26 ? columnName(Math.floor((index - 1) / 26)) : '') + String.fromCharCode(65 + remainder);
}

const binary = new Set(['O', 'R', 'S', 'W', 'Y', 'Z', 'AA', 'AE', 'AF', 'AN', 'AO', 'AP', 'AQ']);
const number = new Set(['Q', 'T', 'U', 'AC']);
const actual = new Set(['AD', 'AG', 'AH', 'AI', 'AJ', 'AK', 'AL', 'AM', 'AS']);
export const REVIEW_FIELDS = HEADERS.flatMap((label, index) => {
  const column = columnName(index + 1);
  const type = binary.has(column) ? 'binary' : number.has(column) ? 'number' : actual.has(column) ? 'text' : null;
  return type === null ? [] : [{ label, column, type }];
});

export const EVIDENCE_TYPES = [
  ['checkin', 'รูปเช็กอิน'], ['non', 'NON บนอุปกรณ์'], ['l2', 'ค่าสัญญาณ L2'],
  ['cable', 'อนุมัติใช้สาย'], ['wifi', 'หลักฐานตั้งค่า Wi-Fi'], ['l3', 'ค่าสัญญาณ L3'],
  ['other', 'รูปทั่วไป'], ['auto', 'รูปที่แนบ'],
] as const;
export type EvidenceType = (typeof EVIDENCE_TYPES)[number][0];
export const EVIDENCE_LIMIT = 30;
export const IMAGE_BYTES = 350_000;
export const IMPORT_BYTES = 12_000_000;

export type ReviewValues = Record<string, string | number | null>;
export type DisplayCell = string | number | boolean | null;
export type ImportRow = { row: number; orderNo: string; accessNumber: string; cells: DisplayCell[]; formulaColumns?: string[] };
export type Batch = {
  id: string; name: string; sheet: string; sourceId: string; createdAt: string; rowCount: number;
  ready: boolean; active: boolean; period?: string; headers?: string[];
};
export type BatchRow = ImportRow & { id: string; batchId: string; updatedColumns?: Record<string, string | null> };
export type Evidence = {
  id: string; fileId: string; filename: string; category: EvidenceType;
  mime: string; checksum: string; state: 'reserved' | 'ready' | 'skipped';
};
export type JobEventLog = {
  at: string;
  stage: 'UPLOAD' | 'ZCOM_GET' | 'AI_CHUNK' | 'AI_SUMMARY' | 'SUBMIT' | 'ADMIN_RERUN' | 'ADMIN_REJECT';
  level: 'info' | 'warn' | 'error';
  code?: string;
  message: string;
  meta?: { slot?: number; model?: string; durationMs?: number; attempt?: number; count?: number };
};
export type Job = {
  id: string; owner: string; batchId: string | null; rowId: string | null; folderId: string | null;
  ownerName?: string;
  rawNote: string; fields: NoteValues; evidence: Evidence[]; createdAt: string; updatedAt: string;
  state: 'draft' | 'pending_match' | 'submitted' | 'reviewed'; reason: MatchReason | null;
  status?: JobStatus;
  statusReason?: string | null;
  submittedAt: string | null;
  photoUploadIncomplete?: boolean;
  photoOnly?: true;
  manualValues?: ReviewValues;
  logs?: JobEventLog[];
  isOwner?: boolean;
};
export type Review = { id: string; jobId: string; reviewer: string; updatedAt: string; values: ReviewValues };
export type MatchReason = 'missing' | 'mismatch' | 'duplicate' | 'occupied';
export type Match = { row: number | null; reason: Exclude<MatchReason, 'occupied'> | null; candidates: number[] };

export const MATCH_LABELS: Record<MatchReason, string> = {
  missing: 'ไม่พบเลขงานในไฟล์ Excel', mismatch: 'Order.No หรือเลข NON ไม่ตรงกับไฟล์ Excel',
  duplicate: 'มีเลขงานซ้ำใน Excel', occupied: 'แถวนี้มีงานส่งมาแล้ว',
};
export const STATE_LABELS: Record<Job['state'], string> = {
  draft: 'ยังไม่ส่ง', pending_match: 'ไม่พบงานในระบบ', submitted: 'รอตรวจ', reviewed: 'ตรวจแล้ว',
};

export function resolveMatch(rows: ImportRow[], orderNo: string, accessNumber: string): Match {
  const orders = rows.filter(row => row.orderNo === orderNo);
  const access = rows.filter(row => row.accessNumber === accessNumber);
  const candidates = orders.filter(row => row.accessNumber === accessNumber).map(row => row.row);
  if (orders.length > 1 || access.length > 1) return { row: null, reason: 'duplicate', candidates };
  if (candidates.length === 1) return { row: candidates[0], reason: null, candidates };
  return { row: null, reason: orders.length || access.length ? 'mismatch' : 'missing', candidates };
}

export class PilotError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function validateReview(input: Record<string, unknown>): ReviewValues {
  const result: ReviewValues = {};
  for (const [column, value] of Object.entries(input)) {
    const field = REVIEW_FIELDS.find(item => item.column === column);
    if (!field) throw new PilotError('คอลัมน์นี้รับข้อมูลจากไฟล์ต้นทาง');
    if (value === '' || value === null) {
      result[column] = null;
    } else if (field.type === 'binary' && (value === 0 || value === 1 || value === '0' || value === '1')) {
      result[column] = Number(value);
    } else if (field.type === 'number' && /^-?\d+(?:\.\d+)?$/u.test(String(value)) && Number.isFinite(Number(value))) {
      result[column] = Number(value);
    } else if (field.type === 'text' && typeof value === 'string' && value.length <= 500) {
      result[column] = value.trim() || null;
    } else {
      throw new PilotError('ค่าที่กรอกไม่ถูกต้องในช่อง ' + field.label);
    }
  }
  return result;
}
