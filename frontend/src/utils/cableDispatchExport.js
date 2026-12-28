import ExcelJS from 'exceljs';

// Exact A4:X4 headers from รายการเบิกสาย 2569.xlsx (Row 4:4)
export const CABLE_DISPATCH_HEADERS = [
  'วันที่',
  'สายม้วน 1000 m',
  'Patch cord ภายใน3M',
  'Patch cord ภายนอก4M',
  'Patch cord หัวสีฟ้า',
  'ตัวต่อSC สีฟ้า',
  'SC/APC',
  'ชุดSplice สาย',
  'ฝาครอบภายใน',
  'ฝาครอบภายนอก',
  'กล่องเก็บสาย',
  'Drop wire สีดำ',
  'Hook-blot 10"',
  'Hook-blot 12"',
  'SPAN CLAMP',
  'แผ่น Plate',
  'ลวดตะกั่ว',
  'เทอณมินอสบล็อก',
  'Sleeve',
  'เคเบิ้ลไทร์',
  'กิ๊บดำ',
  'สายแลน',
  'ปลั๊กไฟ',
  'Patch cord หัวสีเขียว-ฟ้า',
];

const THAI_MONTHS = [
  'มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน',
  'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม',
];

function normalizeHeaderKey(value) {
  return String(value ?? '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '')
    .replace(/[-_]/g, '')
    .replace(/bolt/g, 'blot')
    .replace(/เทอร์มินอล/g, 'เทอณมินอส')
    .replace(/เทอร์มินอส/g, 'เทอณมินอส')
    .replace(/เคเบิล/g, 'เคเบิ้ล')
    .replace(/ปลั้ก/g, 'ปลั๊ก')
    .replace(/["'“”″]/g, '"');
}

const EXACT_INDEX_MAP = new Map();
const NORM_INDEX_MAP = new Map();
CABLE_DISPATCH_HEADERS.slice(1).forEach((header, idx) => {
  const colIndex = idx + 1; // 1..23 (columns B..X)
  EXACT_INDEX_MAP.set(header.trim().toLowerCase(), colIndex);
  NORM_INDEX_MAP.set(normalizeHeaderKey(header), colIndex);
});

/**
 * Matches a DB dispatch row to one of the 23 equipment columns (indices 1..23 = B..X).
 * Returns -1 when no exact or normalized match exists.
 */
export function matchCableDispatchColumn(row) {
  const product = String(row?.product_name ?? '').trim();
  const model = String(row?.model_name ?? '').trim();
  const candidates = [
    product,
    model ? `${product} ${model}`.trim() : '',
    model,
  ].filter(Boolean);

  for (const candidate of candidates) {
    const exact = EXACT_INDEX_MAP.get(candidate.toLowerCase());
    if (exact !== undefined) return exact;
  }
  for (const candidate of candidates) {
    const norm = NORM_INDEX_MAP.get(normalizeHeaderKey(candidate));
    if (norm !== undefined) return norm;
  }
  return -1;
}

function sanitizeSheetName(name) {
  const cleaned = String(name ?? '')
    .replace(/[\\/*?:[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || 'สรุปเบิกสาย').slice(0, 31);
}

function getExcelColumnLetter(oneBasedIndex) {
  let n = oneBasedIndex;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/**
 * Builds an ExcelJS workbook formatted to match รายการเบิกสาย 2569.xlsx (Row 4:4 exact headers).
 */
export async function buildCableDispatchWorkbook({
  month,
  targetLabel = 'ทั้งหมด',
  categoryLabel = 'FTTH',
  rows = [],
}) {
  if (!/^(20\d{2})-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error('รูปแบบเดือนไม่ถูกต้อง');
  }

  const [year, monthNum] = month.split('-').map(Number);
  const thaiMonth = THAI_MONTHS[monthNum - 1];
  const daysInMonth = new Date(year, monthNum, 0).getDate();

  const wb = new ExcelJS.Workbook();
  wb.creator = 'BOU Operations Suite';
  wb.created = new Date();

  const ws = wb.addWorksheet(sanitizeSheetName(targetLabel), {
    views: [{ state: 'frozen', ySplit: 4 }],
  });

  // Rows 1-3: Title block (mirrors รายการเบิกสาย 2569.xlsx)
  ws.getCell('A1').value = `สรปรายการเบิกของ ประจำเดือน ${thaiMonth} ${year}`;
  ws.getCell('A2').value = `ทีมช่าง: ${targetLabel}`;
  ws.getCell('A3').value = `รายการ ${categoryLabel || 'ทั้งหมด'}`;
  ws.mergeCells('A1:X1');
  ws.mergeCells('A2:X2');
  ws.mergeCells('A3:X3');

  ['A1', 'A2', 'A3'].forEach((addr, i) => {
    const cell = ws.getCell(addr);
    cell.font = { name: 'Sarabun', size: i === 0 ? 14 : 12, bold: i !== 2 };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });
  ws.getRow(1).height = 26;
  ws.getRow(2).height = 22;
  ws.getRow(3).height = 20;

  // Row 4: Exact A4:X4 headers from template
  const headerRow = ws.getRow(4);
  CABLE_DISPATCH_HEADERS.forEach((label, idx) => {
    const cell = headerRow.getCell(idx + 1);
    cell.value = label;
    cell.font = { name: 'Sarabun', size: 10, bold: true, color: { argb: 'FF1F2937' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: idx === 0 ? 'FFE5E7EB' : 'FFECFCCB' },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.border = {
      top: { style: 'thin', color: { argb: 'FF9CA3AF' } },
      bottom: { style: 'thin', color: { argb: 'FF9CA3AF' } },
      left: { style: 'thin', color: { argb: 'FF9CA3AF' } },
      right: { style: 'thin', color: { argb: 'FF9CA3AF' } },
    };
  });
  headerRow.height = 36;

  // Aggregate daily quantities per matched column
  const dailyMatrix = Array.from({ length: daysInMonth + 1 }, () =>
    Array(CABLE_DISPATCH_HEADERS.length).fill(0)
  );
  const unmatchedRows = [];

  for (const row of rows) {
    const colIdx = matchCableDispatchColumn(row);
    if (colIdx === -1) {
      unmatchedRows.push(row);
      continue;
    }
    const day = Number(row.dispatch_day);
    const qty = Number(row.quantity) || 0;
    if (day >= 1 && day <= daysInMonth) {
      dailyMatrix[day][colIdx] += qty;
    }
  }

  const thinBorder = {
    top: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    bottom: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    left: { style: 'thin', color: { argb: 'FFD1D5DB' } },
    right: { style: 'thin', color: { argb: 'FFD1D5DB' } },
  };

  for (let day = 1; day <= daysInMonth; day++) {
    const excelRow = ws.getRow(4 + day);
    const dayCell = excelRow.getCell(1);
    dayCell.value = day;
    dayCell.font = { name: 'Sarabun', size: 10, bold: true };
    dayCell.alignment = { vertical: 'middle', horizontal: 'center' };
    dayCell.border = thinBorder;

    for (let col = 1; col < CABLE_DISPATCH_HEADERS.length; col++) {
      const cell = excelRow.getCell(col + 1);
      const val = dailyMatrix[day][col];
      cell.value = val > 0 ? val : null;
      cell.font = { name: 'Sarabun', size: 10 };
      cell.alignment = { vertical: 'middle', horizontal: 'right' };
      cell.numFmt = '#,##0.##';
      cell.border = thinBorder;
    }
  }

  // Total row ("รวม")
  const lastDataRow = 4 + daysInMonth;
  const totalRow = ws.getRow(lastDataRow + 1);
  const totalLabelCell = totalRow.getCell(1);
  totalLabelCell.value = 'รวม';
  totalLabelCell.font = { name: 'Sarabun', size: 10, bold: true };
  totalLabelCell.alignment = { vertical: 'middle', horizontal: 'center' };
  totalLabelCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
  totalLabelCell.border = thinBorder;

  for (let col = 1; col < CABLE_DISPATCH_HEADERS.length; col++) {
    const letter = getExcelColumnLetter(col + 1);
    const sumVal = dailyMatrix.slice(1).reduce((acc, r) => acc + r[col], 0);
    const cell = totalRow.getCell(col + 1);
    cell.value = { formula: `SUM(${letter}5:${letter}${lastDataRow})`, result: sumVal };
    cell.font = { name: 'Sarabun', size: 10, bold: true };
    cell.alignment = { vertical: 'middle', horizontal: 'right' };
    cell.numFmt = '#,##0.##';
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
    cell.border = thinBorder;
  }

  // Column widths
  ws.getColumn(1).width = 9;
  for (let col = 2; col <= CABLE_DISPATCH_HEADERS.length; col++) {
    const headerLen = CABLE_DISPATCH_HEADERS[col - 1].length;
    ws.getColumn(col).width = Math.max(13, Math.min(20, headerLen + 4));
  }

  // Optional unmatched sheet so no dispatched equipment is ever silently dropped
  if (unmatchedRows.length > 0) {
    const extraWs = wb.addWorksheet('ไม่ตรงหัวคอลัมน์', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });
    const extraHeaders = ['วันที่', 'ผู้เบิก', 'ทีม', 'ประเภท', 'สินค้า', 'รุ่น', 'จำนวน', 'หน่วย'];
    const eHeader = extraWs.getRow(1);
    extraHeaders.forEach((h, i) => {
      const cell = eHeader.getCell(i + 1);
      cell.value = h;
      cell.font = { name: 'Sarabun', size: 10, bold: true };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    unmatchedRows.forEach((r, idx) => {
      const row = extraWs.getRow(idx + 2);
      const values = [
        r.dispatch_date || '',
        r.user_name || (r.user_id ? `ผู้รับ #${r.user_id}` : 'ไม่ระบุ'),
        r.team_name || 'ไม่ระบุทีม',
        r.category || 'ไม่ระบุประเภท',
        r.product_name || '',
        r.model_name || '',
        Number(r.quantity) || 0,
        r.unit || 'ชิ้น',
      ];
      values.forEach((v, i) => {
        const cell = row.getCell(i + 1);
        cell.value = v;
        cell.font = { name: 'Sarabun', size: 10 };
        cell.border = thinBorder;
      });
    });
    extraWs.columns.forEach((col, i) => {
      col.width = i === 0 ? 13 : i === 6 ? 11 : i === 7 ? 10 : 20;
    });
  }

  const matchedCount = rows.length - unmatchedRows.length;
  return { workbook: wb, matchedCount, unmatchedCount: unmatchedRows.length };
}

export async function downloadCableDispatchWorkbook(options) {
  const { workbook, matchedCount, unmatchedCount } = await buildCableDispatchWorkbook(options);
  const buffer = await workbook.xlsx.writeBuffer();
  const safeTarget = String(options.targetLabel || 'ทั้งหมด')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim();
  const filename = `รายการเบิกสาย_${options.month}_${safeTarget}.xlsx`;
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return { filename, matchedCount, unmatchedCount };
}
