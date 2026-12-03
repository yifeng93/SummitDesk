const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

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

function makeEnv(files) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://vault.invalid/' });
  const { window } = dom;
  const { document, Element } = window;
  Object.assign(Element.prototype, {
    createEl(tag, opts = {}) {
      const el = document.createElement(tag);
      if (typeof opts === 'string') opts = { cls: opts };
      if (opts.cls) el.className = opts.cls;
      if (opts.text != null) el.textContent = opts.text;
      for (const [k, v] of Object.entries(opts.attr || {})) el.setAttribute(k, v);
      for (const k of ['type', 'value', 'placeholder']) if (opts[k] != null) el[k] = opts[k];
      this.append(el);
      return el;
    },
    createDiv(opts) { return this.createEl('div', opts); },
    createSpan(opts) { return this.createEl('span', opts); },
    empty() { this.replaceChildren(); },
    setText(v) { this.textContent = v; }
  });

  const registered = new Map();
  const openedFiles = [];
  const modals = [];
  const fmUpdates = [];
  let newProjectCalls = [];
  let newNoteCalls = [];
  let rebuildIndexCalls = 0;

  class Modal {
    constructor(app) {
      this.app = app;
      this.modalEl = document.createElement('div');
      this.titleEl = this.modalEl.createDiv();
      this.contentEl = this.modalEl.createDiv();
    }
    open() { document.body.append(this.modalEl); modals.push(this); this.onOpen?.(); }
    close() { this.onClose?.(); this.modalEl.remove(); }
  }

  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv('setting-item');
      this.nameEl = this.settingEl.createDiv('setting-item-name');
      this.descEl = this.settingEl.createDiv('setting-item-description');
    }
    setName(s) { this.nameEl.textContent = s; return this; }
    setDesc(s) { this.descEl.textContent = s; return this; }
    addText(fn) {
      const inp = this.settingEl.createEl('input', { type: 'text' });
      fn({ inputEl: inp, setValue(v) { inp.value = v ?? ''; return this; }, setPlaceholder(p) { inp.placeholder = p; return this; }, onChange(cb) { inp.addEventListener('input', () => cb(inp.value)); return this; } });
      return this;
    }
    addDropdown(fn) {
      const sel = this.settingEl.createEl('select');
      fn({ selectEl: sel, addOption(v, l) { const o = sel.createEl('option', { text: l }); o.value = v; return this; }, setValue(v) { sel.value = v ?? ''; return this; }, onChange(cb) { sel.addEventListener('change', () => cb(sel.value)); return this; } });
      return this;
    }
    addToggle(fn) {
      const tg = this.settingEl.createEl('input', { type: 'checkbox' });
      fn({ toggleEl: tg, setValue(v) { tg.checked = !!v; return this; }, onChange(cb) { tg.addEventListener('change', () => cb(tg.checked)); return this; } });
      return this;
    }
    addButton(fn) {
      const b = this.settingEl.createEl('button', { type: 'button' });
      fn({ buttonEl: b, setButtonText(s) { b.textContent = s; return this; }, setCta() { return this; }, onClick(cb) { b.addEventListener('click', cb); return this; } });
      return this;
    }
  }

  const re = { Modal, Setting, Notice: class {}, setIcon(el, name) { el.setAttribute('data-icon', name); } };
  const app = {
    vault: {
      getMarkdownFiles: () => files.filter(f => f.extension === 'md'),
      getFiles: () => files,
      read: async (f) => f.content || '',
      modify: async (f, text) => { f.content = text; }
    },
    metadataCache: {
      getFileCache: (f) => f?.cache || {}
    },
    workspace: {
      getLeaf: () => ({ openFile: async (f) => { openedFiles.push(f.path); } })
    },
    fileManager: {
      async processFrontMatter(file, updater) {
        fmUpdates.push(file.path);
        if (!file.cache) file.cache = {};
        if (!file.cache.frontmatter) file.cache.frontmatter = {};
        updater(file.cache.frontmatter);
      }
    }
  };

  const ctx = {
    app,
    plugin: {
      wikiScaffold: {
        openProjectModal: (dept) => newProjectCalls.push(dept),
        openKnowledgeNoteModal: (dept, folder) => newNoteCalls.push({ dept, folder }),
        rebuildWikiIndex: async () => { rebuildIndexCalls++; }
      }
    }
  };

  const sandbox = {
    window, document, globalThis: null, re,
    require: (id) => id === 'obsidian' ? re : require(id),
    summitRegisterCard(def, meta) { registered.set(def.kind, { def, meta }); return def; },
    WIKI_EXCLUDED_DIRS, PROJECT_STATUS_ORDER, PROJECT_KINDS, PROJECT_KIND_LABELS, KNOWLEDGE_TYPES, VALIDITY_STATES,
    createWikiContractCore,
    console, setTimeout, clearTimeout, Date
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/dept-projects-card.js'), 'utf8'), sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/dept-recent-card.js'), 'utf8'), sandbox);

  return { dom, window, document, registered, openedFiles, modals, fmUpdates, newProjectCalls, newNoteCalls, getRebuildIndexCalls: () => rebuildIndexCalls, ctx };
}

