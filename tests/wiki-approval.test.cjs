const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const { WIKI_EXCLUDED_DIRS, createWikiContractCore } = require('../src/wiki-contract-core.js');
const { createWikiApprovalCore } = require('../src/wiki-approval-core.js');

test('wiki-approval-core validates target paths, applies edits, computes line diff, checks staleness, and logs reverse-chronologically', () => {
  const core = createWikiApprovalCore();

  assert.equal(core.validateSafeTargetPath('后勤/供应商/红黑榜.md'), '后勤/供应商/红黑榜.md');
  assert.equal(core.validateSafeTargetPath('IT/新方案'), 'IT/新方案.md');
  assert.throws(() => core.validateSafeTargetPath('../secret.md'), /非法|越界|路径/);
  assert.throws(() => core.validateSafeTargetPath('_待审批/hack.md'), /保留|排除|非法/);
  assert.throws(() => core.validateSafeTargetPath('_收件箱/x.md'), /保留|排除|非法/);

  const orig = '---\ntype: decision\nupdated: "2026-12-01"\n---\n\n# 供应商\n\n- 供应商A：推荐\n';
  const sha = core.sha256Text(orig);
  const patched = core.applyPatchEdits(orig, [
    { mode: 'replace', find: '- 供应商A：推荐', replace: '- 供应商A：暂停合作（延期风险）' },
    { mode: 'append', replace: '## 备注\n\n已核实。' }
  ]);
  assert.match(patched.content, /供应商A：暂停合作/);
  assert.match(patched.content, /已核实。/);

  const diff = core.computeLineDiff('line1\nline2\n', 'line1\nline2-edited\nline3\n');
  assert.ok(diff.some(r => r.kind === 'equal' && r.leftText === 'line1'));
  assert.ok(diff.some(r => r.kind === 'delete' && r.leftText === 'line2'));
  assert.ok(diff.some(r => r.kind === 'insert' && r.rightText === 'line2-edited'));
  assert.ok(diff.some(r => r.kind === 'insert' && r.rightText === 'line3'));

  // Staleness checks
  assert.equal(core.checkActionStaleness({ operation: 'UPDATE', target_path: 'a.md', original_sha256: sha }, orig).isStale, false);
  assert.equal(core.checkActionStaleness({ operation: 'UPDATE', target_path: 'a.md', original_sha256: sha }, orig + 'changed').isStale, true);
  assert.equal(core.checkActionStaleness({ operation: 'UPDATE', target_path: 'a.md', original_sha256: sha }, null).isStale, true);
  assert.equal(core.checkActionStaleness({ operation: 'CREATE', target_path: 'a.md' }, orig).isStale, true);
  assert.equal(core.checkActionStaleness({ operation: 'CREATE', target_path: 'a.md' }, null).isStale, false);

  // Reverse-chronological log
  const contractCore = createWikiContractCore();
  const baseLog = contractCore.buildInitialLogMarkdown();
  const log1 = core.prependLogEntry(baseLog, {
    timestamp: '2026-12-02 14:00:00',
    outcome: 'approved',
    sourceFile: '_收件箱/a.txt',
    archivedTo: '_原始归档/a.txt',
    applied: [{ operation: 'CREATE', target_path: '社群/a.md', ai_summary: '新建' }],
    skipped: []
  });
  const log2 = core.prependLogEntry(log1, {
    timestamp: '2026-12-02 15:00:00',
    outcome: 'approved',
    sourceFile: '_收件箱/b.txt',
    archivedTo: '_原始归档/b.txt',
    applied: [{ operation: 'UPDATE', target_path: '后勤/b.md', ai_summary: '更新' }],
    skipped: []
  });
  assert.ok(log2.indexOf('15:00:00') < log2.indexOf('14:00:00'), 'newer entry must appear first');

  const prompt = core.buildRewritePrompt({ proposal_id: 'prop-1', filePath: '_待审批/prop-1.json' }, '请把预算拆成两篇');
  assert.match(prompt, /按批注重编/);
  assert.match(prompt, /_待审批\/prop-1\.json/);

  // summarizeDiffStats & foldDiffRows
  const longBefore = Array.from({ length: 30 }, (_, idx) => `line-${idx + 1}`).join('\n');
  const longAfter = Array.from({ length: 30 }, (_, idx) => idx === 19 ? 'line-20-updated' : `line-${idx + 1}`).join('\n');
  const longRows = core.computeLineDiff(longBefore, longAfter);
  const stats = core.summarizeDiffStats(longRows);
  assert.equal(stats.added, 1);
  assert.equal(stats.removed, 1);
  assert.equal(stats.unchanged, 29);

  const folded = core.foldDiffRows(longRows, 3);
  const foldHunks = folded.filter(r => r.kind === 'fold');
  assert.equal(foldHunks.length, 2, 'should fold both leading and trailing unchanged spans');
  assert.equal(foldHunks[0].count, 16); // lines 1..16 folded (17,18,19 visible before line 20)
  assert.equal(foldHunks[1].count, 7);  // lines 24..30 folded (21,22,23 visible after line 20)

  const createOnly = core.computeLineDiff('', 'a\nb\nc\nd\ne\nf\ng\nh\n');
  assert.equal(core.foldDiffRows(createOnly, 3).some(r => r.kind === 'fold'), false);

  // pairDiffRows pairs equal lines, aligns delete+insert blocks side by side, and preserves fold hunks
  const paired = core.pairDiffRows(folded);
  assert.equal(paired[0].kind, 'fold');
  const changeRow = paired.find(r => r.kind === 'change');
  assert.ok(changeRow);
  assert.equal(changeRow.left.text, 'line-20');
  assert.equal(changeRow.right.text, 'line-20-updated');
});

