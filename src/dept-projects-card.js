/* Department Projects Dashboard card: scans type:project_overview notes in a bound department directory. */
;(() => {
  function openVaultFile(ctx, file) {
    if (!file) return;
    const leaf = ctx?.app?.workspace?.getLeaf?.(false) || ctx?.app?.workspace?.getLeaf?.(true);
    leaf?.openFile?.(file);
  }

  function statusClass(status) {
    switch (status) {
      case '进行中': return 'sd-status-active';
      case '筹备中': return 'sd-status-planning';
      case '暂停': return 'sd-status-paused';
      case '已归档': return 'sd-status-archived';
      default: return 'sd-status-active';
    }
  }

  function kindLabel(kind) {
    if (typeof PROJECT_KIND_LABELS !== 'undefined' && PROJECT_KIND_LABELS[kind]) {
      return PROJECT_KIND_LABELS[kind];
    }
    if (kind === 'direction') return '长期主题';
    if (kind === 'asset') return '可复用模块';
    return '活动/项目';
  }

  class QuickUpdateProjectModal extends re.Modal {
    constructor(app, projectItem, core, onSaved) {
      super(app);
      this.projectItem = projectItem;
      this.core = core;
      this.onSaved = onSaved;
    }

    onOpen() {
      this.modalEl?.classList?.add('sd-modal');
      this.titleEl.setText(`快速更新：${this.projectItem.project}`);
      const draft = {
        summary: this.projectItem.summary || '',
        progress: this.projectItem.progress || '',
        nextStep: this.projectItem.nextStep || '',
        projectKind: this.core.normalizeProjectKind ? this.core.normalizeProjectKind(this.projectItem.projectKind) : (this.projectItem.projectKind || 'initiative'),
        status: this.projectItem.status || '进行中',
        pinned: Boolean(this.projectItem.pinned)
      };

      new re.Setting(this.contentEl).setName('一句话简介 (summary)').addText((t) => {
        t.setValue(draft.summary).onChange((v) => { draft.summary = v; });
      });
      new re.Setting(this.contentEl).setName('当前进展 (progress)').addText((t) => {
        t.setValue(draft.progress).onChange((v) => { draft.progress = v; });
      });
      new re.Setting(this.contentEl).setName('下一步计划 (next_step)').addText((t) => {
        t.setValue(draft.nextStep).onChange((v) => { draft.nextStep = v; });
      });
      new re.Setting(this.contentEl).setName('项目类型 (project_kind)').addDropdown((dd) => {
        dd.addOption('direction', '长期主题 (direction)');
        dd.addOption('initiative', '活动/项目 (initiative)');
        dd.addOption('asset', '可复用模块 (asset)');
        dd.setValue(draft.projectKind).onChange((v) => { draft.projectKind = v; });
      });
      new re.Setting(this.contentEl).setName('项目状态 (status)').addDropdown((dd) => {
        for (const s of PROJECT_STATUS_ORDER) dd.addOption(s, s);
        dd.setValue(draft.status).onChange((v) => { draft.status = v; });
      });
      new re.Setting(this.contentEl).setName('置顶项目 (pinned)').addToggle((tg) => {
        tg.setValue(draft.pinned).onChange((v) => { draft.pinned = v; });
      });
      new re.Setting(this.contentEl).addButton((btn) => btn
        .setButtonText('保存更新')
        .setCta()
        .onClick(async () => {
          try {
            await this.app.fileManager.processFrontMatter(this.projectItem.file, (fm) => {
              fm.project_kind = draft.projectKind;
              fm.status = draft.status;
              fm.pinned = draft.pinned;
              fm.summary = draft.summary;
              fm.progress = draft.progress;
              fm.next_step = draft.nextStep;
              fm.updated = this.core.formatLocalDate();
            });
            this.close();
            await this.onSaved?.();
          } catch (error) {
            new re.Notice(`保存项目更新失败：${error.message}`);
          }
        }));
    }

    onClose() { this.contentEl.empty(); }
  }

  const cardStateMap = new WeakMap();

  function getState(card) {
    let st = cardStateMap.get(card);
    if (!st) {
      const cfg = card?.deptProjects || {};
      st = {
        statusFilter: 'all',
        kindFilter: 'all',
        showArchived: Boolean(cfg.showArchived),
        viewMode: cfg.viewMode === 'list' ? 'list' : 'cards',
        sortBy: cfg.sortBy || 'default',
        expandedProjects: new Set()
      };
      cardStateMap.set(card, st);
    }
    return st;
  }

  const cardDef = {
    kind: 'dept-projects',
    templates: [{
      id: 'dept-projects',
      name: '部门项目',
      icon: 'folder-kanban',
      build: () => ({
        kind: 'dept-projects',
        title: '部门项目',
        w: 12,
        h: 6,
        deptProjects: {
          departmentFolder: '',
          viewMode: 'cards',
          sortBy: 'default',
          showArchived: false
        }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.deptProjects) dst.deptProjects = { ...src.deptProjects };
    },
    render(ctx, card, containerEl) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-dept-projects' });
      const deptFolder = String(card?.deptProjects?.departmentFolder || '').trim();
      if (!deptFolder) {
        const box = root.createDiv({ cls: 'sd-empty-state' });
        box.createDiv({ cls: 'sd-empty-title', text: '尚未绑定部门目录' });
        box.createDiv({ cls: 'sd-empty-desc', text: '请在卡片设置中选择部门目录，或使用命令「新建部门与仪表盘」。' });
        return;
      }

      const core = createWikiContractCore();
      const st = getState(card);
      const rawFiles = ctx?.app?.vault?.getFiles?.() || ctx?.app?.vault?.getMarkdownFiles?.() || [];
      const mdFiles = rawFiles.map(f => {
        const cache = ctx?.app?.metadataCache?.getFileCache?.(f) || f?.cache;
        return {
          ...f,
          fileRef: f,
          frontmatter: cache?.frontmatter,
          links: cache?.links || f?.links || []
        };
      });
      const allProjects = core.collectDepartmentProjects(mdFiles, deptFolder, st.sortBy);
      const archivedCount = allProjects.filter(p => p.status === '已归档').length;

      // Header controls
      const toolbar = root.createDiv({ cls: 'sd-card-toolbar sd-dept-toolbar' });
      const filters = toolbar.createDiv({ cls: 'sd-seg-group sd-status-filter' });
      for (const opt of [
        { id: 'all', label: '全部' },
        { id: '进行中', label: '进行中' },
        { id: '筹备中', label: '筹备中' },
        { id: '暂停', label: '暂停' }
      ]) {
        const btn = filters.createEl('button', {
          cls: `sd-pill${st.statusFilter === opt.id ? ' is-active' : ''}`,
          text: opt.label,
          attr: { type: 'button' }
        });
        btn.addEventListener('click', () => {
          st.statusFilter = opt.id;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        });
      }

      const archToggle = filters.createEl('button', {
        cls: `sd-pill${st.showArchived ? ' is-active' : ''}`,
        text: `已归档 (${archivedCount})`,
        attr: { type: 'button' }
      });
      archToggle.addEventListener('click', () => {
        st.showArchived = !st.showArchived;
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      const actions = toolbar.createDiv({ cls: 'sd-dept-actions' });
      const viewBtn = actions.createEl('button', {
        cls: 'sd-btn-ghost',
        text: st.viewMode === 'cards' ? '列表' : '卡片',
        attr: { type: 'button' }
      });
      viewBtn.addEventListener('click', () => {
        st.viewMode = st.viewMode === 'cards' ? 'list' : 'cards';
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      const sortSel = actions.createEl('select', { cls: 'sd-select' });
      for (const [val, label] of [['default', '默认排序'], ['updated', '最近更新'], ['name', '按名称']]) {
        const o = sortSel.createEl('option', { text: label });
        o.value = val;
      }
      sortSel.value = st.sortBy;
      sortSel.addEventListener('change', () => {
        st.sortBy = sortSel.value;
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      const newProjBtn = actions.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '+ 新建项目',
        attr: { type: 'button' }
      });
      newProjBtn.addEventListener('click', () => ctx?.plugin?.wikiScaffold?.openProjectModal?.(deptFolder));

      const kindBar = root.createDiv({ cls: 'sd-seg-group sd-kind-filter' });
      for (const opt of [
        { id: 'all', label: '全部类型' },
        { id: 'direction', label: '长期主题' },
        { id: 'initiative', label: '活动/项目' },
        { id: 'asset', label: '可复用模块' }
      ]) {
        const kBtn = kindBar.createEl('button', {
          cls: `sd-pill${st.kindFilter === opt.id ? ' is-active' : ''}`,
          text: opt.label,
          attr: { type: 'button' }
        });
        kBtn.addEventListener('click', () => {
          st.kindFilter = opt.id;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        });
      }

      const visible = allProjects.filter((p) => {
        if (st.kindFilter !== 'all' && p.projectKind !== st.kindFilter) return false;
        if (st.statusFilter !== 'all') return p.status === st.statusFilter;
        if (!st.showArchived && p.status === '已归档') return false;
        return true;
      });

      if (!visible.length) {
        root.createDiv({ cls: 'sd-empty-inline', text: `「${deptFolder}」下暂无符合条件的项目（需含 type: project_overview）。` });
        return;
      }

      const listContainer = root.createDiv({
        cls: st.viewMode === 'cards' ? 'sd-projects-grid' : 'sd-projects-list'
      });

      for (const proj of visible) {
        const rawFile = proj.file?.fileRef || proj.file;
        const item = listContainer.createDiv({ cls: 'sd-project-card' });
        const head = item.createDiv({ cls: 'sd-project-head' });

        const titleText = `${proj.pinned ? '📌 ' : ''}${proj.project}`;
        const titleBtn = head.createEl('button', {
          cls: 'sd-project-title',
          text: titleText,
          attr: { type: 'button', title: proj.project }
        });
        titleBtn.addEventListener('click', () => openVaultFile(ctx, rawFile));

        const headRight = head.createDiv({ cls: 'sd-project-head-right' });
        const projKind = proj.projectKind || 'initiative';
        headRight.createSpan({ cls: `sd-kind-badge sd-kind-${projKind}`, text: kindLabel(projKind) });
        headRight.createSpan({ cls: `sd-status-badge ${statusClass(proj.status)}`, text: proj.status });

        const editBtn = headRight.createEl('button', {
          cls: 'sd-icon-btn sd-project-quick-edit',
          text: '✎',
          attr: { type: 'button', title: '快速更新项目' }
        });
        editBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          new QuickUpdateProjectModal(ctx.app, { ...proj, file: rawFile }, core, async () => {
            try { await ctx?.plugin?.wikiScaffold?.rebuildWikiIndex?.(); } catch {}
            containerEl.empty();
            cardDef.render(ctx, card, containerEl);
          }).open();
        });

        if (proj.summary) item.createDiv({ cls: 'sd-project-summary', text: proj.summary, attr: { title: proj.summary } });
        if (proj.progress) item.createDiv({ cls: 'sd-project-field', text: `进展：${proj.progress}`, attr: { title: `进展：${proj.progress}` } });
        if (proj.nextStep) item.createDiv({ cls: 'sd-project-field', text: `下一步：${proj.nextStep}`, attr: { title: `下一步：${proj.nextStep}` } });

        const foot = item.createDiv({ cls: 'sd-project-foot' });
        const footLeft = foot.createDiv({ cls: 'sd-project-foot-left' });
        const subBadge = footLeft.createEl('button', {
          cls: 'sd-subnotes-badge',
          text: `${proj.subNoteCount} 篇知识页${proj.attachmentCount ? ` · ${proj.attachmentCount} 个附件` : ''}`,
          attr: { type: 'button' }
        });
        if (proj.unlinkedAttachments && proj.unlinkedAttachments.length > 0) {
          const syncBtn = footLeft.createEl('button', {
            cls: 'sd-btn-ghost sd-sync-attachments-btn',
            text: `同步 ${proj.unlinkedAttachments.length} 个未关联附件`,
            attr: { type: 'button' }
          });
          syncBtn.addEventListener('click', async (e) => {
            e.stopPropagation();
            try {
              const oldText = await ctx.app.vault.read(rawFile);
              const nextText = core.appendAttachmentsToOverview(oldText, proj.unlinkedAttachments);
              if (nextText !== oldText) {
                await ctx.app.vault.modify(rawFile, nextText);
              }
              if (rawFile.cache) {
                const existingLinks = Array.isArray(rawFile.cache.links) ? rawFile.cache.links : [];
                rawFile.cache.links = [...existingLinks, ...proj.unlinkedAttachments.map(a => ({ link: a.name }))];
              }
              try { await ctx?.plugin?.wikiScaffold?.rebuildWikiIndex?.(); } catch {}
              if (typeof re !== 'undefined' && re.Notice) new re.Notice(`已同步 ${proj.unlinkedAttachments.length} 个附件双链至 ${rawFile.basename}。`);
              containerEl.empty();
              cardDef.render(ctx, card, containerEl);
            } catch (error) {
              if (typeof re !== 'undefined' && re.Notice) new re.Notice(`同步附件失败：${error.message}`);
            }
          });
        }
        if (proj.updated) foot.createSpan({ cls: 'sd-project-updated', text: `更新 ${proj.updated}` });

        const drawer = item.createDiv({ cls: 'sd-subnotes-drawer' });
        drawer.hidden = !st.expandedProjects.has(proj.overviewPath);

        const renderDrawer = () => {
          drawer.empty();
          if (drawer.hidden) return;
          if (!proj.subNotes.length && !proj.attachments?.length) {
            drawer.createDiv({ cls: 'sd-empty-inline', text: '暂无子知识页与附件' });
          } else {
            for (const sub of proj.subNotes) {
              const targetFile = sub.file?.fileRef || sub.file;
              const subRow = drawer.createDiv({
                cls: 'sd-subnote-row',
                attr: { role: 'button', tabindex: '0', title: sub.basename }
              });
              const linkBtn = subRow.createEl('button', {
                cls: `sd-subnote-link${sub.validity !== 'current' ? ' sd-note-inactive' : ''}`,
                text: sub.basename,
                attr: { type: 'button', title: sub.basename }
              });
              linkBtn.addEventListener('click', () => openVaultFile(ctx, targetFile));
              subRow.addEventListener('click', (e) => {
                if (e.target?.closest?.('button')) return;
                openVaultFile(ctx, targetFile);
              });
              subRow.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openVaultFile(ctx, targetFile);
                }
              });
              subRow.createSpan({ cls: 'sd-type-badge', text: sub.type });
              if (sub.validity !== 'current') {
                subRow.createSpan({ cls: 'sd-validity-badge', text: sub.validity === 'superseded' ? '已替代' : '已失效' });
              }
            }
            for (const att of proj.attachments || []) {
              const targetAtt = att.file?.fileRef || att.file;
              const attRow = drawer.createDiv({
                cls: 'sd-subnote-row sd-attachment-row',
                attr: { role: 'button', tabindex: '0', title: att.name }
              });
              const linkBtn = attRow.createEl('button', {
                cls: 'sd-subnote-link',
                text: att.name,
                attr: { type: 'button', title: att.name }
              });
              linkBtn.addEventListener('click', () => openVaultFile(ctx, targetAtt));
              attRow.addEventListener('click', (e) => {
                if (e.target?.closest?.('button')) return;
                openVaultFile(ctx, targetAtt);
              });
              attRow.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  openVaultFile(ctx, targetAtt);
                }
              });
              attRow.createSpan({ cls: 'sd-type-badge', text: att.ext.toUpperCase() });
              if (proj.unlinkedAttachments?.some(u => u.path === att.path)) {
                attRow.createSpan({ cls: 'sd-validity-badge', text: '未挂链' });
              }
            }
          }
          const addNoteBtn = drawer.createEl('button', {
            cls: 'sd-btn-ghost sd-subnote-add',
            text: '+ 新建知识页',
            attr: { type: 'button' }
          });
          addNoteBtn.addEventListener('click', () => {
            ctx?.plugin?.wikiScaffold?.openKnowledgeNoteModal?.(deptFolder, proj.projectDir);
          });
        };

        renderDrawer();
        subBadge.addEventListener('click', () => {
          if (st.expandedProjects.has(proj.overviewPath)) st.expandedProjects.delete(proj.overviewPath);
          else st.expandedProjects.add(proj.overviewPath);
          drawer.hidden = !st.expandedProjects.has(proj.overviewPath);
          renderDrawer();
        });
      }
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.deptProjects) card.deptProjects = { departmentFolder: '', viewMode: 'cards', sortBy: 'default', showArchived: false };
      new re.Setting(containerEl)
        .setName('绑定部门目录')
        .setDesc('填写仓库中的部门文件夹路径（如：社群部门）。')
        .addText((t) => t
          .setPlaceholder('例如：社群部门')
          .setValue(card.deptProjects.departmentFolder || '')
          .onChange((v) => {
            card.deptProjects.departmentFolder = v.trim();
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('默认展示模式')
        .addDropdown((dd) => dd
          .addOption('cards', '卡片网格')
          .addOption('list', '紧凑列表')
          .setValue(card.deptProjects.viewMode || 'cards')
          .onChange((v) => {
            card.deptProjects.viewMode = v;
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('默认排序')
        .addDropdown((dd) => dd
          .addOption('default', '默认（置顶与状态）')
          .addOption('updated', '最近更新')
          .addOption('name', '按项目名')
          .setValue(card.deptProjects.sortBy || 'default')
          .onChange((v) => {
            card.deptProjects.sortBy = v;
            editorModal.opts.save();
          }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '部门项目',
      templateLabel: '部门项目',
      description: '扫描部门目录内 type: project_overview 项目总览页并支持快速更新'
    });
  }
})();
