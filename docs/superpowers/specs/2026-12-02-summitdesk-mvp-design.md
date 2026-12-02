# SummitDesk MVP 设计规格书（Spec）

> **状态**：已通过 `grillme` 全部确认（16 项关键决策锁定）
> **范围**：SummitDesk 第一阶段（MVP）——「飞书日常工作台 + 部门仪表盘与 Obsidian Wiki/LLM 知识库契约」
> **背景愿景**：见 [docs/vision.md](../../vision.md)

---

## 1. 产品定位与核心原则

**SummitDesk** 是一套运行在 **Obsidian 桌面端** 内的个人工作台系统（纯插件形态，无独立后台守护进程）。

### 不可妥协的核心约束（Global Constraints）
1. **插件身份与运行环境**：`manifest.json` 必须为 `id: "summit-desk"`、`name: "SummitDesk"`、`version: "0.1.0"`、`minAppVersion: "1.12.2"`、`isDesktopOnly: true`。Node.js 22+ 为构建与测试环境。
2. **日常执行与知识库解耦**：飞书日历/会议、飞书任务全部直连飞书接口并仅存于内存，**严禁落盘成 Obsidian Markdown 笔记**。飞书是正式任务的唯一账本。
3. **单一真源（Single Source of Truth）**：部门仪表盘直接扫描 Obsidian 知识库内的项目总览页（`type: project_overview`），不在仪表盘设置里另存重复项目数据。
4. **凭据严守本机（零进 OneDrive）**：飞书 `appId`、`appSecret`、`userAccessToken`、`refreshToken`、`expiresAt`、`refreshExpiresAt`、`openId` 必须且只能存储在 macOS 本机隔离文件 `~/.config/summitdesk/credentials.json`（目录 `0o700`、文件 `0o600`），**严禁写入随 OneDrive 同步的知识库 `data.json` 或任何导出/备份 JSON**。
5. **刷新克制**：飞书日历与飞书任务卡片仅在**打开/切回工作台（60s 节流）**和**手动点击刷新按钮**时拉取，**禁止后台 `setInterval` 轮询**。
6. **写回安全边界**：所有飞书写回（新建、完成/重开、改截止时间、移动分组）超时时间 15s；一旦发生网络超时或返回结果未知（`UNCERTAIN_WRITE`），**绝不静默重试**，必须明确提示用户去飞书核对。新建任务必须携带 UUID `client_token` 保障幂等。
7. **MIT 开源合规**：保留上游 `ondreu/Hearth`（`Copyright (c) 2026 ondreu`）与 `carrot-tree/carrot-home` 的 MIT `LICENSE` 与 `NOTICE.md` 署名声明。
8. **MVP 边界（明确不做）**：不做大模型自动整理逐字稿、不做审批工作台/多稿差异对比、不自动同步飞书妙记/飞书文档、不自建向量检索或问答页面（问答交给 Obsidian + Claudian），仅保留 `_收件箱/` 与 `review_status` 向后兼容契约。

---

## 2. 仓库架构与 Carrot Home 2.2.3 深度瘦身

### 2.1 目录组织方式
- **根目录即插件源码**：Task 1 将当前基线 `carrot-home-2.2.3/` 提升重构至仓库根目录并移除旧 `carrot-home-2.2.3/` 目录，使根目录直接包含 `manifest.json`、`main.js`、`styles.css`、`src/`、`scripts/`、`tests/`、`resources/`。
- **底座复用机制**：保留经过验证的 `src/home-base.js`（仅做最小字面量重命名，如 `Dt = "summit-desk-view"`、移除硬编码 `install-reading-dashboard` 命令与 `carrot-home:` 命令前缀），所有 SummitDesk 新增与扩展能力以独立 `src/*.js` 模块按序拼接进 `main.js`（由 `scripts/build-runtime.cjs` 完成）。

