/* Feishu Tasks workspace card (Dual Kanban: Urgency / Tasklist Sections + Agenda + safe write-back). */
;(() => {
  const FOCUS_OPTIONS = [
    { id: 'all', label: '全部' },
    { id: 'pending', label: '待办' },
    { id: 'today', label: '今天' },
    { id: 'overdue', label: '逾期' },
    { id: 'unscheduled', label: '未排期' }
  ];

  function pad2(n) { return String(n).padStart(2, '0'); }

  function openExternalLink(url) {
    if (typeof openSummitExternalLink === 'function') return openSummitExternalLink(url);
    if (!url) return;
    if (typeof globalThis.openExternalUrl === 'function') globalThis.openExternalUrl(url);
    else if (typeof window !== 'undefined' && typeof window.open === 'function') window.open(url, '_blank', 'noopener');
  }

  function openFeishuSettings(ctx) {
    if (typeof openSummitFeishuSettings === 'function') return openSummitFeishuSettings(ctx);
    const app = ctx?.app;
    if (!app) return;
    try { app.saveLocalStorage?.('hearth-settings-tab', 'feishu'); } catch {}
    app.setting?.open?.();
    const id = ctx?.plugin?.manifest?.id || 'summit-desk';
    app.setting?.openTabById?.(id);
  }

  function makeUuid() {
    try {
      const crypto = require('node:crypto');
      if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    } catch {}
    if (typeof globalThis.crypto?.randomUUID === 'function') return globalThis.crypto.randomUUID();
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = Math.random() * 16 | 0;
      return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
    });
  }

  function getFridayDateStr(now = new Date()) {
    const day = now.getDay();
    const diff = day <= 5 ? (5 - day) : (12 - day);
    const friday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + diff, 12, 0, 0, 0);
    return `${friday.getFullYear()}-${pad2(friday.getMonth() + 1)}-${pad2(friday.getDate())}`;
  }

  function showWriteError(error) {
    if (error?.code === 'UNCERTAIN_WRITE') {
      new re.Notice(error.message || '飞书响应超时，任务可能已变更或创建，请先到飞书核对后再点击刷新，避免重复操作。', 12000);
      return;
    }
    new re.Notice(`飞书任务操作失败：${error?.message || '未知错误'}`, 8000);
  }

  const cardStateMap = new WeakMap();

  function getCardState(card) {
    let st = cardStateMap.get(card);
    if (!st) {
      const cfg = card?.feishuTasks || {};
      const limitNum = Number(cfg.completedLimit);
      st = {
        viewMode: cfg.viewMode === 'kanban' ? 'kanban' : 'agenda',
        focus: cfg.focus || 'all',
        tasklistGuid: cfg.tasklistGuid || '',
        completedLimit: Number.isFinite(limitNum) && limitNum > 0 ? limitNum : 5,
        query: '',
        showQuickCreate: false,
        tasks: [],
        tasklists: [],
        sections: [],
        lastSyncAt: 0,
        loadedOnce: false
      };
      cardStateMap.set(card, st);
    }
    return st;
  }

  const cardDef = {
    kind: 'feishu-tasks',
    templates: [{
      id: 'feishu-tasks',
      name: '飞书任务',
      icon: 'check-square',
      build: () => ({
        kind: 'feishu-tasks',
        title: '飞书任务',
        w: 9,
        h: 9,
        feishuTasks: { viewMode: 'agenda', focus: 'all', tasklistGuid: '', completedLimit: 5 }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.feishuTasks) dst.feishuTasks = { ...src.feishuTasks };
    },
    async render(ctx, card, containerEl) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-feishu-tasks' });
      const services = ctx?.plugin?.feishuServices || (typeof ensureSummitFeishuServices === 'function' ? ensureSummitFeishuServices(ctx?.plugin) : null);
      if (!services || !services.store.isAuthorized()) {
        const box = root.createDiv({ cls: 'sd-empty-state' });
        box.createDiv({ cls: 'sd-empty-title', text: '未连接飞书任务' });
        box.createDiv({ cls: 'sd-empty-desc', text: '授权后可在此查看「我的任务」与任务清单看板，并支持轻量写回飞书。' });
        const btn = box.createEl('button', { cls: 'sd-btn sd-btn-primary', text: '打开飞书设置', attr: { type: 'button' } });
        btn.addEventListener('click', () => openFeishuSettings(ctx));
        return;
      }

      const tasksCore = createFeishuTasksCore();
      const st = getCardState(card);

      // Toolbar
      const toolbar = root.createDiv({ cls: 'sd-card-toolbar sd-tasks-toolbar' });
      const viewToggle = toolbar.createDiv({ cls: 'sd-seg-group' });
      const kanbanBtn = viewToggle.createEl('button', {
        cls: `sd-seg-btn${st.viewMode === 'kanban' ? ' is-active' : ''}`,
        text: '看板',
        attr: { type: 'button' }
      });
      const agendaBtn = viewToggle.createEl('button', {
        cls: `sd-seg-btn${st.viewMode === 'agenda' ? ' is-active' : ''}`,
        text: '日期清单',
        attr: { type: 'button' }
      });

      const listSelect = toolbar.createEl('select', { cls: 'sd-select sd-tasklist-select' });
      const defaultOpt = listSelect.createEl('option', { text: '我的任务（全部）' });
      defaultOpt.value = '';
      for (const tl of st.tasklists) {
        const opt = listSelect.createEl('option', { text: tl.name || tl.guid });
        opt.value = tl.guid;
      }
      listSelect.value = st.tasklistGuid;

      const searchInput = toolbar.createEl('input', {
        cls: 'sd-input sd-tasks-search',
        type: 'text',
        placeholder: '搜索飞书任务…',
        value: st.query
      });

      const addBtn = toolbar.createEl('button', {
        cls: 'sd-btn sd-btn-primary sd-quick-create-toggle',
        text: '+ 新建任务',
        attr: { type: 'button' }
      });

      const syncMeta = toolbar.createDiv({ cls: 'sd-tasks-sync' });
      const syncLabel = syncMeta.createSpan({ cls: 'sd-sync-time' });
      const refreshBtn = syncMeta.createEl('button', {
        cls: 'sd-icon-btn',
        text: '↻',
        attr: { type: 'button', title: '刷新飞书任务' }
      });

      // Quick focus segmented bar
      const focusBar = root.createDiv({ cls: 'sd-focus-bar sd-seg-group' });
      for (const pill of FOCUS_OPTIONS) {
        const pBtn = focusBar.createEl('button', {
          cls: `sd-pill${st.focus === pill.id ? ' is-active' : ''}`,
          text: pill.label,
          attr: { type: 'button' }
        });
        pBtn.addEventListener('click', () => {
          st.focus = pill.id;
          repaintBody();
          focusBar.querySelectorAll('.sd-pill').forEach((el, idx) => {
            el.classList.toggle('is-active', FOCUS_OPTIONS[idx].id === st.focus);
          });
        });
      }

      // Quick create bar
      const quickBar = root.createDiv({ cls: 'sd-quick-create-bar' });
      quickBar.hidden = !st.showQuickCreate;
      const qcTitle = quickBar.createEl('input', {
        cls: 'sd-input sd-quick-create-title',
        type: 'text',
        placeholder: '输入任务标题，回车或点击创建…'
      });
      const qcDate = quickBar.createEl('input', {
        cls: 'sd-input sd-quick-create-date',
        type: 'date'
      });
      const qcSubmit = quickBar.createEl('button', {
        cls: 'sd-btn sd-btn-primary sd-quick-create-submit',
        text: '创建',
        attr: { type: 'button' }
      });

      const body = root.createDiv({ cls: 'sd-tasks-body' });

      let activePopoverCleanup = null;
      function closeActivePopover() {
        if (typeof activePopoverCleanup === 'function') {
          activePopoverCleanup();
          activePopoverCleanup = null;
        }
      }

      function updateSyncLabel() {
        if (!st.lastSyncAt) { syncLabel.textContent = ''; return; }
        const dt = new Date(st.lastSyncAt);
        syncLabel.textContent = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
      }

      function renderTaskCard(parent, task) {
        const itemEl = parent.createDiv({
          cls: `sd-task-item sd-task-row-compact${task.done ? ' is-done' : ''}`,
          attr: { 'data-guid': task.guid, draggable: st.viewMode === 'kanban' && st.tasklistGuid ? 'true' : 'false' }
        });
        if (st.viewMode === 'kanban' && st.tasklistGuid) {
          itemEl.addEventListener('dragstart', (e) => {
            e.dataTransfer?.setData('text/plain', task.guid);
          });
        }

        const cb = itemEl.createEl('input', {
          cls: 'sd-task-check',
          type: 'checkbox',
          attr: { 'aria-label': `完成任务：${task.summary}` }
        });
        cb.checked = task.done;
        cb.addEventListener('change', async () => {
          const nextDone = cb.checked;
          cb.disabled = true;
          itemEl.classList.add('is-saving');
          try {
            const completedAt = nextDone ? String(Date.now()) : '0';
            await services.api.updateTask(task.guid, { completed_at: completedAt }, ['completed_at']);
            task.done = nextDone;
            task.completedAtMs = nextDone ? Number(completedAt) : 0;
            repaintBody();
          } catch (error) {
            cb.checked = !nextDone;
            showWriteError(error);
          } finally {
            cb.disabled = false;
            itemEl.classList.remove('is-saving');
          }
        });

        itemEl.createSpan({ cls: 'sd-task-title', text: task.summary, attr: { title: task.summary } });

        const rightSide = itemEl.createDiv({ cls: 'sd-task-right' });
        const overdue = tasksCore.isOverdue(task);
        const dueBtn = rightSide.createEl('button', {
          cls: `sd-due-badge sd-due-badge-compact${overdue ? ' is-overdue' : ''}${!task.dueDay ? ' is-empty' : ''}`,
          text: tasksCore.formatShortDue(task.dueDay),
          attr: { type: 'button', title: task.dueDay || '设置截止日期' }
        });

        dueBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          const existing = itemEl.querySelector('.sd-due-popover');
          if (existing) {
            closeActivePopover();
            return;
          }
          closeActivePopover();
          const popover = itemEl.createDiv({ cls: 'sd-due-popover' });
          const doc = itemEl.ownerDocument || (typeof document !== 'undefined' ? document : null);
          const onDocClick = (ev) => {
            if (!popover.contains(ev.target) && ev.target !== dueBtn) closeActivePopover();
          };
          const onDocKey = (ev) => {
            if (ev.key === 'Escape') closeActivePopover();
          };
          doc?.addEventListener?.('click', onDocClick);
          doc?.addEventListener?.('keydown', onDocKey);
          activePopoverCleanup = () => {
            doc?.removeEventListener?.('click', onDocClick);
            doc?.removeEventListener?.('keydown', onDocKey);
            popover.remove();
          };

          const now = new Date();
          const presets = [
            { label: '今天', day: tasksCore.toLocalDayStr(now) },
            { label: '明天', day: tasksCore.addDaysLocal(now, 1) },
            { label: '本周五', day: getFridayDateStr(now) },
            { label: '清除', day: null }
          ];
          const applyDue = async (dayStr) => {
            closeActivePopover();
            const duePayload = tasksCore.formatDuePayload(dayStr, true);
            try {
              await services.api.updateTask(task.guid, { due: duePayload }, ['due']);
              task.dueMs = duePayload ? Number(duePayload.timestamp) : null;
              task.dueDay = dayStr || '';
              task.isAllDay = true;
              repaintBody();
            } catch (error) {
              showWriteError(error);
            }
          };
          for (const preset of presets) {
            const p = popover.createEl('button', { cls: 'sd-btn-ghost', text: preset.label, attr: { type: 'button' } });
            p.addEventListener('click', () => applyDue(preset.day));
          }
          const customInput = popover.createEl('input', { cls: 'sd-input', type: 'date', value: task.dueDay || '' });
          customInput.addEventListener('change', () => {
            if (customInput.value) applyDue(customInput.value);
          });
        });

        if (task.url) {
          const extBtn = rightSide.createEl('button', {
            cls: 'sd-icon-btn sd-task-ext',
            text: '↗',
            attr: { type: 'button', title: '在飞书中打开' }
          });
          extBtn.addEventListener('click', () => openExternalLink(task.url));
        }
      }

      function formatBucketCount(col) {
        if (col.id === 'done' && col.totalCount > col.items.length) {
          return `${col.items.length}/${col.totalCount}`;
        }
        return String(col.items.length);
      }

      function repaintBody() {
        closeActivePopover();
        body.empty();
        const filtered = tasksCore.filterTasks(st.tasks, {
          focus: st.focus,
          query: st.query,
          tasklistGuid: st.tasklistGuid
        });
        const now = new Date();
        const opts = { completedLimit: st.completedLimit };

        if (st.viewMode === 'kanban') {
          const board = body.createDiv({ cls: 'sd-kanban-board' });
          const columns = st.tasklistGuid
            ? tasksCore.groupByTasklistSections(filtered, st.tasklistGuid, st.sections, opts)
            : tasksCore.groupByKanbanUrgency(filtered, now, opts);
          for (const col of columns) {
            const colEl = board.createDiv({ cls: `sd-kanban-col is-${col.id}`, attr: { 'data-col-id': col.id } });
            const colHead = colEl.createDiv({ cls: 'sd-kanban-col-head' });
            colHead.createSpan({ cls: 'sd-kanban-col-title', text: col.title });
            colHead.createSpan({
              cls: 'sd-badge-count',
              text: formatBucketCount(col),
              attr: col.id === 'done' && col.totalCount > col.items.length ? { title: `仅显示最近 ${col.items.length} 条已完成（共 ${col.totalCount} 条）` } : {}
            });
            const list = colEl.createDiv({ cls: 'sd-kanban-col-items' });
            if (st.tasklistGuid && col.id !== 'done') {
              colEl.addEventListener('dragover', (e) => { e.preventDefault(); colEl.classList.add('is-drag-over'); });
              colEl.addEventListener('dragleave', () => colEl.classList.remove('is-drag-over'));
              colEl.addEventListener('drop', async (e) => {
                e.preventDefault();
                colEl.classList.remove('is-drag-over');
                const guid = e.dataTransfer?.getData('text/plain');
                const targetTask = st.tasks.find(t => t.guid === guid);
                if (!targetTask || targetTask.done) return;
                const targetSection = col.id === '__no_section__' ? '' : col.id;
                try {
                  await services.api.moveTaskToSection(guid, st.tasklistGuid, targetSection);
                  targetTask.sectionByTasklist[st.tasklistGuid] = targetSection;
                  repaintBody();
                } catch (error) {
                  showWriteError(error);
                }
              });
            }
            for (const item of col.items) renderTaskCard(list, item);
          }
        } else {
          const agenda = body.createDiv({ cls: 'sd-agenda-list' });
          const groups = tasksCore.groupByAgenda(filtered, now, opts);
          let hasAny = false;
          for (const g of groups) {
            if (!g.items.length) continue;
            hasAny = true;
            const sec = agenda.createDiv({ cls: `sd-agenda-group is-${g.id}` });
            const gHead = sec.createDiv({ cls: 'sd-agenda-group-head' });
            gHead.createSpan({ text: g.id === 'done' && g.totalCount > g.items.length ? `${g.title}（最近 ${g.items.length}）` : g.title });
            gHead.createSpan({ cls: 'sd-badge-count', text: formatBucketCount(g) });
            const list = sec.createDiv({ cls: 'sd-agenda-items' });
            for (const item of g.items) renderTaskCard(list, item);
          }
          if (!hasAny) {
            agenda.createDiv({ cls: 'sd-empty-inline', text: '当前筛选下没有飞书任务' });
          }
        }
      }

      async function loadData(force = false) {
        if (!force && st.loadedOnce && st.tasks.length) {
          updateSyncLabel();
          repaintBody();
          return;
        }
        body.empty();
        const skel = body.createDiv({ cls: 'sd-skeleton-list', attr: { 'aria-label': '正在加载飞书任务' } });
        skel.createDiv({ cls: 'sd-skeleton-row' });
        skel.createDiv({ cls: 'sd-skeleton-row' });
        skel.createDiv({ cls: 'sd-skeleton-row' });
        skel.createDiv({ cls: 'sd-skeleton-row is-short' });
        try {
          const [tasklists, rawTasks] = await Promise.all([
            services.api.listTasklists(),
            st.tasklistGuid ? services.api.listTasklistTasks(st.tasklistGuid) : services.api.listMyTasks()
          ]);
          let sections = [];
          const secByTask = new Map();
          if (st.tasklistGuid) {
            sections = await services.api.listTasklistSections(st.tasklistGuid);
            if (typeof services.api.listSectionTasks === 'function' && Array.isArray(sections) && sections.length > 0) {
              const secResults = await Promise.all(
                sections.map(s => services.api.listSectionTasks(s.guid).then(items => ({ secGuid: s.guid, items })).catch(() => ({ secGuid: s.guid, items: [] })))
              );
              for (const { secGuid, items } of secResults) {
                for (const item of Array.isArray(items) ? items : []) {
                  if (item?.guid) secByTask.set(item.guid, secGuid);
                }
              }
            }
          }
          st.tasklists = Array.isArray(tasklists) ? tasklists : [];
          st.sections = Array.isArray(sections) ? sections : [];
          const enrichedTasks = (Array.isArray(rawTasks) ? rawTasks : []).map((raw) => {
            if (!st.tasklistGuid) return raw;
            const existing = Array.isArray(raw.tasklists) ? raw.tasklists : [];
            const hasCurrent = existing.some(tl => tl?.tasklist_guid === st.tasklistGuid);
            if (hasCurrent) return raw;
            const placement = { tasklist_guid: st.tasklistGuid };
            const secGuid = secByTask.get(raw.guid);
            if (secGuid) placement.section_guid = secGuid;
            return { ...raw, tasklists: [...existing, placement] };
          });
          st.tasks = enrichedTasks.map(tasksCore.normalizeTask);
          st.lastSyncAt = Date.now();
          st.loadedOnce = true;
          if (services.refreshState) {
            services.refreshState.lastTasksSyncAt = st.lastSyncAt;
            services.refreshState.lastFeishuSyncAt = st.lastSyncAt;
          }
          listSelect.replaceChildren();
          const allOpt = listSelect.createEl('option', { text: '我的任务（全部）' });
          allOpt.value = '';
          for (const tl of st.tasklists) {
            const opt = listSelect.createEl('option', { text: tl.name || tl.guid });
            opt.value = tl.guid;
          }
          listSelect.value = st.tasklistGuid;
          updateSyncLabel();
          repaintBody();
        } catch (error) {
          body.empty();
          if (error?.code === 'FEISHU_REAUTH_REQUIRED') {
            const box = body.createDiv({ cls: 'sd-empty-state' });
            box.createDiv({ cls: 'sd-empty-title', text: '飞书授权已过期，请重新授权' });
            const btn = box.createEl('button', { cls: 'sd-btn sd-btn-primary', text: '重新授权', attr: { type: 'button' } });
            btn.addEventListener('click', () => openFeishuSettings(ctx));
            return;
          }
          body.createDiv({ cls: 'sd-error-inline', text: `飞书任务加载失败：${error.message}` });
        }
      }

      kanbanBtn.addEventListener('click', () => {
        st.viewMode = 'kanban';
        kanbanBtn.classList.add('is-active');
        agendaBtn.classList.remove('is-active');
        repaintBody();
      });
      agendaBtn.addEventListener('click', () => {
        st.viewMode = 'agenda';
        agendaBtn.classList.add('is-active');
        kanbanBtn.classList.remove('is-active');
        repaintBody();
      });
      listSelect.addEventListener('change', () => {
        st.tasklistGuid = listSelect.value;
        loadData(true);
      });
      searchInput.addEventListener('input', () => {
        st.query = searchInput.value;
        repaintBody();
      });
      addBtn.addEventListener('click', () => {
        st.showQuickCreate = !st.showQuickCreate;
        quickBar.hidden = !st.showQuickCreate;
        if (st.showQuickCreate) qcTitle.focus?.();
      });
      refreshBtn.addEventListener('click', () => loadData(true));

      const submitCreate = async () => {
        const title = qcTitle.value.trim();
        if (!title) return;
        qcSubmit.disabled = true;
        try {
          const creds = services.store.load();
          const duePayload = qcDate.value ? tasksCore.formatDuePayload(qcDate.value, true) : null;
          const created = await services.api.createTask({
            summary: title,
            dueTimestampMs: duePayload ? Number(duePayload.timestamp) : undefined,
            isAllDay: true,
            tasklistGuid: st.tasklistGuid || undefined,
            assigneeOpenId: creds?.user?.openId || undefined,
            clientToken: makeUuid()
          });
          st.tasks.unshift(tasksCore.normalizeTask(created));
          qcTitle.value = '';
          qcDate.value = '';
          st.showQuickCreate = false;
          quickBar.hidden = true;
          repaintBody();
        } catch (error) {
          showWriteError(error);
        } finally {
          qcSubmit.disabled = false;
        }
      };
      qcSubmit.addEventListener('click', submitCreate);
      qcTitle.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitCreate();
        }
      });

      const isStale = !st.loadedOnce || (Date.now() - st.lastSyncAt) >= 60_000;
      await loadData(isStale);
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.feishuTasks) card.feishuTasks = { viewMode: 'agenda', focus: 'all', tasklistGuid: '', completedLimit: 5 };
      new re.Setting(containerEl)
        .setName('默认任务视图')
        .setDesc('选择打开卡片时默认展示紧凑日期清单或看板视图。')
        .addDropdown((dd) => dd
          .addOption('agenda', '日期清单（紧凑推荐）')
          .addOption('kanban', '看板')
          .setValue(card.feishuTasks.viewMode || 'agenda')
          .onChange((val) => {
            card.feishuTasks.viewMode = val;
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('已完成展示上限')
        .setDesc('仅保留最近 N 条已完成任务，节省首屏空间。')
        .addText((t) => t
          .setValue(String(card.feishuTasks.completedLimit ?? 5))
          .onChange((val) => {
            card.feishuTasks.completedLimit = Math.max(1, Math.min(50, Number(val) || 5));
            editorModal.opts.save();
          }));
      new re.Setting(containerEl)
        .setName('默认筛选范围')
        .addDropdown((dd) => dd
          .addOption('all', '全部')
          .addOption('pending', '待办')
          .addOption('today', '今天')
          .addOption('overdue', '逾期')
          .addOption('unscheduled', '未排期')
          .setValue(card.feishuTasks.focus || 'all')
          .onChange((val) => {
            card.feishuTasks.focus = val;
            editorModal.opts.save();
          }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '飞书任务',
      templateLabel: '飞书任务',
      description: '直连飞书任务 v2，支持双维看板、日期清单与轻量写回'
    });
  }
})();