test('dept-projects renders active projects, collapses archived, expands sub-notes, opens note, and quick-updates frontmatter', async () => {
  const files = [
    {
      path: '社群部门/会员成长/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 200 },
      cache: {
        frontmatter: {
          type: 'project_overview',
          department: '社群部门',
          project: '会员成长',
          status: '进行中',
          pinned: false,
          summary: '搭建会员体系',
          progress: '首期完成',
          next_step: '上线积分',
          updated: '2026-12-01'
        }
      }
    },
    {
      path: '社群部门/会员成长/积分规则.md',
      basename: '积分规则',
      extension: 'md',
      stat: { mtime: 250 },
      cache: { frontmatter: { type: 'decision', project: '会员成长', validity: 'current', updated: '2026-12-01' } }
    },
    {
      path: '社群部门/旧活动/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 100 },
      cache: { frontmatter: { type: 'project_overview', department: '社群部门', project: '旧活动', status: '已归档', updated: '2026-10-01' } }
    }
  ];

  const env = makeEnv(files);
  const { def } = env.registered.get('dept-projects');
  const container = env.document.body.createDiv();
  const card = { kind: 'dept-projects', deptProjects: { departmentFolder: '社群部门', viewMode: 'cards', sortBy: 'default', showArchived: false } };

  await def.render(env.ctx, card, container);
  assert.match(container.textContent, /会员成长/);
  assert.doesNotMatch(container.textContent, /旧活动/);

  // Toggle archived
  const archBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('已归档 (1)'));
  assert.ok(archBtn);
  archBtn.click();
  assert.match(container.textContent, /旧活动/);

  // Expand sub-notes badge & verify scrollable body + aria-expanded
  assert.ok(container.querySelector('.sd-projects-body'), 'projects grid should sit inside scrollable .sd-projects-body');
  const subBtn = container.querySelector('.sd-subnotes-badge');
  assert.ok(subBtn);
  assert.equal(subBtn.getAttribute('aria-expanded'), 'false');
  assert.match(subBtn.textContent, /1 篇知识页/);
  subBtn.click();
  assert.equal(subBtn.getAttribute('aria-expanded'), 'true');
  assert.match(container.textContent, /积分规则/);
  container.querySelector('.sd-subnote-link').click();
  assert.ok(env.openedFiles.includes('社群部门/会员成长/积分规则.md'));

  // Quick-update modal updates frontmatter via processFrontMatter
  const editBtn = container.querySelector('.sd-project-quick-edit');
  assert.ok(editBtn);
  editBtn.click();
  assert.equal(env.modals.length, 1);
  const modal = env.modals[0];
  const inputs = modal.contentEl.querySelectorAll('input[type="text"]');
  inputs[0].value = '更新后的简介';
  inputs[0].dispatchEvent(new env.window.Event('input'));
  const saveBtn = [...modal.contentEl.querySelectorAll('button')].find(b => b.textContent.includes('保存'));
  saveBtn.click();
  await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(env.fmUpdates, ['社群部门/会员成长/_项目总览.md']);
  assert.equal(files[0].cache.frontmatter.summary, '更新后的简介');
  assert.match(files[0].cache.frontmatter.updated, /^\d{4}-\d{2}-\d{2}$/);

  // renderEditor(containerEl, editorModal)
  const editorEl = env.document.body.createDiv();
  let saved = 0;
  def.renderEditor(editorEl, { card, opts: { save: () => { saved++; } } });
  const deptInput = editorEl.querySelector('input[type="text"]');
  deptInput.value = '产品部门';
  deptInput.dispatchEvent(new env.window.Event('input'));
  assert.equal(card.deptProjects.departmentFolder, '产品部门');
  assert.equal(saved, 1);
});

