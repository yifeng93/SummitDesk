# AGENTS.md — SummitDesk 开发与 Superpowers 协作指南

> **重要区分**：本文件是 **SummitDesk 插件开发仓库**的 Agent 指令；用户 Obsidian 知识库内另有一份面向 Claudian 的 `CLAUDE.md`（由插件脚手架生成），两者用途不同，切勿混淆。

---

## 1. 开工必读顺序

新会话接入本仓库后，按以下顺序阅读上下文：
1. `AGENTS.md`（本文件：工作流、省 Token 铁律与不可妥协的红线）
2. `docs/dev/home-base-hooks.md`（`home-base.js` 压缩底座钩子速查，**免整读大文件**）
3. `docs/superpowers/specs/2026-12-02-summitdesk-mvp-design.md`（MVP 权威设计规格书）
4. `docs/superpowers/plans/2026-12-02-summitdesk-mvp.md`（TDD 任务实施计划，含模型档位建议）
5. `docs/vision.md`（产品愿景与二期边界参考）

---

## 1.5 上下文预算与省 Token 铁律

1. **禁止整读大产物文件**：**严禁**对 `src/home-base.js`（509 KB）、`main.js`（985 KB）、`styles.css`（439 KB）和 `src/styles/base.css`（439 KB）调用全量 `read_file`；一律先查 `docs/dev/home-base-hooks.md`，确需查证时只允许用 `node -e` 或 `grep -o` 定点截取 ≤ 600 字符。
2. **生成产物不进 diff**：`main.js` 与 `styles.css` 已在 `.gitattributes` 标记 `-diff linguist-generated=true`；样式只改 `src/styles/summit.css`，绝不编辑只读的 `src/styles/base.css`。
3. **测试输出只看尾部**：全量测试输出较长时重定向至 `.superpowers/` 临时日志并用 `tail -n 40` 读取，避免把数百行通过日志塞进上下文。

---

## 2. Superpowers 强制工作流（Antigravity Orchestrator 模式）

本仓库采用 **Antigravity 规划统筹（Orchestrator）+ 执行分层** 配合 **Superpowers** 技能流开发：

1. **技能前置检查**：每次会话启动必须先读取并遵守 `~/.gemini/antigravity/skills/using-superpowers/SKILL.md` 及 Antigravity 工具映射 `~/.gemini/antigravity/skills/using-superpowers/references/antigravity-tools.md`（注意：Antigravity 中“创建 todo 列表”对应维护 Task Artifact，而不是 `manage_task`）。
2. **禁止在 `main` 分支直接开发**：开始 Task 1 前，必须先调用 `superpowers:using-git-worktrees` 创建隔离 worktree 与开发分支（推荐 `feat/summitdesk-mvp`）。
3. **默认执行模式（`superpowers:executing-plans`）**：
   - 使用共享 SDD 账本 `.superpowers/sdd/2026-12-02-summitdesk-mvp/progress.md` 记录每个 Task 的完成状态、提交范围、测试命令结果以及任何 `Ruling:`（冲突裁决）。
   - 连续推进 Task 1 → Task 11，不在 Task 之间停下来向用户反复请示“是否继续”（仅遇到破坏性操作、凭据安全风险、跨分支合并/推送或计划彻底不可行时才停下询问）。
4. **任务内铁律**：
   - 每个 Task 开始前加载 `superpowers:test-driven-development`，严格执行 **写失败测试 → 运行确认失败 → 最小实现 → 运行确认通过 → 提交**（RED → GREEN）。
   - 遇到意外报错或测试失败时，必须调用 `superpowers:systematic-debugging` 定位根因，禁止盲目打补丁。
   - 任何声称“完成”或记录账本前，必须先通过 `superpowers:verification-before-completion` 实跑命令并亲眼读取退出码与输出。
5. **全分支收尾审查**：
   - 全部 11 个 Task 完成后，必须调用 `superpowers:requesting-code-review` 派发**一次全分支独立审查**（在 Antigravity 中通过 `invoke_subagent` 使用最高能力模型，传入计划中的 `Review Focus` 5 项高风险清单与账本 `Ruling:` 记录），修复所有 Critical / Important 问题并重跑全量验证门禁后，再调用 `superpowers:finishing-a-development-branch`。

---

## 3. 架构与安全红线（不可违背）

1. **凭据严守 macOS 本机**：飞书 `appId`、`appSecret`、`userAccessToken`、`refreshToken`、`expiresAt`、`openId` **只允许写入 `~/.config/summitdesk/credentials.json`**（目录 `0o700`，文件 `0o600`），严禁写入随 OneDrive 同步的 `.obsidian/plugins/summit-desk/data.json` 或备份导出 JSON。
2. **日常执行与知识库解耦**：飞书日历和任务仅在内存运行与渲染，**绝对不写回 Obsidian Markdown 笔记**；仅在打开/切回工作台（60s 节流）或手动点击刷新时拉取，**禁止后台 `setInterval` 轮询**。
3. **飞书写回安全边界**：所有写操作（创建/更新/移动）15s 超时；超时或结果未知必须抛出 `UNCERTAIN_WRITE` 并明确提示用户去飞书核对，**绝不静默重试**；创建任务必须附带 UUID `client_token`。
4. **时间戳单位铁律**：飞书 Calendar v4 的 `start_time`/`end_time` 为**秒级字符串**；Task v2 的 `due.timestamp` 与 `completed_at` 为**毫秒级字符串**。
5. **底座扩展约束**：
   - 保留 `src/home-base.js` 稳定底座（仅 Task 1b 做最小字面量重命名），新功能写在独立 `src/*.js` 并通过 `scripts/build-runtime.cjs` 拼接进 `main.js`；原样式保留在只读 `src/styles/base.css`，新样式全部写在 `src/styles/summit.css` 并拼接生成 `styles.css`。
   - 卡片瘦身策略：整文件模块彻底删除，但压缩底座内建卡片仅从卡片选择器（`Il`/`Pl`）隐藏，**不动注册表 `ls`/`Jo`** 以保持备份校验兼容。
   - `CardDefinition.renderEditor(containerEl, editorModal)` 第一参数是 DOM 容器，第二参数是编辑模态框，切勿写反。
   - 禁止向用户 Vault 注入虚拟示例笔记；保留 `ondreu/Hearth` 与 `carrot-tree/carrot-home` 的 MIT `LICENSE` 与 `NOTICE.md` 署名。
   - 新 UI 样式统一使用 `.sd-*` 命名前缀并适配 Obsidian 主题 CSS 变量。

---

## 4. 统一验证门禁命令

Task 1 完成根目录迁移后，每次验证或收尾均执行以下命令（全部必须退出码 `0`）：

```sh
npm ci
node scripts/build-runtime.cjs
node --check main.js
node scripts/verify-release.cjs
node --test tests/*.test.cjs
```
