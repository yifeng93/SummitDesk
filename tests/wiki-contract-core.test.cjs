const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  WIKI_EXCLUDED_DIRS,
  PROJECT_STATUS_ORDER,
  KNOWLEDGE_TYPES,
  VALIDITY_STATES,
  createWikiContractCore
} = require('../src/wiki-contract-core.js');

const core = createWikiContractCore();

test('constants and isExcludedPath match Wiki contract rules', () => {
  assert.deepEqual(WIKI_EXCLUDED_DIRS, ['_收件箱', '_待审批', '_原始归档', '_wiki', '.obsidian']);
  assert.deepEqual(PROJECT_STATUS_ORDER, ['进行中', '筹备中', '暂停', '已归档']);
  assert.deepEqual(KNOWLEDGE_TYPES, ['object', 'case', 'topic', 'decision', 'log', 'thought']);
  assert.deepEqual(VALIDITY_STATES, ['current', 'superseded', 'invalid']);

  assert.equal(core.isExcludedPath('_收件箱/草稿.md'), true);
  assert.equal(core.isExcludedPath('_待审批/prop-1.json'), true);
  assert.equal(core.isExcludedPath('_原始归档/raw.txt'), true);
  assert.equal(core.isExcludedPath('_wiki/CONVENTIONS.md'), true);
  assert.equal(core.isExcludedPath('.obsidian/plugins/summit-desk/data.json'), true);
  assert.equal(core.isExcludedPath('社群部门/_收件箱/待审.md'), true);
  assert.equal(core.isExcludedPath('社群部门/用户体系/_项目总览.md'), false);
});

test('collectDepartmentProjects handles renamed overviews, malformed frontmatter, drafts, and subNotes', () => {
  const files = [
    // Excluded by path
    { path: '_收件箱/新想法.md', basename: '新想法', stat: { mtime: 500 }, frontmatter: { type: 'project_overview', project: '不应出现' } },
    // Draft excluded
    { path: '社群部门/草稿项目/_项目总览.md', basename: '_项目总览', stat: { mtime: 400 }, frontmatter: { type: 'project_overview', project: '草稿项目', review_status: 'draft' } },
    // Renamed overview file with malformed/numeric fields
    { path: '社群部门/会员成长/自定义总览页.md', basename: '自定义总览页', stat: { mtime: 200 }, frontmatter: { type: 'project_overview', project: 12345, status: '未知状态', updated: null, summary: ['arr'] } },
    // Sub-notes inside 会员成长
    { path: '社群部门/会员成长/成长体系设计.md', basename: '成长体系设计', stat: { mtime: 250 }, frontmatter: { type: 'topic', validity: 'current' } },
    { path: '社群部门/会员成长/草稿子页.md', basename: '草稿子页', stat: { mtime: 260 }, frontmatter: { type: 'topic', review_status: 'draft' } },
    // Pinned vs active vs paused vs archived
    { path: '社群部门/线下活动/_项目总览.md', basename: '_项目总览', stat: { mtime: 100 }, frontmatter: { type: 'project_overview', project: '线下活动', status: '暂停', pinned: true, updated: '2026-11-01' } },
    { path: '社群部门/拉新裂变/_项目总览.md', basename: '_项目总览', stat: { mtime: 300 }, frontmatter: { type: 'project_overview', project: '拉新裂变', status: '进行中', updated: '2026-12-01' } },
    { path: '社群部门/旧活动/_项目总览.md', basename: '_项目总览', stat: { mtime: 900 }, frontmatter: { type: 'project_overview', project: '旧活动', status: '已归档', updated: '2026-12-02' } },
    // Missing frontmatter should not throw
    { path: '社群部门/杂记.md', basename: '杂记', stat: { mtime: 50 } },
    // Another department ignored
    { path: '产品部门/官网/_项目总览.md', basename: '_项目总览', stat: { mtime: 999 }, frontmatter: { type: 'project_overview', project: '官网' } }
  ];

  const defaultSorted = core.collectDepartmentProjects(files, '社群部门', 'default');
  assert.deepEqual(
    defaultSorted.map(p => p.project),
    ['线下活动', '拉新裂变', '12345', '旧活动']
  );

  const growth = defaultSorted.find(p => p.project === '12345');
  assert.equal(growth.overviewPath, '社群部门/会员成长/自定义总览页.md');
  assert.equal(growth.status, '进行中'); // fallback when unknown
  assert.equal(growth.subNoteCount, 1);
  assert.deepEqual(growth.subNotes.map(n => n.basename), ['成长体系设计']);

  const byName = core.collectDepartmentProjects(files, '社群部门', 'name');
  assert.equal(byName.length, 4);
  const byUpdated = core.collectDepartmentProjects(files, '社群部门', 'updated');
  assert.equal(byUpdated[0].project, '旧活动');
});

