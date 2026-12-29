const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { buildSync } = require('esbuild');
const path = require('node:path');

// Bundle line.ts and gemini.ts cleanly into CJS strings in-memory for testing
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

function signBody(body, secret) {
  return createHmac('sha256', secret).update(body, 'utf8').digest('base64');
}

const lineMod = loadTsModule('line.ts');
const lineAccessMod = loadTsModule('line-access.ts');
const geminiMod = loadTsModule('gemini.ts');

test('LINE webhook join event discovers group with fallback name without auto-activating', async () => {
  const secret = 'test-channel-secret-123';
  const prevSecret = process.env.LINE_CHANNEL_SECRET;
  const prevToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  process.env.LINE_CHANNEL_SECRET = secret;
  delete process.env.LINE_CHANNEL_ACCESS_TOKEN;

  const groupId = 'C' + 'a'.repeat(32);
  const discovered = [];
  let selectedCalled = false;

  const groups = {
    active: async () => undefined,
    discover: async (g) => { discovered.push(g); },
    select: async () => { selectedCalled = true; },
  };

  const body = JSON.stringify({
    events: [{
      type: 'join',
      source: { type: 'group', groupId },
    }],
  });

  try {
    await lineMod.lineWebhook(body, signBody(body, secret), groups);
  } finally {
    if (prevSecret === undefined) delete process.env.LINE_CHANNEL_SECRET;
    else process.env.LINE_CHANNEL_SECRET = prevSecret;
    if (prevToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevToken;
  }

  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].id, groupId);
  assert.equal(discovered[0].name, 'กลุ่ม LINE ' + groupId.slice(-6));
  assert.equal(selectedCalled, false);
});

test('LINE webhook group @mention from non-admin user still discovers group without auto-activating', async () => {
  const secret = 'test-channel-secret-456';
  const prevSecret = process.env.LINE_CHANNEL_SECRET;
  const prevToken = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  const prevAdmins = process.env.LINE_ADMIN_IDS;
  process.env.LINE_CHANNEL_SECRET = secret;
  delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
  delete process.env.LINE_ADMIN_IDS;

  const groupId = 'C' + 'b'.repeat(32);
  const userId = 'U' + 'c'.repeat(32);
  const discovered = [];
  let activeId = undefined;

  const groups = {
    active: async () => activeId,
    discover: async (g) => { discovered.push(g); },
  };

  const body = JSON.stringify({
    events: [{
      type: 'message',
      mode: 'active',
      replyToken: 'dummy-reply-token',
      source: { type: 'group', groupId, userId },
      message: {
        type: 'text',
        text: '@bot เมนู',
        mention: { mentionees: [{ index: 0, length: 4, type: 'user', isSelf: true }] },
      },
    }],
  });

  try {
    await lineMod.lineWebhook(body, signBody(body, secret), groups, async () => false);
  } finally {
    if (prevSecret === undefined) delete process.env.LINE_CHANNEL_SECRET;
    else process.env.LINE_CHANNEL_SECRET = prevSecret;
    if (prevToken === undefined) delete process.env.LINE_CHANNEL_ACCESS_TOKEN;
    else process.env.LINE_CHANNEL_ACCESS_TOKEN = prevToken;
    if (prevAdmins === undefined) delete process.env.LINE_ADMIN_IDS;
    else process.env.LINE_ADMIN_IDS = prevAdmins;
  }

  assert.equal(discovered.length, 1);
  assert.equal(discovered[0].id, groupId);
  assert.equal(activeId, undefined);
});

