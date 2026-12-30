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
const aiReviewMod = loadTsModule('ai-review.ts');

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

test('DEFAULT_GEMINI_MODEL is gemini-3.5-flash-lite and verifyGeminiKey reports 404 vs 403 cleanly without leaking API key', async () => {
  assert.equal(geminiMod.DEFAULT_GEMINI_MODEL, 'gemini-3.5-flash-lite');
  assert.equal(geminiMod.GEMINI_FALLBACK_TEST_MODEL, 'gemini-3.1-flash-lite');
  assert.deepEqual([...geminiMod.GEMINI_ROTATION_MODELS], [
    'gemini-3.5-flash-lite',
    'gemini-3.8-flash',
    'gemini-3.1-flash-lite',
    'gemini-4-hydrogen',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-2.0-flash',
    'gemini-2.5-pro',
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

function makeValidGeminiBody(slot = 1) {
  return JSON.stringify({
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{
          text: JSON.stringify({
            images: [{
              slot,
              quality: 'clear',
              confidence: 0.95,
              reviewReason: null,
              categories: ['job_details'],
              nonCode: null,
              l2Location: null,
              l2Dbm: null,
              l3Dbm: null,
              approved: null,
              cableMeters: null,
              entryFee: null,
              serials: [],
              orderNo: 'P2612231029175484',
              ttNo: null,
              orderType: 'New Connection',
              accessNumber: '8801234567',
              jobNon: '8801234567',
              fibreNumber: null,
              customerName: 'ทดสอบ ระบบ',
              mainPackage: 'AIS Fibre 500/500',
              installDate: '2026-12-23',
              l3Name: null,
            }],
          }),
        }],
      },
    }],
  });
}

const sampleImg = [{ slot: 1, mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) }];

test('analyzeGeminiImages rotates on 404 (with cooldown) and emergency-falls back unless strictSingleModel is true', async () => {
  geminiMod.resetModelHealthCache();
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.includes('gemini-broken-404')) {
      return new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 });
    }
    return new Response(makeValidGeminiBody(1), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  // Non-strict: single broken model falls back to emergency core model (gemini-2.5-flash)
  const out = await geminiMod.analyzeGeminiImages('AIzaTest', 'gemini-broken-404', sampleImg, fakeFetch, 15_000, ['gemini-broken-404']);
  assert.equal(out.length, 1);
  assert.equal(out[0].orderNo, 'P2612231029175484');
  assert.ok(calls[0].includes('gemini-broken-404'));
  assert.ok(calls[1].includes('gemini-3.5-flash-lite'));

  // Cooldown: subsequent pickRotationOrder pushes unavailable 404 model to the end
  const nextOrder = geminiMod.pickRotationOrder('gemini-broken-404', ['gemini-broken-404', 'gemini-2.5-flash']);
  assert.deepEqual(nextOrder, ['gemini-2.5-flash', 'gemini-broken-404']);

  // strictSingleModel: MUST NOT fall back when probing a single model
  const strictCalls = [];
  await assert.rejects(
    () => geminiMod.analyzeGeminiImages(
      'AIzaTest',
      'gemini-broken-404',
      sampleImg,
      async (url) => {
        strictCalls.push(url);
        return new Response(JSON.stringify({ error: { message: 'Model not found' } }), { status: 404 });
      },
      15_000,
      ['gemini-2.5-flash'],
      { strictSingleModel: true },
    ),
    /gemini-broken-404/,
  );
  assert.equal(strictCalls.length, 1);
});

test('analyzeGeminiImages rotates on 429 and on HTTP 200 bad JSON / MAX_TOKENS / missing slots', async () => {
  geminiMod.resetModelHealthCache();
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.includes('m-429')) {
      return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), { status: 429 });
    }
    if (url.includes('m-bad-json')) {
      return new Response(JSON.stringify({
        candidates: [{ finishReason: 'STOP', content: { parts: [{ text: '{not-json' }] } }],
      }), { status: 200 });
    }
    if (url.includes('m-max-tokens')) {
      return new Response(JSON.stringify({
        candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{}' }] } }],
      }), { status: 200 });
    }
    if (url.includes('m-missing-slot')) {
      return new Response(makeValidGeminiBody(99), { status: 200 });
    }
    return new Response(makeValidGeminiBody(1), { status: 200 });
  };

  const out = await geminiMod.analyzeGeminiImages(
    'AIzaTest',
    'm-429',
    sampleImg,
    fakeFetch,
    15_000,
    ['m-429', 'm-bad-json', 'm-max-tokens', 'm-missing-slot', 'gemini-2.5-flash'],
  );
  assert.equal(out.length, 1);
  assert.equal(calls.length, 5);
  assert.ok(calls[4].includes('gemini-2.5-flash'));
});