test('wiki-approval card renders inbox/staging, blocks stale overwrite, approves (deletes JSON + logs + archives + backlinks), rewrites, and rejects', async () => {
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
    createElFallback: null,
    empty() { this.replaceChildren(); }
  });

  const core = createWikiApprovalCore();
  const contractCore = createWikiContractCore();
  const disk = new Map();
  const folders = new Set(['_收件箱', '_待审批', '_原始归档', '_wiki', '后勤/供应商']);
  const notices = [];
  const copied = [];
  const modals = [];
  const registered = new Map();

  const existingVendorDoc = '---\ntype: decision\n---\n\n# 供应商红黑榜\n\n- 原记录\n';
  const overviewDoc = contractCore.buildProjectOverviewMarkdown({ department: '后勤', project: '供应商' });
  disk.set('后勤/供应商/_项目总览.md', overviewDoc);
  disk.set('后勤/供应商/红黑榜.md', existingVendorDoc);
  disk.set('_wiki/log.md', contractCore.buildInitialLogMarkdown());
  disk.set('_收件箱/口述1.txt', '供应商A本次迟到2小时，建议降级');
  disk.set('_收件箱/口述2.txt', '需要重编的草稿');
  disk.set('_收件箱/口述3.txt', '准备拒绝的废稿');

  disk.set('_待审批/prop-1.json', JSON.stringify({
    proposal_id: 'prop-1',
    status: 'pending',
    source_file: '_收件箱/口述1.txt',
    source_summary: '餐饮复盘与供应商降级',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'a1',
        operation: 'CREATE',
        target_path: '后勤/供应商/复盘记录.md',
        department: '后勤',
        ai_summary: '沉淀本次复盘',
        conflict_warning: null,
        original_sha256: null,
        proposed_content: '---\ntype: log\n---\n\n# 复盘记录\n',
        enabled: true
      },
      {
        action_id: 'a2',
        operation: 'UPDATE',
        target_path: '后勤/供应商/红黑榜.md',
        department: '后勤',
        ai_summary: '更新供应商A评级',
        conflict_warning: '与原推荐状态冲突：建议暂停合作',
        original_sha256: core.sha256Text(existingVendorDoc),
        proposed_content: '---\ntype: decision\n---\n\n# 供应商红黑榜\n\n- 原记录\n- 供应商A：暂停合作\n',
        enabled: true
      }
    ]
  }, null, 2));

  disk.set('_待审批/prop-2.json', JSON.stringify({
    proposal_id: 'prop-2',
    status: 'pending',
    source_file: '_收件箱/口述2.txt',
    source_summary: '待重编提案',
    revision: 1,
    feedback_history: [],
    actions: [
      {
        action_id: 'b1',
        operation: 'CREATE',
        target_path: '后勤/供应商/新文档2.md',
        department: '后勤',
        ai_summary: '新建',
        proposed_content: '# 新文档2\n',
        enabled: true
      }
    ]
  }, null, 2));

  disk.set('_待审批/prop-3.json', JSON.stringify({
    proposal_id: 'prop-3',
    status: 'pending',
    source_file: '_收件箱/口述3.txt',
    source_summary: '待拒绝提案',
    revision: 1,
    feedback_history: [],
    actions: []
  }, null, 2));

  class TFile {
    constructor(p) {
      this.path = p;
      this.name = p.split('/').pop();
      this.basename = this.name.replace(/\.[^.]+$/, '');
      this.extension = this.name.includes('.') ? this.name.split('.').pop() : '';
    }
  }

  const vault = {
    adapter: {
      exists: async (p) => disk.has(p) || folders.has(p),
      read: async (p) => {
        if (!disk.has(p)) throw new Error(`Missing: ${p}`);
        return disk.get(p);
      },
      write: async (p, content) => { disk.set(p, content); },
      remove: async (p) => { disk.delete(p); },
      rename: async (from, to) => {
        const val = disk.get(from);
        disk.delete(from);
        disk.set(to, val);
      },
      list: async (dir) => {
        const prefix = dir.replace(/\/+$/, '') + '/';
        return {
          files: [...disk.keys()].filter(k => k.startsWith(prefix)),
          folders: [...folders].filter(k => k.startsWith(prefix))
        };
      }
    },
    getAbstractFileByPath: (p) => disk.has(p) ? new TFile(p) : null,
    getMarkdownFiles: () => [...disk.keys()].filter(k => k.endsWith('.md')).map(k => new TFile(k)),
    createFolder: async (p) => { folders.add(p); },
    create: async (p, c) => { disk.set(p, c); return new TFile(p); },
    read: async (f) => disk.get(f.path),
    modify: async (f, c) => { disk.set(f.path, c); },
    delete: async (f) => { disk.delete(f.path); }
  };

  const sandbox = {
    window,
    document,
    globalThis: null,
    navigator: { clipboard: { writeText: async (t) => copied.push(t) } },
    re: {
      Modal: class {
        constructor(app) {
          this.app = app;
          this.modalEl = document.createElement('div');
          this.titleEl = this.modalEl.createDiv();
          this.contentEl = this.modalEl.createDiv();
        }
        open() { document.body.append(this.modalEl); modals.push(this); this.onOpen?.(); }
        close() { this.onClose?.(); this.modalEl.remove(); }
      },
      Setting: class {
        constructor(p) { this.el = p.createDiv(); }
        setName() { return this; }
        setDesc() { return this; }
        addText(fn) {
          const inp = this.el.createEl('input', { type: 'text' });
          fn({ inputEl: inp, setValue(v) { inp.value = v ?? ''; return this; }, setPlaceholder() { return this; }, onChange(cb) { inp.addEventListener('input', () => cb(inp.value)); return this; } });
          return this;
        }
      },
      Notice: class { constructor(m) { notices.push(m); } },
      normalizePath: (p) => String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\//, ''),
      setIcon(el, name) { el.setAttribute('data-icon', name); }
    },
    WIKI_EXCLUDED_DIRS,
    createWikiContractCore,
    createWikiApprovalCore,
    summitRegisterCard(def, meta) { registered.set(def.kind, { def, meta }); return def; },
    console, setTimeout, clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/wiki-approval-card.js'), 'utf8'), sandbox);

  const { def } = registered.get('wiki-approval');
  assert.ok(def);
  let rebuildIndexCalls = 0;
  const ctx = {
    plugin: {
      wikiScaffold: {
        rebuildWikiIndex: async () => { rebuildIndexCalls++; }
      }
    },
    app: {
      vault,
      metadataCache: {
        getFileCache: (f) => f?.path === '后勤/供应商/_项目总览.md' ? { frontmatter: { type: 'project_overview', project: '供应商' } } : {}
      }
    }
  };
  const card = def.templates[0].build();
  const container = document.body.createDiv();
  await def.render(ctx, card, container);

  const rebuildBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('重建总目录'));
  assert.ok(rebuildBtn, 'expected rebuild wiki index button in approval toolbar');
  rebuildBtn.click();
  await new Promise(r => setTimeout(r, 10));
  assert.equal(rebuildIndexCalls, 1);

  // Left panel lists inbox + 3 staging proposals, right panel renders prop-1 diff & conflict banner
  assert.match(container.textContent, /口述1\.txt/);
  assert.match(container.textContent, /餐饮复盘与供应商降级/);
  assert.match(container.textContent, /与原推荐状态冲突/);
  const diffTables = container.querySelectorAll('.sd-diff-table');
  assert.equal(diffTables.length, 2, 'prop-1 has CREATE and UPDATE actions');
  assert.equal(diffTables[0].classList.contains('sd-diff-split'), false, 'CREATE defaults to full-width unified diff');
  assert.equal(diffTables[1].classList.contains('sd-diff-split'), true, 'UPDATE defaults to side-by-side split diff');
  assert.ok(container.querySelector('.sd-diff-stats'), 'action header should render +N/-M diff stats');
  assert.ok(container.querySelector('.sd-approval-detail-scroll'), 'scrollable detail wrapper should exist');
  assert.ok(container.querySelector('.sd-approval-decision-bar'), 'sticky decision bar should exist');

  // Sidebar collapse toggle
  const sidebarToggle = container.querySelector('.sd-approval-sidebar-toggle');
  const layoutEl = container.querySelector('.sd-approval-layout');
  assert.ok(sidebarToggle && layoutEl);
  assert.equal(layoutEl.classList.contains('is-sidebar-collapsed'), false);
  sidebarToggle.click();
  assert.equal(layoutEl.classList.contains('is-sidebar-collapsed'), true);
  assert.equal(sidebarToggle.getAttribute('aria-expanded'), 'false');
  sidebarToggle.click();
  assert.equal(layoutEl.classList.contains('is-sidebar-collapsed'), false);

  // Clicking inbox item opens source preview modal
  const inboxItem = container.querySelector('.sd-approval-inbox-item.is-clickable');
  assert.ok(inboxItem, 'inbox item should be clickable for preview');
  inboxItem.click();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(modals.length, 1);
  assert.match(modals[0].contentEl.textContent, /供应商A本次迟到2小时/);
  modals[0].close();

  // Clicking rewrite with empty feedback opens collapsible rewrite drawer without writing JSON
  const rewriteDrawer = container.querySelector('.sd-approval-rewrite-drawer');
  assert.ok(rewriteDrawer, 'collapsible rewrite drawer should exist');
  assert.equal(rewriteDrawer.hidden, true);
  const openRewriteBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('打回重编'));
  openRewriteBtn.click();
  assert.equal(rewriteDrawer.hidden, false);
  assert.equal(JSON.parse(disk.get('_待审批/prop-1.json')).status, 'pending');

  // Simulate stale conflict on disk for prop-1 before approve
  disk.set('后勤/供应商/红黑榜.md', existingVendorDoc + '\n<!-- 外部修改 -->\n');
  const approveBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('确认审批入库'));
  approveBtn.click();
  await new Promise(r => setTimeout(r, 20));
  // Should block because stale and forceOverwrite not checked
  assert.equal(disk.has('_待审批/prop-1.json'), true);
  assert.ok(notices.some(n => /冲突|过期|覆写|已变更/.test(n)));

  // Check forceOverwrite and approve again
  const forceCb = container.querySelector('.sd-approval-force-overwrite');
  assert.ok(forceCb);
  forceCb.checked = true;
  forceCb.dispatchEvent(new window.Event('change'));
  const approveBtn2 = [...container.querySelectorAll('button')].find(b => b.textContent.includes('确认审批入库'));
  approveBtn2.click();
  await new Promise(r => setTimeout(r, 30));

  assert.equal(disk.has('_待审批/prop-1.json'), false, 'approved proposal JSON must be deleted');
  assert.equal(disk.has('_收件箱/口述1.txt'), false, 'approved source must move out of inbox');
  assert.equal(disk.has('_原始归档/口述1.txt'), true, 'approved source must archive');
  assert.match(disk.get('后勤/供应商/复盘记录.md'), /# 复盘记录/);
  assert.match(disk.get('后勤/供应商/红黑榜.md'), /供应商A：暂停合作/);
  assert.match(disk.get('后勤/供应商/_项目总览.md'), /- \[\[复盘记录\]\]/);
  assert.match(disk.get('_wiki/log.md'), /口述1\.txt/);
  assert.equal(rebuildIndexCalls, 2, 'approving proposal should auto-rebuild _wiki/index.md');

  // Test Rewrite on prop-2 (now selected or click prop-2)
  const prop2Row = [...container.querySelectorAll('.sd-approval-queue-item')].find(el => el.textContent.includes('待重编提案'));
  prop2Row?.click();
  await new Promise(r => setTimeout(r, 20));
  const feedbackBox = container.querySelector('.sd-approval-feedback');
  feedbackBox.value = '补充具体预算数字';
  const rewriteBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('打回重编'));
  rewriteBtn.click();
  await new Promise(r => setTimeout(r, 20));

  const prop2After = JSON.parse(disk.get('_待审批/prop-2.json'));
  assert.equal(prop2After.status, 'needs_rewrite');
  assert.equal(prop2After.feedback_history[0].feedback, '补充具体预算数字');
  assert.ok(copied.some(t => t.includes('按批注重编')));

  // Test Reject on prop-3 (with archive checkbox)
  const prop3Row = [...container.querySelectorAll('.sd-approval-queue-item')].find(el => el.textContent.includes('待拒绝提案'));
  prop3Row?.click();
  await new Promise(r => setTimeout(r, 20));
  const rejectArchiveCb = container.querySelector('.sd-approval-reject-archive');
  rejectArchiveCb.checked = true;
  const rejectBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('拒绝'));
  rejectBtn.click();
  await new Promise(r => setTimeout(r, 20));

  assert.equal(disk.has('_待审批/prop-3.json'), false);
  assert.equal(disk.has('_原始归档/已拒绝/口述3.txt'), true);
  assert.match(disk.get('_wiki/log.md'), /已拒绝.*口述3\.txt|拒绝.*口述3\.txt/);

  // cloneConfig & renderEditor
  const cloned = { ...card, id: 'clone-1' };
  def.cloneConfig?.(card, cloned);
  assert.notEqual(cloned.wikiApproval, card.wikiApproval);
  const edEl = document.body.createDiv();
  def.renderEditor(edEl, { card, opts: { save() {} } });
  assert.ok(edEl.querySelectorAll('input').length >= 1);
});