test('DEFAULT_GEMINI_MODEL is gemini-2.5-flash and verifyGeminiKey reports 404 vs 403 cleanly without leaking API key', async () => {
  assert.equal(geminiMod.DEFAULT_GEMINI_MODEL, 'gemini-2.5-flash');
  assert.equal(geminiMod.GEMINI_FALLBACK_TEST_MODEL, 'gemini-2.5-flash-lite');
  assert.deepEqual([...geminiMod.GEMINI_ROTATION_MODELS], [
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gemini-2.5-pro',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
  ]);

  const fakeKey = 'AIzaSyTESTSECRETKEY1234567890';

  // 404 model not found
  await assert.rejects(
    () => geminiMod.verifyGeminiKey(fakeKey, 'gemini-9.9-nope', async () => new Response(
      JSON.stringify({ error: { message: `models/gemini-9.9-nope is not found for key ${fakeKey}` } }),
      { status: 404, headers: { 'Content-Type': 'application/json' } },
    )),
    (err) => {
      assert.match(err.message, /ไม่พบรุ่น Gemini "gemini-9\.9-nope"/);
      assert.ok(!err.message.includes(fakeKey), 'must not leak API key');
      return true;
    },
  );

  // 403 invalid/unauthorized key
  await assert.rejects(
    () => geminiMod.verifyGeminiKey(fakeKey, 'gemini-2.5-flash', async () => new Response(
      JSON.stringify({ error: { message: `API key ${fakeKey} not valid` } }),
      { status: 403, headers: { 'Content-Type': 'application/json' } },
    )),
    (err) => {
      assert.match(err.message, /API Key ไม่ถูกต้องหรือไม่มีสิทธิ์/);
      assert.match(err.message, /HTTP 403/);
      assert.ok(!err.message.includes(fakeKey), 'must not leak API key');
      return true;
    },
  );

  // 429 quota exceeded
  await assert.rejects(
    () => geminiMod.verifyGeminiKey(fakeKey, 'gemini-2.5-flash', async () => new Response(
      JSON.stringify({ error: { message: 'Quota exceeded' } }),
      { status: 429, headers: { 'Content-Type': 'application/json' } },
    )),
    (err) => {
      assert.match(err.message, /HTTP 429/);
      assert.ok(!err.message.includes(fakeKey), 'must not leak API key');
      return true;
    },
  );
});

test('GEMINI_API_BASE_URL (with and without trailing /v1beta) and GEMINI_PROXY_TOKEN are used by verifyGeminiKey', async () => {
  const prevBase = process.env.GEMINI_API_BASE_URL;
  const prevProxy = process.env.GEMINI_PROXY_TOKEN;
  const captured = [];
  const fakeFetch = async (url, init) => {
    captured.push({ url, headers: init?.headers });
    return new Response(JSON.stringify({ supportedGenerationMethods: ['generateContent'] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  try {
    // Without trailing /v1beta
    process.env.GEMINI_API_BASE_URL = 'https://gateway.example.com/v1/acct/gw/google-ai-studio/';
    process.env.GEMINI_PROXY_TOKEN = 'proxy-secret-token';
    await geminiMod.verifyGeminiKey('AIzaDummyKey', 'gemini-2.5-flash', fakeFetch);

    // With trailing /v1beta/
    process.env.GEMINI_API_BASE_URL = 'https://relay.example.workers.dev/v1beta/';
    delete process.env.GEMINI_PROXY_TOKEN;
    await geminiMod.verifyGeminiKey('AIzaDummyKey', 'gemini-2.5-flash-lite', fakeFetch);

    // Invalid (non-https) falls back to Google default
    assert.equal(
      geminiMod.geminiApiBaseUrl({ GEMINI_API_BASE_URL: 'http://insecure.example.com' }),
      'https://generativelanguage.googleapis.com',
    );
  } finally {
    if (prevBase === undefined) delete process.env.GEMINI_API_BASE_URL;
    else process.env.GEMINI_API_BASE_URL = prevBase;
    if (prevProxy === undefined) delete process.env.GEMINI_PROXY_TOKEN;
    else process.env.GEMINI_PROXY_TOKEN = prevProxy;
  }

  assert.equal(captured.length, 2);
  assert.equal(
    captured[0].url,
    'https://gateway.example.com/v1/acct/gw/google-ai-studio/v1beta/models/gemini-2.5-flash',
  );
  assert.equal(captured[0].headers['x-goog-api-key'], 'AIzaDummyKey');
  assert.equal(captured[0].headers['x-gemini-proxy-token'], 'proxy-secret-token');

  assert.equal(
    captured[1].url,
    'https://relay.example.workers.dev/v1beta/models/gemini-2.5-flash-lite',
  );
  assert.equal(captured[1].headers['x-goog-api-key'], 'AIzaDummyKey');
  assert.equal(captured[1].headers['x-gemini-proxy-token'], undefined);
});

test('multi-model rotation honors custom order and supportsThinkingLevelLow matches Gemini 3.x only', () => {
  assert.equal(geminiMod.GEMINI_ROTATION_MODELS.length, 8);

  // Custom order: primary first, followed by unique custom pool in exact order
  assert.deepEqual(
    geminiMod.pickRotationOrder('gemini-3.8-flash', ['gemini-2.5-flash', 'gemini-3.8-flash', 'gemini-4-hydrogen']),
    ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-4-hydrogen'],
  );

  // Empty custom pool falls back to all 8 preset models with primary first
  const fallbackOrder = geminiMod.pickRotationOrder('gemini-4-hydrogen', []);
  assert.equal(fallbackOrder[0], 'gemini-4-hydrogen');
  assert.equal(fallbackOrder.length, 8);

  // thinkingConfig: { thinkingLevel: 'LOW' } only for Gemini 3.x models
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-3.8-flash'), true);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-3.5-flash-lite'), true);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-3.1-flash-lite'), true);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-2.5-flash'), false);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-2.0-flash'), false);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-2.5-pro'), false);
  assert.equal(geminiMod.supportsThinkingLevelLow('gemini-4-hydrogen'), false);
});

