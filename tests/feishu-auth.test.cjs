const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { createFeishuCredentialStore } = require('../src/feishu-credentials.js');
const { FEISHU_USER_SCOPES, createFeishuAuthClient } = require('../src/feishu-auth.js');

function setupStore(initial = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-auth-'));
  const filePath = path.join(dir, 'credentials.json');
  const store = createFeishuCredentialStore(filePath);
  store.save({
    domain: 'feishu',
    appId: 'cli_test_app',
    appSecret: 'sec_test_app',
    callbackPort: 0,
    ...initial
  });
  return { dir, store, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, res => {
      let body = '';
      res.on('data', chunk => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
  });
}

test('FEISHU_USER_SCOPES and endpoints/authorize URL match spec', () => {
  assert.deepEqual(FEISHU_USER_SCOPES, [
    'offline_access',
    'calendar:calendar:readonly',
    'calendar:calendar.event:read',
    'task:task:read',
    'task:task:write',
    'task:tasklist:read',
    'task:section:read',
    'contact:user.base:readonly'
  ]);
  const { store, cleanup } = setupStore();
  try {
    const auth = createFeishuAuthClient({ store, requestUrl: async () => ({ status: 200, json: {} }) });
    assert.deepEqual(auth.getEndpoints('feishu'), {
      authBase: 'https://accounts.feishu.cn',
      apiBase: 'https://open.feishu.cn'
    });
    assert.deepEqual(auth.getEndpoints('lark'), {
      authBase: 'https://accounts.larksuite.com',
      apiBase: 'https://open.larksuite.com'
    });
    const url = new URL(auth.buildAuthorizeUrl({ domain: 'feishu', appId: 'cli_1', port: 17890, state: 'st_abc' }));
    assert.equal(url.origin, 'https://accounts.feishu.cn');
    assert.equal(url.pathname, '/open-apis/authen/v1/authorize');
    assert.equal(url.searchParams.get('client_id'), 'cli_1');
    assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:17890/feishu/callback');
    assert.equal(url.searchParams.get('state'), 'st_abc');
    assert.equal(url.searchParams.get('scope'), FEISHU_USER_SCOPES.join(' '));
  } finally {
    cleanup();
  }
});

test('startOAuthFlow() validates state, exchanges code, fetches user_info, saves tokens, and closes server', async () => {
  const { store, cleanup } = setupStore({ callbackPort: 0 });
  const calls = [];
  let openedUrl = '';
  try {
    const auth = createFeishuAuthClient({
      store,
      openExternal(url) { openedUrl = url; },
      async requestUrl(req) {
        calls.push(req);
        if (req.url.endsWith('/open-apis/authen/v2/oauth/token')) {
          return {
            status: 200,
            json: {
              code: 0,
              access_token: 'u-new-access',
              refresh_token: 'ur-new-refresh',
              expires_in: 7200,
              refresh_token_expires_in: 2592000
            }
          };
        }
        if (req.url.endsWith('/open-apis/authen/v1/user_info')) {
          return {
            status: 200,
            json: { code: 0, data: { name: '张三', open_id: 'ou_zhangsan' } }
          };
        }
        throw new Error(`Unexpected URL: ${req.url}`);
      }
    });

    const flowPromise = auth.startOAuthFlow();
    // Wait briefly until openExternal is called with the actual bound port and state
    for (let i = 0; i < 50 && !openedUrl; i++) await new Promise(r => setTimeout(r, 10));
    assert.ok(openedUrl, 'openExternal should be invoked');
    const authUrl = new URL(openedUrl);
    const redirectUri = authUrl.searchParams.get('redirect_uri');
    const state = authUrl.searchParams.get('state');
    assert.match(state, /^[0-9a-f]{64}$/);
    assert.ok(redirectUri.startsWith('http://127.0.0.1:'));

    const bad = await httpGet(`${redirectUri}?code=abc&state=wrong-state`);
    assert.equal(bad.status, 400);

    const good = await httpGet(`${redirectUri}?code=auth_code_123&state=${state}`);
    assert.equal(good.status, 200);
    assert.match(good.body, /授权成功/);

    const creds = await flowPromise;
    assert.equal(creds.userAccessToken, 'u-new-access');
    assert.equal(creds.refreshToken, 'ur-new-refresh');
    assert.deepEqual(creds.user, { name: '张三', openId: 'ou_zhangsan' });
    assert.equal(store.isAuthorized(), true);
    assert.equal(calls.length, 2);

    // Server should already be closed
    await assert.rejects(() => httpGet(`${redirectUri}?code=x&state=${state}`), /ECONNREFUSED|ECONNRESET/);
  } finally {
    cleanup();
  }
});

test('exchangeManualCode() parses both full redirect URL and raw code', async () => {
  const { store, cleanup } = setupStore();
  try {
    const auth = createFeishuAuthClient({
      store,
      async requestUrl(req) {
        if (req.url.endsWith('/open-apis/authen/v2/oauth/token')) {
          const body = JSON.parse(req.body);
          return {
            status: 200,
            json: {
              code: 0,
              access_token: `u-${body.code}`,
              refresh_token: `ur-${body.code}`,
              expires_in: 7200
            }
          };
        }
        return { status: 200, json: { code: 0, data: { name: '李四', open_id: 'ou_lisi' } } };
      }
    });

    const fromUrl = await auth.exchangeManualCode('http://127.0.0.1:17890/feishu/callback?code=code_from_url&state=abc');
    assert.equal(fromUrl.userAccessToken, 'u-code_from_url');

    const fromRaw = await auth.exchangeManualCode('raw_code_999');
    assert.equal(fromRaw.userAccessToken, 'u-raw_code_999');
  } finally {
    cleanup();
  }
});

test('exchangeManualCode raw code falls back to configured callback redirect_uri and handles refresh_expires_in', async () => {
  const { store, cleanup } = setupStore({ callbackPort: 17890 });
  let capturedBody = null;
  try {
    const auth = createFeishuAuthClient({
      store,
      async requestUrl(req) {
        if (req.url.endsWith('/open-apis/authen/v2/oauth/token')) {
          capturedBody = JSON.parse(req.body);
          return {
            status: 200,
            json: { code: 0, access_token: 'u-ok', refresh_token: 'ur-ok', expires_in: 7200, refresh_expires_in: 1200000 }
          };
        }
        return { status: 200, json: { code: 0, data: { name: '张三', open_id: 'ou_1' } } };
      }
    });
    const creds = await auth.exchangeManualCode('raw_only_code');
    assert.equal(capturedBody.redirect_uri, 'http://127.0.0.1:17890/feishu/callback');
    assert.ok(creds.refreshExpiresAt > Date.now() + 1_000_000_000);
  } finally {
    cleanup();
  }
});

test('transient 5xx during refresh does NOT wipe stored refreshToken', async () => {
  const { store, cleanup } = setupStore({
    userAccessToken: 'u-expiring',
    refreshToken: 'ur-still-valid',
    expiresAt: Date.now() + 30_000
  });
  try {
    const auth = createFeishuAuthClient({
      store,
      async requestUrl() {
        return { status: 503, json: { msg: 'service unavailable' } };
      }
    });
    await assert.rejects(() => auth.getValidAccessToken(), (err) => err && err.code !== 'FEISHU_REAUTH_REQUIRED');
    assert.equal(store.load().refreshToken, 'ur-still-valid');
    assert.equal(store.load().userAccessToken, 'u-expiring');
  } finally {
    cleanup();
  }
});

test('getValidAccessToken() enforces single-flight refresh across 5 concurrent callers', async () => {
  const { store, cleanup } = setupStore({
    userAccessToken: 'u-expiring',
    refreshToken: 'ur-one-time',
    expiresAt: Date.now() + 60_000, // < 5 min skew
    user: { name: '王五', openId: 'ou_w5' }
  });
  let refreshCalls = 0;
  try {
    const auth = createFeishuAuthClient({
      store,
      async requestUrl(req) {
        if (req.url.endsWith('/open-apis/authen/v2/oauth/token')) {
          refreshCalls++;
          await new Promise(r => setTimeout(r, 30));
          return {
            status: 200,
            json: {
              code: 0,
              access_token: 'u-fresh-token',
              refresh_token: 'ur-next-refresh',
              expires_in: 7200
            }
          };
        }
        throw new Error(`Unexpected request: ${req.url}`);
      }
    });

    const tokens = await Promise.all([
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken(),
      auth.getValidAccessToken()
    ]);

    assert.equal(refreshCalls, 1);
    assert.deepEqual(tokens, [
      'u-fresh-token',
      'u-fresh-token',
      'u-fresh-token',
      'u-fresh-token',
      'u-fresh-token'
    ]);
    assert.equal(store.load().refreshToken, 'ur-next-refresh');
  } finally {
    cleanup();
  }
});

test('failed refresh clears tokens (preserving appId/appSecret) and throws FEISHU_REAUTH_REQUIRED', async () => {
  const { store, cleanup } = setupStore({
    userAccessToken: 'u-expiring',
    refreshToken: 'ur-revoked',
    expiresAt: Date.now() + 30_000
  });
  try {
    const auth = createFeishuAuthClient({
      store,
      async requestUrl() {
        return { status: 400, json: { code: 20026, error_description: 'refresh token expired' } };
      }
    });

    await assert.rejects(
      () => auth.getValidAccessToken(),
      err => err && err.code === 'FEISHU_REAUTH_REQUIRED'
    );
    const after = store.load();
    assert.equal(after.appId, 'cli_test_app');
    assert.equal(after.appSecret, 'sec_test_app');
    assert.equal(after.userAccessToken, '');
    assert.equal(after.refreshToken, '');
  } finally {
    cleanup();
  }
});

test('cancelPendingFlow() closes active callback server cleanly', async () => {
  const { store, cleanup } = setupStore({ callbackPort: 0 });
  let openedUrl = '';
  try {
    const auth = createFeishuAuthClient({
      store,
      openExternal(url) { openedUrl = url; },
      requestUrl: async () => ({ status: 200, json: {} })
    });
    const pending = auth.startOAuthFlow();
    for (let i = 0; i < 50 && !openedUrl; i++) await new Promise(r => setTimeout(r, 10));
    const redirectUri = new URL(openedUrl).searchParams.get('redirect_uri');
    auth.cancelPendingFlow();
    await assert.rejects(() => pending, /取消|cancelled/i);
    await assert.rejects(() => httpGet(`${redirectUri}?code=x&state=y`), /ECONNREFUSED|ECONNRESET/);
  } finally {
    cleanup();
  }
});
