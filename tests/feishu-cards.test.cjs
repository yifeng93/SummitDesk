const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');

const root = path.resolve(__dirname, '..');

function makeDomEnv() {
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
      for (const k of ['type', 'value', 'placeholder', 'href']) if (opts[k] != null) el[k] = opts[k];
      this.append(el);
      return el;
    },
    createDiv(opts) { return this.createEl('div', opts); },
    createSpan(opts) { return this.createEl('span', opts); },
    empty() { this.replaceChildren(); },
    addClass(...names) { this.classList.add(...names); },
    toggleClass(name, on) { this.classList.toggle(name, on); }
  });
  return { dom, window, document };
}

function loadCardModule(relPath, extraSandbox = {}) {
  const { dom, window, document } = makeDomEnv();
  const registered = new Map();
  const notices = [];
  const openedUrls = [];

  class Setting {
    constructor(parent) {
      this.settingEl = parent.createDiv('setting-item');
      this.nameEl = this.settingEl.createDiv('setting-item-name');
      this.descEl = this.settingEl.createDiv('setting-item-description');
    }
    setName(s) { this.nameEl.textContent = s; return this; }
    setDesc(s) { this.descEl.textContent = s; return this; }
    addDropdown(fn) {
      const sel = this.settingEl.createEl('select');
      fn({
        selectEl: sel,
        addOption(v, l) { const o = sel.createEl('option', { text: l }); o.value = v; return this; },
        setValue(v) { sel.value = v; return this; },
        onChange(cb) { sel.addEventListener('change', () => cb(sel.value)); return this; }
      });
      return this;
    }
    addText(fn) {
      const inp = this.settingEl.createEl('input', { type: 'text' });
      fn({
        inputEl: inp,
        setValue(v) { inp.value = v; return this; },
        setPlaceholder(p) { inp.placeholder = p; return this; },
        onChange(cb) { inp.addEventListener('input', () => cb(inp.value)); return this; }
      });
      return this;
    }
  }

  class Notice {
    constructor(msg) { notices.push(msg); }
  }

  const re = {
    Setting,
    Notice,
    setIcon(el, name) { el.setAttribute('data-icon', name); }
  };

  class bs {
    async onload() {}
    register() {}
  }

  const sandbox = {
    window,
    document,
    globalThis: null,
    re,
    bs,
    require: (id) => id === 'obsidian' ? re : require(id),
    summitRegisterCard(def, meta) { registered.set(def.kind, { def, meta }); return def; },
    openExternalUrl(url) { openedUrls.push(url); },
    createFeishuTasksCore: require('../src/feishu-tasks-core.js').createFeishuTasksCore,
    FeishuUncertainWriteError: require('../src/feishu-api.js').FeishuUncertainWriteError,
    FeishuApiError: require('../src/feishu-api.js').FeishuApiError,
    console,
    setTimeout,
    clearTimeout,
    URL,
    Date,
    ...extraSandbox
  };
  sandbox.globalThis = sandbox;
  window.open = (url) => { openedUrls.push(url); return null; };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, relPath), 'utf8'), sandbox);
  return { dom, window, document, registered, notices, openedUrls, sandbox, bs };
}

