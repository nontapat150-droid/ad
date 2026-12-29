const test = require('node:test');
const assert = require('node:assert/strict');
const { buildSync } = require('esbuild');
const path = require('node:path');

function loadTsModule(relPath) {
  const abs = path.resolve(__dirname, '..', 'fibre', 'src', relPath);
  const result = buildSync({
    entryPoints: [abs],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    write: false,
    external: ['@zxing/library', 'jpeg-js', 'zod', 'exceljs', 'jszip', '@xmldom/xmldom'],
  });
  const code = result.outputFiles[0].text;
  const mod = { exports: {} };
  const fn = new Function('require', 'module', 'exports', code);
  fn(require, mod, mod.exports);
  return mod.exports;
}

const { summarizeGemini } = loadTsModule('ai-review.ts');

function makeEvidence(count) {
  return Array.from({ length: count }, (_, i) => ({
    id: `ev-${i + 1}`,
    fileId: `file-${i + 1}`,
    filename: `photo-${i + 1}.jpg`,
    category: 'auto',
    mime: 'image/jpeg',
    checksum: `${i + 1}`.repeat(64).slice(0, 64),
    state: 'ready',
  }));
}

function makeFinding(slot, overrides = {}) {
  return {
    slot,
    categories: ['job_details'],
    quality: undefined,
    confidence: undefined,
    reviewReason: null,
    nonCode: null,
    l2Location: null,
    l2Dbm: null,
    l3Dbm: null,
    approved: null,
    cableMeters: null,
    entryFee: null,
    serials: [],
    orderNo: null,
    ttNo: null,
    orderType: null,
    accessNumber: null,
    jobNon: null,
    fibreNumber: null,
    customerName: null,
    mainPackage: null,
    installDate: null,
    l3Name: null,
    ...overrides,
  };
}

const photoOnlyJob = { photoOnly: true, fields: {}, photoUploadIncomplete: false };

