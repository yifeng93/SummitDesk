/* 2.2 workbench: local refresh without rebuilding the dashboard, 60s Feishu focus throttle,
 * and an optional title surface that never changes header measurements. */
function carrotWorkbenchCore() {
  const dataKinds = ['tasks', 'recent', 'bookmarks', 'favorites', 'stats', 'search', 'heatmap', 'dept-projects', 'dept-recent', 'wiki-approval'];
  const feishuKinds = ['feishu-calendar', 'feishu-tasks'];
  const FEISHU_FOCUS_THROTTLE_MS = 60_000;
  const titleMode = settings => ['auto', 'always', 'none'].includes(settings?.headerReadability) ? settings.headerReadability : 'none';
  const protectTitle = (settings, background) => titleMode(settings) === 'always' || titleMode(settings) === 'auto' && background?.layout !== 'banner' && background?.kind !== 'none' && Number(background?.opacity ?? 1) > 0 && (background?.kind === 'default' || !!background?.value);
  return { dataKinds, feishuKinds, FEISHU_FOCUS_THROTTLE_MS, titleMode, protectTitle };
}
;(() => {
  const O = require('obsidian'), core = carrotWorkbenchCore();
  if (typeof jl !== 'undefined' && Array.isArray(jl) && !jl.some(entry => entry.version === '2.2.0')) jl = [{ version: '2.2.0', date: '2026-11-12', markdown: `### 安心工作台
- 还原前先看摘要，恢复带任务的布局和卡片配置；应用前保留可恢复的本地备份。
- 便签保存期间保护输入，原文成功后可单独重试草稿清理，编辑器跟随原笔记改名。
- 返回主页局部刷新本地数据，更多菜单可主动刷新；专注和搜索继续保留。
- 标题可读性保护随背景自动启用，也可在外观设置中关闭。
- 修正循环任务日期、自定义项目字段、长期重复和午夜日历边界。` }, ...jl].sort((a, b) => nf(a.version, b.version) ? -1 : nf(b.version, a.version) ? 1 : 0);
  const applyTitle = view => {
    const title = view.contentEl?.querySelector('.hearth-title');
    if (title) title.classList.toggle('carrot-title-protected', core.protectTitle(view.plugin.settings, Io(view.plugin.settings)));
  };
  const applyCompactTopbar = view => {
    const root = view?.contentEl;
    if (!root || typeof root.querySelector !== 'function' || !root.classList) return;
    if (view.arrangeMode || root.classList.contains('hearth-mobile-only')) {
      root.classList.remove('sd-topbar-enabled');
      return;
    }
    const inner = root.querySelector('.hearth-inner');
    if (!inner || typeof root.ownerDocument?.createElement !== 'function') return;

    const existingTopbar = inner.querySelector('.sd-topbar');
    if (existingTopbar) existingTopbar.remove();

    const doc = root.ownerDocument;
    root.classList.add('sd-topbar-enabled');

    const topbar = doc.createElement('div');
    topbar.className = 'sd-topbar';
    const leftZone = doc.createElement('div');
    leftZone.className = 'sd-topbar-left';
    const centerZone = doc.createElement('div');
    centerZone.className = 'sd-topbar-center';
    const rightZone = doc.createElement('div');
    rightZone.className = 'sd-topbar-right';
    topbar.append(leftZone, centerZone, rightZone);

    // 1. Left: move dashboard switcher & label buttons with dashboard names
    const switcherZone = inner.querySelector('.hearth-dash-switcher-zone');
    const dashboards = Array.isArray(view.plugin?.settings?.dashboards) ? view.plugin.settings.dashboards : [];
    if (switcherZone) {
      const btns = switcherZone.querySelectorAll('.hearth-dash-btn');
      btns.forEach((btn, idx) => {
        const dashName = String(dashboards[idx]?.name || btn.getAttribute?.('aria-label') || btn.textContent || `${idx + 1}`).trim();
        const svg = btn.querySelector?.('svg');
        const nextNodes = [];
        if (svg) nextNodes.push(svg);
        const label = doc.createElement('span');
        label.className = 'sd-dash-btn-label';
        label.textContent = dashName;
        nextNodes.push(label);
        if (typeof btn.replaceChildren === 'function') btn.replaceChildren(...nextNodes);
        else {
          btn.textContent = '';
          nextNodes.forEach(n => btn.append(n));
        }
      });
      leftZone.append(switcherZone);
    }

    // 2. Center: move search wrapper & collapse empty header shell
    const header = inner.querySelector('.hearth-header');
    const searchWrap = header?.querySelector('.hearth-search-wrap') || inner.querySelector('.hearth-search-wrap');
    if (searchWrap) {
      const input = searchWrap.querySelector('.hearth-search-input');
      if (input && !String(view.plugin?.settings?.searchPlaceholder || '').trim()) {
        input.placeholder = '搜索仓库，输入 > 执行命令…';
      }
      centerZone.append(searchWrap);
    }
    if (header) {
      const hasTitle = Boolean(header.querySelector('.hearth-title'));
      const hasOtherChildren = header.children && header.children.length > 0;
      if (!hasTitle && !hasOtherChildren) {
        header.classList.add('sd-header-collapsed');
      }
    }

    // 3. Right: subtle wordmark + arrange button
    const brand = doc.createElement('span');
    brand.className = 'sd-brand-mark';
    brand.textContent = 'SummitDesk';
    rightZone.append(brand);

    const arrangeZone = inner.querySelector('.hearth-arrange-zone');
    if (arrangeZone) {
      const oldToolbar = arrangeZone.parentElement;
      rightZone.append(arrangeZone);
      if (oldToolbar?.classList?.contains('hearth-toolbar') && (!oldToolbar.children || oldToolbar.children.length === 0)) {
        oldToolbar.classList.add('sd-toolbar-collapsed');
      }
    }

    inner.prepend(topbar);
  };
  const previousRender = En.prototype.render;
  En.prototype.render = function (...args) {
    const result = previousRender.apply(this, args);
    applyTitle(this);
    applyCompactTopbar(this);
    return result;
  };
  bs.prototype.maybeRefreshOnFocus = function (leaf) {
    if (!(leaf?.view instanceof En)) return;
    this.seenActiveHomeLeaves?.add(leaf);
    // Obsidian updates recent-file history in the same leaf-change turn.
    // Read it after those subscribers, rather than repainting the old history.
    window.clearTimeout(this.__carrotFocusRefreshTimer);
    this.__carrotFocusRefreshTimer = window.setTimeout(() => {
      this.__carrotFocusRefreshTimer = null;
      if (this.app.workspace.activeLeaf && this.app.workspace.activeLeaf !== leaf) return;
      const now = Date.now();
      const lastFeishu = Number(this.feishuServices?.refreshState?.lastFeishuSyncAt ?? this.__sdLastFeishuFocusRefreshAt ?? 0);
      const shouldRefreshFeishu = lastFeishu === 0 || (now - lastFeishu) >= core.FEISHU_FOCUS_THROTTLE_MS;
      const baseKinds = shouldRefreshFeishu ? [...core.dataKinds, ...core.feishuKinds] : [...core.dataKinds];
      const hasDirtyApproval = typeof document !== 'undefined' && typeof document.querySelector === 'function'
        && Boolean(document.querySelector('.sd-wiki-approval[data-sd-dirty="true"]'));
      const kinds = hasDirtyApproval ? baseKinds.filter(k => k !== 'wiki-approval') : baseKinds;
      if (shouldRefreshFeishu) {
        this.__sdLastFeishuFocusRefreshAt = now;
        if (this.feishuServices?.refreshState) this.feishuServices.refreshState.lastFeishuSyncAt = now;
      }
      leaf.view.refreshCards(kinds);
    }, 0);
  };
  bs.prototype.runLiveRefresh = function () {
    if (this.settings.liveRefresh && !le(this.settings)) return this.refreshDataCards(core.dataKinds);
    return 0;
  };
  const previousOnload = bs.prototype.onload;
  bs.prototype.onload = async function (...args) {
    const result = await previousOnload.apply(this, args);
    const hasDirtyApproval = () => typeof document !== 'undefined' && typeof document.querySelector === 'function'
      && Boolean(document.querySelector('.sd-wiki-approval[data-sd-dirty="true"]'));
    const scheduleWikiRefresh = () => {
      window.clearTimeout(this.__sdWikiRefreshTimer);
      this.__sdWikiRefreshTimer = window.setTimeout(() => {
        this.__sdWikiRefreshTimer = null;
        const kinds = hasDirtyApproval()
          ? ['dept-projects', 'dept-recent']
          : ['dept-projects', 'dept-recent', 'wiki-approval'];
        this.refreshDataCards(kinds);
      }, 300);
    };
    this.register(() => {
      window.clearTimeout(this.__carrotFocusRefreshTimer);
      window.clearTimeout(this.__sdWikiRefreshTimer);
      this.liveRefreshDebounced.cancel();
    });
    this.addCommand({ id: 'refresh-workbench-data', name: '刷新工作台数据', callback: () => this.refreshDataCards(core.dataKinds) });
    this.registerEvent(this.app.workspace.on('file-open', () => this.liveRefreshDebounced()));
    if (typeof this.app.metadataCache?.on === 'function') {
      this.registerEvent(this.app.metadataCache.on('changed', scheduleWikiRefresh));
    }
    if (typeof this.app.vault?.on === 'function') {
      for (const evt of ['create', 'delete', 'rename']) {
        this.registerEvent(this.app.vault.on(evt, scheduleWikiRefresh));
      }
    }
    this.whenHomeLayoutReady(() => {
      const bookmarks = this.app.internalPlugins.getPluginById('bookmarks')?.instance;
      if (typeof bookmarks?.on === 'function') this.registerEvent(bookmarks.on('changed', () => this.liveRefreshDebounced()));
    });
    return result;
  };
  const previousMenu = En.prototype.onPaneMenu;
  En.prototype.onPaneMenu = function (menu, ...args) {
    const result = previousMenu?.call(this, menu, ...args);
    menu.addItem(item => item.setTitle('刷新工作台数据').setIcon('refresh-cw').onClick(() => {
      if (this.arrangeMode) return void new O.Notice('先结束布局编辑，再刷新工作台数据。');
      this.refreshCards([...core.dataKinds, ...core.feishuKinds]);
    }));
    return result;
  };
  const previousHomeSection = gs.prototype.homeSection;
  gs.prototype.homeSection = function (container, ...args) {
    const result = previousHomeSection.call(this, container, ...args);
    new O.Setting(container).setName('标题可读性保护').setDesc('默认关闭，标题保持纯文字；可手动开启轻薄衬底，不改变位置。').addDropdown(control => control
      .addOption('none', '关闭：保留原样').addOption('auto', '自动：整页背景时保护').addOption('always', '始终保护')
      .setValue(core.titleMode(this.plugin.settings)).onChange(async value => { this.plugin.settings.headerReadability = value; await this.save(); }));
    return result;
  };
})();
