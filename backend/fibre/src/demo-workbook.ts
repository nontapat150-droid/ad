import ExcelJS from 'exceljs/dist/exceljs.min.js';
import JSZip from 'jszip';
import { demoIdentifiers } from './demo-cases';
import { HEADERS, REVIEW_FIELDS } from './domain';
import { monthlyTitle, periodMonth, periodYear } from './period';

export async function buildDemoWorkbook(period: string) {
  const workbook = new ExcelJS.Workbook();
  // Fixed metadata makes repeated downloads of the same month's fixture identical.
  const start = new Date(Date.UTC(periodYear(period), periodMonth(period) - 1, 1));
  workbook.created = start;
  workbook.modified = start;
  const sheet = workbook.addWorksheet(monthlyTitle(period), { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.addRow([...HEADERS]);
  sheet.autoFilter = 'A1:AS20';
  const reviewColumns = new Set(REVIEW_FIELDS.map(item => item.column));
  sheet.getRow(1).height = 32;
  sheet.getRow(1).eachCell((cell, column) => {
    const code = cell.address.replace(/\d+$/u, '');
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: {
      argb: reviewColumns.has(code) ? 'FFFFFF00' : column <= 14 ? 'FFD9EAD3' : code === 'AR' ? 'FF00FFFF' : 'FFFFFFFF',
    } };
    cell.font = { bold: true, name: 'Tahoma', size: 10 };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    sheet.getColumn(column).width = column === 1 ? 8 : Math.max(15, Math.min(27, cell.text.length + 5));
  });
  for (let index = 1; index <= 19; index++) {
    const { orderNo, accessNumber } = demoIdentifiers(Math.min(18, index));
    const row = sheet.addRow([
      index, new Date(Date.UTC(periodYear(period), periodMonth(period) - 1, index)), orderNo, accessNumber,
      'ผู้ทดสอบ ' + String(index).padStart(2, '0'), null, null, 'Fibre 500/500 Mbps',
      'อำเภอทดสอบ', 'ตำบลทดสอบ', 'สถานที่จำลอง', null, '500/500 Mbps', 699,
    ]);
    row.getCell(2).numFmt = 'dd/mm/yyyy';
    row.getCell(3).numFmt = '@';
    row.getCell(4).numFmt = '@';
    row.getCell(14).numFmt = '#,##0.00';
  }
  const zip = await JSZip.loadAsync(await workbook.xlsx.writeBuffer());
  for (const item of Object.values(zip.files)) item.date = start;
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
