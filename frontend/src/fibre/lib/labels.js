import { HEADERS, columnName } from './domain';

export const noteLabel = {
  installDate: 'วันที่ติดตั้ง',
  accessNumber: 'เลข NON',
  orderNo: 'เลขออเดอร์',
  ttNo: 'TT No.',
  orderType: 'ประเภทงาน',
  customerName: 'ชื่อลูกค้า',
  package: 'แพ็กเกจ',
  soa: 'อุปกรณ์ที่ใช้ปิดงาน',
  playbox: 'เลขเครื่อง Playbox',
  onu: 'เลข ONU',
  non: 'เลข NON',
  mesh: 'เลขเครื่อง Mesh',
  rentalMesh: 'เลขเครื่อง Mesh เช่า',
  sim: 'เลขซิม',
  camera: 'เลขกล้อง',
  splitter: 'Splitter',
  port: 'ช่องที่ใช้',
  l3: 'ชื่อ L3',
  cable: 'สายที่ใช้จริง',
  ref3bb: 'เลขอ้างอิง 3BB',
  connector: 'ข้อต่อ SC สีฟ้า',
  initialFee: 'ค่าแรกเข้า',
  remark: 'หมายเหตุ',
};

const columnLabels = {
  B: 'เวลานัด',
  C: 'เลขออเดอร์',
  D: 'เลข NON',
  E: 'ชื่อลูกค้า',
  F: 'ละติจูด',
  G: 'ลองจิจูด',
  H: 'ประเภทบริการ',
  K: 'ที่อยู่',
  L: 'เบอร์ติดต่อลูกค้า',
  M: 'แพ็กเกจหลัก',
  O: 'Playbox',
  S: 'ป้ายโฆษณา',
  T: 'ระยะสาย (เมตร)',
  U: 'สัญญาณ L2 (dBm)',
  W: 'ปิดงานล่าช้า',
  Y: 'รูปเช็กอิน',
  Z: 'เลข NON บนอุปกรณ์',
  AA: 'รูปชื่อ-รหัส Wi‑Fi',
  AB: 'ขาย',
  AC: 'สัญญาณ L3 (dBm)',
  AD: 'ชื่อ L3',
  AE: 'สาย Patch Cord ในบ้าน',
  AF: 'สาย Patch Cord นอกบ้าน',
  AG: 'Mesh Wi‑Fi',
  AH: 'IP Camera T3-C3',
  AI: 'S/N Playbox',
  AJ: 'ONU',
  AK: 'Wi‑Fi Router',
  AL: 'ATA / T3 Camera',
  AM: 'ซิมการ์ด',
  AN: 'เบอร์โทรศัพท์',
  AP: 'ใช้สาย 3BB เดิม',
  AQ: 'ฟรีบิล 1 รอบ',
};

export function columnLabel(column, original) {
  return columnLabels[column] ?? original;
}

export function resolveDisplayEntries(cells, headers) {
  const values = [...(cells || [])];
  const lat = Number(values[5]);
  const lng = Number(values[6]);
  if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= 97 && lat <= 106 && lng >= 5 && lng <= 21) {
    values[5] = cells[6];
    values[6] = cells[5];
  }
  const h8 = (headers?.[8] ?? '').normalize('NFKC').replace(/\s+/gu, '');
  const h9 = (headers?.[9] ?? '').normalize('NFKC').replace(/\s+/gu, '');
  const address = String(values[10] ?? '');
  const v8 = String(values[8] ?? '').trim();
  const v9 = String(values[9] ?? '').trim();
  const swappedDistrict =
    (h8 === 'ตำบล'.normalize('NFKC') && h9 === 'อำเภอ'.normalize('NFKC')) ||
    (!h8 && !h9 && v8 && v9 && address.includes(v8) && address.includes(v9) && address.indexOf(v8) < address.indexOf(v9));
  return values.flatMap((value, index) => {
    if (index === 0 || value === null || value === '') return [];
    let label = columnLabel(columnName(index + 1), headers?.[index] || HEADERS[index]);
    if (swappedDistrict && index === 8) label = 'ตำบล';
    if (swappedDistrict && index === 9) label = 'อำเภอ';
    return [{ index, label, value }];
  });
}
