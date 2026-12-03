const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');
const { createFeishuCredentialStore } = require('../src/feishu-credentials.js');
const { FEISHU_USER_SCOPES } = require('../src/feishu-auth.js');

function makeSettingsEnv() {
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
    addClass(...names) { this.classList.add(...names); }
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-settings-'));
  const store = createFeishuCredentialStore(path.join(tmpDir, 'credentials.json'));
  const local = new Map();
  const notices = [];
  const scaffoldCalls = [];
  let testConnCalled = 0;

  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv('setting-item');
      this.nameEl = this.settingEl.createDiv('setting-item-name');
      this.descEl = this.settingEl.createDiv('setting-item-description');
    }
    setName(s) { this.nameEl.textContent = s; return this; }
    setDesc(s) { this.descEl.textContent = s; return this; }
    setHeading() { this.settingEl.dataset.heading = 'true'; return this; }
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
    addButton(fn) {
      const b = this.settingEl.createEl('button', { type: 'button' });
      fn({ buttonEl: b, setButtonText(s) { b.textContent = s; return this; }, setCta() { return this; }, setWarning() { return this; }, setDisabled(d) { b.disabled = !!d; return this; }, onClick(cb) { b.addEventListener('click', cb); return this; } });
      return this;
    }
  }

  class gs {
    constructor(app, plugin) {
      this.app = app;
      this.plugin = plugin;
      this.containerEl = document.body.createDiv();
    }
    activeRoute() { return local.get('hearth-settings-tab') || 'index'; }
    navigate(route) { local.set('hearth-settings-tab', route); this.renderInto(this.containerEl); }
    renderIndex(container) {
      container.empty();
      container.createDiv({ cls: 'hearth-settings-index-head', text: 'SummitDesk' });
      container.createDiv({ cls: 'hearth-settings-index-row', text: '原有设置项' });
    }
    renderInto(container) {
      if (this.activeRoute() === 'index') this.renderIndex(container);
    }
    hide() {}
  }

  const re = {
    Setting,
    Notice: class { constructor(msg) { notices.push(msg); } },
    setIcon(el, name) { el.setAttribute('data-icon', name); }
  };

  const files = new Set(['_wiki/CONVENTIONS.md']);
  const app = {
    loadLocalStorage: (k) => local.get(k),
    saveLocalStorage: (k, v) => local.set(k, v),
    vault: {
      adapter: { exists: async (p) => files.has(p) }
    }
  };
  const plugin = {
    feishuServices: {
      store,
      auth: {
        startOAuthFlow: async () => store.save({ userAccessToken: 'u-ok', user: { name: '张三', openId: 'ou_1' } }),
        exchangeManualCode: async () => store.save({ userAccessToken: 'u-manual', user: { name: '张三', openId: 'ou_1' } })
      },
      api: {
        getPrimaryCalendar: async () => { testConnCalled++; return { calendarId: 'cal_1', summary: '主日历' }; }
      }
    },
    wikiScaffold: {
      initWikiContract: async () => { scaffoldCalls.push('init'); return { created: ['CLAUDE.md'], skipped: ['_wiki/CONVENTIONS.md'] }; },
      openDepartmentModal: () => scaffoldCalls.push('dept'),
      openProjectModal: () => scaffoldCalls.push('proj'),
      openKnowledgeNoteModal: () => scaffoldCalls.push('note')
    }
  };

  const sandbox = {
    window, document, globalThis: null, gs, re,
    FEISHU_USER_SCOPES,
    require: (id) => id === 'obsidian' ? re : require(id),
    console, setTimeout, clearTimeout
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/summit-settings.js'), 'utf8'), sandbox);

  const tab = new gs(app, plugin);
  return {
    dom, window, document, tab, store, notices, scaffoldCalls,
    getTestConnCalled: () => testConnCalled,
    cleanup: () => fs.rmSync(tmpDir, { recursive: true, force: true })
  };
}

test('settings index places Feishu and Wiki entries at top and routes render full controls', async () => {
  const env = makeSettingsEnv();
  try {
    env.tab.renderIndex(env.tab.containerEl);
    const rows = [...env.tab.containerEl.querySelectorAll('.hearth-settings-index-row')];
    assert.match(rows[0].textContent, /飞书集成（本机隔离）/);
    assert.match(rows[1].textContent, /知识库契约与快捷脚手架/);

    // Navigate to Feishu route
    env.tab.navigate('feishu');
    await new Promise(r => setTimeout(r, 15));
    const feishuText = env.tab.containerEl.textContent;
    assert.match(feishuText, /credentials\.json/);
    assert.ok(env.tab.containerEl.querySelector('select')); // domain selector
    assert.ok(env.tab.containerEl.querySelector('details')); // expandable scopes checklist
    for (const scope of FEISHU_USER_SCOPES) {
      assert.ok(feishuText.includes(scope), `expected scope ${scope} in Feishu settings`);
    }

    // Test connection & clear buttons exist
    const btns = [...env.tab.containerEl.querySelectorAll('button')].map(b => b.textContent);
    assert.ok(btns.some(t => t.includes('连接飞书账号')));
    assert.ok(btns.some(t => t.includes('测试连接')));
    assert.ok(btns.some(t => t.includes('清除凭据')));

    const testBtn = [...env.tab.containerEl.querySelectorAll('button')].find(b => b.textContent.includes('测试连接'));
    testBtn.click();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(env.getTestConnCalled(), 1);

    // Navigate to Wiki route
    env.tab.navigate('wiki');
    await new Promise(r => setTimeout(r, 15));
    const wikiText = env.tab.containerEl.textContent;
    assert.match(wikiText, /AGENTS\.md/);
    assert.match(wikiText, /_wiki\/CONVENTIONS\.md/);
    assert.match(wikiText, /_wiki\/LOCAL_RULES\.md/);
    assert.match(wikiText, /_wiki\/index\.md/);
    assert.match(wikiText, /CLAUDE\.md/);
    assert.match(wikiText, /GEMINI\.md/);
    const wikiBtns = [...env.tab.containerEl.querySelectorAll('button')];
    for (const label of ['初始化知识库契约', '同步/升级契约', '重建全局总目录', '知识库一键体检', '新建部门与仪表盘', '新建项目', '新建规范知识页']) {
      const b = wikiBtns.find(btn => btn.textContent.includes(label));
      assert.ok(b, `missing button ${label}`);
    }
    for (const label of ['初始化知识库契约', '新建部门与仪表盘', '新建项目', '新建规范知识页']) {
      wikiBtns.find(btn => btn.textContent.includes(label)).click();
    }
    await new Promise(r => setTimeout(r, 15));
    assert.deepEqual(env.scaffoldCalls, ['init', 'dept', 'proj', 'note']);
  } finally {
    env.cleanup();
  }
});

test('src/styles/summit.css defines scoped .sd-* rules without unscoped modal title overrides', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles/summit.css'), 'utf8');
  assert.match(css, /\.sd-card\b/);
  assert.match(css, /\.sd-kanban-board\b/);
  assert.match(css, /\.sd-note-inactive\b/);
  assert.match(css, /\.sd-card\s+\[hidden\]\s*\{[^}]*display:\s*none\s*!important/i);
  assert.doesNotMatch(css, /\.mod-community-plugin\s+\.modal-title\b/);
});