test('feishu-calendar renders auth CTA when unauthorized and renders events with RSVP + direct click', async () => {
  const { document, window, registered, openedUrls } = loadCardModule('src/feishu-calendar-card.js');
  const { def } = registered.get('feishu-calendar');
  assert.ok(def);

  const container = document.body.createDiv();
  let authorized = false;
  const ctx = {
    app: { setting: { open() {}, openTabById() {} }, loadLocalStorage: () => null, saveLocalStorage() {} },
    plugin: {
      manifest: { id: 'summit-desk' },
      feishuServices: {
        store: { isAuthorized: () => authorized, load: () => ({ user: { name: '张三', openId: 'ou_1' } }) },
        auth: { startOAuthFlow: async () => {} },
        api: {
          listCalendarInstances: async () => ([
            {
              event_id: 'ev-1',
              summary: '产品周会',
              start_time: { timestamp: String(Math.floor(new Date(2026, 11, 2, 10, 0).getTime() / 1000)) },
              end_time: { timestamp: String(Math.floor(new Date(2026, 11, 2, 11, 0).getTime() / 1000)) },
              self_attendee_status: 'accept',
              vchat: { meeting_url: 'https://vc.feishu.cn/j/12345' },
              app_link: 'https://applink.feishu.cn/event/1'
            },
            {
              event_id: 'ev-2',
              summary: '已拒绝同步会',
              start_time: { date: '2026-12-02' },
              end_time: { date: '2026-12-02' },
              self_attendee_status: 'decline',
              app_link: 'https://applink.feishu.cn/event/2'
            },
            {
              event_id: 'ev-3',
              summary: '超长主题且无外部链接的本地日程安排用于测试悬停与不可点击态',
              start_time: { date: '2026-12-02' },
              end_time: { date: '2026-12-02' },
              self_attendee_status: 'tentative'
            }
          ])
        },
        refreshState: { lastFeishuSyncAt: 0 }
      }
    }
  };

  // Unauth CTA
  await def.render(ctx, { kind: 'feishu-calendar', feishuCalendar: { view: 'today' } }, container, { registerDomEvent() {} });
  assert.match(container.textContent, /未连接飞书|授权/);

  // Authorized render: single-row left-title right-time, zero RSVP badges, no duplicate day header
  authorized = true;
  container.empty();
  await def.render(ctx, { kind: 'feishu-calendar', feishuCalendar: { view: 'today' } }, container, { registerDomEvent() {} });
  assert.match(container.textContent, /产品周会/);
  assert.match(container.textContent, /10:00-11:00/);
  assert.doesNotMatch(container.textContent, /已接受|未回复|待定/);
  assert.equal(container.querySelectorAll('.sd-rsvp-badge').length, 0);
  assert.equal(container.querySelector('.sd-cal-day-header'), null, 'today view should not repeat day header');
  const declinedRow = container.querySelector('.sd-cal-declined');
  assert.ok(declinedRow, 'declined event should have .sd-cal-declined');
  assert.equal(declinedRow.querySelector('.sd-cal-summary')?.textContent, '已拒绝同步会');
  assert.equal(declinedRow.textContent, '已拒绝同步会全天↗');
  const tentativeRow = container.querySelector('.sd-cal-tentative');
  assert.ok(tentativeRow, 'tentative event should have .sd-cal-tentative');

  // Click opens meeting_url directly without modal; events without targetUrl are not marked clickable
  const meetingEvent = [...container.querySelectorAll('.sd-cal-event')].find(el => el.textContent.includes('产品周会'));
  const staticEvent = [...container.querySelectorAll('.sd-cal-event')].find(el => el.textContent.includes('超长主题'));
  assert.ok(meetingEvent.classList.contains('is-clickable'));
  assert.equal(staticEvent.classList.contains('is-clickable'), false);
  assert.equal(staticEvent.querySelector('.sd-cal-summary')?.getAttribute('title'), '超长主题且无外部链接的本地日程安排用于测试悬停与不可点击态');
  meetingEvent.click();
  assert.deepEqual(openedUrls, ['https://vc.feishu.cn/j/12345']);

  // Date stepper: next day then click date button resets to today
  const nextDayBtn = container.querySelector('.sd-cal-stepper button[title="后一天"]');
  assert.ok(nextDayBtn);
  nextDayBtn.click();
  const dateBtnAfterNext = container.querySelector('.sd-cal-date-btn');
  assert.doesNotMatch(dateBtnAfterNext.textContent, /今天/);
  dateBtnAfterNext.click();
  assert.match(container.querySelector('.sd-cal-date-btn').textContent, /今天/);

  // renderEditor(containerEl, editorModal) argument order check
  const editorEl = document.body.createDiv();
  let savedCount = 0;
  const card = { kind: 'feishu-calendar', feishuCalendar: { view: 'today' } };
  def.renderEditor(editorEl, { card, opts: { save: () => { savedCount++; } } });
  const sel = editorEl.querySelector('select');
  assert.ok(sel);
  sel.value = 'week';
  sel.dispatchEvent(new window.Event('change'));
  assert.equal(card.feishuCalendar.view, 'week');
  assert.equal(savedCount, 1);
});