test('analyzeGeminiImages throws immediately on HTTP 401 without rotating and retries 3.x HTTP 400 without thinkingConfig', async () => {
  geminiMod.resetModelHealthCache();
  const calls401 = [];
  await assert.rejects(
    () => geminiMod.analyzeGeminiImages(
      'AIzaBadKey',
      'gemini-2.5-flash',
      sampleImg,
      async (url) => {
        calls401.push(url);
        return new Response(JSON.stringify({ error: { message: 'Invalid API key' } }), { status: 401 });
      },
      15_000,
      ['gemini-2.5-flash', 'gemini-2.0-flash'],
    ),
    /API key/,
  );
  assert.equal(calls401.length, 1);

  // HTTP 400 on Gemini 3.x with thinkingConfig retries SAME candidate once without thinkingConfig
  const bodies = [];
  const out = await geminiMod.analyzeGeminiImages(
    'AIzaTest',
    'gemini-3.8-flash',
    sampleImg,
    async (_url, init) => {
      const parsed = JSON.parse(init.body);
      bodies.push(parsed.generationConfig);
      if (parsed.generationConfig.thinkingConfig) {
        return new Response(JSON.stringify({ error: { message: 'Invalid thinkingConfig' } }), { status: 400 });
      }
      return new Response(makeValidGeminiBody(1), { status: 200 });
    },
    15_000,
    ['gemini-3.8-flash'],
  );
  assert.equal(out.length, 1);
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].thinkingConfig);
  assert.equal(bodies[1].thinkingConfig, undefined);
});

test('normalizeGeminiFinding strips recurring false-positive categories while keeping valid evidence', () => {
  const base = {
    slot: 1,
    quality: 'clear',
    confidence: 0.9,
    reviewReason: null,
    nonCode: null,
    l2Location: null,
    l2Dbm: null,
    l3Dbm: null,
    approved: null,
    cableMeters: null,
    entryFee: null,
    serials: [],
    orderNo: 'P2612231029175484',
    accessNumber: '8801234567',
    jobNon: '8801234567',
  };

  // cable without meters/approved -> stripped to ['other']
  const cableFp = geminiMod.normalizeGeminiFinding({ ...base, categories: ['cable'] });
  assert.deepEqual(cableFp.categories, ['other']);

  // job_details falsely tagged with non, playbox_present, entry_fee -> stripped cleanly
  const jobFp = geminiMod.normalizeGeminiFinding({
    ...base,
    categories: ['job_details', 'non', 'playbox_present', 'entry_fee'],
  });
  assert.deepEqual(jobFp.categories, ['job_details']);

  // Valid findings preserved
  const validCable = geminiMod.normalizeGeminiFinding({ ...base, categories: ['cable'], cableMeters: 110, approved: true });
  assert.deepEqual(validCable.categories, ['cable']);

  const validNon = geminiMod.normalizeGeminiFinding({ ...base, categories: ['non'], nonCode: '8801234567' });
  assert.deepEqual(validNon.categories, ['non']);

  const validEntryFee = geminiMod.normalizeGeminiFinding({ ...base, categories: ['job_details', 'entry_fee'], entryFee: 800 });
  assert.deepEqual(validEntryFee.categories, ['job_details', 'entry_fee']);

  const validPlaybox = geminiMod.normalizeGeminiFinding({
    ...base,
    categories: ['job_details', 'playbox_present'],
    serials: [{ device: 'playbox', value: 'PB123456' }],
  });
  assert.deepEqual(validPlaybox.categories, ['job_details', 'playbox_present']);
});