### 2.2 已验证的 `home-base.js` 内部钩子（来自实测源码）
- **卡片注册表**：`ls`（对象 `{ [kind]: CardDefinition }`）、`Jo`（`Object.keys(ls)`）。
- **卡片选择器**：`Il`（分类数组 `[{ category, templates }]`）、`ds`（分类 ID 列表）、`ZC`（模板 ID 列表）、`im`（模板映射表）、`Pl`（有序模板对象列表）。
- **核心类**：插件主类 `bs`（`extends Plugin`）、视图类 `En`（`extends ItemView`，`Dt = "carrot-home-view"` → 改为 `"summit-desk-view"`）、设置页类 `gs`（`extends PluginSettingTab`）、本地化对象 `ua`。
- **关键签名（禁止写反参数）**：
  - `CardDefinition.render(ctx, card, containerEl, component)`
  - `CardDefinition.renderEditor(containerEl, editorModal)` — 第一参数为表单容器 DOM，第二参数为编辑模态框实例（通过 `editorModal.card`、`editorModal.app`、`editorModal.opts.save()`、`editorModal.render()` 读写配置）。

### 2.3 深度瘦身裁剪清单
- **彻底删除的源码/资源**：
  - `src/brat-bootstrap.js` & `resources/sample-notes.json`（移除首次运行创建 15 篇虚拟示例笔记与 `新建选题` 命令）
  - `src/tasks-workspace.js`（旧版 TaskNotes 依赖）
  - `src/sticky-notes-core.js` & `src/sticky-notes-ui.js`（顶部「随手晾晾」便签）
  - `src/focus-moment.js`（顶部「专注一刻」番茄钟）
  - `src/top-area.js` & `src/top-area-settings.js`（整个顶部工具区）
  - 对应旧测试（`top-area*`、`sticky-*`、`focus-*`、`pomodoro`、`gantt-card`、`workspace` 等）
- **保留的模块**：
  - `src/home-base.js`、`src/modal-style.js`、`src/backup-reliability.js`、`src/workbench-polish.js`、`src/dashboard-shortcuts.js`、`src/tooltip-policy.js`
- **卡片选择器白名单与置顶**：
  - 顶部新增 `summit` 分类（`"SummitDesk 核心卡片"`），置顶展示 4 张新卡片：`feishu-calendar`、`feishu-tasks`、`dept-projects`、`dept-recent`。
  - 保留的实用内建卡片白名单：`clock`、`bookmarks`、`recent`、`favorites`、`links`、`commands`、`text`、`embed`、`daily`、`search`、`stats`、`leaf`（用于按需嵌入甘特图等视图）。
  - 从 `Jo` / `Il` / `ds` / `ZC` / `Pl` 中移除/隐藏：`reading`、`pet`、`jira`、`tasks`、`schedule`、`calendar`、`weather`、`rss`、`calculator`、`heatmap`、`searchbar`、`slideshow`、`web`、`templater`、`dataview`、`datacore`、`git`。
- **首次运行默认布局（`resources/defaults.json`）**：
  - 首次加载（`loadData()` 为空）直接写入默认日常工作台布局，**不向 Vault 写入任何 Markdown 示例笔记**：
    - 左侧窄栏（约 25% 宽）：时钟（上）、飞书日历（中）、书签 & 最近文件（下）
    - 右侧主区（约 75% 宽）：飞书任务工作区

---

## 3. 本机凭据隔离与飞书 OAuth 授权

### 3.1 本机隔离存储（`src/feishu-credentials.js`）
- **默认路径**：`path.join(os.homedir(), '.config', 'summitdesk', 'credentials.json')`（构造器允许注入自定义路径用于单元测试）。
- **目录与文件权限**：目录 `0o700`；写入采用同目录临时文件 + `fs.chmodSync(tmp, 0o600)` + 原子 `fs.renameSync(tmp, filePath)`。
- **JSON Schema**：
  ```json
  {
    "version": 1,
    "domain": "feishu",
    "appId": "cli_xxx",
    "appSecret": "xxx",
    "callbackPort": 17890,
    "userAccessToken": "u-xxx",
    "refreshToken": "ur-xxx",
    "expiresAt": 1760000000000,
    "refreshExpiresAt": 1762592000000,
    "user": { "name": "张三", "openId": "ou_xxx" }
  }
  ```