test('v2 technician ticket issues/verifies with 24h TTL and rejects tampered, wrong group, and expired tokens', () => {
  const secret = 's'.repeat(40);
  const uid = 'U' + '1'.repeat(32);
  const gid = 'C' + '2'.repeat(32);
  const otherGid = 'C' + '3'.repeat(32);
  const now = 1_700_000_000_000;

  const ticket = lineAccessMod.issueTechnicianMenu(uid, gid, secret, now);
  assert.ok(ticket.startsWith('v2.'));

  // Valid within 24h
  assert.deepEqual(
    lineAccessMod.verifyTechnicianTicket(ticket, gid, secret, now + 23 * 60 * 60_000),
    { userId: uid, groupId: gid },
  );
  assert.equal(lineAccessMod.checkTechnicianMenu(ticket, uid, gid, secret, now + 1000), true);

  // Tampered signature
  const tampered = ticket.slice(0, -1) + (ticket.endsWith('A') ? 'B' : 'A');
  assert.equal(lineAccessMod.verifyTechnicianTicket(tampered, gid, secret, now + 1000), null);

  // Wrong active group
  assert.equal(lineAccessMod.verifyTechnicianTicket(ticket, otherGid, secret, now + 1000), null);
  assert.equal(lineAccessMod.checkTechnicianMenu(ticket, uid, otherGid, secret, now + 1000), false);

  // Expired (> 24h)
  assert.equal(lineAccessMod.verifyTechnicianTicket(ticket, gid, secret, now + 24 * 60 * 60_000 + 1), null);
});

test('LINE commandIntent maps ดูงาน/ดูงานทั้งหมด to jobs and technicianMenu emits direct https PUBLIC_ORIGIN /liff URLs', () => {
  assert.equal(lineMod.commandIntent('ดูงาน'), 'jobs');
  assert.equal(lineMod.commandIntent('ดูงานทั้งหมด'), 'jobs');
  assert.equal(lineMod.commandIntent('งานของฉัน'), 'jobs');

  const prevOrigin = process.env.PUBLIC_ORIGIN;
  process.env.PUBLIC_ORIGIN = 'https://bonusais.com/';
  try {
    const flex = lineMod.technicianMenu('', 'menu', 'v2.abc.sig');
    const buttons = flex.contents.body.contents[1].contents;
    assert.equal(buttons.length, 3);
    assert.equal(buttons[0].action.label, 'ปิดงาน');
    assert.equal(buttons[0].action.uri, 'https://bonusais.com/liff?ticket=v2.abc.sig');
    assert.equal(buttons[1].action.label, 'ดูงานทั้งหมด');
    assert.equal(buttons[1].action.uri, 'https://bonusais.com/liff?view=jobs&ticket=v2.abc.sig');
    assert.equal(buttons[2].action.uri, 'https://bonusais.com/liff?view=help&ticket=v2.abc.sig');
  } finally {
    if (prevOrigin === undefined) delete process.env.PUBLIC_ORIGIN;
    else process.env.PUBLIC_ORIGIN = prevOrigin;
  }
});

