/* Feishu Calendar card (Today / Next 7 Days, RSVP badges, direct meeting link, and shared feishuServices wiring). */
function openSummitExternalLink(url) {
  if (!url) return;
  if (typeof globalThis.openExternalUrl === 'function') {
    globalThis.openExternalUrl(url);
    return;
  }
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener');
  }
}

function openSummitFeishuSettings(ctx) {
  const app = ctx?.app;
  if (!app) return;
  try { app.saveLocalStorage?.('hearth-settings-tab', 'feishu'); } catch {}
  app.setting?.open?.();
  const id = ctx?.plugin?.manifest?.id || 'summit-desk';
  app.setting?.openTabById?.(id);
}

function ensureSummitFeishuServices(plugin) {
  if (!plugin) return null;
  if (plugin.feishuServices) return plugin.feishuServices;
  const store = createFeishuCredentialStore();
  const auth = createFeishuAuthClient({
    store,
    requestUrl: typeof re !== 'undefined' ? re.requestUrl : undefined
  });
  const api = createFeishuApiClient({
    authClient: auth,
    store,
    requestUrl: typeof re !== 'undefined' ? re.requestUrl : undefined
  });
  plugin.feishuServices = {
    store,
    auth,
    api,
    openExternalLink: openSummitExternalLink,
    openFeishuSettings: openSummitFeishuSettings,
    refreshState: { lastFeishuSyncAt: 0, lastCalendarSyncAt: 0, lastTasksSyncAt: 0 }
  };
  if (typeof plugin.register === 'function') {
    plugin.register(() => auth.cancelPendingFlow());
  }
  return plugin.feishuServices;
}