- **防泄漏双保险**：
  1. 包装 `bs.prototype.saveData(data)`：在写入 `.obsidian/plugins/summit-desk/data.json` 前递归剥离任何匹配敏感键名（`appSecret`、`app_secret`、`userAccessToken`、`refreshToken`、`accessToken`、`access_token`、`refresh_token`、`credentials` 等）的字段。
  2. `src/backup-reliability.js`：将 4 张新卡片类型及其配置结构加入白名单校验，并在导入/导出时严格剥离敏感凭据。

### 3.2 飞书 OAuth v2 授权与并发续期（`src/feishu-auth.js`）
- **服务端点**：
  - 国内飞书（默认 `domain: "feishu"`）：授权页 `https://accounts.feishu.cn/open-apis/authen/v1/authorize`，API `https://open.feishu.cn`
  - 国际版 Lark（`domain: "lark"`）：授权页 `https://accounts.larksuite.com/open-apis/authen/v1/authorize`，API `https://open.larksuite.com`
- **User Scopes（精确清单）**：
  - `offline_access`
  - `calendar:calendar:readonly`
  - `calendar:calendar.event:read`
  - `task:task:read`
  - `task:task:write`
  - `task:tasklist:read`
  - `task:section:read`
  - `contact:user.base:readonly`
- **临时本机回调服务器**：
  - 严格监听 `127.0.0.1`（默认端口 `17890`，可在设置页修改），回调路径 `/feishu/callback`。
  - 生成 32 字节随机 hex `state` 防 CSRF，回调校验 `state` 一致后才换取 Token。
  - 换取 Token：`POST /open-apis/authen/v2/oauth/token`（`grant_type: "authorization_code"`），随后请求 `GET /open-apis/authen/v1/user_info` 获取 `name` 与 `open_id`，原子写入本机凭据文件。
  - 响应极简中文 HTML 页面提示「授权成功，可关闭此页面」，随即立刻 `server.close()`；设置 3 分钟超时自动关闭端口，并在插件 `onunload` 时强制清理未关闭 server。
- **手动兜底**：提供 `exchangeManualCode(input)`，支持粘贴完整回调 URL（自动解析 `code` 与可选 `state`）或纯授权码 `code` 完成换取。
- **单飞无感续期（Single-Flight Refresh）**：
  - `getValidAccessToken()` 判断当前时间距 `expiresAt` 小于 5 分钟（300,000 ms）时触发 `grant_type: "refresh_token"` 续期。
  - 共享模块级 `inFlightRefreshPromise` 并发锁：多张卡片同时请求刷新时只发起一次网络续期，避免一次性 `refresh_token` 轮换竞态。
  - 若 `refresh_token` 已过期或返回无效错误，清除本机 `userAccessToken`/`refreshToken`（保留 `appId`/`appSecret`），抛出 `FEISHU_REAUTH_REQUIRED` 引导用户一键重新授权。

---

## 4. 飞书 API 客户端与日常工作台双卡片

### 4.1 飞书 API 客户端（`src/feishu-api.js`）
- 全部通过 Obsidian `requestUrl` 发起（规避浏览器 CORS），支持注入 mock `requestUrl` 供测试。
- **时间戳单位铁律**：
  - **Calendar v4**：`start_time` / `end_time` 均为**秒级 Unix 时间戳字符串**（如 `"1764648000"`），全天日程按日期 `YYYY-MM-DD` 处理。
  - **Task v2**：`due.timestamp` 与 `completed_at` 均为**毫秒级 Unix 时间戳字符串**（如 `"1764691199000"`）；未完成任务 `completed_at === "0"` 或缺省。