test('summarizeGemini ranks matching clear photos first in evidenceIds across non, l2, equipment, cable, and entry_fee', () => {
  const job = {
    photoOnly: true,
    fields: { orderNo: '', accessNumber: '', non: '', onu: '', l3: '', cable: '' },
    photoUploadIncomplete: false,
  };
  const evidence = [
    { id: 'ev-non-blurry', category: 'auto', state: 'ready', filename: '1.jpg', checksum: 'c1', fileId: 'f1', mime: 'image/jpeg' },
    { id: 'ev-non-clear', category: 'auto', state: 'ready', filename: '2.jpg', checksum: 'c2', fileId: 'f2', mime: 'image/jpeg' },
    { id: 'ev-l2-unknown', category: 'auto', state: 'ready', filename: '3.jpg', checksum: 'c3', fileId: 'f3', mime: 'image/jpeg' },
    { id: 'ev-l2-match', category: 'auto', state: 'ready', filename: '4.jpg', checksum: 'c4', fileId: 'f4', mime: 'image/jpeg' },
    { id: 'ev-eq-empty', category: 'auto', state: 'ready', filename: '5.jpg', checksum: 'c5', fileId: 'f5', mime: 'image/jpeg' },
    { id: 'ev-eq-serials', category: 'auto', state: 'ready', filename: '6.jpg', checksum: 'c6', fileId: 'f6', mime: 'image/jpeg' },
    { id: 'ev-cable-partial', category: 'auto', state: 'ready', filename: '7.jpg', checksum: 'c7', fileId: 'f7', mime: 'image/jpeg' },
    { id: 'ev-cable-match', category: 'auto', state: 'ready', filename: '8.jpg', checksum: 'c8', fileId: 'f8', mime: 'image/jpeg' },
    { id: 'ev-fee-other', category: 'auto', state: 'ready', filename: '9.jpg', checksum: 'c9', fileId: 'f9', mime: 'image/jpeg' },
    { id: 'ev-fee-match', category: 'auto', state: 'ready', filename: '10.jpg', checksum: 'c10', fileId: 'f10', mime: 'image/jpeg' },
  ];
  const baseFinding = {
    nonCode: null, l2Location: null, l2Dbm: null, l3Dbm: null, approved: null, cableMeters: null, entryFee: null, serials: [],
  };
  const findings = [
    { ...baseFinding, slot: 1, quality: 'blurry', confidence: 0.4, categories: ['non'], nonCode: '8800000000' },
    { ...baseFinding, slot: 2, quality: 'clear', confidence: 0.96, categories: ['non'], nonCode: '8801234567' },
    { ...baseFinding, slot: 3, quality: 'blurry', confidence: 0.5, categories: ['l2'], l2Location: 'unknown', l2Dbm: -24.0 },
    { ...baseFinding, slot: 4, quality: 'clear', confidence: 0.95, categories: ['l2'], l2Location: 'outdoor_pole', l2Dbm: -18.5 },
    { ...baseFinding, slot: 5, quality: 'clear', confidence: 0.9, categories: ['equipment'], serials: [] },
    { ...baseFinding, slot: 6, quality: 'clear', confidence: 0.92, categories: ['equipment'], serials: [{ device: 'onu', value: 'HWTC12345678' }] },
    { ...baseFinding, slot: 7, quality: 'blurry', confidence: 0.5, categories: ['cable'], cableMeters: 50, approved: true },
    { ...baseFinding, slot: 8, quality: 'clear', confidence: 0.95, categories: ['cable'], cableMeters: 110, approved: true },
    { ...baseFinding, slot: 9, quality: 'blurry', confidence: 0.5, categories: ['entry_fee'], entryFee: 0 },
    { ...baseFinding, slot: 10, quality: 'clear', confidence: 0.96, categories: ['entry_fee'], entryFee: 800 },
  ];

  const review = aiReviewMod.summarizeGemini(job, evidence, findings);
  const byCat = Object.fromEntries(review.checks.map((c) => [c.category, c]));
  assert.equal(byCat.non.evidenceIds[0], 'ev-non-clear');
  assert.equal(byCat.l2.evidenceIds[0], 'ev-l2-match');
  assert.equal(byCat.equipment.evidenceIds[0], 'ev-eq-serials');
  assert.equal(byCat.cable.evidenceIds[0], 'ev-cable-match');
  assert.equal(byCat.entry_fee.evidenceIds[0], 'ev-fee-match');
});

