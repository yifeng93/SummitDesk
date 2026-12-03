# SummitDesk

**SummitDesk** 是一款运行在 macOS Obsidian 桌面端内的个人工作台与知识库协作插件（基于 `carrot-home 2.2.3` / `ondreu/Hearth` MIT 源码精简扩展），以极简单行顶栏、清晰排版密度与本机安全边界，将**飞书日常执行**与 **Obsidian 模型无关 LLM Wiki 2.0** 统一在一个轻量多仪表盘内。

---

## 核心特性

1. **极致工作区视野与 Linear/Raycast 极简 UI**
   - `~36px` 极简单行顶栏：左区仪表盘名称标签切换、中区 `28px` 极薄搜索框（筛选条聚焦浮现）、右区弱化 `SummitDesk` 字标与整理开关，最大程度把页面空间留给工作卡片。
   - 全局设计令牌（`28px` 统一控件高度、4 级排版字阶、`tabular-nums` 等宽数字、`:focus-visible` 焦点环、`@container` 卡片级分屏自适应、无边框状态点与柔色微标签）。

2. **飞书日常工作台与专注计时（内存直连，绝不写入笔记库）**
   - **专注倒计时（`focus-timer`）**：支持 `15m / 25m / 45m / 60m` 预设与 1–180 分钟自定义时长、静音开关、高对比大字号读数与进度条；切换仪表盘不中断计时，到点触发 Obsidian 通知与柔和双音提示。
   - **飞书日历（`feishu-calendar`）**：今日 / 未来 7 天双视图、清爽单行「左标题 + 右时间」排版（去冗余 RSVP 胶囊，用删除线与虚线左竖条区分已拒绝/待定）、紧凑日期步进条及直达会议/日程链接。
   - **飞书任务（`feishu-tasks`）**：紧凑日期清单（默认已完成限 5 条，行内短日期标签）与看板双视图，支持快速创建（UUID `client_token`）、勾选完成与修改截止日期；写回 15s 超时即抛 `UNCERTAIN_WRITE` 提醒核对，绝不静默重试。
   - **凭据本机隔离**：App ID/Secret 与 OAuth Token 仅保存在 `~/.config/summitdesk/credentials.json`（目录 `0o700`、文件 `0o600`），严禁写入随 OneDrive 同步的 `data.json` 或备份导出 JSON。

3. **模型无关 LLM Wiki 2.0 架构与部门工作台**
   - **跨模型标准入口**：`AGENTS.md` 为权威入口，`CLAUDE.md` 与 `GEMINI.md` 为轻指针；无论接入 Claude / Gemini / Codex / Cursor 或本地模型，均先读 `_wiki/CONVENTIONS.md` 与确定性自动重建的全局地图 `_wiki/index.md`。
   - **两级扁平部门/项目与三类项目形态（`project_kind`）**：
     - `direction`（长期主题/战略思考）
     - `initiative`（活动/交付项目，含 `used_modules`）
     - `asset`（可复用模块/资产，自带 `## 历次活动应用记录表`）
   - **部门项目与最近更新**：项目卡单排工具栏整合状态筛选、类型下拉与排序；最近更新卡默认折叠为单条极矮状态条（仅展示最新 1 条），点击「展开全部」时原位临时撑高卡片查看完整记录与失效切换。
   - **项目附件自动探测与一键挂链**：自动扫描项目目录下 `.jpg`/`.jpeg`/`.png`/`.pdf`/`.txt`，检测未挂链文件并在部门项目卡一键追加 `[[文件名.ext]]` 至 `_项目总览.md` 并同步刷新 `_wiki/index.md`。

4. **可视化入库审批中心（`wiki-approval`）**
   - 形成 `_收件箱/` → 大模型生成 `_待审批/<proposal_id>.json` → SummitDesk 审批中心看 Diff / 编辑 → 确认入库（写目标笔记 + 补反链 + 倒序写 `_wiki/log.md` + 归档原件 + 删除临时 JSON + 重建 `_wiki/index.md`）的完整闭环。
   - **窄侧栏一键折叠 + 智能双栏 Diff**：左侧栏收窄并支持一键收起/展开；`UPDATE` 动作在宽屏默认左右双栏对比（可切回单栏或编辑），`CREATE` 动作保持全宽单栏；大段未改行默认折叠仅留前后 3 行上下文，标注 `+N / -M`；业务冲突使用琥珀色提示、磁盘 SHA 变更使用红色阻塞预警；支持 `↑/↓` 键盘切换队列、收件箱原稿弹窗预览、`打回重编` 批注抽屉（`Cmd/Ctrl+Enter` 提交）以及 `拒绝并删除提案`。

---

## 目录结构

