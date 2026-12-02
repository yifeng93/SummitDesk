# AGENTS.md — SummitDesk 插件仓库开发规则

> **重要区分**：本文件仅约束 **SummitDesk 插件源码仓库**；用户 Obsidian 知识库根目录下另有一份面向知识库 Agent 的标准入口 `AGENTS.md`（由插件脚手架 `buildAgentsMd()` 生成），切勿混淆。

---

## 1. 上下文阅读顺序与省 Token 铁律

1. 按顺序按需阅读：[AGENTS.md](AGENTS.md) → [docs/dev/home-base-hooks.md](docs/dev/home-base-hooks.md) → [README.md](README.md) → [docs/vision.md](docs/vision.md)。
2. **严禁整读大产物文件**：禁止对 `src/home-base.js`（509 KB）、`main.js`、`styles.css` 与只读 `src/styles/base.css` 调用全量 `read_file`；一律先查 `docs/dev/home-base-hooks.md`，确需查证时仅用 `node -e` 或定点搜索截取 ≤ 600 字符。
3. **样式与产物约定**：样式只改 `src/styles/summit.css`（`.sd-*` 前缀并适配 Obsidian 主题变量），绝不编辑只读 `src/styles/base.css`；`main.js` 与 `styles.css` 已通过 `.gitattributes` 标记 `-diff linguist-generated=true`。
4. **测试日志控制**：全量测试输出较长时可先重定向日志再用 `tail -n 40` 读取，避免塞满上下文。

---

## 2. 架构与安全红线（不可违背）

1. **凭据严守 macOS 本机**：飞书 `appId`、`appSecret`、`userAccessToken`、`refreshToken`、`expiresAt`、`openId` **只允许写入 `~/.config/summitdesk/credentials.json`**（目录 `0o700`，文件 `0o600`），严禁写入 `.obsidian/plugins/summit-desk/data.json` 或备份导出 JSON。
2. **日常执行与知识库解耦**：飞书日历与任务仅在内存运行与渲染，**绝对不写回 Obsidian Markdown 笔记**；仅在打开/切回工作台（60s 节流）或手动刷新时拉取，**禁止后台 `setInterval` 轮询**。
3. **飞书写回安全边界**：写操作统一 15s 超时；超时或结果未知必须抛出 `UNCERTAIN_WRITE` 并明确提示用户去飞书核对，**绝不静默重试**；新建任务必须携带 UUID `client_token`。
4. **时间戳单位铁律**：Feishu Calendar v4 的 `start_time`/`end_time` 为**秒级字符串**；Task v2 的 `due.timestamp` 与 `completed_at` 为**毫秒级字符串**。
5. **底座扩展与兼容约束**：
   - 保持 `src/home-base.js` 稳定底座，扩展逻辑写在独立 `src/*.js` 并经 `scripts/build-runtime.cjs` 拼接；共享的 Vault/DOM 辅助方法统一收口在 `src/wiki-contract-core.js`，不在各卡片重复拷贝。
   - 底座内建卡片仅从选择器（`Il`/`Pl`）隐藏，**不动注册表 `ls`/`Jo`** 以维持导入/导出备份校验兼容。
   - `CardDefinition.renderEditor(containerEl, editorModal)` 第一参数是 DOM 容器，第二参数是编辑模态框。
   - 禁止向用户库注入虚拟示例笔记；保留 `ondreu/Hearth` 与 `carrot-tree/carrot-home` 的 MIT `LICENSE` 与 `NOTICE.md`。
   - 前端交互须遵守无 `transition: all`、`prefers-reduced-motion`、`:focus-visible` 焦点环及 `.sd-modal` 弹窗作用域约束。

---

## 3. 统一验证门禁命令

每次修改源码或发布前，必须依次执行以下 5 项命令并确保全部退出码 `0`：

```sh
npm ci
node scripts/build-runtime.cjs
node --check main.js
node scripts/verify-release.cjs
node --test tests/*.test.cjs
```