test('analyzeGeminiImages wraps every image with [START IMAGE SLOT k OF N] and [END IMAGE SLOT k] markers', async () => {
  geminiMod.resetModelHealthCache();
  let sentParts = null;
  const twoImages = [
    { slot: 1, mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) },
    { slot: 2, mime: 'image/jpeg', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xd9]) },
  ];
  const twoBody = JSON.stringify({
    candidates: [{
      finishReason: 'STOP',
      content: {
        parts: [{
          text: JSON.stringify({
            images: [1, 2].map((slot) => ({
              slot, quality: 'clear', confidence: 0.95, reviewReason: null, categories: ['other'],
              nonCode: null, l2Location: null, l2Dbm: null, l3Dbm: null, approved: null,
              cableMeters: null, entryFee: null, serials: [],
            })),
          }),
        }],
      },
    }],
  });

  await geminiMod.analyzeGeminiImages('AIzaTest', 'gemini-2.5-flash', twoImages, async (_url, init) => {
    sentParts = JSON.parse(init.body).contents[0].parts;
    return new Response(twoBody, { status: 200 });
  }, 15_000, ['gemini-2.5-flash']);

  const texts = sentParts.filter((p) => typeof p.text === 'string').map((p) => p.text);
  assert.ok(texts.includes('[START IMAGE SLOT 1 OF 2]'));
  assert.ok(texts.includes('[END IMAGE SLOT 1]'));
  assert.ok(texts.includes('[START IMAGE SLOT 2 OF 2]'));
  assert.ok(texts.includes('[END IMAGE SLOT 2]'));
});

test('outdoor-only L2 rule rejects indoor and unknown meter locations and keeps outdoor_pole', () => {
  const base = {
    slot: 1, quality: 'clear', confidence: 0.95, reviewReason: null, categories: ['l2'],
    nonCode: null, l3Dbm: null, approved: null, cableMeters: null, entryFee: null, serials: [],
  };
  const outdoor = geminiMod.normalizeGeminiFinding({ ...base, l2Location: 'outdoor_pole', l2Dbm: -18.23 });
  assert.equal(outdoor.l2Dbm, -18.23);
  assert.deepEqual(outdoor.categories, ['l2']);

  const unknownLoc = geminiMod.normalizeGeminiFinding({ ...base, l2Location: 'unknown', l2Dbm: -19.5 });
  assert.equal(unknownLoc.l2Dbm, null);

  const indoor = geminiMod.normalizeGeminiFinding({ ...base, l2Location: 'indoor', l2Dbm: -17.1 });
  assert.equal(indoor.l2Dbm, null);
  assert.ok(!indoor.categories.includes('l2'));

  // summarizeGemini must NOT fill suggestions.U when only unknown/indoor meter photos exist
  const res = aiReviewMod.summarizeGemini(
    { photoOnly: true, fields: {}, photoUploadIncomplete: false },
    [{ id: 'p1', state: 'ready', category: 'other' }],
    [{ ...base, l2Location: 'unknown', l2Dbm: -19.5 }],
  );
  assert.equal(res.suggestions.U, undefined);
  const l2Check = res.checks.find((c) => c.category === 'l2');
  assert.equal(l2Check?.status, 'uncertain');
});

test('L3 underscore names like L3_ROS24156 are accepted for both l3Name (AD) and l3Dbm (AC)', () => {
  const res = aiReviewMod.summarizeGemini(
    { photoOnly: true, fields: {}, photoUploadIncomplete: false },
    [{ id: 'p1', state: 'ready', category: 'other' }],
    [{
      slot: 1, quality: 'clear', confidence: 0.94, reviewReason: null, categories: ['l3'],
      nonCode: null, l2Location: null, l2Dbm: null, l3Dbm: -26.33, l3Name: 'L3_ROS24156',
      approved: null, cableMeters: null, entryFee: null, serials: [],
    }],
  );
  assert.equal(res.photoData?.fields.l3, 'L3_ROS24156');
  assert.equal(res.suggestions.AD, 'L3_ROS24156');
  assert.equal(res.suggestions.AC, -26.33);
  assert.equal(res.suggestions.U, undefined);
  assert.equal(res.checks.find((c) => c.category === 'l3')?.status, 'read');
});

test('auto-promotes lastHealthyModel to front of rotation and clears cooldown on recovery', async () => {
  geminiMod.resetModelHealthCache();
  const img = { slot: 1, mime: 'image/jpeg', bytes: Buffer.from([1, 2, 3]) };
  const fakeFetch1 = async (url) => {
    if (url.includes('gemini-3.5-flash-lite')) {
      return new Response(JSON.stringify({ error: { message: 'Quota exceeded' } }), { status: 429 });
    }
    return new Response(makeValidGeminiBody(1), { status: 200 });
  };
  await geminiMod.analyzeGeminiImages(
    'AIzaDummyKey',
    'gemini-3.5-flash-lite',
    [img],
    fakeFetch1,
    10_000,
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'],
  );
  assert.equal(geminiMod.getActiveGeminiModel(), 'gemini-3.1-flash-lite');
  assert.equal(
    geminiMod.pickRotationOrder('gemini-3.5-flash-lite', ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'])[0],
    'gemini-3.1-flash-lite',
  );
  geminiMod.resetModelHealthCache();
});
