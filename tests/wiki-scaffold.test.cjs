const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const {
  WIKI_EXCLUDED_DIRS,
  PROJECT_STATUS_ORDER,
  PROJECT_KINDS,
  PROJECT_KIND_LABELS,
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
          read: async (p) => files.get(p)?.content || '',
          write: async (p, content) => {
            if (files.has(p)) files.get(p).content = content;
            else files.set(p, new TFile(p, content));
          }
        },
        getAbstractFileByPath: (p) => files.get(p) || null,
        getMarkdownFiles: () => [...files.values()],
        getFiles: () => [...files.values()],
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
    PROJECT_KINDS,
    PROJECT_KIND_LABELS,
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

test('initWikiContract creates AGENTS.md, GEMINI.md, CLAUDE.md, CONVENTIONS.md, LOCAL_RULES.md, log.md, and index.md without overwriting existing ones', async () => {
  const h = makeHarness({ 'CLAUDE.md': '# User custom CLAUDE.md' });
  const res = await h.service.initWikiContract();

  assert.deepEqual(Array.from(res.skipped), ['CLAUDE.md']);
  assert.ok(res.created.includes('AGENTS.md'));
  assert.ok(res.created.includes('GEMINI.md'));
  assert.ok(res.created.includes('_wiki/CONVENTIONS.md'));
  assert.ok(res.created.includes('_wiki/LOCAL_RULES.md'));
  assert.ok(res.created.includes('_wiki/log.md'));
  assert.ok(res.created.includes('_wiki/index.md'));
  assert.ok(res.created.includes('_待审批'));
  assert.ok(res.created.includes('_原始归档'));
  assert.ok(res.created.includes('工作日志'));
  assert.ok(res.created.includes('_收件箱'));
  assert.equal(h.files.get('CLAUDE.md').content, '# User custom CLAUDE.md');
  assert.match(h.files.get('AGENTS.md').content, /_wiki\/index\.md/);
  assert.match(h.files.get('AGENTS.md').content, /_wiki\/LOCAL_RULES\.md/);
  assert.match(h.files.get('_wiki/CONVENTIONS.md').content, /project_kind/);
  assert.match(h.files.get('_wiki/index.md').content, /跨部门可复用模块速查表/);
});