- **接口清单**：
  - 日历：`getPrimaryCalendar()`（`POST /open-apis/calendar/v4/calendars/primary`，内存缓存 `calendar_id`）+ `listCalendarInstances(calendarId, startSec, endSec)`（`GET /open-apis/calendar/v4/calendars/:calendar_id/events/instance_view` 自动翻页并展开循环日程）。
  - 任务读取：`listMyTasks()`（`GET /open-apis/task/v2/tasks?type=my_tasks&user_id_type=open_id&page_size=100` 自动翻页）、`listTasklists()`（`GET /open-apis/task/v2/tasklists?user_id_type=open_id&page_size=100`）、`listTasklistSections(tasklistGuid)`（`GET /open-apis/task/v2/sections?resource_type=tasklist&resource_id=:guid`）、`listTasklistTasks(tasklistGuid)`（`GET /open-apis/task/v2/tasklists/:guid/tasks?user_id_type=open_id&page_size=100`）。
  - 任务写入（均设 15s 超时）：
    - `createTask({ summary, due, tasklistGuid, sectionGuid, assigneeOpenId, clientToken })`（`POST /open-apis/task/v2/tasks?user_id_type=open_id`，必传 UUID `client_token`）
    - `updateTask(taskGuid, taskPatch, updateFields)`（`PATCH /open-apis/task/v2/tasks/:guid?user_id_type=open_id`）
    - `moveTaskToSection(taskGuid, tasklistGuid, sectionGuid)`（调用 Task v2 分组更新/移动接口）
- **写回安全边界**：
  - 对写操作捕获网络超时（`ETIMEDOUT` / `AbortError` / `status === 408/502/503/504` 等结果未知状态），统一包装为 `FeishuUncertainWriteError`（`code: "UNCERTAIN_WRITE"`），提示文案：`「飞书响应超时，任务可能已变更或创建，请先到飞书核对后再点击刷新，避免重复操作。」`——**禁止自动重试**。

### 4.2 飞书日历卡片（`src/feishu-calendar-card.js`，`kind: "feishu-calendar"`）
- **范围**：仅主日历；不落盘；适配左侧窄栏。
- **双视图**：
  - `今日日程`：展示当天安排，头部提供前一天 / 回到今天 / 后一天按钮。
  - `未来 7 天`：按日期分组列表展示从今天起 7 天内的安排（含循环例会实例）。
- **每行要素**：时间段（`HH:mm - HH:mm` 或 `全天`）、进行中/即将开始高亮竖条、会议主题、参会状态徽章（`已接受` / `待定` / `未回复` / `已拒绝`，已拒绝降透明度+灰显）。
- **点击行为**：直接调用外部链接打开 `event.vchat?.meeting_url || event.app_link`，**不弹多余详情抽屉**。
- **状态引导**：未配置/未授权/过期时在卡片内显示引导与直达「设置 → 飞书集成」或「重新授权」按钮。

### 4.3 飞书任务核心引擎与工作区卡片（`src/feishu-tasks-core.js` + `src/feishu-tasks-card.js`，`kind: "feishu-tasks"`）
- **纯逻辑引擎（`feishu-tasks-core.js`）**：
  - 任务归一化：解析毫秒级 `due.timestamp` 与 `is_all_day` 为本地时区 `YYYY-MM-DD` 与精确时间戳；解析 `completed_at` 判断 `done`；保留任务清单与分组映射。
  - **快捷聚焦**：`all`（全部）/ `pending`（待办）/ `today`（今天）/ `overdue`（逾期）/ `unscheduled`（未排期），叠加关键词搜索与任务清单筛选。
  - **看板双分列维度**：
    1. 全部（「我的任务」）视角：按时间紧迫度分 5 列：`overdue`（已逾期）、`today`（今天）、`upcoming`（未来 7 天）、`later_or_unplanned`（更晚与无日期）、`done`（已完成）。
    2. 选中具体任务清单视角：按该清单的飞书 `Section`（`sections` 列表顺序 + 未分组兜底列 + 已完成列）分列。
  - **日期清单分组（Agenda）**：`overdue`（已逾期）、`today`（今天）、`upcoming`（未来 7 天）、`later`（以后）、`unplanned`（无日期）、`done`（已完成）。
