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
    empty() { this.replaceChildren(); }
  });

  const core = createWikiApprovalCore();
  const contractCore = createWikiContractCore();
  const disk = new Map();
  const folders = new Set(['_收件箱', '_待审批', '_原始归档', '_wiki', '后勤/供应商']);
  const notices = [];
  const copied = [];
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
  assert.ok(container.querySelector('.sd-diff-table'), 'visual diff table should render');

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
