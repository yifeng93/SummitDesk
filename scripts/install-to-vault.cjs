const fs = require('node:fs');
const path = require('node:path');

const REQUIRED_ASSETS = ['main.js', 'manifest.json', 'styles.css'];

function installToVault({ vaultDir, sourceDir = path.resolve(__dirname, '..'), symlink = false } = {}) {
  if (!vaultDir || typeof vaultDir !== 'string') {
    throw new Error('Missing vault path: pass --vault "<Obsidian库路径>" or set SUMMITDESK_VAULT.');
  }
  const resolvedVault = path.resolve(vaultDir);
  const resolvedSource = path.resolve(sourceDir);
  if (!fs.existsSync(resolvedVault)) {
    throw new Error(`Vault directory does not exist: ${resolvedVault}`);
  }
  for (const asset of REQUIRED_ASSETS) {
    const src = path.join(resolvedSource, asset);
    if (!fs.existsSync(src)) {
      throw new Error(`Missing build asset ${asset} at ${src}. Run "node scripts/build-runtime.cjs" first.`);
    }
  }
  const targetDir = path.join(resolvedVault, '.obsidian', 'plugins', 'summit-desk');
  fs.mkdirSync(targetDir, { recursive: true });

  for (const asset of REQUIRED_ASSETS) {
    const src = path.join(resolvedSource, asset);
    const dest = path.join(targetDir, asset);
    if (fs.existsSync(dest) || isSymlink(dest)) {
      fs.unlinkSync(dest);
    }
    if (symlink) {
      fs.symlinkSync(src, dest);
    } else {
      fs.copyFileSync(src, dest);
    }
  }

  return { targetDir, assets: [...REQUIRED_ASSETS], symlink: Boolean(symlink) };
}

function isSymlink(filePath) {
  try {
    return fs.lstatSync(filePath).isSymbolicLink();
  } catch {
    return false;
  }
}

function parseArgs(argv) {
  let vaultDir = process.env.SUMMITDESK_VAULT || '';
  let symlink = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--vault' && argv[i + 1]) {
      vaultDir = argv[++i];
    } else if (arg.startsWith('--vault=')) {
      vaultDir = arg.slice('--vault='.length);
    } else if (arg === '--symlink') {
      symlink = true;
    }
  }
  return { vaultDir, symlink };
}

if (require.main === module) {
  const { vaultDir, symlink } = parseArgs(process.argv.slice(2));
  const result = installToVault({ vaultDir, symlink });
  console.log(`Installed SummitDesk (${result.symlink ? 'symlink' : 'copy'}) to ${result.targetDir}`);
}

module.exports = { installToVault, parseArgs };
