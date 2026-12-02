const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const {
  WIKI_EXCLUDED_DIRS,
  PROJECT_STATUS_ORDER,
  KNOWLEDGE_TYPES,
  VALIDITY_STATES,
  createWikiContractCore
} = require('../src/wiki-contract-core.js');

function makeHarness(initialFiles = {}) {
  const files = new Map();
  const folders = new Set();
  const openedFiles = [];
  const notices = [];
  const commands = [];
  let savedCount = 0;
  let refreshedViews = 0;

  class TFile {
    constructor(filePath, content = '', frontmatter = {}) {
      this.path = filePath;
      this.name = filePath.split('/').pop();
      this.basename = this.name.replace(/\.md$/i, '');
      this.extension = 'md';
      this.stat = { mtime: Date.now() };
      this.content = content;
      this.cache = { frontmatter };
    }
  }

  for (const [p, content] of Object.entries(initialFiles)) {
    files.set(p, new TFile(p, content));
  }

  const plugin = {
    settings: {
      dashboards: [{ id: 'dash-summit-daily', name: '日常工作台', cards: [] }],
      activeDashboardId: 'dash-summit-daily'
    },
    async saveSettings() { savedCount++; },
    refreshViews() { refreshedViews++; },
    addCommand(cmd) { commands.push(cmd); },
    app: {
      vault: {
        adapter: {
          exists: async (p) => files.has(p) || folders.has(p),
          read: async (p) => files.get(p)?.content || ''
        },
        getAbstractFileByPath: (p) => files.get(p) || null,
        getMarkdownFiles: () => [...files.values()],
        createFolder: async (p) => { folders.add(p); },
        create: async (p, content) => {
          if (files.has(p)) throw new Error(`File exists: ${p}`);
          const f = new TFile(p, content);
          files.set(p, f);
          return f;
        },
        read: async (f) => f.content,
        modify: async (f, content) => { f.content = content; }
      },
      metadataCache: {
        getFileCache: (f) => f?.cache || {}
      },
      workspace: {
        getLeaf: () => ({ openFile: async (f) => { openedFiles.push(f.path); } })
      }
    }
  };

  const sandbox = {
    re: {
      TFile,
      Modal: class { constructor(app) { this.app = app; } open() {} close() {} },
      Setting: class {},
      Notice: class { constructor(msg) { notices.push(msg); } },
      normalizePath: (p) => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\//, '')
    },
    bs: class { async onload() {} },
    WIKI_EXCLUDED_DIRS,
    PROJECT_STATUS_ORDER,
    KNOWLEDGE_TYPES,
    VALIDITY_STATES,
    createWikiContractCore,
    console
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/wiki-scaffold.js'), 'utf8'), sandbox);

  const service = sandbox.createWikiScaffoldService(plugin);
  return {
    service,
    plugin,
    files,
    folders,
    openedFiles,
    notices,
    commands,
    sandbox,
    getSavedCount: () => savedCount,
    getRefreshedViews: () => refreshedViews
  };
}

test('initWikiContract creates contract files/folders without overwriting existing ones', async () => {
  const h = makeHarness({ 'CLAUDE.md': '# User custom CLAUDE.md' });
  const res = await h.service.initWikiContract();

  assert.deepEqual(Array.from(res.skipped), ['CLAUDE.md']);
  assert.ok(res.created.includes('_wiki/CONVENTIONS.md'));
  assert.ok(res.created.includes('工作日志'));
  assert.ok(res.created.includes('_收件箱'));
  assert.equal(h.files.get('CLAUDE.md').content, '# User custom CLAUDE.md');
  assert.match(h.files.get('_wiki/CONVENTIONS.md').content, /project_overview/);
});

test('createDepartmentWithDashboard creates folder, adds dashboard with bound cards, and switches activeDashboardId', async () => {
  const h = makeHarness();
  const res = await h.service.createDepartmentWithDashboard('社群部门');

  assert.equal(res.folder, '社群部门');
  assert.ok(h.folders.has('社群部门'));
  const board = h.plugin.settings.dashboards.find(d => d.id === res.dashboardId);
  assert.ok(board);
  assert.equal(board.name, '社群部门');
  assert.deepEqual(Array.from(board.cards, c => c.kind), ['dept-projects', 'dept-recent']);
  assert.equal(board.cards[0].deptProjects.departmentFolder, '社群部门');
  assert.equal(board.cards[1].deptRecent.departmentFolder, '社群部门');
  assert.equal(h.plugin.settings.activeDashboardId, res.dashboardId);
  assert.equal(h.getSavedCount(), 1);
  assert.equal(h.getRefreshedViews(), 1);

  await assert.rejects(() => h.service.createDepartmentWithDashboard('..'), /无效|非法|部门/);
});

test('createProject sanitizes chars, creates _项目总览.md, and refuses duplicate overwrite', async () => {
  const h = makeHarness();
  const file = await h.service.createProject({
    department: '社群部门',
    project: '会员/成长:一期',
    status: '进行中',
    summary: '搭体系',
    progress: '启动',
    nextStep: '写方案'
  });
  assert.equal(file.path, '社群部门/会员-成长-一期/_项目总览.md');
  assert.match(file.content, /type:\s*project_overview/);
  assert.deepEqual(h.openedFiles, ['社群部门/会员-成长-一期/_项目总览.md']);

  await assert.rejects(
    () => h.service.createProject({ department: '社群部门', project: '会员/成长:一期' }),
    /已存在/
  );
});

test('createKnowledgeNote creates note and idempotently links to renamed or default overview', async () => {
  const h = makeHarness();
  const overview = await h.service.createProject({
    department: '社群部门',
    project: '成长体系',
    status: '进行中'
  });
  overview.cache = { frontmatter: { type: 'project_overview', project: '成长体系' } };

  const note = await h.service.createKnowledgeNote({
    department: '社群部门',
    projectFolder: '社群部门/成长体系',
    project: '成长体系',
    type: 'decision',
    title: '积分规则',
    summary: '年度清零',
    linkToOverview: true
  });
  assert.equal(note.path, '社群部门/成长体系/积分规则.md');
  assert.match(note.content, /type:\s*decision/);
  assert.match(overview.content, /- \[\[积分规则\]\]/);

  // Idempotent when called on same content again
  const core = createWikiContractCore();
  const once = overview.content;
  assert.equal(core.appendBacklinkToOverview(once, '积分规则'), once);
});

test('bs.prototype.onload attaches wikiScaffold and registers 4 commands', async () => {
  const h = makeHarness();
  const loaded = new h.sandbox.bs();
  loaded.app = h.plugin.app;
  loaded.settings = h.plugin.settings;
  loaded.saveSettings = h.plugin.saveSettings;
  loaded.refreshViews = h.plugin.refreshViews;
  loaded.addCommand = h.plugin.addCommand;
  await loaded.onload();

  assert.ok(loaded.wikiScaffold);
  assert.deepEqual(
    h.commands.map(c => c.id).sort(),
    ['init-wiki-contract', 'new-department', 'new-knowledge-note', 'new-project']
  );
});