test('dept-recent hides overviews & inactive notes by default, collapses to latest 1 item, expands in place without new-note button, and honors renderEditor order', async () => {
  const files = [
    {
      path: '社群部门/会员成长/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 300 },
      cache: { frontmatter: { type: 'project_overview', project: '会员成长', updated: '2026-12-02' } }
    },
    {
      path: '社群部门/会员成长/现行规范.md',
      basename: '现行规范',
      extension: 'md',
      stat: { mtime: 200 },
      cache: { frontmatter: { type: 'topic', project: '会员成长', validity: 'current', updated: '2026-12-02' } }
    },
    {
      path: '社群部门/会员成长/次新规范.md',
      basename: '次新规范',
      extension: 'md',
      stat: { mtime: 180 },
      cache: { frontmatter: { type: 'topic', project: '会员成长', validity: 'current', updated: '2026-12-01' } }
    },
    {
      path: '社群部门/会员成长/旧版规范.md',
      basename: '旧版规范',
      extension: 'md',
      stat: { mtime: 150 },
      cache: { frontmatter: { type: 'decision', project: '会员成长', validity: 'superseded', updated: '2026-11-20' } }
    }
  ];

  const env = makeEnv(files);
  const { def } = env.registered.get('dept-recent');
  const grid = env.document.body.createDiv('hearth-grid');
  grid.style.minHeight = '760px';
  const cardWrapper = grid.createDiv('hearth-card');
  cardWrapper.style.top = '652px';
  cardWrapper.style.height = '104px';
  const container = cardWrapper.createDiv();
  const card = { kind: 'dept-recent', deptRecent: { departmentFolder: '社群部门', count: 12, includeOverviews: false, includeInactive: false } };

  await def.render(env.ctx, card, container);
  assert.doesNotMatch(container.textContent, /新建知识页/, 'should not render + 新建知识页 button');
  assert.match(container.textContent, /现行规范/);
  assert.doesNotMatch(container.textContent, /次新规范/, 'collapsed mode shows only latest 1 item');
  assert.doesNotMatch(container.textContent, /_项目总览/);
  assert.doesNotMatch(container.textContent, /旧版规范/);

  // Click expand -> shows all items, inactive toggle, and temporarily grows card height
  const expandBtn = container.querySelector('.sd-recent-expand-toggle');
  assert.ok(expandBtn);
  assert.match(expandBtn.textContent, /展开全部 \(2\)/);
  expandBtn.click();
  assert.match(container.textContent, /次新规范/);
  assert.equal(cardWrapper.style.height, '380px');
  assert.equal(grid.style.minHeight, '1032px');

  const toggle = container.querySelector('.sd-recent-inactive-toggle');
  assert.ok(toggle);
  toggle.click();
  assert.match(container.textContent, /旧版规范/);
  assert.ok(container.querySelector('.sd-note-inactive'));

  // Collapse restores original height
  const collapseBtn = container.querySelector('.sd-recent-expand-toggle');
  assert.equal(collapseBtn.textContent, '收起');
  collapseBtn.click();
  assert.doesNotMatch(container.textContent, /次新规范/);
  assert.equal(cardWrapper.style.height, '104px');
  assert.equal(grid.style.minHeight, '760px');

  // renderEditor(containerEl, editorModal)
  const editorEl = env.document.body.createDiv();
  let saved = 0;
  def.renderEditor(editorEl, { card, opts: { save: () => { saved++; } } });
  const deptInput = editorEl.querySelector('input[type="text"]');
  deptInput.value = '研发部门';
  deptInput.dispatchEvent(new env.window.Event('input'));
  assert.equal(card.deptRecent.departmentFolder, '研发部门');
  assert.equal(saved, 1);

  const clonedRecent = { ...card, id: 'c-recent-2' };
  def.cloneConfig?.(card, clonedRecent);
  assert.ok(clonedRecent.deptRecent);
  assert.notEqual(clonedRecent.deptRecent, card.deptRecent);
});

test('dept-projects lists project attachments and syncs unlinked attachments into _项目总览.md', async () => {
  const overviewFile = {
    path: '后勤/场地/_项目总览.md',
    basename: '_项目总览',
    extension: 'md',
    stat: { mtime: 200 },
    content: '---\ntype: project_overview\nproject: "场地"\nstatus: 进行中\n---\n\n## 项目附件\n\n',
    cache: { frontmatter: { type: 'project_overview', project: '场地', status: '进行中' }, links: [] }
  };
  const pdfFile = { path: '后勤/场地/附件/报价单.pdf', name: '报价单.pdf', basename: '报价单', extension: 'pdf', stat: { mtime: 210 } };
  const jpgFile = { path: '后勤/场地/附件/现场图.jpg', name: '现场图.jpg', basename: '现场图', extension: 'jpg', stat: { mtime: 220 } };

  const env = makeEnv([overviewFile, pdfFile, jpgFile]);
  const { def } = env.registered.get('dept-projects');
  const container = env.document.body.createDiv();
  const card = { kind: 'dept-projects', deptProjects: { departmentFolder: '后勤', viewMode: 'cards', sortBy: 'default', showArchived: false } };

  await def.render(env.ctx, card, container);
  assert.match(container.textContent, /2 个附件/);
  const syncBtn = container.querySelector('.sd-sync-attachments-btn');
  assert.ok(syncBtn, 'expected 1-click sync attachments button');
  assert.match(syncBtn.textContent, /同步 2 个未关联附件/);

  syncBtn.click();
  await new Promise(r => setTimeout(r, 20));
  assert.match(overviewFile.content, /- \[\[报价单\.pdf\]\]/);
  assert.match(overviewFile.content, /- \[\[现场图\.jpg\]\]/);
  assert.ok(env.getRebuildIndexCalls() >= 1, 'syncing attachments should rebuild _wiki/index.md');
});