test('wiki-approval folds long unchanged diffs inline and supports ArrowDown queue nav + Ctrl/Cmd+Enter rewrite', async () => {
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
    empty() { this.replaceChildren(); }
  });

  const core = createWikiApprovalCore();
  const baseDoc = Array.from({ length: 24 }, (_, idx) => `row-${idx + 1}`).join('\n');
  const nextDoc = baseDoc.replace('row-20', 'row-20-modified');
  const disk = new Map();
  disk.set('社群/活动/记录.md', baseDoc);
  disk.set('_待审批/p1.json', JSON.stringify({
    proposal_id: 'p1',
    status: 'pending',
    source_file: '_收件箱/1.txt',
    source_summary: '第一条长文档变更',
    actions: [{ action_id: 'a1', operation: 'UPDATE', target_path: '社群/活动/记录.md', original_sha256: core.sha256Text(baseDoc), proposed_content: nextDoc, enabled: true }]
  }));
  disk.set('_待审批/p2.json', JSON.stringify({
    proposal_id: 'p2',
    status: 'pending',
    source_file: '_收件箱/2.txt',
    source_summary: '第二条提案',
    actions: [{ action_id: 'a2', operation: 'CREATE', target_path: '社群/活动/新.md', proposed_content: '# New\n', enabled: true }]
  }));

  const vault = {
    adapter: {
      exists: async (p) => disk.has(p) || p === '_待审批' || p === '_收件箱',
      read: async (p) => disk.get(p),
      write: async (p, c) => { disk.set(p, c); },
      list: async (dir) => ({ files: [...disk.keys()].filter(k => k.startsWith(dir + '/')), folders: [] })
    }
  };
  const registered = new Map();
  const sandbox = {
    window, document, globalThis: null,
    navigator: { clipboard: { writeText: async () => {} } },
    re: {
      Modal: class { constructor(a) { this.app = a; this.modalEl = document.createElement('div'); this.titleEl = this.modalEl.createDiv(); this.contentEl = this.modalEl.createDiv(); } open() {} close() {} },
      Notice: class {},
      normalizePath: p => p,
      setIcon(el, name) { el.setAttribute('data-icon', name); }
    },
    WIKI_EXCLUDED_DIRS, createWikiContractCore, createWikiApprovalCore,
    summitRegisterCard(def) { registered.set(def.kind, def); return def; },
    console, setTimeout, clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/wiki-approval-card.js'), 'utf8'), sandbox);

  const def = registered.get('wiki-approval');
  const container = document.body.createDiv();
  await def.render({ app: { vault } }, def.templates[0].build(), container);

  // Folded diff hunk bar renders in UPDATE split mode by default and expands inline on click
  assert.ok(container.querySelector('.sd-diff-table.sd-diff-split.is-single-action'), 'single UPDATE action defaults to split diff with full height');
  const foldBtn = container.querySelector('.sd-diff-fold-row');
  assert.ok(foldBtn, 'long unchanged diff should render collapsible fold row');
  assert.match(container.textContent, /\+1/);
  assert.match(container.textContent, /-1/);
  foldBtn.click();
  assert.equal(container.querySelector('.sd-diff-fold-row'), null);
  assert.equal(container.querySelector('.sd-diff-text')?.textContent, 'row-1');

  // Can switch UPDATE action between split (双栏) and unified (单栏)
  const unifiedBtn = [...container.querySelectorAll('.sd-mode-seg button')].find(b => b.textContent === '单栏');
  assert.ok(unifiedBtn);
  unifiedBtn.click();
  assert.equal(container.querySelector('.sd-diff-table')?.classList.contains('sd-diff-split'), false);

  // ArrowDown on queue item switches selection to p2
  const firstQ = container.querySelector('.sd-approval-queue-item.is-selected');
  firstQ.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
  await new Promise(r => setTimeout(r, 20));
  assert.match(container.querySelector('.sd-approval-d-title').textContent, /第二条提案/);

  // Ctrl+Enter inside feedback box submits rewrite
  const fb = container.querySelector('.sd-approval-feedback');
  fb.value = '快捷键打回测试';
  fb.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true }));
  await new Promise(r => setTimeout(r, 25));
  const savedP2 = JSON.parse(disk.get('_待审批/p2.json'));
  assert.equal(savedP2.status, 'needs_rewrite');
  assert.equal(savedP2.feedback_history[0].feedback, '快捷键打回测试');
});