```text
.
├── AGENTS.md                       # 仓库开发与架构规则（Agent 必读）
├── CHANGELOG.md                    # 版本发布记录（v0.1.0 起）
├── CLAUDE.md                       # 指向 AGENTS.md 的开发仓入口指针
├── README.md                       # 项目说明与开发/部署手册
├── manifest.json / versions.json / package.json / LICENSE / NOTICE.md
├── main.js / styles.css            # 编译产物（由 scripts/build-runtime.cjs 生成）
├── docs/
│   ├── dev/home-base-hooks.md      # src/home-base.js 底座钩子速查
│   └── vision.md                   # 产品愿景、当前已落地状态与后续演进边界
├── resources/defaults.json         # 默认极简双仪表盘配置（日常工作台 + 审批中心）
├── scripts/
│   ├── build-runtime.cjs           # 拼接 21 个 src/*.js 与 src/styles/* -> main.js / styles.css
│   ├── verify-release.cjs          # 发布产物、安全红线与 CSS 作用域校验
│   ├── install-to-vault.cjs        # 部署构建三件套到指定 Vault（保留原有 data.json）
│   └── seed-sample-vault.cjs       # 生成三部门 LLM Wiki 2.0 合成样例库（含有效媒体附件与测试提案）
├── src/
│   ├── home-base.js                # 精简 Hearth/Carrot 多仪表盘与网格底座
│   ├── summit-brand-and-slim.js    # 品牌定制、卡片选择器裁剪与无示例首启
│   ├── focus-timer-card.js         # 日常工作台专注倒计时卡片（预设/自定义/静音/跨页续时）
│   ├── modal-style.js / backup-reliability.js / dashboard-shortcuts.js / tooltip-policy.js
│   ├── workbench-polish.js         # 单行顶栏注入、切回局部刷新与 60s 飞书节流
│   ├── feishu-credentials.js / feishu-auth.js / feishu-api.js
│   ├── feishu-tasks-core.js / feishu-tasks-card.js / feishu-calendar-card.js
│   ├── wiki-contract-core.js       # 契约模板、_wiki/index.md 确定性生成器与共享 Vault/DOM 工具
│   ├── wiki-scaffold.js            # 契约初始化/升级、新建部门/项目/知识页弹窗与 6 条命令
│   ├── wiki-approval-core.js / wiki-approval-card.js
│   ├── dept-projects-card.js / dept-recent-card.js
│   ├── summit-settings.js          # 飞书集成与知识库契约设置页
│   └── styles/
│       ├── base.css                # 底座原始样式（只读保留）
│       └── summit.css              # SummitDesk 作用域样式（.sd-*）
└── tests/*.test.cjs                # Node 22+ 单元测试与 jsdom E2E 测试
```

---

## 安装发布版（Release `0.1.0`）

1. 前往 GitHub Releases 下载 `0.1.0` 附带的 3 个文件：`main.js`、`styles.css`、`manifest.json`。
2. 复制到目标知识库目录 `<你的Vault>/.obsidian/plugins/summit-desk/` 下。
3. 重启 Obsidian 或在「第三方插件」中刷新列表并启用 **SummitDesk**。

---

## 快速开发与部署（Node.js 22+）

```sh
# 1. 安装依赖
npm ci

# 2. 构建产物、校验发布门禁并跑全量测试（全量必须退出码 0）
node scripts/build-runtime.cjs
node --check main.js
node scripts/verify-release.cjs
node --test tests/*.test.cjs

# 3. 部署到指定 Obsidian Vault（不覆盖已有 data.json）
node scripts/install-to-vault.cjs --vault "/path/to/your/ObsidianVault"
# 或创建软链热重载调试：
node scripts/install-to-vault.cjs --vault "/path/to/your/ObsidianVault" --symlink

# 4. 可选：在指定目录生成 LLM Wiki 2.0 三部门合成样例库
node scripts/seed-sample-vault.cjs --target "$HOME/Desktop/SummitDesk-Sample-Vault" --install-plugin --force
```

---

## 飞书自建应用前置配置

真机联调前，请在飞书开放平台（[open.feishu.cn](https://open.feishu.cn)）自建应用后台完成：

1. **安全设置 → 重定向 URL**：添加 `http://127.0.0.1:17890/feishu/callback`（端口可在插件设置中修改）。
2. **权限管理 → 开通 8 项最小 User Scope**：
   | Scope | 用途 |
   | --- | --- |
   | `offline_access` | 获取 `refresh_token` 实现无感续期 |
   | `calendar:calendar:readonly` | 获取个人主日历 ID |
   | `calendar:calendar.event:read` | 读取日程与循环例会实例（`instance_view`） |
   | `task:task:read` | 读取「我的任务」与任务详情 |
   | `task:task:write` | 新建任务、勾选完成/重开、修改截止日期、移动分组 |
   | `task:tasklist:read` | 读取任务清单列表 |
   | `task:section:read` | 读取任务清单分组（Section） |
   | `contact:user.base:readonly` | 获取当前用户名与 `open_id` |
3. 发布应用版本后，在插件「飞书集成」设置中填入 App ID / App Secret 并点击授权；凭据仅保存在 `~/.config/summitdesk/credentials.json`（`0600`）。

---

## 开源许可与致谢

- 本项目遵循 [LICENSE](LICENSE)（MIT）。
- 底层多仪表盘与网格底座基于 [carrot-tree/carrot-home](https://github.com/carrot-tree/carrot-home)（2.2.3，MIT）与 [ondreu/Hearth](https://github.com/ondreu/Hearth)（MIT）精简和扩展，署名与许可声明见 [NOTICE.md](NOTICE.md)。
