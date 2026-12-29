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
];

export function normalizeNonCode(value) {
  const code = value?.normalize('NFKC').toUpperCase().replace(/[\s._-]/gu, '') ?? '';
  return /^[A-Z0-9]{1,60}$/u.test(code) ? code : '';
}

export const HEADERS = [
  'ลำดับ', 'Appointment Date', 'Order.No', 'Access Number', 'Customer Name', 'Lat.', 'Long.',
  'Product Name', 'อำเภอ', 'ตำบล', 'Address', 'Customer Contact Phone', 'Internet Profile', 'ราคา',
  'PB', 'พื้นที่', 'ค่าแรกเข้า', 'งานภายใน', 'ppbord', 'สายRoll', 'ค่าL2', 'สายเดิม',
  'ปิดโน๊ตงานเกินกำหนดเวลา', 'ทีมช่าง', 'รูปเช็คอิน', 'เขียนNonบนอุปกรณ์', 'ชื่อ-รหัส WIFI',
  'ขาย', 'ค่าL3', 'L3', 'Patchcardภายใน', 'Patchcardภายนอก', 'Mesh wifi', 'IP Camera T3-C3',
  'S/N Playbox', 'ONU', 'Wifi Router', 'ATA / T3 Camera', 'ซิมการ์ด', 'เบอร์โทรศัพท์',
  'งานส่วนกลาง', '3BB Existing', 'จ่ายบิลฟรี 1 บิล', 'หมายเหตุ', 'อุปกรณ์ส่งคืน',
];

export function columnName(index) {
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
];
export const EVIDENCE_CATEGORIES = EVIDENCE_TYPES;

export const EVIDENCE_LIMIT = 30;
export const IMAGE_BYTES = 350_000;
export const IMPORT_BYTES = 12_000_000;

export const MATCH_LABELS = {
  missing: 'ไม่พบเลขงานในไฟล์ Excel',
  mismatch: 'Order.No หรือเลข NON ไม่ตรงกับไฟล์ Excel',
  duplicate: 'มีเลขงานซ้ำใน Excel',
  occupied: 'แถวนี้มีงานส่งมาแล้ว',
};

export const STATE_LABELS = {
  draft: 'ยังไม่ส่ง',
  pending_match: 'ไม่พบงานในระบบ',
  submitted: 'รอตรวจ',
  reviewed: 'ตรวจแล้ว',
};

export const REJECT_REASONS = [
  'รูปมิเตอร์ L2 / L3 ไม่ชัด',
  'ขาดรูปสติกเกอร์ NON บนอุปกรณ์',
  'ขาดรูปเช็กอินหน้างาน',
  'เลข S/N อุปกรณ์อ่านไม่ชัด',
  'ขาดรูปอนุมัติระยะสาย',
];