test('normalizeGeminiFinding converts Thai numerals, BE dates, optical dBm, rejects phones as NON, deduplicates serials, and enforces indoor L2 rule', () => {
  const base = {
    slot: 1,
    quality: 'clear',
    confidence: 0.95,
    reviewReason: null,
    categories: ['non', 'l2', 'cable', 'entry_fee'],
    nonCode: '๐๘๑-๒๓๔-๕๖๗๘', // Thai phone -> must be rejected
    l2Location: 'outdoor_pole',
    l2Dbm: 17.5, // positive -> -17.5
    l3Dbm: 0, // bogus 0.00 REF -> null
    approved: true,
    cableMeters: '๑๒๐',
    entryFee: '๘๐๐',
    serials: [
      { device: 'onu', value: 'sn-ab๑๒๓' },
      { device: 'returned', value: 'SN-AB123' }, // returned MUST win
      { device: 'playbox', value: 'PB-999' },
      { device: 'wifi_router', value: 'pb-999' }, // playbox wins over wifi_router
    ],
    orderNo: 'P๒๖-๐๐๑ 23',
    ttNo: 'TT-๙๙',
    orderType: 'New Connection',
    accessNumber: '๘๘๐-๑๒๓ ๔๕๖๗',
    jobNon: null,
    fibreNumber: 'F๑๒๓๔',
    customerName: 'สมชาย ใจดี',
    mainPackage: 'AIS Fibre 500/500',
    installDate: '๒๕๖๙-๐๓-๑๕', // Buddhist Era 2569 -> 2026-03-15
    l3Name: null,
  };

  const normalized = geminiMod.normalizeGeminiFinding(base);
  assert.equal(normalized.nonCode, null);
  assert.equal(normalized.accessNumber, '8801234567');
  assert.equal(normalized.jobNon, '8801234567');
  assert.equal(normalized.orderNo, 'P2600123');
  assert.equal(normalized.ttNo, 'TT99');
  assert.equal(normalized.fibreNumber, 'F1234');
  assert.equal(normalized.l2Dbm, -17.5);
  assert.equal(normalized.l3Dbm, null);
  assert.equal(normalized.cableMeters, 120);
  assert.equal(normalized.entryFee, 800);
  assert.equal(normalized.installDate, '2026-03-15');
  assert.deepEqual(normalized.serials, [
    { device: 'returned', value: 'sn-ab123' },
    { device: 'playbox', value: 'PB-999' },
  ]);

  // Reject out-of-range optical dBm and invalid dates
  const edge = geminiMod.normalizeGeminiFinding({
    ...base,
    l2Dbm: -65,
    l3Dbm: -0.5,
    installDate: '2026-02-30',
    l2Location: 'indoor',
    categories: ['l2'],
  });
  assert.equal(edge.l2Dbm, null);
  assert.equal(edge.l3Dbm, null);
  assert.equal(edge.installDate, null);
  assert.deepEqual(edge.categories, ['other']);
});

test('normalizeOrderNo handles exact, missing P, OCR lookalikes, Thai digits/spaces, and preserves truncated values', () => {
  const expected = 'P2612231029175484';
  assert.equal(geminiMod.AIS_ORDER_NO_RE.test(expected), true);

  // Exact valid 17-char Order No.
  assert.equal(geminiMod.normalizeOrderNo('P2612231029175484'), expected);

  // Missing leading P (16 digits starting with 2)
  assert.equal(geminiMod.normalizeOrderNo('2612231029175484'), expected);

  // OCR lookalikes in 16-char tail (O->0, I->1, B->8)
  assert.equal(geminiMod.normalizeOrderNo('P2612231O29I754B4'), expected);

  // Spaces + Thai digits
  assert.equal(geminiMod.normalizeOrderNo('P๒๖๑๒๒๓ 1029175484'), expected);

  // OCR-misread prefix F/R followed by 2... tail
  assert.equal(geminiMod.normalizeOrderNo('F2612231029175484'), expected);

  // Truncated Order No. preserved as-is and rejected by AIS_ORDER_NO_RE
  const truncated = geminiMod.normalizeOrderNo('2612111031');
  assert.equal(truncated, '2612111031');
  assert.equal(geminiMod.AIS_ORDER_NO_RE.test(truncated), false);

  // Also wired into normalizeGeminiFinding
  const finding = geminiMod.normalizeGeminiFinding({
    slot: 1,
    categories: ['job_details'],
    nonCode: null,
    l2Dbm: null,
    l3Dbm: null,
    approved: null,
    cableMeters: null,
    serials: [],
    orderNo: 'P๒๖๑๒๒๓ 1O29I754B4',
  });
  assert.equal(finding.orderNo, expected);
});
