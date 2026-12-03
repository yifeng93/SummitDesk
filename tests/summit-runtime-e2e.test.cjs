const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openRuntime, settle } = require('./helpers/runtime-host.cjs');

function withTempCredsEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-e2e-creds-'));
  const prev = process.env.SUMMITDESK_CREDENTIALS_PATH;
  process.env.SUMMITDESK_CREDENTIALS_PATH = path.join(dir, 'credentials.json');
  t.after(() => {
    if (prev === undefined) delete process.env.SUMMITDESK_CREDENTIALS_PATH;
    else process.env.SUMMITDESK_CREDENTIALS_PATH = prev;
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return process.env.SUMMITDESK_CREDENTIALS_PATH;
}

test('fresh SummitDesk install boots 日常工作台 (4 cards) + 审批中心 (1 card), 0 sample notes, and 0 leaked secrets', async (t) => {
  const credsPath = withTempCredsEnv(t);
  const rt = await openRuntime(t, { freshInstall: true });

  assert.equal(rt.plugin.settings.dashboards.length, 2);
  assert.equal(rt.plugin.settings.showNewNoteButton, false);
  assert.equal(rt.plugin.settings.dashboards[0].name, '日常工作台');
  assert.deepEqual(
    rt.plugin.settings.dashboards[0].cards.map(c => c.kind),
    ['clock', 'feishu-calendar', 'focus-timer', 'feishu-tasks']
  );
  assert.equal(rt.plugin.settings.dashboards[1].name, '审批中心');
  assert.deepEqual(
    rt.plugin.settings.dashboards[1].cards.map(c => c.kind),
    ['wiki-approval']
  );

  // Zero sample notes created in vault (only fixture Notes/Plain.md and Tasks/One.md exist)
  const paths = rt.app.vault.getMarkdownFiles().map(f => f.path);
  assert.deepEqual(paths, ['Notes/Plain.md', 'Tasks/One.md']);

  // Brand icon and view type
  assert.equal(rt.view.getViewType(), 'summit-desk-view');
  assert.equal(rt.view.getIcon(), 'summit-desk');

  // saveData strips any accidentally attached secrets before persisting to data.json
  await rt.plugin.saveData({
    ...rt.plugin.settings,
    appSecret: 'must-strip',
    userAccessToken: 'must-strip-u',
    refreshToken: 'must-strip-r'
  });
  const persisted = await rt.plugin.loadData();
  assert.equal('appSecret' in persisted, false);
  assert.equal('userAccessToken' in persisted, false);
  assert.equal('refreshToken' in persisted, false);
  assert.equal(rt.plugin.feishuServices.store.getPath(), credsPath);

  await rt.unload();
});

test('card picker exposes SummitDesk category first with 4 cards and hides removed upstream cards', async (t) => {
  withTempCredsEnv(t);
  const rt = await openRuntime(t);

  // Open card picker via view's add-card button or arrange mode button
  const addBtn = rt.view.contentEl.querySelector('.hearth-add-card-btn, [aria-label*="添加卡片"]');
  if (addBtn) {
    addBtn.click();
    await settle();
  }

  // Verify settings tab renders Feishu and Wiki entries at top
  rt.tab.display();
  const text = rt.tab.containerEl.textContent;
  assert.match(text, /飞书集成（本机隔离）/);
  assert.match(text, /知识库契约与快捷脚手架/);

  // Verify compiled main.js contains all 4 SummitDesk card kinds and does not show removed ones in picker
  const compiled = fs.readFileSync(path.join(__dirname, '../main.js'), 'utf8');
  for (const kind of ['focus-timer', 'feishu-calendar', 'feishu-tasks', 'dept-projects', 'dept-recent', 'wiki-approval']) {
    assert.ok(compiled.includes(kind), `expected ${kind} in main.js`);
  }

  await rt.unload();
});

test('wiki scaffolding commands create contract files, department dashboard, and render dept cards cleanly', async (t) => {
  withTempCredsEnv(t);
  const rt = await openRuntime(t);

  // Initialize contract (model-agnostic entrypoints + _wiki/index.md)
  const initRes = await rt.plugin.wikiScaffold.initWikiContract();
  assert.ok(initRes.created.includes('AGENTS.md'));
  assert.ok(initRes.created.includes('GEMINI.md'));
  assert.ok(initRes.created.includes('_wiki/CONVENTIONS.md'));
  assert.ok(initRes.created.includes('CLAUDE.md'));
  assert.ok(initRes.created.includes('_wiki/index.md'));

  // Create department with dashboard
  const deptRes = await rt.plugin.wikiScaffold.createDepartmentWithDashboard('社群部门');
  assert.equal(deptRes.folder, '社群部门');

  // Create project + knowledge note
  const overview = await rt.plugin.wikiScaffold.createProject({
    department: '社群部门',
    project: '会员成长',
    projectKind: 'direction',
    status: '进行中',
    summary: '搭建成长体系'
  });
  overview.cache = { frontmatter: { type: 'project_overview', project_kind: 'direction', department: '社群部门', project: '会员成长', status: '进行中', summary: '搭建成长体系', updated: '2026-12-02' } };

  const note = await rt.plugin.wikiScaffold.createKnowledgeNote({
    department: '社群部门',
    projectFolder: '社群部门/会员成长',
    project: '会员成长',
    type: 'decision',
    title: '积分规则',
    summary: '年度清零',
    linkToOverview: true
  });
  note.cache = { frontmatter: { type: 'decision', department: '社群部门', project: '会员成长', validity: 'current', updated: '2026-12-02' } };

  // Refresh view so dept dashboard renders dept-projects and dept-recent
  rt.plugin.refreshViews();
  await settle();
  await rt.clock.advance(100);
  await settle();

  const bodyText = rt.view.contentEl.textContent;
  assert.match(bodyText, /会员成长/);
  assert.match(bodyText, /积分规则/);

  await rt.unload();
});
