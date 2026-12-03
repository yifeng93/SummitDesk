const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');

test('manifest.json sets summit-desk desktop-only identity', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(manifest.id, 'summit-desk');
  assert.equal(manifest.name, 'SummitDesk');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.minAppVersion, '1.12.2');
  assert.equal(manifest.isDesktopOnly, true);
});

test('defaults.json defines slim 日常工作台 (4 cards) + 审批中心 (1 card) with ultra-thin header defaults', () => {
  const defaults = JSON.parse(fs.readFileSync(path.join(root, 'resources/defaults.json'), 'utf8'));
  assert.equal(defaults.lastSeenVersion, '0.1.0');
  assert.equal(defaults.showTitle, false);
  assert.equal(defaults.compact, true);
  assert.equal(defaults.showNewNoteButton, false);
  assert.deepEqual(defaults.homeToolbarActions, []);
  assert.deepEqual(defaults.mobileActionButtons, []);
  assert.equal(defaults.dashboards.length, 2);
  assert.equal(defaults.dashboards[0].name, '日常工作台');
  assert.deepEqual(
    defaults.dashboards[0].cards.map(c => c.kind),
    ['clock', 'feishu-calendar', 'focus-timer', 'feishu-tasks']
  );
  assert.equal(defaults.dashboards[0].cards[3].feishuTasks.viewMode, 'agenda');
  assert.equal(defaults.dashboards[0].cards[3].fh, 640);
  assert.equal(defaults.dashboards[1].name, '审批中心');
  assert.equal(defaults.dashboards[1].fitToPage, true);
  assert.equal(defaults.dashboards[1].cards[0].fh, 760);
  assert.deepEqual(
    defaults.dashboards[1].cards.map(c => c.kind),
    ['wiki-approval']
  );
});

test('summit-brand-and-slim prunes picker without removing ls/Jo, skips sample notes, and registers cards', async () => {
  const source = fs.readFileSync(path.join(root, 'src/summit-brand-and-slim.js'), 'utf8')
    .replace('__SUMMIT_EMBEDDED_DEFAULTS__', () => fs.readFileSync(path.join(root, 'resources/defaults.json'), 'utf8'));

  const builtinKinds = [
    'reading', 'embed', 'slideshow', 'daily', 'web', 'bookmarks', 'favorites', 'text',
    'recent', 'links', 'commands', 'templater', 'clock', 'tasks', 'calendar', 'schedule',
    'stats', 'search', 'searchbar', 'heatmap', 'calculator', 'dataview', 'datacore',
    'rss', 'jira', 'weather', 'git', 'leaf', 'pet'
  ];
  const ls = Object.fromEntries(builtinKinds.map(k => [k, { kind: k, templates: [{ id: k === 'embed' ? 'note' : k, name: k }] }]));
  const Jo = Object.keys(ls);
  const Il = [
    { category: 'notes', templates: ['note', 'daily', 'image', 'slideshow', 'canvas', 'excalidraw', 'base', 'recent', 'favorites', 'bookmarks'] },
    { category: 'planning', templates: ['tasks', 'gantt', 'schedule', 'calendar', 'clock'] },
    { category: 'vault', templates: ['search', 'searchbar', 'stats', 'heatmap'] },
    { category: 'tools', templates: ['links', 'commands', 'text', 'calculator', 'web'] },
    { category: 'integrations', templates: ['templater', 'dataview', 'datacore', 'git', 'jira', 'rss', 'weather', 'leaf'] },
    { category: 'fun', templates: ['pet'] }
  ];
  const im = new Map();
  for (const cat of Il) for (const tpl of cat.templates) im.set(tpl, { id: tpl, name: tpl });
  let ds = Il.map(c => c.category);
  let ZC = Il.flatMap(c => c.templates);
  let Pl = ZC.map(id => im.get(id));

  const icons = [];
  const savedWrites = [];
  const vaultWrites = [];
  const ua = {
    view: { displayName: 'Carrot Home' },
    ribbon: { openHome: '打开 Carrot Home 主页' },
    commands: { runSetup: 'old' },
    settings: { about: { heading: '关于 Carrot Home', setup: '设置 Carrot Home' } },
    cardPicker: { categories: { notes: '笔记与文件', planning: '计划', vault: '仓库洞察', tools: '工具', integrations: '集成', fun: '趣味' } },
    editors: { kinds: {} },
    templates: {},
    templateDescriptions: {}
  };
  const aD = { notes: 'file-text', planning: 'calendar-check', vault: 'bar-chart-3', tools: 'wrench', integrations: 'plug', fun: 'sparkles' };

  class bs {
    async loadData() { return null; }
    async saveData(v) { savedWrites.push(v); }
    async loadSettings() { this.settings = savedWrites[savedWrites.length - 1] || {}; }
    brandIconId() { return 'carrot'; }
  }
  class En {
    getIcon() { return 'carrot'; }
  }

  const sandbox = {
    ls, Jo, Il, ds, ZC, im, Pl, ua, aD, bs, En,
    re: { addIcon(id, svg) { icons.push({ id, svg }); } },
    window: {},
    globalThis: {},
    console
  };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);

  // Icons & branding
  assert.ok(icons.some(i => i.id === 'summit-desk'));
  assert.equal(new bs().brandIconId(), 'summit-desk');
  assert.equal(new En().getIcon(), 'summit-desk');

  // ls and Jo retain all 29 built-in kinds for backup compatibility
  assert.equal(sandbox.Jo.length, 29);
  assert.equal(Object.keys(sandbox.ls).length, 29);

  // Picker hides dropped cards
  const visibleTemplateIds = new Set(sandbox.ZC);
  for (const hidden of ['reading', 'pet', 'jira', 'tasks', 'schedule', 'calendar', 'weather', 'rss', 'calculator', 'heatmap', 'searchbar', 'slideshow', 'web', 'templater', 'dataview', 'datacore', 'git']) {
    assert.equal(visibleTemplateIds.has(hidden), false, `expected picker to hide ${hidden}`);
  }
  assert.equal(sandbox.Il[0].category, 'summit');
  assert.equal(sandbox.Il.some(c => c.category === 'fun'), false);

  // First-run bootstrap saves defaults without creating Markdown notes in vault
  const plugin = new bs();
  plugin.app = { vault: { adapter: { write: async p => vaultWrites.push(p) } } };
  await plugin.loadSettings();
  assert.equal(savedWrites.length, 1);
  assert.equal(savedWrites[0].dashboards[0].name, '日常工作台');
  assert.equal(vaultWrites.length, 0);

  // summitRegisterCard registers new card into ls, Jo, Il, im, Pl, ua
  sandbox.summitRegisterCard(
    {
      kind: 'feishu-calendar',
      templates: [{ id: 'feishu-calendar', name: '飞书日历', icon: 'calendar', build: () => ({ kind: 'feishu-calendar' }) }],
      render() {},
      renderEditor() {}
    },
    { kindLabel: '飞书日历', description: '今日与未来7天飞书日程' }
  );
  assert.ok(sandbox.ls['feishu-calendar']);
  assert.ok(sandbox.Jo.includes('feishu-calendar'));
  assert.ok(sandbox.Il[0].templates.includes('feishu-calendar'));
  assert.ok(sandbox.im.has('feishu-calendar'));
  assert.ok(sandbox.Pl.some(t => t.id === 'feishu-calendar'));
  assert.equal(ua.editors.kinds['feishu-calendar'], '飞书日历');
  assert.equal(ua.templates['feishu-calendar'], '飞书日历');
  assert.equal(ua.templateDescriptions['feishu-calendar'], '今日与未来7天飞书日程');
  assert.ok(sandbox.aD.summit, 'expected aD.summit category icon');
  assert.equal(ua.settings.about.heading, '关于 SummitDesk');
});