test('feishu-tasks renders Kanban/Agenda, quick-create with client_token, and UNCERTAIN_WRITE notice without retry', async () => {
  const { FeishuUncertainWriteError } = require('../src/feishu-api.js');
  const { document, window, registered, notices } = loadCardModule('src/feishu-tasks-card.js');
  const { def } = registered.get('feishu-tasks');
  assert.ok(def);

  let createCalls = 0;
  const updateCalls = [];
  let shouldTimeoutCreate = false;

  const ctx = {
    app: { setting: { open() {}, openTabById() {} }, loadLocalStorage: () => null, saveLocalStorage() {} },
    plugin: {
      manifest: { id: 'summit-desk' },
      feishuServices: {
        store: {
          isAuthorized: () => true,
          load: () => ({ user: { name: '张三', openId: 'ou_self' } })
        },
        api: {
          listMyTasks: async () => ([
            {
              guid: 't1',
              summary: '编写周报',
              completed_at: '0',
              due: { timestamp: String(Date.now()), is_all_day: true },
              tasklists: [{ tasklist_guid: 'tl1', section_guid: 's1' }],
              url: 'https://feishu.cn/task/t1'
            }
          ]),
          listTasklists: async () => ([{ guid: 'tl1', name: '部门清单' }]),
          listTasklistSections: async () => ([{ guid: 's1', name: '进行中' }, { guid: 's2', name: '待评审' }]),
          listTasklistTasks: async () => ([
            {
              guid: 't1',
              summary: '编写周报',
              completed_at: '0',
              due: { timestamp: String(Date.now()), is_all_day: true },
              tasklists: [{ tasklist_guid: 'tl1', section_guid: 's1' }]
            }
          ]),
          createTask: async (args) => {
            createCalls++;
            if (shouldTimeoutCreate) {
              throw new FeishuUncertainWriteError(undefined, { clientToken: args.clientToken });
            }
            assert.match(args.clientToken, /^[0-9a-f-]{36}$/i);
            assert.equal(args.assigneeOpenId, 'ou_self');
            return { guid: 't-new', summary: args.summary, completed_at: '0', tasklists: [] };
          },
          updateTask: async (guid, patch, fields) => {
            updateCalls.push({ guid, patch, fields });
            return { guid, summary: '编写周报', ...patch };
          },
          moveTaskToSection: async () => {}
        },
        refreshState: { lastFeishuSyncAt: 0 }
      }
    }
  };

  const container = document.body.createDiv();
  const card = { kind: 'feishu-tasks', feishuTasks: { viewMode: 'kanban', focus: 'all', tasklistGuid: '' } };
  await def.render(ctx, card, container, { registerDomEvent() {} });
  assert.match(container.textContent, /编写周报/);
  assert.ok(container.querySelector('.sd-focus-bar.sd-seg-group'), 'focus bar should use connected segmented group');
  assert.ok(container.querySelectorAll('.sd-kanban-col').length >= 5);

  // Switch to Agenda view
  const agendaBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('日期清单'));
  assert.ok(agendaBtn);
  agendaBtn.click();
  assert.ok(container.querySelector('.sd-agenda-list'));

  // Toggle checkbox
  const cb = container.querySelector('.sd-task-check');
  assert.ok(cb);
  cb.checked = true;
  cb.dispatchEvent(new window.Event('change'));
  await new Promise(r => setTimeout(r, 15));
  assert.equal(updateCalls.length, 1);
  assert.deepEqual(Array.from(updateCalls[0].fields), ['completed_at']);

  // Quick-create normal
  const addBtn = [...container.querySelectorAll('button')].find(b => b.textContent.includes('新建任务'));
  addBtn.click();
  const titleInput = container.querySelector('.sd-quick-create-title');
  titleInput.value = '确认飞书权限';
  const submitBtn = container.querySelector('.sd-quick-create-submit');
  submitBtn.click();
  await new Promise(r => setTimeout(r, 15));
  assert.equal(createCalls, 1);

  // Due-date popover closes on Escape and outside click
  const dueBtn = container.querySelector('.sd-due-badge');
  assert.ok(dueBtn);
  dueBtn.click();
  assert.ok(container.querySelector('.sd-due-popover'), 'due popover should open on click');
  document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(container.querySelector('.sd-due-popover'), null, 'due popover should close on Escape');
  dueBtn.click();
  assert.ok(container.querySelector('.sd-due-popover'));
  document.body.click();
  assert.equal(container.querySelector('.sd-due-popover'), null, 'due popover should close on outside click');

  // Quick-create UNCERTAIN_WRITE: displays notice and performs ZERO retries
  shouldTimeoutCreate = true;
  addBtn.click();
  container.querySelector('.sd-quick-create-title').value = '超时任务';
  container.querySelector('.sd-quick-create-submit').click();
  await new Promise(r => setTimeout(r, 20));
  assert.equal(createCalls, 2); // 1 normal + 1 timed-out attempt, NO retry
  assert.ok(notices.some(n => /核对|超时/.test(n)));

  // renderEditor(containerEl, editorModal)
  const editorEl = document.body.createDiv();
  let saved = false;
  def.renderEditor(editorEl, { card, opts: { save: () => { saved = true; } } });
  const sel = editorEl.querySelector('select');
  sel.value = 'agenda';
  sel.dispatchEvent(new window.Event('change'));
  assert.equal(card.feishuTasks.viewMode, 'agenda');
  assert.equal(saved, true);

  // cloneConfig deep-copies feishuTasks
  const cloned = { ...card, id: 'c2' };
  def.cloneConfig?.(card, cloned);
  assert.ok(cloned.feishuTasks);
  assert.notEqual(cloned.feishuTasks, card.feishuTasks);
});

