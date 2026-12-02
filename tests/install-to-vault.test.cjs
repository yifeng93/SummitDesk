const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { installToVault } = require('../scripts/install-to-vault.cjs');

test('installToVault copies plugin assets and never overwrites existing data.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-install-'));
  try {
    const sourceDir = path.join(tmp, 'src');
    const vaultDir = path.join(tmp, 'vault');
    const pluginDir = path.join(vaultDir, '.obsidian', 'plugins', 'summit-desk');
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(pluginDir, { recursive: true });

    fs.writeFileSync(path.join(sourceDir, 'main.js'), 'console.log("summit");');
    fs.writeFileSync(path.join(sourceDir, 'manifest.json'), '{"id":"summit-desk"}');
    fs.writeFileSync(path.join(sourceDir, 'styles.css'), '.sd-card{}');
    fs.writeFileSync(path.join(pluginDir, 'data.json'), '{"keep":"me"}');

    const res = installToVault({ vaultDir, sourceDir, symlink: false });
    assert.equal(res.targetDir, pluginDir);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'main.js'), 'utf8'), 'console.log("summit");');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'manifest.json'), 'utf8'), '{"id":"summit-desk"}');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'styles.css'), 'utf8'), '.sd-card{}');
    assert.equal(fs.readFileSync(path.join(pluginDir, 'data.json'), 'utf8'), '{"keep":"me"}');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('installToVault supports symlink mode and preserves data.json', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-install-sym-'));
  try {
    const sourceDir = path.join(tmp, 'src');
    const vaultDir = path.join(tmp, 'vault');
    const pluginDir = path.join(vaultDir, '.obsidian', 'plugins', 'summit-desk');
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(pluginDir, { recursive: true });

    fs.writeFileSync(path.join(sourceDir, 'main.js'), '/* main */');
    fs.writeFileSync(path.join(sourceDir, 'manifest.json'), '{"id":"summit-desk"}');
    fs.writeFileSync(path.join(sourceDir, 'styles.css'), '/* css */');
    fs.writeFileSync(path.join(pluginDir, 'data.json'), '{"preserved":true}');

    installToVault({ vaultDir, sourceDir, symlink: true });
    assert.equal(fs.lstatSync(path.join(pluginDir, 'main.js')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(pluginDir, 'manifest.json')).isSymbolicLink(), true);
    assert.equal(fs.lstatSync(path.join(pluginDir, 'styles.css')).isSymbolicLink(), true);
    assert.equal(fs.readFileSync(path.join(pluginDir, 'data.json'), 'utf8'), '{"preserved":true}');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('installToVault throws when required build assets are missing', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-install-err-'));
  try {
    const sourceDir = path.join(tmp, 'src');
    const vaultDir = path.join(tmp, 'vault');
    fs.mkdirSync(sourceDir, { recursive: true });
    fs.mkdirSync(vaultDir, { recursive: true });
    assert.throws(() => installToVault({ vaultDir, sourceDir }), /main\.js|missing|缺少/i);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
