const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { seedSampleVault } = require('../scripts/seed-sample-vault.cjs');
const { createWikiApprovalCore } = require('../src/wiki-approval-core.js');

test('seedSampleVault builds an LLM Wiki 2.0 3-dept synthetic vault with _wiki/index.md, 3 project kinds, compounding proposal, and 5 dashboards', () => {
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

    // Core model-agnostic contract files + generated _wiki/index.md
    for (const rel of ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '_wiki/CONVENTIONS.md', '_wiki/LOCAL_RULES.md', '_wiki/log.md', '_wiki/index.md', '工作日志/2026-12-02.md']) {
      assert.equal(fs.existsSync(path.join(targetDir, rel)), true, `missing ${rel}`);
    }

    // 3 departments with direction / initiative / asset + 5 file types (.md, .txt, .png, .jpg, .pdf)
    for (const rel of [
      '社群/社群整体发展与思考/社群整体发展与思考.md',
      '社群/社群整体发展与思考/2026社群增长与留存飞轮思考.md',
      '社群/2026春季校友沙龙/2026春季校友沙龙.md',
      '社群/2026春季校友沙龙/学员反馈与评分.md',
      '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png',
      '社群/2026春季校友沙龙/附件/场地平面图.jpg',
      '社群/2026春季校友沙龙/附件/未关联_现场布置清单.txt',
      '社群/模块-破冰工作坊/模块-破冰工作坊.md',
      '社群/模块-破冰工作坊/主持话术与物料清单.md',
      '后勤/后勤供应链优化思考/后勤供应链优化思考.md',
      '后勤/华东场地与餐饮年度采购/华东场地与餐饮年度采购.md',
      '后勤/华东场地与餐饮年度采购/供应商红黑榜.md',
      '后勤/华东场地与餐饮年度采购/附件/餐饮供应商报价单.pdf',
      '后勤/华东场地与餐饮年度采购/附件/未关联_茶歇实拍.jpg',
      '后勤/模块-线下签到与动线标准包/模块-线下签到与动线标准包.md',
      'IT/组织AI工具链与知识库演进规划/组织AI工具链与知识库演进规划.md',
      'IT/飞书与知识库自动化联动/飞书与知识库自动化联动.md',
      'IT/飞书与知识库自动化联动/附件/签到流程图.png',
      'IT/飞书与知识库自动化联动/附件/接口字段说明.txt',
      '可复用资产/跨部门活动预算与复盘模板/跨部门活动预算与复盘模板.md'
    ]) {
      const full = path.join(targetDir, rel);
      assert.equal(fs.existsSync(full), true, `missing ${rel}`);
      assert.ok(fs.statSync(full).size > 0, `empty file ${rel}`);
    }

    // Generated _wiki/index.md reflects all 3 kinds, reusable asset catalog, and unlinked attachments
    const indexMd = fs.readFileSync(path.join(targetDir, '_wiki/index.md'), 'utf8');
    assert.match(indexMd, /跨部门可复用模块速查表/);
    assert.match(indexMd, /长期主题 \(direction\)/);
    assert.match(indexMd, /活动\/项目 \(initiative\)/);
    assert.match(indexMd, /可复用模块 \(asset\)/);
    assert.match(indexMd, /社群整体发展与思考/);
    assert.match(indexMd, /模块-破冰工作坊/);
    assert.match(indexMd, /未挂链/);

    // Check binary signatures for PNG, JPEG, PDF
    const pngBuf = fs.readFileSync(path.join(targetDir, '社群/2026春季校友沙龙/附件/沙龙海报设计稿.png'));
    assert.deepEqual([...pngBuf.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

    const jpgBuf = fs.readFileSync(path.join(targetDir, '社群/2026春季校友沙龙/附件/场地平面图.jpg'));
    assert.deepEqual([...jpgBuf.subarray(0, 2)], [0xff, 0xd8]);

    const pdfText = fs.readFileSync(path.join(targetDir, '后勤/华东场地与餐饮年度采购/附件/餐饮供应商报价单.pdf'), 'latin1');
    assert.ok(pdfText.startsWith('%PDF-1.4'));
    assert.ok(pdfText.includes('%%EOF'));

    // Compounding proposal 1: dual UPDATE (event feedback + reusable module history table) with real SHAs
    const approvalCore = createWikiApprovalCore();
    const feedbackText = fs.readFileSync(path.join(targetDir, '社群/2026春季校友沙龙/学员反馈与评分.md'), 'utf8');
    const moduleText = fs.readFileSync(path.join(targetDir, '社群/模块-破冰工作坊/模块-破冰工作坊.md'), 'utf8');
    const propFeedback = JSON.parse(fs.readFileSync(path.join(targetDir, '_待审批/prop-20261202-salon-feedback.json'), 'utf8'));
    assert.equal(propFeedback.status, 'pending');
    assert.equal(propFeedback.actions.length, 2);
    assert.equal(propFeedback.actions[0].original_sha256, approvalCore.sha256Text(feedbackText));
    assert.equal(propFeedback.actions[1].original_sha256, approvalCore.sha256Text(moduleText));
    assert.match(propFeedback.actions[1].proposed_content, /2026春季校友沙龙/);

    // Conflict warning proposal 2 + needs_rewrite proposal 3
    const vendorText = fs.readFileSync(path.join(targetDir, '后勤/华东场地与餐饮年度采购/供应商红黑榜.md'), 'utf8');
    const propConflict = JSON.parse(fs.readFileSync(path.join(targetDir, '_待审批/prop-20261202-catering-conflict.json'), 'utf8'));
    assert.equal(propConflict.status, 'pending');
    const updateAct = propConflict.actions.find(a => a.operation === 'UPDATE');
    assert.equal(updateAct.original_sha256, approvalCore.sha256Text(vendorText));
    assert.ok(updateAct.conflict_warning);

    const propRewrite = JSON.parse(fs.readFileSync(path.join(targetDir, '_待审批/prop-20261202-it-rewrite.json'), 'utf8'));
    assert.equal(propRewrite.status, 'needs_rewrite');
    assert.ok(Array.isArray(propRewrite.feedback_history) && propRewrite.feedback_history.length >= 1);

    // Pre-installed plugin & 5 dashboards (ultra-thin topbar, fitToPage approval, zero secrets)
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/main.js')), true);
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/styles.css')), true);
    assert.equal(fs.existsSync(path.join(targetDir, '.obsidian/plugins/summit-desk/manifest.json')), true);
    const pluginData = JSON.parse(fs.readFileSync(path.join(targetDir, '.obsidian/plugins/summit-desk/data.json'), 'utf8'));
    assert.equal(pluginData.showTitle, false);
    assert.equal(pluginData.compact, true);
    assert.equal(pluginData.dashboards[1].fitToPage, true);
    assert.deepEqual(
      pluginData.dashboards.map(d => d.name),
      ['日常工作台', '审批中心', '社群', '后勤', 'IT']
    );
    assert.equal('appSecret' in pluginData, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
