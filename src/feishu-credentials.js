/* Local-only Feishu credential store (~/.config/summitdesk/credentials.json) and Vault data.json leak guard. */
const FEISHU_SENSITIVE_KEY_RE = /^(wereadapikey|pat|apikey|appid|appsecret|accesstoken|useraccesstoken|refreshtoken|refreshexpiresat|authtoken|bearertoken|authorization|password|secret|clientsecret|token|openid|credentials)$/i;

function isSensitiveKey(key) {
  return FEISHU_SENSITIVE_KEY_RE.test(String(key || '').replace(/[-_]/g, ''));
}

function stripSensitiveFields(value, seen = new WeakSet()) {
  if (value === null || typeof value !== 'object') return value;
  if (seen.has(value)) return value;
  seen.add(value);
  if (Array.isArray(value)) {
    const out = value.map(item => stripSensitiveFields(item, seen));
    seen.delete(value);
    return out;
  }
  const out = {};
  for (const [key, child] of Object.entries(value)) {
    if (key === '__proto__' || key === 'prototype' || key === 'constructor') continue;
    if (isSensitiveKey(key) || child === undefined) continue;
    out[key] = stripSensitiveFields(child, seen);
  }
  seen.delete(value);
  return out;
}

function normalizeCredentialsRecord(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const domain = src.domain === 'lark' ? 'lark' : 'feishu';
  const portNum = Number(src.callbackPort);
  const callbackPort = Number.isInteger(portNum) && portNum >= 1024 && portNum <= 65535 ? portNum : 17890;
  const user = src.user && typeof src.user === 'object'
    ? { name: String(src.user.name || ''), openId: String(src.user.openId || '') }
    : null;
  return {
    version: 1,
    domain,
    appId: String(src.appId || ''),
    appSecret: String(src.appSecret || ''),
    callbackPort,
    userAccessToken: String(src.userAccessToken || ''),
    refreshToken: String(src.refreshToken || ''),
    expiresAt: Number.isFinite(Number(src.expiresAt)) ? Number(src.expiresAt) : 0,
    refreshExpiresAt: Number.isFinite(Number(src.refreshExpiresAt)) ? Number(src.refreshExpiresAt) : 0,
    user: user && (user.name || user.openId) ? user : null
  };
}

function createFeishuCredentialStore(customPath) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const proc = typeof process !== 'undefined' ? process : (() => { try { return require('node:process'); } catch { return null; } })();

  function getPath() {
    if (customPath && typeof customPath === 'string') return path.resolve(customPath);
    if (proc && proc.env && proc.env.SUMMITDESK_CREDENTIALS_PATH) {
      return path.resolve(proc.env.SUMMITDESK_CREDENTIALS_PATH);
    }
    return path.join(os.homedir(), '.config', 'summitdesk', 'credentials.json');
  }

  function load() {
    const filePath = getPath();
    if (!fs.existsSync(filePath)) return normalizeCredentialsRecord();
    const rawText = fs.readFileSync(filePath, 'utf8');
    let parsed;
    try {
      parsed = JSON.parse(rawText);
    } catch (error) {
      throw new Error(`无法解析本机飞书凭据文件 (${filePath})：${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`本机飞书凭据文件格式无效 (${filePath})：必须是 JSON 对象`);
    }
    return normalizeCredentialsRecord(parsed);
  }

  function writeAtomic(record) {
    const filePath = getPath();
    const dirPath = path.dirname(filePath);
    fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(dirPath, 0o700); } catch {}
    const tmpPath = path.join(dirPath, `.credentials-${proc?.pid || 0}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
    try {
      fs.writeFileSync(tmpPath, JSON.stringify(record, null, 2) + '\n', { mode: 0o600 });
      try { fs.chmodSync(tmpPath, 0o600); } catch {}
      fs.renameSync(tmpPath, filePath);
      try { fs.chmodSync(filePath, 0o600); } catch {}
    } catch (error) {
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      throw error;
    }
    return record;
  }

  function save(partial = {}) {
    const current = load();
    const next = normalizeCredentialsRecord({ ...current, ...(partial || {}) });
    return writeAtomic(next);
  }

  function clearTokens() {
    const current = load();
    const next = normalizeCredentialsRecord({
      ...current,
      userAccessToken: '',
      refreshToken: '',
      expiresAt: 0,
      refreshExpiresAt: 0,
      user: null
    });
    return writeAtomic(next);
  }

  function clearAll() {
    const filePath = getPath();
    try {
      if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
    } catch (error) {
      if (error && error.code !== 'ENOENT') throw error;
    }
  }

  function isConfigured(creds = load()) {
    return Boolean(creds && creds.appId && creds.appSecret);
  }

  function isAuthorized(creds = load()) {
    return Boolean(creds && creds.userAccessToken);
  }

  function needsRefresh(creds = load(), skewMs = 300_000, now = Date.now()) {
    if (!creds) return false;
    if (!creds.userAccessToken) return Boolean(creds.refreshToken);
    if (!creds.expiresAt) return false;
    return now >= Number(creds.expiresAt) - skewMs;
  }

  return {
    getPath,
    load,
    save,
    clearTokens,
    clearAll,
    isConfigured,
    isAuthorized,
    needsRefresh
  };
}

if (typeof bs !== 'undefined' && bs.prototype && typeof bs.prototype.saveData === 'function' && !bs.prototype.__sdSecretGuardInstalled) {
  const prevSaveData = bs.prototype.saveData;
  bs.prototype.saveData = function (data) {
    return prevSaveData.call(this, stripSensitiveFields(data));
  };
  bs.prototype.__sdSecretGuardInstalled = true;
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = {
    createFeishuCredentialStore,
    stripSensitiveFields,
    normalizeCredentialsRecord,
    isSensitiveKey
  };
}