test('upgradeWikiContract updates entrypoints & conventions, rebuilds index.md, and preserves _wiki/LOCAL_RULES.md and _wiki/log.md', async () => {
  const h = makeHarness({
    '_wiki/CONVENTIONS.md': '# old conventions',
    '_wiki/LOCAL_RULES.md': '# 专属脱敏名单\n- 保留我',
    '_wiki/log.md': '# 知识库入库与审批日志\n\n## [2026-12-01] 历史记录\n',
    'CLAUDE.md': '# old claude'
  });
  const res = await h.service.upgradeWikiContract();
  assert.ok(res.updated.includes('AGENTS.md'));
  assert.ok(res.updated.includes('CLAUDE.md'));
  assert.ok(res.updated.includes('GEMINI.md'));
  assert.ok(res.updated.includes('_wiki/CONVENTIONS.md'));
  assert.equal(res.updated.includes('_wiki/LOCAL_RULES.md'), false);
  assert.match(h.files.get('_wiki/LOCAL_RULES.md').content, /保留我/);
  assert.match(h.files.get('_wiki/log.md').content, /2026-12-01/);
  assert.match(h.files.get('_wiki/index.md').content, /知识库全局总目录/);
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

test('createProject sanitizes chars, writes project_kind, creates folder-note <project>.md, updates _wiki/index.md, and refuses duplicate overwrite', async () => {
  const h = makeHarness();
  const file = await h.service.createProject({
    department: '社群部门',
    project: '会员/成长:一期',
    projectKind: 'asset',
    status: '进行中',
    summary: '搭体系',
    progress: '启动',
    nextStep: '写方案'
  });
  assert.equal(file.path, '社群部门/会员-成长-一期/会员-成长-一期.md');
  assert.match(file.content, /type:\s*project_overview/);
  assert.match(file.content, /project_kind:\s*asset/);
  assert.match(file.content, /## 历次活动应用记录表/);
  assert.ok(h.files.has('_wiki/index.md'));
  assert.deepEqual(h.openedFiles, ['社群部门/会员-成长-一期/会员-成长-一期.md']);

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

test('bs.prototype.onload attaches wikiScaffold and registers 7 commands including audit-wiki-health, rebuild-wiki-index & upgrade-wiki-contract', async () => {
  const h = makeHarness({ '游离.md': 'test' });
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
    ['audit-wiki-health', 'init-wiki-contract', 'new-department', 'new-knowledge-note', 'new-project', 'rebuild-wiki-index', 'upgrade-wiki-contract']
  );
  const report = await loaded.wikiScaffold.runWikiHealthAudit();
  assert.equal(report.summary.emptyOrRootStray, 1);
});

test('KnowledgeNoteModal reads metadataCache for TFiles without .cache, syncs project on folder edit, and rejects reserved paths', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>');
  const { document, Element } = dom.window;
  Object.assign(Element.prototype, {
    createEl(tag, opts = {}) {
      const el = document.createElement(tag);
      if (typeof opts === 'string') opts = { cls: opts };
      if (opts.cls) el.className = opts.cls;
      if (opts.text != null) el.textContent = opts.text;
      this.append(el);
      return el;
    },
    createDiv(opts) { return this.createEl('div', opts); },
    empty() { this.replaceChildren(); },
    setText(v) { this.textContent = v; }
  });

  // Real Obsidian TFile has NO .cache or .frontmatter property; only metadataCache.getFileCache(f) returns it
  const realTFile = { path: '社群部门/增长项目/_项目总览.md', basename: '_项目总览', extension: 'md', stat: { mtime: 100 } };
  const createdNotes = [];
  const files = new Map([[realTFile.path, realTFile]]);

  const sandbox = {
    re: {
      TFile: class {},
      Modal: class {
        constructor(app) {
          this.app = app;
          this.modalEl = document.createElement('div');
          this.titleEl = this.modalEl.createDiv();
          this.contentEl = this.modalEl.createDiv();
        }
        open() { document.body.append(this.modalEl); this.onOpen?.(); }
        close() { this.onClose?.(); this.modalEl.remove(); }
      },
      Setting: class {
        constructor(p) { this.el = p.createDiv(); }
        setName() { return this; }
        setDesc() { return this; }
        addText(fn) {
          const inp = this.el.createEl('input');
          fn({ inputEl: inp, setPlaceholder() { return this; }, setValue(v) { inp.value = v ?? ''; return this; }, onChange(cb) { inp.addEventListener('input', () => cb(inp.value)); return this; } });
          return this;
        }
        addDropdown(fn) {
          const sel = this.el.createEl('select');
          fn({ selectEl: sel, addOption(v, l) { const o = sel.createEl('option', { text: l }); o.value = v; return this; }, setValue(v) { sel.value = v; return this; }, onChange(cb) { sel.addEventListener('change', () => cb(sel.value)); return this; } });
          return this;
        }
        addToggle(fn) {
          const tg = this.el.createEl('input');
          fn({ toggleEl: tg, setValue(v) { tg.checked = !!v; return this; }, onChange(cb) { tg.addEventListener('change', () => cb(tg.checked)); return this; } });
          return this;
        }
        addButton(fn) {
          const b = this.el.createEl('button');
          fn({ buttonEl: b, setButtonText(s) { b.textContent = s; return this; }, setCta() { return this; }, setDisabled() { return this; }, onClick(cb) { b.addEventListener('click', cb); return this; } });
          return this;
        }
      },
      Notice: class {},
      normalizePath: (p) => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\//, '')
    },
    bs: class { async onload() {} },
    WIKI_EXCLUDED_DIRS, PROJECT_STATUS_ORDER, PROJECT_KINDS, PROJECT_KIND_LABELS, KNOWLEDGE_TYPES, VALIDITY_STATES,
    createWikiContractCore,
    setTimeout, clearTimeout, console
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/wiki-scaffold.js'), 'utf8'), sandbox);

  const plugin = {
    settings: { dashboards: [] },
    app: {
      vault: {
        adapter: { exists: async (p) => files.has(p) },
        getMarkdownFiles: () => [realTFile],
        getAbstractFileByPath: (p) => files.get(p) || null,
        createFolder: async () => {},
        create: async (p, c) => { createdNotes.push({ path: p, content: c }); return { path: p, basename: '测试笔记' }; },
        read: async () => '## 核心知识页\n',
        modify: async () => {}
      },
      metadataCache: {
        getFileCache: (f) => f === realTFile ? { frontmatter: { type: 'project_overview', project: '增长项目' } } : {}
      },
      workspace: { getLeaf: () => ({ openFile: async () => {} }) }
    }
  };

  const svc = sandbox.createWikiScaffoldService(plugin);
  await assert.rejects(() => svc.createDepartmentWithDashboard('_wiki'), /保留|排除|非法|无效/);
  await assert.rejects(() => svc.createKnowledgeNote({ department: '社群部门', projectFolder: '社群部门/../_wiki', title: '越权' }), /无效|非法|路径|排除/);

  svc.openKnowledgeNoteModal('社群部门');
  const inputs = [...document.body.querySelectorAll('input')];
  // 1st text input: department, 2nd text input: projectFolder, 3rd text input: title
  assert.equal(inputs[1]?.value || '', '社群部门/增长项目');
  // Change projectFolder to another folder and verify frontmatter project syncs
  inputs[1].value = '社群部门/新项目B';
  inputs[1].dispatchEvent(new dom.window.Event('input'));
  inputs[2].value = '测试笔记';
  inputs[2].dispatchEvent(new dom.window.Event('input'));
  const createBtn = [...document.body.querySelectorAll('button')].find(b => b.textContent.includes('创建知识页'));
  createBtn.click();
  await new Promise(r => setTimeout(r, 15));
  const userNotes = createdNotes.filter(n => n.path !== '_wiki/index.md');
  assert.equal(userNotes.length, 1);
  assert.match(userNotes[0].content, /project:\s*"新项目B"/);
  assert.ok(createdNotes.some(n => n.path === '_wiki/index.md'));
});