test('feishu-tasks selecting tasklist handles real Feishu task_summary items (no raw.tasklists) via listSectionTasks', async () => {
  const { document, window, registered } = loadCardModule('src/feishu-tasks-card.js');
  const { def } = registered.get('feishu-tasks');

  const ctx = {
    app: { setting: { open() {}, openTabById() {} }, loadLocalStorage: () => null, saveLocalStorage() {} },
    plugin: {
      manifest: { id: 'summit-desk' },
      feishuServices: {
        store: { isAuthorized: () => true, load: () => ({ user: { name: '张三', openId: 'ou_self' } }) },
        api: {
          listMyTasks: async () => [],
          listTasklists: async () => [{ guid: 'tl1', name: '核心项目清单' }],
          listTasklistSections: async () => [{ guid: 's1', name: '进行中' }, { guid: 's2', name: '已完成待验' }],
          // Real Feishu task_summary payload has NO raw.tasklists field
          listTasklistTasks: async () => [{ guid: 'ts-1', summary: '接口联调', completed_at: '0' }],
          listSectionTasks: async (secGuid) => secGuid === 's1'
            ? [{ guid: 'ts-1', summary: '接口联调', completed_at: '0' }]
            : [],
          createTask: async () => ({}),
          updateTask: async () => ({}),
          moveTaskToSection: async () => {}
        },
        refreshState: { lastFeishuSyncAt: 0 }
      }
    }
  };

  const container = document.body.createDiv();
  const card = { kind: 'feishu-tasks', feishuTasks: { viewMode: 'kanban', focus: 'all', tasklistGuid: '' } };
  await def.render(ctx, card, container, { registerDomEvent() {} });

  const listSelect = container.querySelector('.sd-tasklist-select');
  listSelect.value = 'tl1';
  listSelect.dispatchEvent(new window.Event('change'));
  await new Promise(r => setTimeout(r, 20));

  const s1Col = container.querySelector('.sd-kanban-col[data-col-id="s1"]');
  assert.ok(s1Col, 'section s1 column should render');
  assert.match(s1Col.textContent, /接口联调/, 'task_summary without raw.tasklists must appear in its section column');
});

