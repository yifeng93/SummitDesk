const { test } = require('node:test');
const assert = require('node:assert/strict');

const {
  WIKI_EXCLUDED_DIRS,
  PROJECT_STATUS_ORDER,
  PROJECT_KINDS,
  PROJECT_KIND_LABELS,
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
  assert.match(claude, /@AGENTS\.md/);
  assert.match(claude, /@_wiki\/CONVENTIONS\.md/);
  assert.match(claude, /@_wiki\/index\.md/);
  assert.match(claude, /_待审批\//);
  assert.match(claude, /_原始归档\//);
  assert.match(claude, /处理新信息/);
});

test('LLM Wiki 2.0: supports 3 project kinds, model-agnostic AGENTS/GEMINI entrypoints, and deterministic _wiki/index.md', () => {
  assert.deepEqual(PROJECT_KINDS, ['direction', 'initiative', 'asset']);
  assert.equal(PROJECT_KIND_LABELS.direction, '长期主题');
  assert.equal(PROJECT_KIND_LABELS.initiative, '活动/项目');
  assert.equal(PROJECT_KIND_LABELS.asset, '可复用模块');

  assert.equal(core.normalizeProjectKind('direction'), 'direction');
  assert.equal(core.normalizeProjectKind('asset'), 'asset');
  assert.equal(core.normalizeProjectKind('unknown'), 'initiative');
  assert.equal(core.normalizeProjectKind(undefined), 'initiative');

  const dirOv = core.buildProjectOverviewMarkdown({
    department: '社群',
    project: '社群整体发展与思考',
    projectKind: 'direction',
    summary: '年度策略与会员飞轮'
  });
  assert.match(dirOv, /project_kind:\s*direction/);
  assert.match(dirOv, /## 核心命题与长期脉络/);

  const initOv = core.buildProjectOverviewMarkdown({
    department: '社群',
    project: '2026春季校友沙龙',
    projectKind: 'initiative',
    usedModules: ['[[模块-破冰工作坊]]'],
    summary: '春季线下沙龙'
  });
  assert.match(initOv, /project_kind:\s*initiative/);
  assert.match(initOv, /used_modules:/);
  assert.match(initOv, /模块-破冰工作坊/);
  assert.match(initOv, /## 复用模块与关联资产/);

  const assetOv = core.buildProjectOverviewMarkdown({
    department: '社群',
    project: '模块-破冰工作坊',
    projectKind: 'asset',
    summary: '45分钟标准化破冰'
  });
  assert.match(assetOv, /project_kind:\s*asset/);
  assert.match(assetOv, /## 历次活动应用记录表/);
  assert.match(assetOv, /\| 活动 \| 日期 \| 规模 \| 反馈与效果 \| 翻车点与改进 \|/);

  const agents = core.buildAgentsMd();
  assert.match(agents, /_wiki\/CONVENTIONS\.md/);
  assert.match(agents, /_wiki\/index\.md/);
  assert.match(agents, /处理新信息/);
  assert.match(agents, /按批注重编/);
  assert.match(agents, /知识库体检/);
  assert.match(agents, /历次活动应用记录表/);

  const gemini = core.buildGeminiMd();
  assert.match(gemini, /@AGENTS\.md/);
  assert.match(gemini, /@_wiki\/CONVENTIONS\.md/);
  assert.match(gemini, /@_wiki\/index\.md/);

  const files = [
    { path: '_wiki/CONVENTIONS.md', basename: 'CONVENTIONS', extension: 'md', stat: { mtime: 100 } },
    { path: '_收件箱/碎片.txt', basename: '碎片', extension: 'txt', stat: { mtime: 100 } },
    { path: '工作日志/2026-12-02.md', basename: '2026-12-02', extension: 'md', stat: { mtime: 300 }, frontmatter: { type: 'log', summary: '初始化完成', updated: '2026-12-02' } },
    { path: '社群/社群整体发展与思考/_项目总览.md', basename: '_项目总览', extension: 'md', stat: { mtime: 200 }, frontmatter: { type: 'project_overview', project: '社群整体发展与思考', project_kind: 'direction', status: '进行中', summary: '年度增长飞轮' } },
    { path: '社群/社群整体发展与思考/飞轮思考.md', basename: '飞轮思考', extension: 'md', stat: { mtime: 210 }, frontmatter: { type: 'thought', validity: 'current', summary: '老带新转介绍机制' } },
    { path: '社群/社群整体发展与思考/草稿笔记.md', basename: '草稿笔记', extension: 'md', stat: { mtime: 220 }, frontmatter: { type: 'thought', review_status: 'draft', summary: '不应进入索引' } },
    { path: '社群/模块-破冰工作坊/_项目总览.md', basename: '_项目总览', extension: 'md', stat: { mtime: 230 }, frontmatter: { type: 'project_overview', project: '模块-破冰工作坊', project_kind: 'asset', status: '进行中', summary: '45分钟标准化破冰' } },
    { path: '社群/2026春季校友沙龙/_项目总览.md', basename: '_项目总览', extension: 'md', stat: { mtime: 240 }, frontmatter: { type: 'project_overview', project: '2026春季校友沙龙', project_kind: 'initiative', status: '进行中', used_modules: ['[[模块-破冰工作坊]]'], summary: '80人春季沙龙' }, links: [{ link: '海报.png' }] },
    { path: '社群/2026春季校友沙龙/附件/海报.png', name: '海报.png', basename: '海报', extension: 'png', stat: { mtime: 245 } },
    { path: '社群/2026春季校友沙龙/附件/未挂链报价.pdf', name: '未挂链报价.pdf', basename: '未挂链报价', extension: 'pdf', stat: { mtime: 246 } }
  ];

  const projects = core.collectDepartmentProjects(files, '社群', 'default');
  const salon = projects.find(p => p.project === '2026春季校友沙龙');
  assert.equal(salon.projectKind, 'initiative');
  assert.deepEqual(salon.usedModules, ['[[模块-破冰工作坊]]']);

  const idx = core.buildWikiIndexMarkdown(files, { generatedAt: '2026-12-02' });
  assert.match(idx, /跨部门可复用模块速查表/);
  assert.match(idx, /模块-破冰工作坊/);
  assert.match(idx, /## .*社群/);
  assert.match(idx, /长期主题/);
  assert.match(idx, /活动\/项目/);
  assert.match(idx, /可复用模块/);
  assert.match(idx, /飞轮思考/);
  assert.doesNotMatch(idx, /草稿笔记/);
  assert.doesNotMatch(idx, /_收件箱\/碎片/);
  assert.match(idx, /未挂链 1 个/);
  assert.match(idx, /2026-12-02/);
});

test('auditWikiHealth detects empty/stray files, broken wikilinks (respecting \\|), unlinked attachments, pending markers, and module back-record gaps', () => {
  const files = [
    { path: 'AGENTS.md', name: 'AGENTS.md', basename: 'AGENTS', extension: 'md', stat: { size: 100, mtime: 100 }, content: '# Entry' },
    { path: '游离空文件.md', name: '游离空文件.md', basename: '游离空文件', extension: 'md', stat: { size: 0, mtime: 100 }, content: '' },
    { path: '游离笔记.md', name: '游离笔记.md', basename: '游离笔记', extension: 'md', stat: { size: 50, mtime: 100 }, content: 'stray' },
    {
      path: '社群/模块-破冰/模块-破冰.md',
      name: '模块-破冰.md',
      basename: '模块-破冰',
      extension: 'md',
      stat: { size: 200, mtime: 200 },
      frontmatter: { type: 'project_overview', project: '模块-破冰', project_kind: 'asset', status: '进行中' },
      content: '## 历次活动应用记录表\n| 活动 | 日期 |\n| --- | --- |\n'
    },
    {
      path: '社群/春季沙龙/春季沙龙.md',
      name: '春季沙龙.md',
      basename: '春季沙龙',
      extension: 'md',
      stat: { size: 200, mtime: 210 },
      frontmatter: { type: 'project_overview', project: '春季沙龙', project_kind: 'initiative', status: '进行中', used_modules: ['[[模块-破冰]]', '[[不存在模块]]'] },
      content: '引用 [[模块-破冰\|破冰]] 与 [[不存在页面]]。\n- 场地费：待核验\n`[[忽略代码内示例]]`'
    },
    {
      path: '社群/春季沙龙/活动复盘.md',
      name: '活动复盘.md',
      basename: '活动复盘',
      extension: 'md',
      stat: { size: 120, mtime: 220 },
      frontmatter: { type: 'log', project: '春季沙龙', validity: 'current' },
      content: '预算 TODO 补录'
    },
    { path: '社群/春季沙龙/附件/未挂链.pdf', name: '未挂链.pdf', basename: '未挂链', extension: 'pdf', stat: { size: 500, mtime: 230 } }
  ];

  const report = core.auditWikiHealth(files);
  assert.equal(report.summary.emptyOrRootStray, 2);
  assert.deepEqual(report.brokenLinks, [{ path: '社群/春季沙龙/春季沙龙.md', link: '不存在页面' }]);
  assert.equal(report.summary.unlinkedAttachments, 1);
  assert.equal(report.summary.pendingMarkerTotal, 2);
  assert.equal(report.moduleSyncIssues.length, 2);
  assert.ok(report.moduleSyncIssues.some(i => i.kind === 'missing_asset' && i.moduleName === '不存在模块'));
  assert.ok(report.moduleSyncIssues.some(i => i.kind === 'missing_back_record' && i.assetName === '模块-破冰'));

  // findOverviewFile prefers folder-note and falls back to legacy _项目总览.md
  const folderNote = { path: '社群/春季沙龙/春季沙龙.md' };
  const legacyNote = { path: '后勤/旧项目/_项目总览.md' };
  const mockApp = {
    vault: {
      getMarkdownFiles: () => [],
      getAbstractFileByPath: (p) => (p === folderNote.path ? folderNote : p === legacyNote.path ? legacyNote : null)
    },
    metadataCache: { getFileCache: () => ({}) }
  };
  assert.equal(core.findOverviewFile(mockApp, '社群/春季沙龙'), folderNote);
  assert.equal(core.findOverviewFile(mockApp, '后勤/旧项目'), legacyNote);
});
