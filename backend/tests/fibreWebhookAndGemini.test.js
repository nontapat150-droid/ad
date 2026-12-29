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