- **UI 交互（`feishu-tasks-card.js`）**：
  - 顶部栏：`看板 / 日期清单` 切换、快捷聚焦胶囊、任务清单下拉筛选、搜索框、`+ 新建任务`、手动刷新按钮（附上次同步时间戳）。
  - **轻量写回**：
    - 勾选复选框 → 写回 `completed_at`（操作期间锁住该行防连点，失败回滚）。
    - `+ 新建任务` → 内联快捷输入（标题 + 可选截止日期 + 若当前选中某清单则默认加入该清单），默认将当前授权用户 `openId` 设为负责人。
    - 点击日期徽章 → 紧凑日期弹层（今天 / 明天 / 本周五 / 自定义日期 / 清除日期）写回 `due`。
    - 清单分组看板支持 HTML5 拖拽任务卡片到目标 `Section` 列写回移动。
    - 每行右侧外链图标 → 在飞书中打开任务详情页处理复杂编辑。

### 4.4 60s 节流切回刷新（`src/workbench-polish.js`）
- 知识库卡片（`dept-projects`、`dept-recent`）继续随 Vault/Metadata 事件实时或切回刷新。
- 飞书卡片（`feishu-calendar`、`feishu-tasks`）在标签页切回激活时仅当距上次同步超过 60,000 ms 才触发重新拉取；手动点击卡片刷新按钮不受 60s 节流限制，强制重新拉取。

---

## 5. Obsidian Wiki/LLM 知识库契约与部门仪表盘

### 5.1 知识库契约与目录规则（`src/wiki-contract-core.js`）
- **排除路径**：`_收件箱/`、`_wiki/`、`.obsidian/`；以及任何 `frontmatter.review_status === 'draft'` 的文件。
- **项目总览页识别（目录绑定 + Frontmatter 契约）**：
  - 扫描绑定部门目录（如 `社群部门/`）下的所有 `.md`，凡满足非排除路径且 `frontmatter.type === 'project_overview'` 即识别为一个项目（默认文件名 `_项目总览.md`，但也兼容自定义命名）。
  - 项目所属子目录内除总览页外的其他正式 `.md` 文件计为该项目下的知识页。
  - **排序规则**：
    - `default`：`pinned === true` 置顶 → `status` 权重（`进行中`: 0, `筹备中`: 1, `暂停`: 2, `已归档`: 3）→ `updated`（缺省兜底 `mtime`）倒序。
    - 也支持按 `updated`（纯更新时间倒序）或 `name`（本地化名称排序）。
- **最近更新知识页过滤**：
  - 默认 `includeOverviews: false`（排除 `type: project_overview` 避免与项目卡重复，可在卡片设置开启）。
  - 默认 `includeInactive: false`（仅保留 `validity` 缺省或为 `'current'` 的页面；开启显示历史失效后，保留 `'superseded'` 与 `'invalid'` 并标记失效状态）。
- **契约元数据标准**：
  - 项目总览页字段：`type: project_overview`、`department`、`project`、`status`（`进行中`/`筹备中`/`暂停`/`已归档`）、`pinned`（可选 boolean）、`summary`、`progress`、`next_step`、`updated`。
  - 具体知识页字段：`type`（`object`/`case`/`topic`/`decision`/`log`/`thought`）、`department`、`project`、`validity`（`current`/`superseded`/`invalid`）、`summary`（可选）、`updated`。
- **模板生成**：
  - `_wiki/CONVENTIONS.md`：完整规范说明、YAML 示例、单一主归属原则、失效变更规则、`_收件箱/` 与 `review_status` 二期预留说明。
  - Vault 根目录 `CLAUDE.md`：面向 Claudian / LLM 的轻量全局指令，明确要求读取并遵循 `@_wiki/CONVENTIONS.md`、忽略 `_收件箱/` 与 `review_status: draft`、优先引用 `validity: current` 权威页、新建与修改页面遵循规范 YAML。

