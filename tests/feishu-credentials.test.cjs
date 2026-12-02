const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { createFeishuCredentialStore, stripSensitiveFields } = require('../src/feishu-credentials.js');

function makeTempCredsPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-creds-'));
  return { dir, filePath: path.join(dir, 'nested', 'credentials.json') };
}

test('save() creates parent dir 0o700 and file 0o600, and getPath() honors custom or env path', () => {
  const { dir, filePath } = makeTempCredsPath();
  try {
    const store = createFeishuCredentialStore(filePath);
    assert.equal(store.getPath(), filePath);

    const saved = store.save({
      domain: 'lark',
      appId: 'cli_123',
      appSecret: 'sec_456',
      userAccessToken: 'u-tok',
      refreshToken: 'ur-tok',
      expiresAt: Date.now() + 7200_000,
      user: { name: '张三', openId: 'ou_abc' }
    });
    assert.equal(saved.version, 1);
    assert.equal(saved.domain, 'lark');
    assert.equal(saved.appId, 'cli_123');
    assert.equal(saved.user.openId, 'ou_abc');

    const parentMode = fs.statSync(path.dirname(filePath)).mode & 0o777;
    const fileMode = fs.statSync(filePath).mode & 0o777;
    assert.equal(parentMode, 0o700);
    assert.equal(fileMode, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('load() returns normalized defaults when missing and throws on corrupt JSON without mutating', () => {
  const { dir, filePath } = makeTempCredsPath();
  try {
    const store = createFeishuCredentialStore(filePath);
    const empty = store.load();
    assert.equal(empty.version, 1);
    assert.equal(empty.domain, 'feishu');
    assert.equal(empty.callbackPort, 17890);
    assert.equal(empty.appId, '');
    assert.equal(store.isConfigured(empty), false);
    assert.equal(store.isAuthorized(empty), false);

    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, '{bad json', 'utf8');
    assert.throws(() => store.load(), /JSON|credentials|格式|解析/i);
    assert.equal(fs.readFileSync(filePath, 'utf8'), '{bad json');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('clearTokens() preserves app config, clearAll() removes file, and needsRefresh() checks expiry skew', () => {
  const { dir, filePath } = makeTempCredsPath();
  try {
    const store = createFeishuCredentialStore(filePath);
    const now = 1_760_000_000_000;
    store.save({
      domain: 'feishu',
      appId: 'cli_a',
      appSecret: 'sec_b',
      callbackPort: 18000,
      userAccessToken: 'u-1',
      refreshToken: 'ur-1',
      expiresAt: now + 200_000,
      refreshExpiresAt: now + 86_400_000,
      user: { name: '李四', openId: 'ou_1' }
    });

    assert.equal(store.isConfigured(), true);
    assert.equal(store.isAuthorized(), true);
    assert.equal(store.needsRefresh(undefined, 300_000, now), true);
    assert.equal(store.needsRefresh(undefined, 100_000, now), false);

    const cleared = store.clearTokens();
    assert.equal(cleared.appId, 'cli_a');
    assert.equal(cleared.appSecret, 'sec_b');
    assert.equal(cleared.callbackPort, 18000);
    assert.equal(cleared.userAccessToken, '');
    assert.equal(cleared.refreshToken, '');
    assert.equal(cleared.expiresAt, 0);
    assert.equal(cleared.user, null);
    assert.equal(store.isConfigured(), true);
    assert.equal(store.isAuthorized(), false);

    store.clearAll();
    assert.equal(fs.existsSync(filePath), false);
    store.clearAll(); // safe no-op
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('stripSensitiveFields() recursively removes Feishu and generic secrets from nested objects/arrays', () => {
  const input = {
    title: 'SummitDesk',
    appId: 'cli_x',
    appSecret: 'sec_x',
    userAccessToken: 'u-x',
    refreshToken: 'ur-x',
    credentials: { anything: 1 },
    dashboards: [
      {
        id: 'd1',
        cards: [
          {
            kind: 'feishu-tasks',
            feishuTasks: { viewMode: 'kanban', access_token: 'leak', refresh_token: 'leak2', openId: 'ou_leak' }
          }
        ]
      }
    ]
  };
  const cleaned = stripSensitiveFields(input);
  assert.equal(cleaned.title, 'SummitDesk');
  assert.equal('appId' in cleaned, false);
  assert.equal('appSecret' in cleaned, false);
  assert.equal('userAccessToken' in cleaned, false);
  assert.equal('refreshToken' in cleaned, false);
  assert.equal('credentials' in cleaned, false);
  assert.deepEqual(cleaned.dashboards[0].cards[0].feishuTasks, { viewMode: 'kanban' });
  // original input not mutated
  assert.equal(input.appSecret, 'sec_x');
});

test('bs.prototype.saveData() wrapper strips secrets before writing Vault data.json', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../src/feishu-credentials.js'), 'utf8');
  const persisted = [];
  class bs {
    async saveData(data) {
      persisted.push(data);
    }
  }
  const sandbox = { bs, require, process, console };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  const plugin = new bs();
  await plugin.saveData({
    title: 'SummitDesk',
    appSecret: 'must-never-leak',
    nested: { userAccessToken: 'u-leak', refreshToken: 'r-leak', safe: 'ok' }
  });
  assert.equal(persisted.length, 1);
  const written = JSON.parse(JSON.stringify(persisted[0]));
  assert.equal('appSecret' in written, false);
  assert.deepEqual(written.nested, { safe: 'ok' });
});

test('backup-reliability core validates SummitDesk card configs and strips Feishu credentials', () => {
  const backupSrc = fs.readFileSync(path.join(__dirname, '../src/backup-reliability.js'), 'utf8');
  const defaults = JSON.parse(fs.readFileSync(path.join(__dirname, '../resources/defaults.json'), 'utf8'));
  const sandbox = {
    Jo: ['clock', 'bookmarks', 'recent', 'feishu-calendar', 'feishu-tasks', 'dept-projects', 'dept-recent'],
    je: defaults,
    gs: class { layoutSection() {} },
    carrotReadingPreset: () => false,
    L: { Setting: class {}, Notice: class {} },
    ls: {},
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(backupSrc, sandbox);

  const core = sandbox.carrotBackupReliabilityCore({
    kinds: sandbox.Jo,
    defaults
  });
  const exported = JSON.parse(core.exportSettings({
    ...defaults,
    appId: 'cli_leak',
    appSecret: 'sec_leak',
    userAccessToken: 'u_leak',
    refreshToken: 'r_leak',
    dashboards: [
      {
        id: 'd-dept',
        name: '社群部门',
        cards: [
          { kind: 'dept-projects', id: 'c1', deptProjects: { departmentFolder: '社群部门', viewMode: 'cards', sortBy: 'default', showArchived: false } },
          { kind: 'dept-recent', id: 'c2', deptRecent: { departmentFolder: '社群部门', count: 12, includeOverviews: false } }
        ]
      }
    ]
  }));
  assert.equal('appId' in exported, false);
  assert.equal('appSecret' in exported, false);
  assert.equal('userAccessToken' in exported, false);
  assert.equal('refreshToken' in exported, false);
  const prepared = core.prepare(defaults, JSON.stringify(exported), true);
  assert.equal(prepared.settings.dashboards[0].cards[0].deptProjects.departmentFolder, '社群部门');
});
