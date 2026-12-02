# SummitDesk（内部开发手册）

**SummitDesk** 是一套运行在 macOS Obsidian 桌面端内的个人工作台插件（基于 `carrot-home 2.2.3` 深度瘦身二开），以**极简单行顶栏（~36px）**释放最大工作区视野，将**飞书日常执行（日历 + 任务，不落盘）**与 **Obsidian 模型无关 LLM Wiki 2.0 知识库（`AGENTS.md` + `_wiki/index.md` + 三类项目 `project_kind` + 审批中心）**统一在多仪表盘界面中。

---

## 目录导航

```text
.
├── AGENTS.md                       # Agent 开工规则、Superpowers 工作流与安全红线
├── CLAUDE.md                       # 指向 AGENTS.md 的入口指针
├── README.md                       # 本开发手册
├── manifest.json / versions.json / package.json / LICENSE / NOTICE.md
├── main.js / styles.css            # 编译产物（由 scripts/build-runtime.cjs 生成）
├── docs/
│   ├── vision.md                   # 项目愿景与二期边界
│   ├── dev/home-base-hooks.md      # src/home-base.js 压缩底座钩子速查
│   └── superpowers/
│       ├── specs/2026-12-02-summitdesk-mvp-design.md   # MVP 权威设计规格书
│       └── plans/2026-12-02-summitdesk-mvp.md          # 11 个 TDD 任务实施计划
├── resources/defaults.json         # 默认日常工作台布局（无示例笔记）
├── scripts/
│   ├── build-runtime.cjs           # 拼接 src/*.js -> main.js 与 styles.css
│   ├── verify-release.cjs          # 清单、安全规则与 CSS 作用域校验
│   ├── install-to-vault.cjs        # 部署三件套到指定 Obsidian 库（不覆盖 data.json）
│   └── seed-sample-vault.cjs       # 生成 LLM Wiki 2.0 三部门样本库（含三类项目、_wiki/index.md、双联动审批提案与预装插件）
├── src/
│   ├── home-base.js                # 精简 Hearth/Carrot 多仪表盘与网格底座
│   ├── summit-brand-and-slim.js    # SummitDesk 品牌、卡片裁剪与无示例首启
│   ├── feishu-credentials.js       # ~/.config/summitdesk/credentials.json (0600) 隔离与防泄漏
│   ├── feishu-auth.js              # 127.0.0.1 OAuth 回调 + 手动兜底 + 单飞续期
│   ├── feishu-api.js               # Calendar v4 & Task v2 客户端（含 UNCERTAIN_WRITE）
│   ├── feishu-tasks-core.js / feishu-tasks-card.js / feishu-calendar-card.js
│   ├── wiki-contract-core.js / wiki-scaffold.js
│   ├── wiki-approval-core.js / wiki-approval-card.js  # Claudian 收件箱 -> _待审批/*.json Diff 审批中心
│   ├── dept-projects-card.js / dept-recent-card.js
│   ├── summit-settings.js          # 飞书集成与知识库契约设置页
│   └── styles/
│       ├── base.css                # 底座原始样式（只读保留）
│       └── summit.css              # SummitDesk 作用域样式（.sd-*）
└── tests/*.test.cjs                # Node 22+ 单元测试与 jsdom E2E 测试
```

---

## 快速开发命令（Node.js 22+）

```sh
# 1. 安装开发依赖（jsdom / moment）
npm ci

# 2. 构建 main.js、检查语法、校验发布规则、跑全量测试
node scripts/build-runtime.cjs
node --check main.js
node scripts/verify-release.cjs
node --test tests/*.test.cjs

# 3. 部署到指定 Obsidian 测试/正式库（不触碰已有 data.json）
node scripts/install-to-vault.cjs --vault "/path/to/your/ObsidianVault"
# 或使用软链方便热重载调试：
node scripts/install-to-vault.cjs --vault "/path/to/your/ObsidianVault" --symlink

# 4. 在桌面生成三部门合成样本库（含预装插件与 5 个预设仪表盘）
node scripts/seed-sample-vault.cjs --target "$HOME/Desktop/SummitDesk-Sample-Vault" --install-plugin --force
```

---

## 飞书自建应用前置配置速查

真机联调前，请在飞书开放平台（[open.feishu.cn](https://open.feishu.cn)）自建应用后台完成：

1. **安全设置 → 重定向 URL**：
   - 添加 `http://127.0.0.1:17890/feishu/callback`（端口可在插件「飞书集成」设置中修改）
2. **权限管理 → 开通用户身份权限（User Scope）**：
   | Scope | 用途 |
   | --- | --- |
   | `offline_access` | 获取 `refresh_token` 实现无感自动续期 |
   | `calendar:calendar:readonly` | 获取个人主日历 ID |
   | `calendar:calendar.event:read` | 读取日程与循环例会实例（`instance_view`） |
   | `task:task:read` | 读取「我的任务」与任务详情 |
   | `task:task:write` | 新建任务、勾选完成/重开、修改截止日期、移动分组 |
   | `task:tasklist:read` | 读取任务清单列表 |
   | `task:section:read` | 读取任务清单下的分组（Section） |
   | `contact:user.base:readonly` | 获取当前用户名与 `open_id`（新建任务默认指派给自己） |
3. 发布一次自建应用版本使权限生效；本机凭据将仅保存在 `~/.config/summitdesk/credentials.json`（`0600`），绝不随 OneDrive 同步。

---

## 核心文档与开源署名

- 开发规范：[AGENTS.md](AGENTS.md)
- 产品愿景：[docs/vision.md](docs/vision.md)
- 设计规格：[docs/superpowers/specs/2026-12-02-summitdesk-mvp-design.md](docs/superpowers/specs/2026-12-02-summitdesk-mvp-design.md)
- 实施计划：[docs/superpowers/plans/2026-12-02-summitdesk-mvp.md](docs/superpowers/plans/2026-12-02-summitdesk-mvp.md)
- 开源致谢：SummitDesk 基于 [carrot-tree/carrot-home](https://github.com/carrot-tree/carrot-home)（2.2.3，MIT）与 [ondreu/Hearth](https://github.com/ondreu/Hearth)（MIT，`Copyright (c) 2026 ondreu`）源码进行精简与扩展，完整保留上游 MIT 许可与署名。
