/* Obsidian Wiki/LLM knowledge-base scaffolding service, 4 commands, and creation modals. */
function createWikiScaffoldService(plugin) {
  const core = createWikiContractCore();

  function sanitizeSegment(raw) {
    return String(raw || '')
      .trim()
      .replace(/[\\/:*?"<>|\[\]#^\x00-\x1f]/g, '-')
      .replace(/\s+/g, ' ')
      .slice(0, 100)
      .trim();
  }

  function isValidFolderSegment(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed || trimmed === '.' || trimmed === '..') return false;
    if (/[\\/:*?"<>|\x00-\x1f]/.test(trimmed)) return false;
    if (typeof WIKI_EXCLUDED_DIRS !== 'undefined' && WIKI_EXCLUDED_DIRS.includes(trimmed)) return false;
    return true;
  }

  async function ensureFolder(folderPath) {
    const clean = re.normalizePath(folderPath).replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const parts = clean.split('/').filter(Boolean);
    let current = '';
    for (const part of parts) {
      current = current ? `${current}/${part}` : part;
      if (!(await plugin.app.vault.adapter.exists(current))) {
        try {
          await plugin.app.vault.createFolder(current);
        } catch (error) {
          if (!(await plugin.app.vault.adapter.exists(current))) throw error;
        }
      }
    }
  }

  async function ensureFile(filePath, content, created, skipped) {
    const norm = re.normalizePath(filePath);
    if (await plugin.app.vault.adapter.exists(norm)) {
      skipped.push(norm);
      return null;
    }
    const slash = norm.lastIndexOf('/');
    if (slash > 0) await ensureFolder(norm.slice(0, slash));
    const file = await plugin.app.vault.create(norm, content);
    created.push(norm);
    return file;
  }

  async function writeOrOverwriteFile(filePath, content) {
    const norm = re.normalizePath(filePath);
    const slash = norm.lastIndexOf('/');
    if (slash > 0) await ensureFolder(norm.slice(0, slash));
    const existing = plugin.app.vault.getAbstractFileByPath?.(norm);
    if (existing && typeof plugin.app.vault.modify === 'function') {
      await plugin.app.vault.modify(existing, content);
      return existing;
    }
    if (await plugin.app.vault.adapter?.exists?.(norm) && typeof plugin.app.vault.adapter?.write === 'function') {
      await plugin.app.vault.adapter.write(norm, content);
      return plugin.app.vault.getAbstractFileByPath?.(norm) || null;
    }
    if (typeof plugin.app.vault.create === 'function') {
      return await plugin.app.vault.create(norm, content);
    }
    if (typeof plugin.app.vault.adapter?.write === 'function') {
      await plugin.app.vault.adapter.write(norm, content);
      return null;
    }
    return null;
  }

  async function rebuildWikiIndex() {
    const rawFiles = plugin.app.vault.getFiles?.() || plugin.app.vault.getMarkdownFiles?.() || [];
    const enriched = rawFiles.map((f) => {
      const cache = plugin.app.metadataCache?.getFileCache?.(f) || f?.cache;
      return {
        ...f,
        fileRef: f,
        frontmatter: cache?.frontmatter || f?.frontmatter,
        links: cache?.links || f?.links || []
      };
    });
    const indexMd = core.buildWikiIndexMarkdown(enriched);
    await writeOrOverwriteFile('_wiki/index.md', indexMd);
    return { path: '_wiki/index.md', length: indexMd.length };
  }

  async function initWikiContract() {
    const created = [];
    const skipped = [];
    for (const dir of ['_wiki', '工作日志', '_收件箱', '_待审批', '_原始归档']) {
      if (await plugin.app.vault.adapter.exists(dir)) {
        skipped.push(dir);
      } else {
        await ensureFolder(dir);
        created.push(dir);
      }
    }
    await ensureFile('_wiki/CONVENTIONS.md', core.buildConventionsMarkdown(), created, skipped);
    await ensureFile('_wiki/log.md', core.buildInitialLogMarkdown(), created, skipped);
    await ensureFile('AGENTS.md', core.buildAgentsMd(), created, skipped);
    await ensureFile('CLAUDE.md', core.buildClaudeMd(), created, skipped);
    await ensureFile('GEMINI.md', core.buildGeminiMd(), created, skipped);
    const hadIndex = await plugin.app.vault.adapter.exists('_wiki/index.md');
    await rebuildWikiIndex();
    if (!hadIndex) created.push('_wiki/index.md');
    else skipped.push('_wiki/index.md');
    return { created, skipped };
  }

  async function upgradeWikiContract() {
    for (const dir of ['_wiki', '工作日志', '_收件箱', '_待审批', '_原始归档']) {
      await ensureFolder(dir);
    }
    const updated = [];
    const targets = [
      ['_wiki/CONVENTIONS.md', core.buildConventionsMarkdown()],
      ['AGENTS.md', core.buildAgentsMd()],
      ['CLAUDE.md', core.buildClaudeMd()],
      ['GEMINI.md', core.buildGeminiMd()]
    ];
    for (const [p, text] of targets) {
      await writeOrOverwriteFile(p, text);
      updated.push(p);
    }
    if (!(await plugin.app.vault.adapter.exists('_wiki/log.md'))) {
      await writeOrOverwriteFile('_wiki/log.md', core.buildInitialLogMarkdown());
      updated.push('_wiki/log.md');
    }
    await rebuildWikiIndex();
    updated.push('_wiki/index.md');
    return { updated };
  }

  async function createDepartmentWithDashboard(deptName) {
    const raw = String(deptName || '').trim();
    if (!isValidFolderSegment(raw)) {
      throw new Error('部门名称无效：不能包含 / \\ : * ? " < > | 等非法路径字符。');
    }
    const folder = re.normalizePath(raw);
    await ensureFolder(folder);

    const dashboardId = `dash-dept-${Date.now().toString(36)}-${Math.floor(Math.random() * 1000)}`;
    const dash = {
      id: dashboardId,
      name: raw,
      fitToPage: false,
      cards: [
        {
          id: `card-dp-${Date.now().toString(36)}-1`,
          kind: 'dept-projects',
          title: `${raw} · 项目总览`,
          x: 0,
          y: 0,
          w: 12,
          h: 6,
          fx: 0,
          fw: 1,
          fy: 0,
          fh: 480,
          deptProjects: {
            departmentFolder: folder,
            viewMode: 'cards',
            sortBy: 'default',
            showArchived: false
          }
        },
        {
          id: `card-dr-${Date.now().toString(36)}-2`,
          kind: 'dept-recent',
          title: `${raw} · 最近更新`,
          x: 0,
          y: 6,
          w: 12,
          h: 6,
          fx: 0,
          fw: 1,
          fy: 496,
          fh: 420,
          deptRecent: {
            departmentFolder: folder,
            count: 12,
            includeOverviews: false,
            includeInactive: false
          }
        }
      ]
    };

    if (!Array.isArray(plugin.settings.dashboards)) plugin.settings.dashboards = [];
    plugin.settings.dashboards.push(dash);
    plugin.settings.activeDashboardId = dashboardId;
    await plugin.saveSettings?.();
    plugin.refreshViews?.();
    return { folder, dashboardId };
  }

  async function openNoteFile(file) {
    try {
      const leaf = plugin.app.workspace.getLeaf?.(true);
      if (leaf && typeof leaf.openFile === 'function') await leaf.openFile(file);
    } catch {}
  }

  async function createProject({ department, project, projectKind = 'initiative', status = '进行中', summary = '', progress = '', nextStep = '', usedModules = [] } = {}) {
    const deptClean = re.normalizePath(String(department || '').trim()).replace(/^\/+|\/+$/g, '');
    const projClean = sanitizeSegment(project);
    if (!deptClean || !projClean || /^\.+$/.test(projClean)) {
      throw new Error('请填写有效的部门目录和项目名称。');
    }
    const projectDir = re.normalizePath(`${deptClean}/${projClean}`);
    const overviewPath = re.normalizePath(`${projectDir}/_项目总览.md`);
    if (await plugin.app.vault.adapter.exists(overviewPath)) {
      throw new Error(`项目总览页已存在：${overviewPath}`);
    }
    await ensureFolder(projectDir);
    const content = core.buildProjectOverviewMarkdown({
      department: deptClean,
      project: String(project).trim(),
      projectKind,
      status,
      summary,
      progress,
      nextStep,
      usedModules
    });
    const file = await plugin.app.vault.create(overviewPath, content);
    try { await rebuildWikiIndex(); } catch {}
    await openNoteFile(file);
    return file;
  }

  function findOverviewFile(projectFolder) {
    const prefix = `${re.normalizePath(projectFolder).replace(/\/+$/, '')}/`;
    const mdFiles = plugin.app.vault.getMarkdownFiles?.() || [];
    for (const f of mdFiles) {
      if (!f.path.startsWith(prefix)) continue;
      const fm = plugin.app.metadataCache?.getFileCache?.(f)?.frontmatter;
      if (fm?.type === 'project_overview') return f;
    }
    return plugin.app.vault.getAbstractFileByPath?.(`${prefix}_项目总览.md`) || null;
  }

  async function createKnowledgeNote({
    department,
    projectFolder,
    project,
    type = 'topic',
    title,
    summary = '',
    linkToOverview = true
  } = {}) {
    const titleClean = sanitizeSegment(title);
    const rawFolder = String(projectFolder || '').trim().replace(/\\/g, '/');
    const rawParts = rawFolder.split('/').filter(Boolean);
    if (
      !rawParts.length ||
      rawParts.some(p => p === '.' || p === '..' || (typeof WIKI_EXCLUDED_DIRS !== 'undefined' && WIKI_EXCLUDED_DIRS.includes(p)))
    ) {
      throw new Error('项目目录路径无效：不能包含 .. 或系统保留目录（_wiki/_收件箱/.obsidian）。');
    }
    const folderClean = re.normalizePath(rawParts.join('/')).replace(/^\/+|\/+$/g, '');
    if (!folderClean || !titleClean || /^\.+$/.test(titleClean)) {
      throw new Error('请填写有效的项目目录和知识页标题。');
    }
    await ensureFolder(folderClean);
    const notePath = re.normalizePath(`${folderClean}/${titleClean}.md`);
    if (await plugin.app.vault.adapter.exists(notePath)) {
      throw new Error(`知识页已存在：${notePath}`);
    }
    const content = core.buildKnowledgeNoteMarkdown({
      type,
      department: department || folderClean.split('/')[0],
      project: project || folderClean.split('/').pop(),
      title: String(title).trim(),
      summary,
      validity: 'current'
    });
    const file = await plugin.app.vault.create(notePath, content);

    if (linkToOverview) {
      const overviewFile = findOverviewFile(folderClean);
      if (overviewFile) {
        const oldContent = await plugin.app.vault.read(overviewFile);
        const nextContent = core.appendBacklinkToOverview(oldContent, file.basename);
        if (nextContent !== oldContent) {
          await plugin.app.vault.modify(overviewFile, nextContent);
        }
      }
    }

    try { await rebuildWikiIndex(); } catch {}
    await openNoteFile(file);
    return file;
  }

  function listDepartmentFolders() {
    const files = plugin.app.vault.getMarkdownFiles?.() || [];
    const depts = new Set();
    for (const f of files) {
      if (core.isExcludedPath(f.path)) continue;
      const top = f.path.split('/')[0];
      if (top && top !== '工作日志' && !top.endsWith('.md')) depts.add(top);
    }
    for (const d of plugin.settings?.dashboards || []) {
      for (const c of d.cards || []) {
        const f = c.deptProjects?.departmentFolder || c.deptRecent?.departmentFolder;
        if (f) depts.add(f);
      }
    }
    return [...depts];
  }

  class DepartmentModal extends re.Modal {
    onOpen() {
      this.modalEl?.classList?.add('sd-modal');
      this.titleEl.setText('新建部门与仪表盘');
      let deptName = '';
      new re.Setting(this.contentEl)
        .setName('部门名称')
        .setDesc('将创建同名根目录并预置「部门项目 + 部门最近更新」双卡片仪表盘。')
        .addText((inp) => {
          inp.setPlaceholder('例如：社群部门').onChange(v => { deptName = v; });
          setTimeout(() => inp.inputEl?.focus?.(), 0);
        });
      new re.Setting(this.contentEl).addButton((btn) => btn
        .setButtonText('创建部门仪表盘')
        .setCta()
        .onClick(async () => {
          try {
            btn.setDisabled(true);
            const res = await createDepartmentWithDashboard(deptName);
            this.close();
            new re.Notice(`已创建部门「${res.folder}」并切换到专属仪表盘。`);
          } catch (error) {
            btn.setDisabled(false);
            new re.Notice(error.message);
          }
        }));
    }
    onClose() { this.contentEl.empty(); }
  }

  class ProjectModal extends re.Modal {
    constructor(app, defaultDept = '') {
      super(app);
      this.defaultDept = defaultDept;
    }
    onOpen() {
      this.modalEl?.classList?.add('sd-modal');
      this.titleEl.setText('新建项目（含总览页）');
      const depts = listDepartmentFolders();
      const state = {
        department: this.defaultDept || depts[0] || '',
        project: '',
        projectKind: 'initiative',
        status: '进行中',
        summary: '',
        progress: '',
        nextStep: ''
      };
      new re.Setting(this.contentEl).setName('所属部门目录').addText(t => {
        t.setPlaceholder('例如：社群部门').setValue(state.department).onChange(v => { state.department = v; });
      });
      new re.Setting(this.contentEl).setName('项目名称').addText(t => {
        t.setPlaceholder('例如：会员成长体系').onChange(v => { state.project = v; });
        setTimeout(() => t.inputEl?.focus?.(), 0);
      });
      new re.Setting(this.contentEl).setName('项目类型 (project_kind)').addDropdown(dd => {
        dd.addOption('initiative', '活动/交付项目 (initiative)');
        dd.addOption('direction', '长期主题/思考 (direction)');
        dd.addOption('asset', '可复用模块/资产 (asset)');
        dd.setValue(state.projectKind).onChange(v => { state.projectKind = v; });
      });
      new re.Setting(this.contentEl).setName('初始状态').addDropdown(dd => {
        for (const s of PROJECT_STATUS_ORDER) dd.addOption(s, s);
        dd.setValue(state.status).onChange(v => { state.status = v; });
      });
      new re.Setting(this.contentEl).setName('项目一句话简介').addText(t => t.onChange(v => { state.summary = v; }));
      new re.Setting(this.contentEl).setName('当前进展').addText(t => t.onChange(v => { state.progress = v; }));
      new re.Setting(this.contentEl).setName('下一步计划').addText(t => t.onChange(v => { state.nextStep = v; }));
      new re.Setting(this.contentEl).addButton(btn => btn.setButtonText('创建项目').setCta().onClick(async () => {
        try {
          btn.setDisabled(true);
          await createProject(state);
          this.close();
          new re.Notice(`已创建项目「${state.project.trim()}」。`);
        } catch (error) {
          btn.setDisabled(false);
          new re.Notice(error.message);
        }
      }));
    }
    onClose() { this.contentEl.empty(); }
  }

  class KnowledgeNoteModal extends re.Modal {
    constructor(app, defaultDept = '', defaultProjectFolder = '') {
      super(app);
      this.defaultDept = defaultDept;
      this.defaultProjectFolder = defaultProjectFolder;
    }
    onOpen() {
      this.modalEl?.classList?.add('sd-modal');
      this.titleEl.setText('新建规范知识页');
      const mdFiles = (plugin.app.vault.getMarkdownFiles?.() || []).map(f => ({
        ...f,
        frontmatter: plugin.app.metadataCache?.getFileCache?.(f)?.frontmatter || f?.cache?.frontmatter
      }));
      const depts = listDepartmentFolders();
      const dept = this.defaultDept || depts[0] || '';
      const projects = dept ? core.collectDepartmentProjects(mdFiles, dept, 'name') : [];
      const state = {
        department: dept,
        projectFolder: this.defaultProjectFolder || projects[0]?.projectDir || '',
        project: projects.find(p => p.projectDir === this.defaultProjectFolder)?.project || projects[0]?.project || '',
        type: 'topic',
        title: '',
        summary: '',
        linkToOverview: true
      };
      new re.Setting(this.contentEl).setName('所属部门').addText(t => t.setValue(state.department).onChange(v => { state.department = v; }));
      new re.Setting(this.contentEl).setName('项目目录路径').addText(t => t.setPlaceholder('例如：社群部门/会员成长体系').setValue(state.projectFolder).onChange(v => {
        const clean = v.trim();
        state.projectFolder = clean;
        const matched = projects.find(p => p.projectDir === clean);
        state.project = matched ? matched.project : (clean.split('/').filter(Boolean).pop() || '');
      }));
      new re.Setting(this.contentEl).setName('知识分类 (type)').addDropdown(dd => {
        for (const kt of KNOWLEDGE_TYPES) dd.addOption(kt, kt);
        dd.setValue(state.type).onChange(v => { state.type = v; });
      });
      new re.Setting(this.contentEl).setName('笔记标题').addText(t => {
        t.setPlaceholder('例如：积分清零策略').onChange(v => { state.title = v; });
        setTimeout(() => t.inputEl?.focus?.(), 0);
      });
      new re.Setting(this.contentEl).setName('一句话摘要').addText(t => t.onChange(v => { state.summary = v; }));
      new re.Setting(this.contentEl).setName('自动在 _项目总览.md 追加双链').addToggle(tg => tg.setValue(true).onChange(v => { state.linkToOverview = v; }));
      new re.Setting(this.contentEl).addButton(btn => btn.setButtonText('创建知识页').setCta().onClick(async () => {
        try {
          btn.setDisabled(true);
          await createKnowledgeNote(state);
          this.close();
          new re.Notice(`已创建知识页「${state.title.trim()}」。`);
        } catch (error) {
          btn.setDisabled(false);
          new re.Notice(error.message);
        }
      }));
    }
    onClose() { this.contentEl.empty(); }
  }

  return {
    initWikiContract,
    upgradeWikiContract,
    rebuildWikiIndex,
    createDepartmentWithDashboard,
    createProject,
    createKnowledgeNote,
    openDepartmentModal: () => new DepartmentModal(plugin.app).open(),
    openProjectModal: (defaultDept = '') => new ProjectModal(plugin.app, defaultDept).open(),
    openKnowledgeNoteModal: (defaultDept = '', defaultProjectFolder = '') =>
      new KnowledgeNoteModal(plugin.app, defaultDept, defaultProjectFolder).open()
  };
}

;(() => {
  if (typeof bs !== 'undefined' && bs.prototype && !bs.prototype.__sdWikiScaffoldWired) {
    const prevOnload = bs.prototype.onload;
    bs.prototype.onload = async function (...args) {
      const scaffold = createWikiScaffoldService(this);
      this.wikiScaffold = scaffold;
      this.addCommand({
        id: 'init-wiki-contract',
        name: '初始化知识库契约（AGENTS / CONVENTIONS / index）',
        callback: async () => {
          const res = await scaffold.initWikiContract();
          new re.Notice(`知识库契约初始化完成：新建 ${res.created.length} 项，跳过已有 ${res.skipped.length} 项。`, 6000);
        }
      });
      this.addCommand({
        id: 'upgrade-wiki-contract',
        name: '同步/升级知识库契约（AGENTS / CONVENTIONS / index）',
        callback: async () => {
          const res = await scaffold.upgradeWikiContract();
          new re.Notice(`知识库契约已同步升级（${res.updated.length} 项），并保留原有审批日志。`, 6000);
        }
      });
      this.addCommand({
        id: 'rebuild-wiki-index',
        name: '重建知识库总目录 (_wiki/index.md)',
        callback: async () => {
          await scaffold.rebuildWikiIndex();
          new re.Notice('已重建 _wiki/index.md 全局总目录。', 4000);
        }
      });
      this.addCommand({
        id: 'new-department',
        name: '新建部门与仪表盘',
        callback: () => scaffold.openDepartmentModal()
      });
      this.addCommand({
        id: 'new-project',
        name: '新建项目（含总览页）',
        callback: () => scaffold.openProjectModal()
      });
      this.addCommand({
        id: 'new-knowledge-note',
        name: '新建规范知识页',
        callback: () => scaffold.openKnowledgeNoteModal()
      });
      if (typeof prevOnload === 'function') {
        return prevOnload.apply(this, args);
      }
    };
    bs.prototype.__sdWikiScaffoldWired = true;
  }
})();

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = { createWikiScaffoldService };
}