test('dept-projects filters by project_kind, renders kind badges, and persists project_kind via quick update', async () => {
  const files = [
    {
      path: '社群/社群思考/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 300 },
      cache: { frontmatter: { type: 'project_overview', project: '社群思考', project_kind: 'direction', status: '进行中' } }
    },
    {
      path: '社群/春季沙龙/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 250 },
      cache: { frontmatter: { type: 'project_overview', project: '春季沙龙', project_kind: 'initiative', status: '进行中' } }
    },
    {
      path: '社群/模块-破冰/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 200 },
      cache: { frontmatter: { type: 'project_overview', project: '模块-破冰', project_kind: 'asset', status: '进行中' } }
    }
  ];

  const env = makeEnv(files);
  const { def } = env.registered.get('dept-projects');
  const container = env.document.body.createDiv();
  const card = { kind: 'dept-projects', deptProjects: { departmentFolder: '社群', viewMode: 'cards', sortBy: 'default', showArchived: false } };

  await def.render(env.ctx, card, container);
  assert.equal(container.querySelectorAll('.sd-kind-badge').length, 3);
  assert.ok(container.querySelector('.sd-status-filter.sd-seg-group'), 'status filters should use connected segmented group');
  const kindSelect = container.querySelector('.sd-kind-select');
  assert.ok(kindSelect, 'kind filter should render as compact select inside toolbar');
  assert.ok(container.querySelector('.sd-project-title')?.getAttribute('title'), 'project title should expose hover tooltip');

  kindSelect.value = 'asset';
  kindSelect.dispatchEvent(new env.window.Event('change'));
  assert.match(container.textContent, /模块-破冰/);
  assert.doesNotMatch(container.textContent, /春季沙龙/);
  assert.doesNotMatch(container.textContent, /社群思考/);

  // Quick-update changes project_kind and calls rebuildWikiIndex
  container.querySelector('.sd-project-quick-edit').click();
  const modal = env.modals[0];
  const sel = [...modal.contentEl.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'direction'));
  assert.ok(sel, 'expected project_kind dropdown in QuickUpdateProjectModal');
  sel.value = 'direction';
  sel.dispatchEvent(new env.window.Event('change'));
  const saveBtn = [...modal.contentEl.querySelectorAll('button')].find(b => b.textContent.includes('保存'));
  saveBtn.click();
  await new Promise(r => setTimeout(r, 20));
  assert.ok(files[2].cache.frontmatter.project_kind === 'direction');
  assert.ok(env.getRebuildIndexCalls() >= 1);
});

test('whole-row clicks on .sd-subnote-row and .sd-recent-row open target files cleanly', async () => {
  const files = [
    {
      path: '社群/会员成长/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 200 },
      cache: { frontmatter: { type: 'project_overview', project: '会员成长', status: '进行中' } }
    },
    {
      path: '社群/会员成长/积分规则.md',
      basename: '积分规则',
      extension: 'md',
      stat: { mtime: 300 },
      cache: { frontmatter: { type: 'decision', project: '会员成长', validity: 'current', updated: '2026-12-02' } }
    }
  ];

  const env = makeEnv(files);
  const { def: projDef } = env.registered.get('dept-projects');
  const pContainer = env.document.body.createDiv();
  await projDef.render(env.ctx, { kind: 'dept-projects', deptProjects: { departmentFolder: '社群', viewMode: 'cards', sortBy: 'default', showArchived: false } }, pContainer);
  pContainer.querySelector('.sd-subnotes-badge').click();
  const subRow = pContainer.querySelector('.sd-subnote-row');
  assert.ok(subRow);
  subRow.click();
  assert.equal(env.openedFiles.length, 1);
  assert.equal(env.openedFiles[0], '社群/会员成长/积分规则.md');

  const { def: recDef } = env.registered.get('dept-recent');
  const rContainer = env.document.body.createDiv();
  await recDef.render(env.ctx, { kind: 'dept-recent', deptRecent: { departmentFolder: '社群', count: 12 } }, rContainer);
  const recRow = rContainer.querySelector('.sd-recent-row');
  assert.ok(recRow);
  assert.equal(recRow.querySelector('.sd-recent-title')?.getAttribute('title'), '积分规则');
  recRow.click();
  assert.equal(env.openedFiles.length, 2);
  assert.equal(env.openedFiles[1], '社群/会员成长/积分规则.md');
});