### 5.2 4 项脚手架命令与模态框（`src/wiki-scaffold.js`）
1. `summit-desk:init-wiki-contract`（**初始化知识库契约**）：创建 `_wiki/CONVENTIONS.md`、Vault 根目录 `CLAUDE.md`、`工作日志/`、`_收件箱/`；**已存在的文件与目录严格跳过不覆盖**，Notice 汇报新建与跳过数。
2. `summit-desk:new-department`（**新建部门与仪表盘**）：输入部门名（含路径非法字符校验）→ 创建 `<部门名>/` 目录 → 在 SummitDesk 设置中新增一个名为该部门的仪表盘，自动预置「部门项目（上）」+「部门最近更新（下）」两张绑定该目录的卡片并立即切换激活。
3. `summit-desk:new-project`（**新建项目（含总览页）**）：选择部门目录、输入项目名、初始状态（默认 `进行中`）、`summary`、`progress`、`next_step` → 创建 `<部门>/<项目>/_项目总览.md` 并打开。
4. `summit-desk:new-knowledge-note`（**新建规范知识页**）：选择部门与项目、分类（6 种 `type`）、标题与可选 `summary`、默认勾选「自动在 `_项目总览.md` 追加双链」→ 在项目目录下生成规范知识页；若勾选且能找到总览页，在 `## 核心知识页` 小节下幂等追加 `- [[页面名]]` 后打开新笔记。

### 5.3 部门仪表盘双卡片与设置页
- **`dept-projects`（`src/dept-projects-card.js`）**：
  - 配置项：`departmentFolder`、`viewMode`（`'cards'` / `'list'`）、`sortBy`（`'default'` / `'updated'` / `'name'`）。
  - 顶部栏：状态筛选胶囊（`全部` / `进行中` / `筹备中` / `暂停` + `已归档 (N)` 默认折叠开关）、卡片/列表切换、排序切换、`+ 新建项目` 快捷按钮。
  - 交互：
    - 点击卡片主体 → 打开 `_项目总览.md`。
    - 点击右上角「快速更新」铅笔图标 → 轻量模态框编辑 `status`、`pinned`、`summary`、`progress`、`next_step`，通过 `app.fileManager.processFrontMatter` 原子写回并自动更新 `updated: YYYY-MM-DD`。
    - 点击「N 篇知识页」徽章 → 原地展开子知识页列表（含分类徽章、`validity` 标记与「+ 新建知识页」入口），点击任意条直接打开笔记。
- **`dept-recent`（`src/dept-recent-card.js`）**：
  - 配置项：`departmentFolder`、`count`（默认 `12`）、`includeOverviews`（默认 `false`）。
  - 顶部栏：`显示已替代/已失效` 开关 + `+ 新建知识页` 快捷按钮。
  - 行展示：标题（`superseded`/`invalid` 灰显+删除线+状态标签）、所属项目胶囊、分类徽章、相对更新时间。
- **`src/summit-settings.js`**：
  - 在设置首页置顶两个入口：`飞书集成（本机隔离）`（服务区域、App ID/Secret、回调端口、授权状态、一键授权/手动授权码兜底/测试连接/清除凭据 + 可展开权限清单）与 `知识库契约与快捷脚手架`（`_wiki/CONVENTIONS.md` 与 `CLAUDE.md` 就绪状态 + 4 个脚手架快捷按钮）。
- **`scripts/install-to-vault.cjs`**：
  - 命令行支持 `--vault "<Obsidian库路径>" [--symlink]`（或 `SUMMITDESK_VAULT` 环境变量），校验 `main.js`、`manifest.json`、`styles.css` 存在后创建 `.obsidian/plugins/summit-desk/` 并复制或软链三件套（绝不修改或覆盖已有 `data.json`）。