test('src/styles/summit.css satisfies gemini-frontend-design tokens, focus-visible, no-wrap guards, and zero transition:all', () => {
  const css = fs.readFileSync(path.join(root, 'src/styles/summit.css'), 'utf8');
  assert.doesNotMatch(css, /transition\s*:\s*all\b/i, 'must not use transition: all');
  assert.match(css, /@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
  assert.match(css, /--sd-ctrl-h:\s*28px/);
  assert.match(css, /font-variant-numeric:\s*tabular-nums/);
  assert.match(css, /:focus-visible/);
  assert.match(css, /\.sd-project-head-right\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(css, /\.sd-wiki-approval\b/);
  assert.match(css, /\.sd-approval-detail-scroll\b/);
  assert.match(css, /\.sd-approval-decision-bar\b/);
  assert.match(css, /container-type:\s*inline-size/);
  assert.match(css, /@container\s+sd-card\s*\(\s*max-width:\s*720px\s*\)/);
  assert.match(css, /\.sd-skeleton-row\b/);
  assert.match(css, /\.sd-task-item\.is-saving\b/);
  assert.match(css, /\.sd-approval-conflict-banner[\s\S]*--color-orange/);
  assert.match(css, /\.sd-approval-stale-banner[\s\S]*--text-error/);
  assert.match(css, /\.sd-projects-grid\s*\{[^}]*minmax\(\s*360px\s*,\s*1fr\s*\)/);
  assert.match(css, /\.sd-project-title\s*\{[^}]*white-space:\s*normal/);
  assert.match(css, /--sd-fs-micro:\s*12px/);
  assert.match(css, /\.sd-seg-group\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(css, /\.sd-kind-select\b/);
  assert.match(css, /\.sd-focus-timer\b/);
  assert.match(css, /\.sd-diff-split\b/);
  assert.match(css, /\.sd-card\s+button\.sd-project-title\s*\{[^}]*background:\s*transparent[^}]*height:\s*auto/s);
});