;(() => {
  if (typeof bs !== 'undefined' && bs.prototype && !bs.prototype.__sdFeishuWired) {
    const prevOnload = bs.prototype.onload;
    bs.prototype.onload = async function (...args) {
      ensureSummitFeishuServices(this);
      if (typeof prevOnload === 'function') {
        return prevOnload.apply(this, args);
      }
    };
    bs.prototype.__sdFeishuWired = true;
  }

  const openExternalLink = openSummitExternalLink;
  const openFeishuSettings = openSummitFeishuSettings;

  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatDayKey(dt) {
    return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
  }

  function parseEventBounds(ev) {
    const startRaw = ev?.start_time || {};
    const endRaw = ev?.end_time || {};
    if (startRaw.date) {
      return {
        isAllDay: true,
        dayKey: String(startRaw.date),
        startMs: new Date(`${startRaw.date}T00:00:00`).getTime(),
        endMs: new Date(`${endRaw.date || startRaw.date}T23:59:59`).getTime()
      };
    }
    const startSec = Number(startRaw.timestamp || 0);
    const endSec = Number(endRaw.timestamp || startSec);
    const startMs = startSec * 1000;
    const endMs = endSec * 1000;
    return {
      isAllDay: false,
      dayKey: formatDayKey(new Date(startMs)),
      startMs,
      endMs
    };
  }

  function formatTimeRange(bounds) {
    if (bounds.isAllDay) return '全天';
    const s = new Date(bounds.startMs);
    const e = new Date(bounds.endMs);
    return `${pad2(s.getHours())}:${pad2(s.getMinutes())}-${pad2(e.getHours())}:${pad2(e.getMinutes())}`;
  }

  const stateByCard = new WeakMap();

  function getCardState(card) {
    let st = stateByCard.get(card);
    if (!st) {
      st = {
        view: card?.feishuCalendar?.view === 'week' ? 'week' : 'today',
        dayOffset: 0,
        lastSyncAt: 0,
        forceNextFetch: false,
        eventsByKey: new Map()
      };
      stateByCard.set(card, st);
    }
    return st;
  }

  function renderAuthPrompt(container, ctx, message, showReauth = false) {
    const box = container.createDiv({ cls: 'sd-empty-state sd-cal-empty' });
    box.createDiv({ cls: 'sd-empty-title', text: message || '未连接飞书日历' });
    box.createDiv({ cls: 'sd-empty-desc', text: '授权后将在本工作台直连展示主日历安排（不写入 Vault 笔记）。' });
    const actions = box.createDiv({ cls: 'sd-empty-actions' });
    const btn = actions.createEl('button', {
      cls: 'sd-btn sd-btn-primary',
      text: showReauth ? '重新授权飞书' : '打开飞书设置',
      attr: { type: 'button' }
    });
    btn.addEventListener('click', () => openFeishuSettings(ctx));
  }

  const cardDef = {
    kind: 'feishu-calendar',
    templates: [{
      id: 'feishu-calendar',
      name: '飞书日历',
      icon: 'calendar',
      build: () => ({
        kind: 'feishu-calendar',
        title: '飞书日历',
        w: 3,
        h: 5,
        feishuCalendar: { view: 'today' }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.feishuCalendar) dst.feishuCalendar = { ...src.feishuCalendar };
    },
    async render(ctx, card, containerEl) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-feishu-calendar' });
      const services = ctx?.plugin?.feishuServices || ensureSummitFeishuServices(ctx?.plugin);
      if (!services || !services.store.isAuthorized()) {
        renderAuthPrompt(root, ctx, '未连接飞书账号');
        return;
      }

      const st = getCardState(card);
      const header = root.createDiv({ cls: 'sd-card-toolbar sd-cal-toolbar' });
      const seg = header.createDiv({ cls: 'sd-seg-group' });
      const todayTab = seg.createEl('button', {
        cls: `sd-seg-btn${st.view === 'today' ? ' is-active' : ''}`,
        text: '今日',
        attr: { type: 'button' }
      });
      const weekTab = seg.createEl('button', {
        cls: `sd-seg-btn${st.view === 'week' ? ' is-active' : ''}`,
        text: '未来 7 天',
        attr: { type: 'button' }
      });

      const now = new Date();
      const baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (st.view === 'today' ? st.dayOffset : 0), 0, 0, 0, 0);
      const startSec = Math.floor(baseDate.getTime() / 1000);
      const spanDays = st.view === 'today' ? 1 : 7;
      const endDate = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate() + spanDays - 1, 23, 59, 59, 999);
      const endSec = Math.floor(endDate.getTime() / 1000);

      const syncBox = header.createDiv({ cls: 'sd-cal-sync' });
      const syncLabel = syncBox.createSpan({ cls: 'sd-sync-time' });
      const refreshBtn = syncBox.createEl('button', { cls: 'sd-icon-btn', text: '↻', attr: { type: 'button', title: '立即刷新飞书日历' } });

      if (st.view === 'today') {
        const stepper = root.createDiv({ cls: 'sd-cal-stepper' });
        const prevBtn = stepper.createEl('button', { cls: 'sd-icon-btn', text: '‹', attr: { type: 'button', title: '前一天' } });
        const dateBtnText = st.dayOffset === 0
          ? `${pad2(baseDate.getMonth() + 1)}-${pad2(baseDate.getDate())} 今天`
          : formatDayKey(baseDate);
        const dateBtn = stepper.createEl('button', {
          cls: `sd-cal-date-btn${st.dayOffset === 0 ? ' is-today' : ''}`,
          text: dateBtnText,
          attr: { type: 'button', title: '点击回到今天' }
        });
        const nextBtn = stepper.createEl('button', { cls: 'sd-icon-btn', text: '›', attr: { type: 'button', title: '后一天' } });
        prevBtn.addEventListener('click', () => { st.dayOffset--; containerEl.empty(); cardDef.render(ctx, card, containerEl); });
        dateBtn.addEventListener('click', () => {
          if (st.dayOffset === 0) return;
          st.dayOffset = 0;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        });
        nextBtn.addEventListener('click', () => { st.dayOffset++; containerEl.empty(); cardDef.render(ctx, card, containerEl); });
      }

      todayTab.addEventListener('click', () => {
        st.view = 'today';
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });
      weekTab.addEventListener('click', () => {
        st.view = 'week';
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });
      refreshBtn.addEventListener('click', () => {
        st.forceNextFetch = true;
        if (services.refreshState) services.refreshState.lastFeishuSyncAt = Date.now();
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      const cacheKey = `${st.view}:${st.view === 'today' ? st.dayOffset : 0}`;
      const cached = st.eventsByKey.get(cacheKey);
      const useCache = !st.forceNextFetch && cached && (Date.now() - cached.syncedAt) < 60_000;
      st.forceNextFetch = false;

      const body = root.createDiv({ cls: 'sd-cal-body' });
      let loadingEl = null;
      if (!useCache) {
        loadingEl = body.createDiv({ cls: 'sd-skeleton-list', attr: { 'aria-label': '正在同步飞书日程' } });
        loadingEl.createDiv({ cls: 'sd-skeleton-row' });
        loadingEl.createDiv({ cls: 'sd-skeleton-row' });
        loadingEl.createDiv({ cls: 'sd-skeleton-row is-short' });
      }

      try {
        let events;
        if (useCache) {
          events = cached.events;
          st.lastSyncAt = cached.syncedAt;
        } else {
          events = await services.api.listCalendarInstances(startSec, endSec);
          st.lastSyncAt = Date.now();
          st.eventsByKey.set(cacheKey, { events, syncedAt: st.lastSyncAt });
          if (services.refreshState) {
            services.refreshState.lastCalendarSyncAt = st.lastSyncAt;
            services.refreshState.lastFeishuSyncAt = st.lastSyncAt;
          }
        }
        const dt = new Date(st.lastSyncAt);
        syncLabel.textContent = `${pad2(dt.getHours())}:${pad2(dt.getMinutes())}`;
        body.empty();

        const normalized = (Array.isArray(events) ? events : [])
          .map(ev => ({ ev, bounds: parseEventBounds(ev) }))
          .sort((a, b) => a.bounds.startMs - b.bounds.startMs);

        if (!normalized.length) {
          body.createDiv({
            cls: 'sd-empty-inline',
            text: st.view === 'today' ? `${formatDayKey(baseDate)} 暂无日程` : '未来 7 天暂无日程'
          });
          return;
        }

        const nowMs = Date.now();
        const renderRow = (parent, { ev, bounds }) => {
          const isDeclined = ev.self_attendee_status === 'decline';
          const isTentative = ev.self_attendee_status === 'tentative';
          const isNow = !bounds.isAllDay && nowMs >= bounds.startMs && nowMs <= bounds.endMs;
          const isSoon = !bounds.isAllDay && !isNow && bounds.startMs > nowMs && bounds.startMs - nowMs <= 30 * 60 * 1000;
          const targetUrl = ev?.vchat?.meeting_url || ev?.app_link || '';
          const rowCls = ['sd-cal-event'];
          if (isDeclined) rowCls.push('sd-cal-declined');
          else if (isTentative) rowCls.push('sd-cal-tentative');
          if (isNow) rowCls.push('sd-cal-now');
          else if (isSoon) rowCls.push('sd-cal-soon');
          if (targetUrl) rowCls.push('is-clickable');

          const summaryText = ev.summary || '（无主题日程）';
          const timeText = formatTimeRange(bounds);
          const rowAttr = targetUrl
            ? { role: 'button', tabindex: '0', title: `${summaryText}（${timeText}，点击打开会议/日程）` }
            : {};
          const row = parent.createDiv({ cls: rowCls.join(' '), attr: rowAttr });
          row.createDiv({ cls: 'sd-cal-bar' });
          row.createDiv({ cls: 'sd-cal-summary', text: summaryText, attr: { title: summaryText } });
          const timeWrap = row.createDiv({ cls: 'sd-cal-time-wrap' });
          timeWrap.createSpan({ cls: 'sd-cal-time', text: timeText });
          if (targetUrl) {
            timeWrap.createSpan({ cls: 'sd-cal-link-cue', text: '↗', attr: { 'aria-hidden': 'true' } });
          }

          if (targetUrl) {
            const handleOpen = () => openExternalLink(targetUrl);
            row.addEventListener('click', handleOpen);
            row.addEventListener('keydown', (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                handleOpen();
              }
            });
          }
        };

        if (st.view === 'today') {
          const list = body.createDiv({ cls: 'sd-cal-list' });
          for (const item of normalized) renderRow(list, item);
        } else {
          const groups = new Map();
          for (const item of normalized) {
            const key = item.bounds.dayKey || formatDayKey(baseDate);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(item);
          }
          for (const [dayKey, listItems] of groups.entries()) {
            const sec = body.createDiv({ cls: 'sd-cal-day-group' });
            sec.createDiv({ cls: 'sd-cal-day-header', text: dayKey });
            const list = sec.createDiv({ cls: 'sd-cal-list' });
            for (const item of listItems) renderRow(list, item);
          }
        }
      } catch (error) {
        loadingEl?.remove();
        body.empty();
        if (error?.code === 'FEISHU_REAUTH_REQUIRED') {
          renderAuthPrompt(body, ctx, '飞书授权已过期，请重新授权', true);
          return;
        }
        const errBox = body.createDiv({ cls: 'sd-error-inline' });
        errBox.createDiv({ text: `日历同步失败：${error.message}` });
      }
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.feishuCalendar) card.feishuCalendar = { view: 'today' };
      new re.Setting(containerEl)
        .setName('默认视图')
        .setDesc('选择卡片初始展示今日日程还是未来 7 天日程。')
        .addDropdown((dd) => dd
          .addOption('today', '今日日程')
          .addOption('week', '未来 7 天')
          .setValue(card.feishuCalendar.view || 'today')
          .onChange((val) => {
            card.feishuCalendar.view = val;
            editorModal.opts.save();
          }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '飞书日历',
      templateLabel: '飞书日历',
      description: '直连飞书主日历展示今日安排与未来 7 天日程（不写入笔记）'
    });
  }
})();