test('feishu-tasks defaults to compact agenda, shows only latest 5 done tasks, and renders single-line compact due badges', async () => {
  const { document, registered } = loadCardModule('src/feishu-tasks-card.js');
  const { def } = registered.get('feishu-tasks');

  const nowMs = Date.now();
  const doneList = Array.from({ length: 7 }, (_, i) => ({
    guid: `done-${i + 1}`,
    summary: `历史完成项 ${i + 1}`,
    completed_at: String(nowMs - (7 - i) * 60_000),
    due: { timestamp: String(nowMs), is_all_day: true },
    tasklists: []
  }));

  const ctx = {
    app: { setting: { open() {}, openTabById() {} }, loadLocalStorage: () => null, saveLocalStorage() {} },
    plugin: {
      manifest: { id: 'summit-desk' },
      feishuServices: {
        store: { isAuthorized: () => true, load: () => ({ user: { name: '张三', openId: 'ou_self' } }) },
        api: {
          listMyTasks: async () => [
            { guid: 'open-1', summary: '待处理方案', completed_at: '0', due: { timestamp: String(nowMs + 86_400_000), is_all_day: true }, tasklists: [] },
            ...doneList
          ],
          listTasklists: async () => [],
          listTasklistSections: async () => [],
          listTasklistTasks: async () => [],
          createTask: async () => ({}),
          updateTask: async () => ({}),
          moveTaskToSection: async () => {}
        },
        refreshState: { lastFeishuSyncAt: 0 }
      }
    }
  };

  const container = document.body.createDiv();
  const built = def.templates[0].build();
  assert.equal(built.feishuTasks.viewMode, 'agenda');
  await def.render(ctx, built, container, { registerDomEvent() {} });

  assert.ok(container.querySelector('.sd-agenda-list'), 'default view should be agenda');
  assert.ok(container.querySelector('.sd-task-row-compact'), 'tasks should use compact single-line rows');
  assert.ok(container.querySelector('.sd-due-badge-compact'), 'due badge should use compact inline class');
  const doneItems = container.querySelectorAll('.sd-task-item.is-done');
  assert.equal(doneItems.length, 5, 'only latest 5 completed tasks should render');
  assert.doesNotMatch(container.textContent, /历史完成项 1\b/);
  assert.match(container.textContent, /历史完成项 7/);
  assert.match(container.textContent, /5\/7/);
});

