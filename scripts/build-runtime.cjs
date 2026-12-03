const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const defaults = JSON.parse(read('resources/defaults.json'));
assert.equal(defaults.dashboards.length, 2);
assert.equal(defaults.dashboards[0].cards.length, 4);
assert.equal(defaults.dashboards[1].cards.length, 1);

const runtimeModules = [
  'src/home-base.js',
  'src/modal-style.js',
  'src/backup-reliability.js',
  'src/workbench-polish.js',
  'src/dashboard-shortcuts.js',
  'src/tooltip-policy.js',
  'src/summit-brand-and-slim.js',
  'src/focus-timer-card.js',
  'src/feishu-credentials.js',
  'src/feishu-auth.js',
  'src/feishu-api.js',
  'src/feishu-tasks-core.js',
  'src/feishu-calendar-card.js',
  'src/feishu-tasks-card.js',
  'src/wiki-contract-core.js',
  'src/wiki-scaffold.js',
  'src/dept-projects-card.js',
  'src/dept-recent-card.js',
  'src/wiki-approval-core.js',
  'src/wiki-approval-card.js',
  'src/summit-settings.js'
];

const runtime = runtimeModules
  .map((name) => {
    let text = read(name).trimEnd();
    if (name === 'src/summit-brand-and-slim.js') {
      text = text.replace('__SUMMIT_EMBEDDED_DEFAULTS__', () => JSON.stringify(defaults));
    }
    return text;
  })
  .join('\n\n');

const baseCss = read('src/styles/base.css').trimEnd();
const summitCss = read('src/styles/summit.css').trim();
const styles = summitCss ? `${baseCss}\n\n${summitCss}\n` : `${baseCss}\n`;

if (process.argv.includes('--check')) {
  assert.equal(read('main.js'), runtime, 'main.js is out of date; run node scripts/build-runtime.cjs');
  assert.equal(read('styles.css'), styles, 'styles.css is out of date; run node scripts/build-runtime.cjs');
} else {
  fs.writeFileSync(path.join(root, 'main.js'), runtime);
  fs.writeFileSync(path.join(root, 'styles.css'), styles);
}

console.log(`Built SummitDesk runtime (${runtimeModules.length} modules) and styles.css.`);