test('wiki-approval surfaces patch fallback warnings, >2000 line diff truncation notice, and sets data-sd-dirty on edit', async () => {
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
    empty() { this.replaceChildren(); }
  });

  const core = createWikiApprovalCore();
  const hugeOrig = Array.from({ length: 2050 }, (_, i) => `line-${i + 1}`).join('\n');
  const disk = new Map();
  disk.set('社群/大文档/长页.md', hugeOrig);
  disk.set('_待审批/p-big.json', JSON.stringify({
    proposal_id: 'p-big',
    status: 'pending',
    source_file: '_收件箱/big.txt',
    source_summary: '大文档与回退警告测试',
    actions: [{
      action_id: 'a1',
      operation: 'UPDATE',
      target_path: '社群/大文档/长页.md',
      original_sha256: core.sha256Text(hugeOrig),
      edits: [{ mode: 'replace', find: '不存在的旧文本片段', replace: '文末追加内容' }],
      enabled: true
    }]
  }));

  const vault = {
    adapter: {
      exists: async (p) => disk.has(p) || p === '_待审批' || p === '_收件箱',
      read: async (p) => disk.get(p),
      write: async (p, c) => { disk.set(p, c); },
      list: async (dir) => ({ files: [...disk.keys()].filter(k => k.startsWith(dir + '/')), folders: [] })
    }
  };
  const registered = new Map();
  const sandbox = {
    window, document, globalThis: null,
    navigator: { clipboard: { writeText: async () => {} } },
    re: { Modal: class {}, Notice: class {}, normalizePath: p => p, setIcon() {} },
    WIKI_EXCLUDED_DIRS, createWikiContractCore, createWikiApprovalCore,
    summitRegisterCard(def) { registered.set(def.kind, def); return def; },
    console, setTimeout, clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/wiki-approval-card.js'), 'utf8'), sandbox);

  const def = registered.get('wiki-approval');
  const container = document.body.createDiv();
  await def.render({ app: { vault } }, def.templates[0].build(), container);

  assert.match(container.textContent, /补丁回退警告.*不存在的旧文本片段/);
  const trunc = container.querySelector('.sd-diff-truncated');
  assert.ok(trunc, 'should render explicit truncation notice when file exceeds 2000 lines');
  assert.match(trunc.textContent, /2000/);

  const rootEl = container.querySelector('.sd-wiki-approval');
  assert.equal(rootEl.dataset.sdDirty, undefined);
  const pathInp = container.querySelector('.sd-approval-path-input');
  pathInp.value = '社群/大文档/长页2.md';
  pathInp.dispatchEvent(new window.Event('input'));
  assert.equal(rootEl.dataset.sdDirty, 'true');
});
