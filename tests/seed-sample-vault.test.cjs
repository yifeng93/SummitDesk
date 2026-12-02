const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { seedSampleVault } = require('../scripts/seed-sample-vault.cjs');
const { createWikiApprovalCore } = require('../src/wiki-approval-core.js');

test('seedSampleVault builds a complete 3-dept synthetic vault with valid jpg/png/pdf/md/txt, inbox, staging proposals, and 5 dashboards', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sd-sample-'));
  const targetDir = path.join(tmp, 'SummitDesk-Sample-Vault');
  try {
    const res = seedSampleVault({
      targetDir,
      installPlugin: true,
      sourceDir: path.resolve(__dirname, '..'),
      force: true
    });
    assert.equal(res.targetDir, targetDir);

    // Core contract files
    for (const rel of ['CLAUDE.md', '_wiki/CONVENTIONS.md', '_wiki/log.md', '工作日志/2026-12-02.md']) {
      assert.equal(fs.existsSync(path.join(targetDir, rel)), true, `missing ${rel}`);
    }

    // 3 departments + projects + 5 file types (.md, .txt, .png, .jpg, .pdf)
    for (const rel of [
      '社群/2026春季校友沙龙/_项目总览.md',
      '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png',
      '社群/2026春季校友沙龙/附件/场地平面图.jpg',
      '社群/2026春季校友沙龙/附件/未关联_现场布置清单.txt',
      '社群/会员成长体系/附件/会员权益对照表.pdf',
      '后勤/场地与供应商管理/_项目总览.md',
      '后勤/场地与供应商管理/附件/餐饮供应商报价单.pdf',
      '后勤/场地与供应商管理/附件/未关联_茶歇实拍.jpg',
      'IT/活动报名与签到系统/_项目总览.md',
      'IT/活动报名与签到系统/附件/签到流程图.png',
      'IT/活动报名与签到系统/附件/接口字段说明.txt',
      '可复用资产/资产_工作坊破冰标准流程.md'
    ]) {
      const full = path.join(targetDir, rel);
      assert.equal(fs.existsSync(full), true, `missing ${rel}`);
      assert.ok(fs.statSync(full).size > 0, `empty file ${rel}`);
    }

    // Check binary signatures for PNG, JPEG, PDF
    const pngBuf = fs.readFileSync(path.join(targetDir, '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png'));
    assert.deepEqual([...pngBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    const jpgBuf = fs.readFileSync(path.join(targetDir, '社群/2026春季校友沙龙/附件/场地平面图.jpg'));
    assert.deepEqual([...jpgBuf.subarray(0, 2)], [0xff, 0xd8]);

    const pdfText = fs.readFileSync(path.join(targetDir, '后勤/场地与供应商管理/附件/餐饮供应商报价单.pdf'), 'latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4'));
    assert.ok(pdfText.includes('%%EOF'));

    // Inbox + Staging JSON proposals with valid SHA matching disk
    const approvalCore = createWikiApprovalCore();
    const vendorText = fs.readFileSync(path.join(targetDir, '后勤/场地与供应商管理/供应商红黑榜.md'), 'utf8');
    const prop1 = JSON.parse(fs.readFileSync(path.join(targetDir, '_待审批/prop-20261202-catering.json'), 'utf8'));
    assert.equal(prop1.status, 'pending');
    const updateAct = prop1.actions.find(a => a.operation === 'UPDATE');
    assert.equal(updateAct.original_sha256, approvalCore.sha256Text(vendorText));
    assert.ok(updateAct.conflict_warning);

    // Pre-installed plugin & 5 dashboards (zero secrets)
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/main.js')), true);
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/styles.css')), true);
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/manifest.json')), true);
    const pluginData = JSON.parse(fs.readFileSync(path.join(targetDir, '.obsidian/plugins/summit-desk/data.json'), 'utf8'));
    assert.deepEqual(
      pluginData.dashboards.map(d => d.name),
      ['日常工作台', '审批中心', '社群', '后勤', 'IT']
    );
    assert.equal('appSecret' in pluginData, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
