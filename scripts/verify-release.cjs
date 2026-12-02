const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

function checkModalScope(styles) {
  const css = styles.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, prelude] of css.matchAll(/([^{}]+)\{/g)) {
    for (const selector of prelude.split(',')) {
      if (!/\.mod-community-plugin\b/.test(selector) || !/\.modal-title\b/.test(selector)) continue;
      const scope = selector.replace(/:not\([^()]*\)/g, '');
      assert.match(
        scope,
        /\.carrot-home-modal\b|\.hearth-[\w-]+-modal\b|\.sd-modal\b|:has\(\s*\.hearth-tabbed-modal\s*\)/,
        'Community plugin modal titles must be scoped to SummitDesk'
      );
    }
  }
}

const manifest = JSON.parse(read('manifest.json'));
const versions = JSON.parse(read('versions.json'));
assert.equal(manifest.id, 'summit-desk');
assert.equal(manifest.name, 'SummitDesk');
assert.equal(manifest.isDesktopOnly, true);
assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
assert.equal(versions[manifest.version], manifest.minAppVersion);
if (process.argv[2]) assert.equal(process.argv[2], manifest.version, 'Tag must match manifest.version');

for (const name of ['main.js', 'styles.css', 'manifest.json']) {
  assert.ok(read(name).length > 0, `Missing or empty release asset: ${name}`);
}

const runtime = read('main.js');
for (const forbidden of [
  '/Users/',
  '胡萝卜笔记',
  'Carrot Home 示例',
  'share-defaults.json',
  'share-seed.json',
  '__SUMMIT_EMBEDDED_DEFAULTS__',
  '__CARROT_EMBEDDED_DEFAULTS__',
  '__CARROT_EMBEDDED_SAMPLES__',
  '打开胡萝卜工作台',
  '背景2.png',
  'ondreu/hearth/issues',
  'raw.githubusercontent.com/ondreu/hearth',
  'install-reading-dashboard'
]) {
  assert.ok(
    !runtime.toLowerCase().includes(forbidden.toLowerCase()),
    `Unexpected runtime dependency or local identifier: ${forbidden}`
  );
}
assert.doesNotMatch(runtime, /resojot/i, 'Private plugin reference in main.js');
checkModalScope(read('styles.css'));

assert.doesNotMatch(
  runtime,
  /new\s+Function\s*\(\s*["']dv["']\s*,\s*["']require["']|\?\s*\w+\s*:\s*require\s*\(\s*\w+\s*\)/,
  'Saved reading scripts must never receive a host module loader'
);

const defaults = JSON.parse(read('resources/defaults.json'));
assert.equal(defaults.lastSeenVersion, manifest.version);
assert.equal(defaults.dashboards.length, 2);
assert.equal(defaults.dashboards[0].cards.length, 4);
assert.equal(defaults.dashboards[1].cards.length, 1);

console.log(`SummitDesk release ${manifest.version}: main.js, styles.css, manifest.json verified.`);
