/* Feishu OAuth v2 local 127.0.0.1 callback server, manual code fallback, and single-flight token refresh. */
const FEISHU_USER_SCOPES = [
  'offline_access',
  'calendar:calendar:readonly',
  'calendar:calendar.event:read',
  'task:task:read',
  'task:task:write',
  'task:tasklist:read',
  'task:section:read',
  'contact:user.base:readonly'
];

function createFeishuAuthClient({
  store,
  requestUrl,
  openExternal,
  timeoutMs = 180_000
} = {}) {
  if (!store) throw new Error('createFeishuAuthClient requires store');
  const http = require('node:http');
  const crypto = require('node:crypto');

  let inFlightRefresh = null;
  let activeFlow = null;

  function resolveRequestUrl() {
    if (typeof requestUrl === 'function') return requestUrl;
    if (typeof re !== 'undefined' && typeof re.requestUrl === 'function') return re.requestUrl;
    throw new Error('requestUrl transport is not available');
  }

  function getEndpoints(domain = 'feishu') {
    if (domain === 'lark') {
      return {
        authBase: 'https://accounts.larksuite.com',
        apiBase: 'https://open.larksuite.com'
      };
    }
    return {
      authBase: 'https://accounts.feishu.cn',
      apiBase: 'https://open.feishu.cn'
    };
  }

  function buildAuthorizeUrl({ domain = 'feishu', appId, port = 17890, state }) {
    const { authBase } = getEndpoints(domain);
    const redirectUri = `http://127.0.0.1:${port}/feishu/callback`;
    const params = new URLSearchParams({
      client_id: String(appId || ''),
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: FEISHU_USER_SCOPES.join(' '),
      state: String(state || '')
    });
    return `${authBase}/open-apis/authen/v1/authorize?${params.toString()}`;
  }

  async function postJson(url, body, headers = {}) {
    const req = resolveRequestUrl();
    const res = await req({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8', ...headers },
      body: JSON.stringify(body),
      throw: false
    });
    return parseResponseJson(res);
  }

  async function getJson(url, headers = {}) {
    const req = resolveRequestUrl();
    const res = await req({
      url,
      method: 'GET',
      headers,
      throw: false
    });
    return parseResponseJson(res);
  }

  function parseResponseJson(res) {
    let data = res?.json;
    if (!data && typeof res?.text === 'string' && res.text) {
      try { data = JSON.parse(res.text); } catch {}
    }
    return { status: Number(res?.status || 0), data: data || {} };
  }

  function makeReauthError(message) {
    const err = new Error(message || '飞书授权已失效，请重新授权。');
    err.code = 'FEISHU_REAUTH_REQUIRED';
    return err;
  }

  async function fetchUserInfo(apiBase, accessToken) {
    try {
      const { status, data } = await getJson(`${apiBase}/open-apis/authen/v1/user_info`, {
        Authorization: `Bearer ${accessToken}`
      });
      if (status >= 200 && status < 300 && (data.code === 0 || data.code === undefined) && data.data) {
        return {
          name: String(data.data.name || data.data.en_name || ''),
          openId: String(data.data.open_id || '')
        };
      }
    } catch {}
    return null;
  }

  async function exchangeAuthorizationCode(code, redirectUri) {
    const creds = store.load();
    if (!store.isConfigured(creds)) {
      throw new Error('请先在设置中填写飞书 App ID 和 App Secret。');
    }
    const { apiBase } = getEndpoints(creds.domain);
    const payload = {
      grant_type: 'authorization_code',
      client_id: creds.appId,
      client_secret: creds.appSecret,
      code: String(code).trim()
    };
    if (redirectUri) payload.redirect_uri = redirectUri;
    const { status, data } = await postJson(`${apiBase}/open-apis/authen/v2/oauth/token`, payload);
    const tokenData = data.data || data;
    if (status >= 400 || (data.code !== undefined && data.code !== 0) || !tokenData.access_token) {
      const msg = data.error_description || data.msg || `飞书授权换取令牌失败 (HTTP ${status})`;
      throw new Error(msg);
    }
    const now = Date.now();
    const expiresInSec = Number(tokenData.expires_in || 7200);
    const refreshExpiresInSec = Number(tokenData.refresh_token_expires_in || tokenData.refresh_expires_in || 2592000);
    const user = await fetchUserInfo(apiBase, tokenData.access_token);
    return store.save({
      userAccessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || creds.refreshToken || '',
      expiresAt: now + expiresInSec * 1000,
      refreshExpiresAt: now + refreshExpiresInSec * 1000,
      user: user || creds.user
    });
  }

  async function exchangeManualCode(codeOrCallbackUrl) {
    const raw = String(codeOrCallbackUrl || '').trim();
    if (!raw) throw new Error('请输入回调 URL 或授权码 code。');
    let code = raw;
    let redirectUri = '';
    if (/^https?:\/\//i.test(raw) || raw.includes('code=')) {
      const parsed = new URL(raw.startsWith('http') ? raw : `http://127.0.0.1/feishu/callback?${raw.replace(/^\?/, '')}`);
      code = parsed.searchParams.get('code') || '';
      if (parsed.origin && parsed.origin !== 'null' && /^https?:\/\/127\.0\.0\.1/.test(raw)) {
        redirectUri = `${parsed.origin}${parsed.pathname}`;
      }
    }
    if (!code.trim()) throw new Error('未能从输入中解析出授权码 code。');
    if (!redirectUri) {
      const creds = store.load();
      redirectUri = `http://127.0.0.1:${creds.callbackPort || 17890}/feishu/callback`;
    }
    cancelPendingFlow();
    return exchangeAuthorizationCode(code, redirectUri);
  }

  function closeFlowHandle(flow) {
    if (!flow || flow.closed) return;
    flow.closed = true;
    if (flow.timer) {
      clearTimeout(flow.timer);
      flow.timer = null;
    }
    for (const socket of flow.sockets) {
      try { socket.destroy(); } catch {}
    }
    flow.sockets.clear();
    try { flow.server.close(); } catch {}
    if (activeFlow === flow) activeFlow = null;
  }

  function cancelPendingFlow() {
    if (!activeFlow) return;
    const flow = activeFlow;
    closeFlowHandle(flow);
    flow.reject(new Error('飞书授权流程已取消。'));
  }

  function startOAuthFlow() {
    const creds = store.load();
    if (!store.isConfigured(creds)) {
      return Promise.reject(new Error('请先填写飞书 App ID 和 App Secret。'));
    }
    cancelPendingFlow();

    const state = crypto.randomBytes(32).toString('hex');
    const configuredPort = creds.callbackPort === 0 ? 0 : (Number(creds.callbackPort) || 17890);

    return new Promise((resolve, reject) => {
      const sockets = new Set();
      let settled = false;
      const finishResolve = (val) => {
        if (settled) return;
        settled = true;
        closeFlowHandle(flow);
        resolve(val);
      };
      const finishReject = (err) => {
        if (settled) return;
        settled = true;
        closeFlowHandle(flow);
        reject(err);
      };

      const server = http.createServer(async (req, res) => {
        try {
          const parsed = new URL(req.url || '/', 'http://127.0.0.1');
          if (parsed.pathname !== '/feishu/callback') {
            res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
            res.end('Not Found');
            return;
          }
          const errParam = parsed.searchParams.get('error');
          if (errParam) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<!doctype html><html><body><h3>授权被拒绝或取消</h3></body></html>');
            finishReject(new Error(`飞书授权未完成：${errParam}`));
            return;
          }
          const cbState = parsed.searchParams.get('state');
          const code = parsed.searchParams.get('code');
          if (!cbState || cbState !== state || !code) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end('<!doctype html><html><body><h3>无效的授权回调参数（state 校验失败）</h3></body></html>');
            return;
          }
          const boundPort = server.address()?.port || configuredPort;
          const redirectUri = `http://127.0.0.1:${boundPort}/feishu/callback`;
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', Connection: 'close' });
          res.end('<!doctype html><html><head><meta charset="utf-8"><title>SummitDesk 授权成功</title></head><body style="font-family:sans-serif;padding:32px;text-align:center;"><h2>授权成功，可关闭此页面</h2><p>请返回 Obsidian 查看 SummitDesk 工作台。</p></body></html>', () => {
            closeFlowHandle(flow);
          });
          const updated = await exchangeAuthorizationCode(code, redirectUri);
          finishResolve(updated);
        } catch (error) {
          finishReject(error);
        }
      });

      const flow = { server, sockets, timer: null, closed: false, reject: finishReject };
      activeFlow = flow;

      server.on('connection', socket => {
        sockets.add(socket);
        socket.on('close', () => sockets.delete(socket));
      });

      server.on('error', err => {
        finishReject(new Error(`无法启动本地回调服务 (127.0.0.1:${configuredPort})：${err.message}`));
      });

      server.listen(configuredPort, '127.0.0.1', () => {
        const actualPort = server.address().port;
        const authUrl = buildAuthorizeUrl({
          domain: creds.domain,
          appId: creds.appId,
          port: actualPort,
          state
        });
        flow.timer = setTimeout(() => {
          finishReject(new Error('飞书授权超时（3 分钟内未收到回调），可使用手动授权码兜底完成授权。'));
        }, timeoutMs);
        if (typeof flow.timer.unref === 'function') flow.timer.unref();
        try {
          if (typeof openExternal === 'function') {
            openExternal(authUrl);
          } else if (typeof window !== 'undefined' && typeof window.open === 'function') {
            window.open(authUrl, '_blank');
          }
        } catch (err) {
          finishReject(err);
        }
      });
    });
  }

  async function performRefresh() {
    const creds = store.load();
    if (!store.isConfigured(creds) || !creds.refreshToken) {
      store.clearTokens();
      throw makeReauthError('飞书登录已过期且缺少刷新令牌，请重新授权。');
    }
    const { apiBase } = getEndpoints(creds.domain);
    let result;
    try {
      result = await postJson(`${apiBase}/open-apis/authen/v2/oauth/token`, {
        grant_type: 'refresh_token',
        client_id: creds.appId,
        client_secret: creds.appSecret,
        refresh_token: creds.refreshToken
      });
    } catch (error) {
      throw new Error(`刷新飞书访问令牌失败：${error.message}`);
    }
    const { status, data } = result;
    const tokenData = data.data || data;
    if (status === 0 || status === 429 || status >= 500) {
      throw new Error(data.error_description || data.msg || `刷新飞书令牌暂不可用 (HTTP ${status})，请稍后重试。`);
    }
    if (status >= 400 || (data.code !== undefined && data.code !== 0) || !tokenData.access_token) {
      store.clearTokens();
      throw makeReauthError(data.error_description || data.msg || '飞书刷新令牌已失效，请重新授权。');
    }
    const now = Date.now();
    const expiresInSec = Number(tokenData.expires_in || 7200);
    const refreshExpiresInSec = Number(tokenData.refresh_token_expires_in || tokenData.refresh_expires_in || 2592000);
    const updated = store.save({
      userAccessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || creds.refreshToken,
      expiresAt: now + expiresInSec * 1000,
      refreshExpiresAt: now + refreshExpiresInSec * 1000
    });
    return updated.userAccessToken;
  }

  async function forceRefreshAccessToken() {
    if (!inFlightRefresh) {
      inFlightRefresh = performRefresh().finally(() => {
        inFlightRefresh = null;
      });
    }
    return inFlightRefresh;
  }

  async function getValidAccessToken() {
    const creds = store.load();
    if (!creds.userAccessToken && !creds.refreshToken) {
      throw makeReauthError('尚未完成飞书账号授权，请先点击「连接飞书账号」。');
    }
    if (!store.needsRefresh(creds, 300_000) && creds.userAccessToken) {
      return creds.userAccessToken;
    }
    return forceRefreshAccessToken();
  }

  return {
    getEndpoints,
    buildAuthorizeUrl,
    startOAuthFlow,
    exchangeManualCode,
    getValidAccessToken,
    forceRefreshAccessToken,
    cancelPendingFlow
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = { FEISHU_USER_SCOPES, createFeishuAuthClient };
}