test('workbench-polish throttles Feishu cards within 60s on focus and refreshes after >= 60s without setInterval', () => {
  const source = fs.readFileSync(path.join(root, 'src/workbench-polish.js'), 'utf8');
  let now = 1_000_000;
  let intervalCalls = 0;
  const timers = [];
  const refreshes = [];

  class View {
    constructor() { this.plugin = { settings: {} }; this.contentEl = { querySelector: () => null }; }
    render() {}
    refreshCards(kinds) { refreshes.push([...kinds]); return kinds.length; }
    onPaneMenu() {}
  }
  class Plugin {
    async onload() {}
    whenHomeLayoutReady(fn) { fn(); }
    register() {}
    addCommand() {}
    registerEvent() {}
  }
  class Settings { homeSection() {} }

  const sandbox = {
    Date: { now: () => now },
    window: {
      setTimeout: (fn) => { timers.push(fn); return timers.length; },
      clearTimeout: () => {},
      setInterval: () => { intervalCalls++; return 1; }
    },
    bs: Plugin,
    En: View,
    gs: Settings,
    Io: () => ({ kind: 'none' }),
    le: () => false,
    require: () => ({ Notice: class {}, Setting: class {} })
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  const plugin = new Plugin();
  plugin.settings = {};
  plugin.seenActiveHomeLeaves = new WeakSet();
  plugin.app = { workspace: { activeLeaf: null, on: () => ({}), onLayoutReady: fn => fn() }, internalPlugins: { getPluginById: () => null } };
  const leaf = { view: new View() };

  // First focus: includes feishu-calendar & feishu-tasks
  plugin.maybeRefreshOnFocus(leaf);
  timers.shift()();
  assert.equal(refreshes.length, 1);
  assert.ok(refreshes[0].includes('feishu-calendar'));
  assert.ok(refreshes[0].includes('feishu-tasks'));

  // 10s later: throttles Feishu cards, keeps immediate local dataKinds
  now += 10_000;
  plugin.maybeRefreshOnFocus(leaf);
  timers.shift()();
  assert.equal(refreshes.length, 2);
  assert.equal(refreshes[1].includes('feishu-calendar'), false);
  assert.equal(refreshes[1].includes('feishu-tasks'), false);
  assert.ok(refreshes[1].includes('recent'));

  // +55s later (total 65s): Feishu cards refresh again
  now += 55_000;
  plugin.maybeRefreshOnFocus(leaf);
  timers.shift()();
  assert.equal(refreshes.length, 3);
  assert.ok(refreshes[2].includes('feishu-calendar'));
  assert.ok(refreshes[2].includes('feishu-tasks'));
  assert.equal(intervalCalls, 0);
});

test('feishu-calendar & feishu-tasks serve 60s in-memory cache on re-render and reload on manual refresh', async () => {
  // Calendar cache check
  {
    const { document, registered } = loadCardModule('src/feishu-calendar-card.js');
    const { def } = registered.get('feishu-calendar');
    let calCalls = 0;
    const ctx = {
      app: {},
      plugin: {
        feishuServices: {
          store: { isAuthorized: () => true, load: () => ({}) },
          api: { listCalendarInstances: async () => { calCalls++; return []; } },
          refreshState: { lastFeishuSyncAt: 0 }
        }
      }
    };
    const card = { kind: 'feishu-calendar', feishuCalendar: { view: 'today' } };
    const c = document.body.createDiv();
    await def.render(ctx, card, c, {});
    c.empty();
    await def.render(ctx, card, c, {});
    assert.equal(calCalls, 1, 'second render within 60s should hit cache');
    c.querySelector('button[title="立即刷新飞书日历"]').click();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(calCalls, 2, 'manual refresh button must force network fetch');
  }

  // Tasks cache check
  {
    const { document, registered } = loadCardModule('src/feishu-tasks-card.js');
    const { def } = registered.get('feishu-tasks');
    let taskCalls = 0;
    const ctx = {
      app: {},
      plugin: {
        feishuServices: {
          store: { isAuthorized: () => true, load: () => ({}) },
          api: {
            listTasklists: async () => [],
            listMyTasks: async () => { taskCalls++; return [{ guid: 't1', summary: '缓存任务', completed_at: '0', tasklists: [] }]; }
          },
          refreshState: { lastFeishuSyncAt: 0 }
        }
      }
    };
    const card = { kind: 'feishu-tasks', feishuTasks: { viewMode: 'agenda', focus: 'all', tasklistGuid: '' } };
    const c = document.body.createDiv();
    await def.render(ctx, card, c, {});
    c.empty();
    await def.render(ctx, card, c, {});
    assert.equal(taskCalls, 1, 'second render within 60s should hit cache');
    c.querySelector('button[title="刷新飞书任务"]').click();
    await new Promise(r => setTimeout(r, 15));
    assert.equal(taskCalls, 2, 'manual refresh button must force network fetch');
  }
});
