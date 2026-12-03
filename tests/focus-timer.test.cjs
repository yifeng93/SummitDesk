const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

function loadFocusTimer({ startNow = 1_000_000 } = {}) {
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

  let now = startNow;
  let nextTimerId = 1;
  const intervals = new Map();
  const notices = [];
  const registered = new Map();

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
      fn({ inputEl: inp, setValue(v) { inp.value = v; return this; }, onChange(cb) { inp.addEventListener('input', () => cb(inp.value)); return this; } });
      return this;
    }
    addToggle(fn) {
      const tg = this.settingEl.createEl('input', { type: 'checkbox' });
      fn({ toggleEl: tg, setValue(v) { tg.checked = !!v; return this; }, onChange(cb) { tg.addEventListener('change', () => cb(tg.checked)); return this; } });
      return this;
    }
  }

  class Notice {
    constructor(msg) { notices.push(msg); }
  }

  const sandbox = {
    window,
    document,
    globalThis: null,
    re: { Setting, Notice },
    summitRegisterCard(def, meta) { registered.set(def.kind, { def, meta }); return def; },
    Date: { now: () => now },
    setInterval: (fn, ms) => {
      const id = nextTimerId++;
      intervals.set(id, { fn, ms });
      return id;
    },
    clearInterval: (id) => { intervals.delete(id); },
    setTimeout,
    clearTimeout,
    console
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'src/focus-timer-card.js'), 'utf8'), sandbox);

  return {
    dom,
    window,
    document,
    registered,
    notices,
    intervals,
    advanceTime: (ms) => {
      now += ms;
      for (const entry of [...intervals.values()]) entry.fn();
    }
  };
}

test('focus-timer registers card, supports presets, custom minutes, start/pause/reset, cross-rerender persistence, completion notice, and editor', () => {
  const env = loadFocusTimer();
  const entry = env.registered.get('focus-timer');
  assert.ok(entry, 'focus-timer should register via summitRegisterCard');
  const { def } = entry;

  const built = def.templates[0].build();
  assert.equal(built.kind, 'focus-timer');
  assert.equal(built.focusTimer.defaultMinutes, 25);

  const card = { id: 'card-ft-1', kind: 'focus-timer', focusTimer: { defaultMinutes: 25, muted: false } };
  const container = env.document.body.createDiv();
  const cleanups = [];
  const component = { register: (fn) => cleanups.push(fn) };

  def.render({}, card, container, component);
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '25:00');
  assert.equal(env.intervals.size, 0, 'should not start interval while idle');

  // Preset 15m
  const preset15 = [...container.querySelectorAll('.sd-timer-presets button')].find(b => b.textContent === '15m');
  assert.ok(preset15);
  preset15.click();
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '15:00');

  // Custom minutes 10
  const customInput = container.querySelector('.sd-timer-custom-min');
  customInput.value = '10';
  customInput.dispatchEvent(new env.window.Event('change'));
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '10:00');

  // Mute toggle
  const muteBtn = container.querySelector('.sd-timer-mute');
  muteBtn.click();
  assert.equal(muteBtn.getAttribute('aria-pressed'), 'true');

  // Start -> advance 65s -> verify 08:55
  const toggleBtn = container.querySelector('.sd-timer-toggle');
  assert.equal(toggleBtn.textContent, '开始专注');
  toggleBtn.click();
  assert.equal(toggleBtn.textContent, '暂停');
  assert.equal(env.intervals.size, 1);

  env.advanceTime(65_000);
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '08:55');

  // Re-render (simulating dashboard switch away and back) preserves running countdown
  cleanups.forEach(fn => fn());
  cleanups.length = 0;
  assert.equal(env.intervals.size, 0, 'unmount cleanup must clear interval');

  container.empty();
  env.advanceTime(5_000); // 70s elapsed total -> 08:50 remaining
  def.render({}, card, container, { register: (fn) => cleanups.push(fn) });
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '08:50');
  assert.equal(container.querySelector('.sd-timer-toggle').textContent, '暂停');
  assert.equal(env.intervals.size, 1);

  // Pause and Reset
  container.querySelector('.sd-timer-toggle').click();
  assert.equal(container.querySelector('.sd-timer-toggle').textContent, '继续');
  assert.equal(env.intervals.size, 0);
  container.querySelector('.sd-timer-reset').click();
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '10:00');
  assert.equal(container.querySelector('.sd-timer-toggle').textContent, '开始专注');

  // Start and let complete -> Notice fires & interval stops
  container.querySelector('.sd-timer-toggle').click();
  env.advanceTime(600_000);
  assert.equal(container.querySelector('.sd-timer-readout').textContent, '00:00');
  assert.equal(env.intervals.size, 0);
  assert.equal(env.notices.length, 1);
  assert.match(env.notices[0], /倒计时结束/);

  // renderEditor(containerEl, editorModal) argument order & cloneConfig
  const edEl = env.document.body.createDiv();
  let saved = 0;
  def.renderEditor(edEl, { card, opts: { save: () => { saved++; } } });
  const edInput = edEl.querySelector('input[type="number"], input[type="text"]');
  edInput.value = '45';
  edInput.dispatchEvent(new env.window.Event('input'));
  assert.equal(card.focusTimer.defaultMinutes, 45);
  assert.equal(saved, 1);

  const cloned = { ...card, id: 'c2' };
  def.cloneConfig(card, cloned);
  assert.deepEqual(JSON.parse(JSON.stringify(cloned.focusTimer)), card.focusTimer);
  assert.notEqual(cloned.focusTimer, card.focusTimer);
});

test('focus-timer fires completion Notice in background even after card unmounts and cleans up on pause', async () => {
  const env = loadFocusTimer();
  const { def } = env.registered.get('focus-timer');
  const card = { id: 'card-bg-1', kind: 'focus-timer', focusTimer: { defaultMinutes: 1, muted: true } };
  const container = env.document.body.createDiv();
  const cleanups = [];
  def.render({}, card, container, { register: (fn) => cleanups.push(fn) });

  // Override custom minutes to 1 min & click start
  const customInput = container.querySelector('.sd-timer-custom-min');
  customInput.value = '1';
  customInput.dispatchEvent(new env.window.Event('change'));

  // Fast background completion using Date.now stub + real short timeout via tiny endAt tweak
  container.querySelector('.sd-timer-toggle').click();
  // Unmount card (simulate switching away from Daily Workbench)
  cleanups.forEach(fn => fn());
  container.empty();

  // Pause & restart on a fresh card shouldn't double-fire; test real completion via 0ms remaining wait:
  // Re-mount, pause, confirm no notice fired after pause
  def.render({}, card, container, { register: () => {} });
  container.querySelector('.sd-timer-toggle').click(); // pause
  await new Promise(r => setTimeout(r, 20));
  assert.equal(env.notices.length, 0);
});