test('collectDepartmentRecentNotes respects includeOverviews and includeInactive filters', () => {
  const files = [
    { path: '社群部门/拉新/_项目总览.md', basename: '_项目总览', stat: { mtime: 500 }, frontmatter: { type: 'project_overview', project: '拉新', updated: '2026-12-02' } },
    { path: '社群部门/拉新/规则A.md', basename: '规则A', stat: { mtime: 400 }, frontmatter: { type: 'decision', project: '拉新', validity: 'current', updated: '2026-12-01' } },
    { path: '社群部门/拉新/旧规则.md', basename: '旧规则', stat: { mtime: 450 }, frontmatter: { type: 'decision', project: '拉新', validity: 'superseded', updated: '2026-12-01' } },
    { path: '社群部门/拉新/废弃方案.md', basename: '废弃方案', stat: { mtime: 300 }, frontmatter: { type: 'case', project: '拉新', validity: 'invalid', updated: '2026-11-30' } },
    { path: '社群部门/拉新/草稿.md', basename: '草稿', stat: { mtime: 600 }, frontmatter: { type: 'thought', review_status: 'draft', updated: '2026-12-02' } }
  ];

  const defList = core.collectDepartmentRecentNotes(files, '社群部门');
  assert.deepEqual(defList.map(n => n.basename), ['规则A']);

  const withOverviews = core.collectDepartmentRecentNotes(files, '社群部门', { includeOverviews: true });
  assert.deepEqual(withOverviews.map(n => n.basename), ['_项目总览', '规则A']);

  const withInactive = core.collectDepartmentRecentNotes(files, '社群部门', { includeInactive: true });
  assert.deepEqual(withInactive.map(n => n.basename), ['旧规则', '规则A', '废弃方案']);
});

test('template generators and idempotent appendBacklinkToOverview produce valid Wiki contract artifacts', () => {
  const conv = core.buildConventionsMarkdown();
  assert.match(conv, /project_overview/);
  assert.match(conv, /_收件箱\//);
  assert.match(conv, /review_status:\s*draft/);
  assert.match(conv, /validity/);

  const claude = core.buildClaudeMd();
  assert.match(claude, /@_wiki\/CONVENTIONS\.md/);
  assert.match(claude, /_收件箱\//);
  assert.match(claude, /validity:\s*current/);

  const overview = core.buildProjectOverviewMarkdown({
    department: '社群部门',
    project: '会员成长: "一期"',
    status: '进行中',
    summary: '建立成长体系',
    progress: '已完成初稿',
    nextStep: '组织评审',
    updated: '2026-12-02'
  });
  assert.match(overview, /type:\s*project_overview/);
  assert.match(overview, /## 核心知识页/);

  const once = core.appendBacklinkToOverview(overview, '成长规则');
  assert.match(once, /- \[\[成长规则\]\]/);
  const twice = core.appendBacklinkToOverview(once, '成长规则');
  assert.equal(twice, once);

  const note = core.buildKnowledgeNoteMarkdown({
    type: 'decision',
    department: '社群部门',
    project: '会员成长',
    title: '积分清零策略',
    summary: '年度清零一次',
    validity: 'current',
    updated: '2026-12-02'
  });
  assert.match(note, /type:\s*decision/);
  assert.match(note, /validity:\s*current/);
});

test('collectDepartmentProjects detects project attachments, unlinkedAttachments, and appendAttachmentsToOverview', () => {
  const files = [
    {
      path: '社群/沙龙/_项目总览.md',
      basename: '_项目总览',
      extension: 'md',
      stat: { mtime: 200 },
      links: [{ link: '海报.png' }],
      frontmatter: { type: 'project_overview', project: '沙龙', status: '进行中' }
    },
    { path: '社群/沙龙/附件/海报.png', name: '海报.png', basename: '海报', extension: 'png', stat: { mtime: 210 } },
    { path: '社群/沙龙/附件/报价.pdf', name: '报价.pdf', basename: '报价', extension: 'pdf', stat: { mtime: 220 } },
    { path: '社群/沙龙/附件/现场.jpg', name: '现场.jpg', basename: '现场', extension: 'jpg', stat: { mtime: 230 } },
    { path: '社群/沙龙/附件/备注.txt', name: '备注.txt', basename: '备注', extension: 'txt', stat: { mtime: 240 } },
    { path: '社群/沙龙/附件/ignore.bin', name: 'ignore.bin', basename: 'ignore', extension: 'bin', stat: { mtime: 250 } }
  ];

  const projects = core.collectDepartmentProjects(files, '社群', 'default');
  assert.equal(projects.length, 1);
  assert.equal(projects[0].attachmentCount, 4);
  assert.deepEqual(projects[0].attachments.map(a => a.name), ['备注.txt', '现场.jpg', '报价.pdf', '海报.png']);
  assert.deepEqual(projects[0].unlinkedAttachments.map(a => a.name), ['备注.txt', '现场.jpg', '报价.pdf']);

  const overview = core.buildProjectOverviewMarkdown({ department: '社群', project: '沙龙' });
  const updated = core.appendAttachmentsToOverview(overview, projects[0].unlinkedAttachments);
  assert.match(updated, /## 项目附件/);
  assert.match(updated, /- \[\[报价\.pdf\]\]/);
  assert.match(updated, /- \[\[现场\.jpg\]\]/);
  assert.match(updated, /- \[\[备注\.txt\]\]/);
  assert.equal(core.appendAttachmentsToOverview(updated, projects[0].unlinkedAttachments), updated);

  const claude = core.buildClaudeMd();
  assert.match(claude, /_待审批\//);
  assert.match(claude, /_原始归档\//);
  assert.match(claude, /处理新信息/);
});
