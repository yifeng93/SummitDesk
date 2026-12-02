/* Department Recent Updates card: lists recent formal knowledge notes under a department folder. */
;(() => {
  function openVaultFile(ctx, file) {
    if (!file) return;
    const leaf = ctx?.app?.workspace?.getLeaf?.(false) || ctx?.app?.workspace?.getLeaf?.(true);
    leaf?.openFile?.(file);
  }

  const cardStateMap = new WeakMap();

  function getState(card) {
    let st = cardStateMap.get(card);
    if (!st) {
      const cfg = card?.deptRecent || {};
      st = {
        includeInactive: Boolean(cfg.includeInactive),
        includeOverviews: Boolean(cfg.includeOverviews)
      };
      cardStateMap.set(card, st);
    }
    return st;
  }

  const cardDef = {
    kind: 'dept-recent',
    templates: [{
      id: 'dept-recent',
      name: '部门最近更新',
      icon: 'history',
      build: () => ({
        kind: 'dept-recent',
        title: '部门最近更新',
        w: 12,
        h: 6,
        deptRecent: {
          departmentFolder: '',
          count: 12,
          includeOverviews: false,
          includeInactive: false
        }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.deptRecent) dst.deptRecent = { ...src.deptRecent };
    },
    render(ctx, card, containerEl) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-dept-recent' });
      const cfg = card?.deptRecent || {};
      const deptFolder = String(cfg.departmentFolder || '').trim();
      if (!deptFolder) {
        const box = root.createDiv({ cls: 'sd-empty-state' });
        box.createDiv({ cls: 'sd-empty-title', text: '尚未绑定部门目录' });
        box.createDiv({ cls: 'sd-empty-desc', text: '请在卡片设置中填写部门文件夹路径。' });
        return;
      }

      const core = createWikiContractCore();
      const st = getState(card);
      const mdFiles = (ctx?.app?.vault?.getMarkdownFiles?.() || []).map(f => ({
        ...f,
        fileRef: f,
        frontmatter: ctx?.app?.metadataCache?.getFileCache?.(f)?.frontmatter || f?.cache?.frontmatter
      }));

      const toolbar = root.createDiv({ cls: 'sd-card-toolbar sd-recent-toolbar' });
      const inactiveToggle = toolbar.createEl('button', {
        cls: `sd-pill sd-recent-inactive-toggle${st.includeInactive ? ' is-active' : ''}`,
        text: '显示已替代/已失效',
        attr: { type: 'button' }
      });
      inactiveToggle.addEventListener('click', () => {
        st.includeInactive = !st.includeInactive;
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      const addNoteBtn = toolbar.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '+ 新建知识页',
        attr: { type: 'button' }
      });
      addNoteBtn.addEventListener('click', () => {
        ctx?.plugin?.wikiScaffold?.openKnowledgeNoteModal?.(deptFolder);
      });

      const items = core.collectDepartmentRecentNotes(mdFiles, deptFolder, {
        includeOverviews: Boolean(cfg.includeOverviews ?? st.includeOverviews),
        includeInactive: st.includeInactive,
        limit: Number(cfg.count || 12)
      });

      if (!items.length) {
        root.createDiv({ cls: 'sd-empty-inline', text: `「${deptFolder}」暂无最近更新的知识页。` });
        return;
      }

      const list = root.createDiv({ cls: 'sd-recent-list' });
      for (const note of items) {
        const inactive = note.validity !== 'current';
        const targetFile = note.file?.fileRef || note.file;
        const row = list.createDiv({
          cls: `sd-recent-row${inactive ? ' sd-note-inactive' : ''}`,
          attr: { role: 'button', tabindex: '0', title: note.basename }
        });
        const left = row.createDiv({ cls: 'sd-recent-main' });
        const titleBtn = left.createEl('button', {
          cls: 'sd-recent-title',
          text: note.basename,
          attr: { type: 'button', title: note.basename }
        });
        titleBtn.addEventListener('click', () => openVaultFile(ctx, targetFile));
        row.addEventListener('click', (e) => {
          if (e.target?.closest?.('button')) return;
          openVaultFile(ctx, targetFile);
        });
        row.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            openVaultFile(ctx, targetFile);
          }
        });

        const badges = row.createDiv({ cls: 'sd-recent-badges' });
        if (note.project) badges.createSpan({ cls: 'sd-project-pill', text: note.project, attr: { title: note.project } });
        badges.createSpan({ cls: 'sd-type-badge', text: note.type });
        if (inactive) {
          badges.createSpan({
            cls: 'sd-validity-badge',
            text: note.validity === 'superseded' ? '已替代' : '已失效'
          });
        }
        if (note.updated) badges.createSpan({ cls: 'sd-recent-updated', text: note.updated });
      }
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.deptRecent) card.deptRecent = { departmentFolder: '', count: 12, includeOverviews: false, includeInactive: false };
      new re.Setting(containerEl)
        .setName('绑定部门目录')
        .setDesc('填写仓库中的部门文件夹路径（如：社群部门）。')
        .addText((t) => t
          .setPlaceholder('例如：社群部门')
          .setValue(card.deptRecent.departmentFolder || '')
          .onChange((v) => {
            card.deptRecent.departmentFolder = v.trim();
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('展示数量')
        .addText((t) => t
          .setValue(String(card.deptRecent.count ?? 12))
          .onChange((v) => {
            const num = Math.max(1, Math.min(200, Number(v) || 12));
            card.deptRecent.count = num;
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('包含项目总览页')
        .addToggle((tg) => tg
          .setValue(Boolean(card.deptRecent.includeOverviews))
          .onChange((v) => {
            card.deptRecent.includeOverviews = v;
            editorModal.opts.save();
          }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '部门最近更新',
      templateLabel: '部门最近更新',
      description: '展示部门目录下最新正式知识页（默认排除收件箱、草稿及失效页）'
    });
  }
})();