test('1 clear high-confidence reading overrides 2 blurry wrong readings without conflict', () => {
  const evidence = makeEvidence(3);
  const findings = [
    makeFinding(1, { quality: 'blurry', confidence: 0.65, orderNo: 'ORD-WRONG', accessNumber: '8800000001' }),
    makeFinding(2, { quality: 'dark', confidence: 0.62, orderNo: 'ORD-WRONG', accessNumber: '8800000001' }),
    makeFinding(3, { quality: 'clear', confidence: 0.94, orderNo: 'ORD-RIGHT', accessNumber: '8801234567' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'ORD-RIGHT');
  assert.equal(result.photoData.fields.accessNumber, '8801234567');
  assert.equal(result.photoData.fields.non, '8801234567');
  assert.deepEqual(result.photoData.conflicts, []);
});

test('2 clear high-confidence disagreeing readings report a conflict and pick highest weight', () => {
  const evidence = makeEvidence(2);
  const findings = [
    makeFinding(1, {
      quality: 'clear', confidence: 0.95, orderNo: 'ORD-111', accessNumber: '8801111111',
      customerName: 'สมชาย ใจดี', mainPackage: 'Broadband24 500/500 599 บาท',
    }),
    makeFinding(2, {
      quality: 'clear', confidence: 0.88, orderNo: 'ORD-222', accessNumber: '8802222222',
      customerName: 'วิชัย รักเรียน', mainPackage: 'SuperMESH 1000/500 799 บาท',
    }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'ORD-111');
  assert.equal(result.photoData.fields.accessNumber, '8801111111');
  assert.equal(result.photoData.fields.customerName, 'สมชาย ใจดี');
  assert.equal(result.photoData.fields.package, 'Broadband24 500/500 599 บาท');
  assert.equal(result.needsReview, true);
  assert.ok(result.photoData.conflicts.some(m => m.includes('Order No')));
  assert.ok(result.photoData.conflicts.some(m => m.includes('NON')));
  assert.ok(result.photoData.conflicts.some(m => m.includes('ชื่อลูกค้า')));
  assert.ok(result.photoData.conflicts.some(m => m.includes('แพ็กเกจ')));
});

test('majority vote preserved: 2 clear agreeing photos beat 1 clear outlier without conflict', () => {
  const evidence = makeEvidence(3);
  const findings = [
    makeFinding(1, { quality: 'clear', confidence: 0.86, orderNo: 'P2612231029175484', accessNumber: '8809998887', orderType: 'New Connection' }),
    makeFinding(2, { quality: 'clear', confidence: 0.87, orderNo: 'P2612231029175484', accessNumber: '8809998887', orderType: 'New Connection' }),
    makeFinding(3, { quality: 'clear', confidence: 0.99, orderNo: 'P2612231029175499', accessNumber: '8800009999', orderType: 'MA' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'P2612231029175484');
  assert.equal(result.photoData.fields.accessNumber, '8809998887');
  assert.equal(result.photoData.fields.orderType, 'New Connection');
  assert.deepEqual(result.photoData.conflicts, []);
  assert.equal(result.needsReview, false);
});

test('legacy findings without quality/confidence still use majority voting with no false conflict', () => {
  const evidence = makeEvidence(3);
  const findings = [
    makeFinding(1, { orderNo: 'ORD-MAJ', accessNumber: '8805556667' }),
    makeFinding(2, { orderNo: 'ORD-MAJ', accessNumber: '8805556667' }),
    makeFinding(3, { orderNo: 'ORD-ONE', accessNumber: '8801112223' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'ORD-MAJ');
  assert.equal(result.photoData.fields.accessNumber, '8805556667');
  assert.deepEqual(result.photoData.conflicts, []);
});

test('subset collapsing keeps fuller clear customer name and ignores blurry extra suffix', () => {
  const evidence = makeEvidence(3);
  const findings = [
    makeFinding(1, { quality: 'clear', confidence: 0.90, customerName: 'สมชาย' }),
    makeFinding(2, { quality: 'clear', confidence: 0.92, customerName: 'นาย สมชาย ใจดี' }),
    makeFinding(3, { quality: 'blurry', confidence: 0.65, customerName: 'นาย สมชาย ใจดี ที่บ้านหลังใหม่' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.customerName, 'นาย สมชาย ใจดี');
  assert.deepEqual(result.photoData.conflicts, []);
});

test('L2/L3 optical consensus prefers clear reading, medians <=0.5 dBm, flags true clear conflict', () => {
  // Blurry outlier overridden by clear reading
  const r1 = summarizeGemini(photoOnlyJob, makeEvidence(2), [
    makeFinding(1, { categories: ['l2'], quality: 'blurry', confidence: 0.65, l2Location: 'outdoor_pole', l2Dbm: -25.0 }),
    makeFinding(2, { categories: ['l2'], quality: 'clear', confidence: 0.93, l2Location: 'outdoor_pole', l2Dbm: -17.4 }),
  ]);
  assert.equal(r1.suggestions.U, -17.4);
  assert.deepEqual(r1.photoData.conflicts, []);

  // Two clear readings within 0.5 dBm -> median, no conflict
  const r2 = summarizeGemini(photoOnlyJob, makeEvidence(2), [
    makeFinding(1, { categories: ['l2'], quality: 'clear', confidence: 0.92, l2Location: 'outdoor_pole', l2Dbm: -17.2 }),
    makeFinding(2, { categories: ['l2'], quality: 'clear', confidence: 0.91, l2Location: 'outdoor_pole', l2Dbm: -17.5 }),
  ]);
  assert.equal(r2.suggestions.U, -17.2);
  assert.deepEqual(r2.photoData.conflicts, []);

  // Two clear readings differing significantly -> conflict reported + highest weight chosen
  const r3 = summarizeGemini(photoOnlyJob, makeEvidence(2), [
    makeFinding(1, { categories: ['l2'], quality: 'clear', confidence: 0.96, l2Location: 'outdoor_pole', l2Dbm: -16.8 }),
    makeFinding(2, { categories: ['l2'], quality: 'clear', confidence: 0.88, l2Location: 'outdoor_pole', l2Dbm: -22.5 }),
  ]);
  assert.equal(r3.suggestions.U, -16.8);
  assert.equal(r3.needsReview, true);
  assert.ok(r3.photoData.conflicts.some(m => m.includes('L2')));
});

test('cable meters and entry fee prefer clear reading and flag clear-vs-clear ties', () => {
  const rClear = summarizeGemini(photoOnlyJob, makeEvidence(4), [
    makeFinding(1, { categories: ['cable'], quality: 'blurry', confidence: 0.65, approved: true, cableMeters: 250 }),
    makeFinding(2, { categories: ['cable'], quality: 'clear', confidence: 0.94, approved: true, cableMeters: 180 }),
    makeFinding(3, { categories: ['entry_fee'], quality: 'glare', confidence: 0.65, entryFee: 500 }),
    makeFinding(4, { categories: ['entry_fee'], quality: 'clear', confidence: 0.95, entryFee: 890 }),
  ]);
  assert.equal(rClear.suggestions.T, 180);
  assert.equal(rClear.suggestions.Q, 890);
  assert.deepEqual(rClear.photoData.conflicts, []);

  const rConflict = summarizeGemini(photoOnlyJob, makeEvidence(4), [
    makeFinding(1, { categories: ['cable'], quality: 'clear', confidence: 0.95, approved: true, cableMeters: 180 }),
    makeFinding(2, { categories: ['cable'], quality: 'clear', confidence: 0.90, approved: true, cableMeters: 250 }),
    makeFinding(3, { categories: ['entry_fee'], quality: 'clear', confidence: 0.95, entryFee: 890 }),
    makeFinding(4, { categories: ['entry_fee'], quality: 'clear', confidence: 0.90, entryFee: 500 }),
  ]);
  assert.equal(rConflict.suggestions.T, 180);
  assert.equal(rConflict.suggestions.Q, 890);
  assert.equal(rConflict.needsReview, true);
  assert.ok(rConflict.photoData.conflicts.some(m => m.includes('ระยะสาย')));
  assert.ok(rConflict.photoData.conflicts.some(m => m.includes('ค่าแรกเข้า')));
});

test('l3Name consensus prefers clear reading over blurry outlier and flags clear conflict', () => {
  const rClear = summarizeGemini(photoOnlyJob, makeEvidence(2), [
    makeFinding(1, { categories: ['l3'], quality: 'blurry', confidence: 0.65, l3Name: 'L3-WRONG01', l3Dbm: -19.0 }),
    makeFinding(2, { categories: ['l3'], quality: 'clear', confidence: 0.94, l3Name: 'L3-SRT02-1', l3Dbm: -18.5 }),
  ]);
  assert.equal(rClear.photoData.fields.l3, 'L3-SRT02-1');
  assert.equal(rClear.suggestions.AD, 'L3-SRT02-1');
  assert.equal(rClear.suggestions.AC, -18.5);
  assert.deepEqual(rClear.photoData.conflicts, []);

  const rTie = summarizeGemini(photoOnlyJob, makeEvidence(2), [
    makeFinding(1, { categories: ['l3'], quality: 'clear', confidence: 0.95, l3Name: 'L3-AAA01', l3Dbm: -18.0 }),
    makeFinding(2, { categories: ['l3'], quality: 'clear', confidence: 0.90, l3Name: 'L3-BBB02', l3Dbm: -18.0 }),
  ]);
  assert.equal(rTie.photoData.fields.l3, 'L3-AAA01');
  assert.equal(rTie.needsReview, true);
  assert.ok(rTie.photoData.conflicts.some(m => m.includes('L3')));
});

test('valid 17-char AIS Order No. overrides truncated reading across photos without conflict', () => {
  const evidence = makeEvidence(2);
  const findings = [
    makeFinding(1, { quality: 'clear', confidence: 0.95, orderNo: '2612231029', accessNumber: '8801234567' }),
    makeFinding(2, { quality: 'clear', confidence: 0.88, orderNo: 'P2612231029175484', accessNumber: '8801234567' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'P2612231029175484');
  assert.deepEqual(result.photoData.conflicts, []);
  assert.ok(!(result.reviewFlags ?? []).some(m => m.includes('ไม่ครบ 17 หลัก')));
});

test('two different valid 17-char AIS Order Nos still trigger conflict', () => {
  const evidence = makeEvidence(2);
  const findings = [
    makeFinding(1, { quality: 'clear', confidence: 0.95, orderNo: 'P2612231029175484', accessNumber: '8801234567' }),
    makeFinding(2, { quality: 'clear', confidence: 0.90, orderNo: 'P2612231029175499', accessNumber: '8801234567' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, 'P2612231029175484');
  assert.equal(result.needsReview, true);
  assert.ok(result.photoData.conflicts.some(m => m.includes('Order No')));
});

test('truncated-only Order No. triggers incomplete 17-char reviewFlags warning and needsReview', () => {
  const evidence = makeEvidence(1);
  const findings = [
    makeFinding(1, { quality: 'clear', confidence: 0.95, orderNo: '2612231029', accessNumber: '8801234567' }),
  ];

  const result = summarizeGemini(photoOnlyJob, evidence, findings);

  assert.equal(result.photoData.fields.orderNo, '2612231029');
  assert.equal(result.needsReview, true);
  assert.ok((result.reviewFlags ?? []).includes('เลข Order No. "2612231029" ไม่ครบ 17 หลัก (ปกติขึ้นต้น P + ตัวเลข 16 หลัก เช่น P2612231029175484) — กรุณาตรวจสอบ'));
});
