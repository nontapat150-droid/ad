import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CABLE_DISPATCH_HEADERS,
  matchCableDispatchColumn,
  buildCableDispatchWorkbook,
} from './cableDispatchExport.js';

const EXPECTED_ROW_4 = [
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

test('cableDispatchExport matches exact A4:X4 headers, aggregates daily rows, and separates unmatched items', async () => {
  assert.deepEqual(CABLE_DISPATCH_HEADERS, EXPECTED_ROW_4);
  assert.equal(CABLE_DISPATCH_HEADERS.length, 24);

  assert.equal(matchCableDispatchColumn({ product_name: 'สายม้วน 1000 m', model_name: 'เมตร' }), 1);
  assert.equal(matchCableDispatchColumn({ product_name: 'patch cord ภายใน 3m', model_name: '' }), 2);
  assert.equal(matchCableDispatchColumn({ product_name: 'Hook bolt 10"', model_name: '' }), 12);
  assert.equal(matchCableDispatchColumn({ product_name: 'Router WiFi 6', model_name: 'AX3000' }), -1);

  const { workbook, matchedCount, unmatchedCount } = await buildCableDispatchWorkbook({
    month: '2026-02',
    targetLabel: 'ทีม A',
    categoryLabel: 'FTTH',
    rows: [
      { dispatch_day: 3, dispatch_date: '2026-02-03', product_name: 'สายม้วน 1000 m', model_name: 'เมตร', quantity: 500 },
      { dispatch_day: 3, dispatch_date: '2026-02-03', product_name: 'สายม้วน 1000 m', model_name: 'เมตร', quantity: 250 },
      { dispatch_day: 10, dispatch_date: '2026-02-10', product_name: 'SC/APC', model_name: '', quantity: 12 },
      { dispatch_day: 10, dispatch_date: '2026-02-10', product_name: 'Router WiFi 6', model_name: 'AX3000', quantity: 1, user_name: 'ช่าง A' },
    ],
  });

  assert.equal(matchedCount, 3);
  assert.equal(unmatchedCount, 1);

  const ws = workbook.getWorksheet('ทีม A');
  assert.ok(ws);

  const row4Values = EXPECTED_ROW_4.map((_, i) => ws.getRow(4).getCell(i + 1).value);
  assert.deepEqual(row4Values, EXPECTED_ROW_4);

  // Day 3 -> row 7, column B (index 2)
  assert.equal(ws.getRow(7).getCell(2).value, 750);
  // Day 10 -> row 14, column G (index 7)
  assert.equal(ws.getRow(14).getCell(7).value, 12);
  // Feb 2026 has 28 days -> total row is 4 + 28 + 1 = 33
  assert.equal(ws.getRow(33).getCell(1).value, 'รวม');
  assert.deepEqual(ws.getRow(33).getCell(2).value, { formula: 'SUM(B5:B32)', result: 750 });
  assert.deepEqual(ws.getRow(33).getCell(7).value, { formula: 'SUM(G5:G32)', result: 12 });

  const extraWs = workbook.getWorksheet('ไม่ตรงหัวคอลัมน์');
  assert.ok(extraWs);
  assert.equal(extraWs.getRow(2).getCell(5).value, 'Router WiFi 6');
});
