/* SummitDesk settings routes: Feishu local-isolated integration and Wiki contract scaffolding. */
;(() => {
  if (typeof gs === 'undefined' || !gs.prototype) return;

  const TAB_KEY = 'hearth-settings-tab';
  const ROUTES = new Set(['feishu', 'wiki']);
  const prevRoute = gs.prototype.activeRoute;
  const prevIndex = gs.prototype.renderIndex;
  const prevRender = gs.prototype.renderInto;
  const prevHide = gs.prototype.hide;

  gs.prototype.activeRoute = function () {
    const saved = this.app?.loadLocalStorage?.(TAB_KEY);
    return ROUTES.has(saved) ? saved : prevRoute.call(this);
  };

  function makeEntryRow(container, { route, icon, title, desc }, navigate) {
    const entry = container.createDiv({ cls: 'sd-settings-entry' });
    const row = entry.createDiv({
      cls: 'hearth-settings-index-row',
      attr: { role: 'button', tabindex: '0', 'aria-label': title }
    });
    re.setIcon(row.createSpan({ cls: 'hearth-settings-index-glyph' }), icon);
    const text = row.createDiv({ cls: 'hearth-settings-index-rowtext' });
    text.createDiv({ cls: 'hearth-settings-index-rowname', text: title });
    text.createDiv({ cls: 'hearth-settings-index-rowdesc', text: desc });
    re.setIcon(row.createSpan({ cls: 'hearth-settings-index-go' }), 'chevron-right');
    const open = () => navigate(route);
    row.addEventListener('click', open);
    row.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        open();
      }
    });
    return entry;
  }

  gs.prototype.renderIndex = function (container) {
    prevIndex.call(this, container);
    const feishuEntry = makeEntryRow(container, {
      route: 'feishu',
      icon: 'calendar-check',
      title: '飞书集成（本机隔离）',
      desc: '配置 App ID / Secret 与 OAuth 授权，凭据仅存本机 ~/.config/summitdesk/credentials.json'
    }, (r) => this.navigate(r));

    const wikiEntry = makeEntryRow(container, {
      route: 'wiki',
      icon: 'book-open-check',
      title: '知识库契约与快捷脚手架',
      desc: '检查 AGENTS.md / CONVENTIONS.md / LOCAL_RULES.md 状态，一键升级契约、新建项目与体检'
    }, (r) => this.navigate(r));

    const head = container.querySelector('.hearth-settings-index-head');
    if (head) {
      head.after(feishuEntry, wikiEntry);
    } else {
      container.prepend(feishuEntry, wikiEntry);
    }
  };

  function renderHeader(tab, container, title, desc) {
    container.empty();
    container.addClass('hearth-settings');
    const back = container.createDiv({
      cls: 'hearth-settings-back',
      attr: { role: 'button', tabindex: '0', 'aria-label': '返回 SummitDesk 设置' }
    });
    re.setIcon(back.createSpan(), 'chevron-left');
    back.createSpan({ text: 'SummitDesk' });
    const goBack = () => tab.navigate('index');
    back.addEventListener('click', goBack);
    back.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        goBack();
      }
    });
    container.createDiv({ cls: 'hearth-settings-page-title', text: title });
    container.createDiv({ cls: 'hearth-settings-page-desc', text: desc });
    return container.createDiv({ cls: 'hearth-settings-tabbody sd-settings-body' });
  }

  function renderFeishuPage(tab, container) {
    const body = renderHeader(
      tab,
      container,
      '飞书集成（本机隔离）',
      '飞书日历与任务仅在内存运行，绝不写入知识库笔记或同步至 OneDrive。'
    );
    const services = tab.plugin?.feishuServices || (typeof ensureSummitFeishuServices === 'function' ? ensureSummitFeishuServices(tab.plugin) : null);
    if (!services) {
      body.createEl('p', { text: '飞书服务尚未初始化。' });
      return;
    }

    const { store, auth, api } = services;
    let creds;
    try {
      creds = store.load();
    } catch (error) {
      body.createDiv({ cls: 'sd-error-inline', text: error.message });
      return;
    }

    const statusCard = body.createDiv({ cls: 'sd-settings-card' });
    const isAuth = store.isAuthorized(creds);
    const isConf = store.isConfigured(creds);
    const statusText = isAuth
      ? `已授权：${creds.user?.name || creds.user?.openId || '飞书用户'}`
      : isConf
        ? '已填写应用凭据，尚未完成用户授权'
        : '尚未配置 App ID / App Secret';
    const statusTone = isAuth ? 'is-ok' : isConf ? 'is-warn' : 'is-idle';
    statusCard.createDiv({ cls: `sd-settings-status ${statusTone}`, text: `当前状态：${statusText}` });
    statusCard.createDiv({
      cls: 'sd-settings-path',
      text: `本机凭据路径（0600 权限，不进 Vault/OneDrive）：${store.getPath()}`
    });

    const draft = {
      domain: creds.domain || 'feishu',
      appId: creds.appId || '',
      appSecret: creds.appSecret || '',
      callbackPort: String(creds.callbackPort || 17890),
      manualCode: ''
    };

    new re.Setting(body)
      .setName('飞书服务区域')
      .setDesc('国内企业/个人选飞书（feishu.cn），海外版选 Lark。')
      .addDropdown((dd) => dd
        .addOption('feishu', '国内飞书 (open.feishu.cn)')
        .addOption('lark', '国际版 Lark (open.larksuite.com)')
        .setValue(draft.domain)
        .onChange((val) => {
          draft.domain = val;
          store.save({ domain: val });
        }));

    new re.Setting(body)
      .setName('App ID')
      .setDesc('飞书开放平台自建应用的 App ID。')
      .addText((t) => t
        .setPlaceholder('cli_xxxxxxxxxx')
        .setValue(draft.appId)
        .onChange((val) => {
          draft.appId = val.trim();
          store.save({ appId: draft.appId });
        }));

    new re.Setting(body)
      .setName('App Secret')
      .setDesc('仅保存于本机 0600 凭据文件，绝不写入插件 data.json。')
      .addText((t) => {
        if (t.inputEl) t.inputEl.type = 'password';
        t.setPlaceholder('应用密钥')
          .setValue(draft.appSecret)
          .onChange((val) => {
            draft.appSecret = val.trim();
            store.save({ appSecret: draft.appSecret });
          });
      });

    new re.Setting(body)
      .setName('本地 OAuth 回调端口')
      .setDesc(`请在飞书应用安全设置中添加重定向 URL：http://127.0.0.1:${draft.callbackPort}/feishu/callback`)
      .addText((t) => t
        .setValue(draft.callbackPort)
        .onChange((val) => {
          draft.callbackPort = val.trim();
          const num = Number(draft.callbackPort);
          if (Number.isInteger(num) && num >= 1024 && num <= 65535) {
            store.save({ callbackPort: num });
          }
        }));

    new re.Setting(body)
      .setName('账号连接与校验')
      .addButton((btn) => btn
        .setButtonText('连接飞书账号')
        .setCta()
        .onClick(async () => {
          btn.setDisabled(true);
          try {
            await auth.startOAuthFlow();
            new re.Notice('飞书账号授权成功。');
            tab.plugin?.refreshViews?.();
            renderFeishuPage(tab, container);
          } catch (error) {
            new re.Notice(`飞书授权未完成：${error.message}`, 9000);
          } finally {
            btn.setDisabled(false);
          }
        }))
      .addButton((btn) => btn
        .setButtonText('测试连接')
        .onClick(async () => {
          btn.setDisabled(true);
          try {
            const cal = await api.getPrimaryCalendar({ force: true });
            new re.Notice(`连接成功！主日历：${cal.summary || cal.calendarId}`);
          } catch (error) {
            new re.Notice(`连接测试失败：${error.message}`, 8000);
          } finally {
            btn.setDisabled(false);
          }
        }))
      .addButton((btn) => btn
        .setButtonText('清除凭据')
        .setWarning()
        .onClick(() => {
          store.clearAll();
          new re.Notice('已清除本机飞书凭据。');
          tab.plugin?.refreshViews?.();
          renderFeishuPage(tab, container);
        }));

    new re.Setting(body)
      .setName('手动授权码兜底')
      .setDesc('若浏览器未自动回跳本地端口，可粘贴完整回调 URL 或授权码 code 完成授权。')
      .addText((t) => t
        .setPlaceholder('粘贴 http://127.0.0.1:17890/feishu/callback?code=... 或 code')
        .onChange((val) => { draft.manualCode = val; }))
      .addButton((btn) => btn
        .setButtonText('提交授权码')
        .onClick(async () => {
          btn.setDisabled(true);
          try {
            await auth.exchangeManualCode(draft.manualCode);
            new re.Notice('手动授权码换取成功。');
            tab.plugin?.refreshViews?.();
            renderFeishuPage(tab, container);
          } catch (error) {
            new re.Notice(`手动授权失败：${error.message}`, 8000);
          } finally {
            btn.setDisabled(false);
          }
        }));

    const details = body.createEl('details', { cls: 'sd-scopes-details' });
    details.createEl('summary', { text: '查看飞书应用所需最小 User Scopes 权限清单（8 项）' });
    const ul = details.createEl('ul', { cls: 'sd-scopes-list' });
    const scopes = typeof FEISHU_USER_SCOPES !== 'undefined' ? FEISHU_USER_SCOPES : [];
    for (const s of scopes) {
      ul.createEl('li').createEl('code', { text: s });
    }
  }

  async function renderWikiPage(tab, container) {
    const body = renderHeader(
      tab,
      container,
      '知识库契约与快捷脚手架',
      '以 Vault 内 Markdown + YAML 为单一真源，驱动部门仪表盘与多模型（Claude / Gemini / Codex）协作。'
    );
    const adapter = tab.app?.vault?.adapter;
    const statusBox = body.createDiv({ cls: 'sd-settings-card' });
    const statusChecks = [
      'AGENTS.md',
      '_wiki/CONVENTIONS.md',
      '_wiki/LOCAL_RULES.md',
      '_wiki/index.md',
      'CLAUDE.md',
      'GEMINI.md'
    ];
    const results = await Promise.all(statusChecks.map(async (p) => [p, adapter ? await adapter.exists(p) : false]));

    const appendWikiStatusRow = (label, ready) => {
      const row = statusBox.createDiv({ cls: 'sd-wiki-status-row' });
      row.createSpan({ cls: 'sd-wiki-status-name', text: `${label}：` });
      row.createSpan({ cls: `sd-status-chip ${ready ? 'is-ok' : 'is-idle'}`, text: ready ? '已就绪' : '未初始化' });
    };
    for (const [label, ready] of results) appendWikiStatusRow(label, ready);

    const scaffold = tab.plugin?.wikiScaffold;
    new re.Setting(body)
      .setName('初始化知识库契约')
      .setDesc('创建 AGENTS.md、_wiki/CONVENTIONS.md、_wiki/LOCAL_RULES.md 等入口与系统目录（已存在文件严格跳过不覆盖）。')
      .addButton((btn) => btn
        .setButtonText('初始化知识库契约')
        .setCta()
        .onClick(async () => {
          const res = await scaffold?.initWikiContract?.();
          if (res) {
            new re.Notice(`契约初始化完成：新建 ${res.created.length} 项，跳过 ${res.skipped.length} 项。`);
            renderWikiPage(tab, container);
          }
        }));

    new re.Setting(body)
      .setName('同步/升级知识库契约与总目录')
      .setDesc('刷新系统契约文件与 _wiki/index.md，严格保留 _wiki/LOCAL_RULES.md 与 _wiki/log.md。')
      .addButton((btn) => btn
        .setButtonText('同步/升级契约')
        .onClick(async () => {
          const res = await scaffold?.upgradeWikiContract?.();
          if (res) {
            new re.Notice(`契约已升级（${res.updated.length} 项），LOCAL_RULES 与审批日志已保留。`);
            renderWikiPage(tab, container);
          }
        }))
      .addButton((btn) => btn
        .setButtonText('重建全局总目录')
        .onClick(async () => {
          await scaffold?.rebuildWikiIndex?.();
          new re.Notice('已重建 _wiki/index.md 全局总目录。');
          renderWikiPage(tab, container);
        }))
      .addButton((btn) => btn
        .setButtonText('知识库一键体检')
        .onClick(() => scaffold?.openHealthModal?.()));

    new re.Setting(body)
      .setName('新建部门与仪表盘')
      .setDesc('创建部门根目录并自动添加「部门项目 + 部门最近更新」专属仪表盘。')
      .addButton((btn) => btn
        .setButtonText('新建部门与仪表盘')
        .onClick(() => scaffold?.openDepartmentModal?.()));

    new re.Setting(body)
      .setName('新建项目（含总览页）')
      .setDesc('在部门下创建项目目录及同名项目总览页 <项目>.md（type: project_overview）。')
      .addButton((btn) => btn
        .setButtonText('新建项目')
        .onClick(() => scaffold?.openProjectModal?.()));

    new re.Setting(body)
      .setName('新建规范知识页')
      .setDesc('按 object / case / topic / decision / log / thought 模板建页，并自动回链至项目总览。')
      .addButton((btn) => btn
        .setButtonText('新建规范知识页')
        .onClick(() => scaffold?.openKnowledgeNoteModal?.()));
  }

  gs.prototype.renderInto = function (container) {
    const route = this.activeRoute();
    if (route === 'feishu') return renderFeishuPage(this, container);
    if (route === 'wiki') return void renderWikiPage(this, container);
    return prevRender.call(this, container);
  };

  gs.prototype.hide = function (...args) {
    return prevHide?.apply(this, args);
  };
})();
