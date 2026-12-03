/* Pure Obsidian Wiki/LLM knowledge-base contract scanner, sorters, and Markdown/YAML generators. */
const WIKI_EXCLUDED_DIRS = ['_收件箱', '_待审批', '_原始归档', '_wiki', '.obsidian'];
const PROJECT_STATUS_ORDER = ['进行中', '筹备中', '暂停', '已归档'];
const PROJECT_KINDS = ['direction', 'initiative', 'asset'];
const PROJECT_KIND_LABELS = {
  direction: '长期主题',
  initiative: '活动/项目',
  asset: '可复用模块'
};
const KNOWLEDGE_TYPES = ['object', 'case', 'topic', 'decision', 'log', 'thought'];
const VALIDITY_STATES = ['current', 'superseded', 'invalid'];
const PROJECT_ATTACHMENT_EXTS = ['jpg', 'jpeg', 'png', 'pdf', 'txt'];

function createWikiContractCore() {
  function pad2(n) { return String(n).padStart(2, '0'); }

  function formatLocalDate(date = new Date()) {
    const d = date instanceof Date ? date : new Date(date);
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function safeStr(val, fallback = '') {
    if (typeof val === 'string') return val.trim();
    if (typeof val === 'number' || typeof val === 'boolean') return String(val);
    return fallback;
  }

  function normalizeFolder(folder) {
    return String(folder || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  }

  function normalizeProjectKind(raw) {
    const clean = safeStr(raw).toLowerCase();
    return PROJECT_KINDS.includes(clean) ? clean : 'initiative';
  }

  function normalizeStringArray(val) {
    if (Array.isArray(val)) {
      return val.map(v => safeStr(v)).filter(Boolean);
    }
    if (typeof val === 'string') {
      return val.split(/[\n,，]+/).map(v => v.trim()).filter(Boolean);
    }
    return [];
  }

  function isExcludedPath(filePath) {
    const norm = String(filePath || '').replace(/\\/g, '/');
    const parts = norm.split('/').filter(Boolean);
    return parts.some(part => WIKI_EXCLUDED_DIRS.includes(part));
  }

  function isMarkdownFile(file) {
    if (!file || typeof file.path !== 'string') return false;
    return file.extension === 'md' || file.path.toLowerCase().endsWith('.md');
  }

  function getAttachmentExt(file) {
    if (!file || typeof file.path !== 'string') return '';
    const ext = file.extension ? String(file.extension).toLowerCase() : '';
    if (ext) return ext.replace(/^\./, '');
    const m = /\.([a-z0-9]+)$/i.exec(file.path);
    return m ? m[1].toLowerCase() : '';
  }

  function isAttachmentFile(file) {
    const ext = getAttachmentExt(file);
    return PROJECT_ATTACHMENT_EXTS.includes(ext);
  }

  function fileNameOf(file) {
    if (file?.name) return String(file.name);
    return String(file?.path || '').split('/').pop() || '';
  }

  function isAttachmentLinked(att, overview) {
    const links = Array.isArray(overview?.links)
      ? overview.links
      : Array.isArray(overview?.cache?.links)
        ? overview.cache.links
        : [];
    const targetName = att.name.toLowerCase();
    const targetBase = att.basename.toLowerCase();
    const targetPath = att.path.toLowerCase();
    return links.some((entry) => {
      const link = String(entry?.link || entry || '').split('#')[0].split('|')[0].trim().toLowerCase();
      if (!link) return false;
      return link === targetName || link === targetBase || link === targetPath || link.endsWith('/' + targetName);
    });
  }

  function getFrontmatter(file) {
    const fm = file?.frontmatter || file?.cache?.frontmatter;
    return fm && typeof fm === 'object' && !Array.isArray(fm) ? fm : {};
  }

  function resolveUpdatedInfo(fm, file) {
    const raw = safeStr(fm.updated);
    if (raw) {
      const parsed = Date.parse(raw);
      return {
        updated: raw,
        sortMs: Number.isFinite(parsed) ? parsed : Number(file?.stat?.mtime || 0)
      };
    }
    const mtime = Number(file?.stat?.mtime || 0);
    return {
      updated: mtime > 0 ? formatLocalDate(mtime) : '',
      sortMs: mtime
    };
  }

  function dirOf(filePath) {
    const idx = filePath.lastIndexOf('/');
    return idx >= 0 ? filePath.slice(0, idx) : '';
  }

  function baseNameOf(file) {
    if (file?.basename) return String(file.basename);
    const name = String(file?.path || '').split('/').pop() || '';
    return name.replace(/\.md$/i, '');
  }

  function collectDepartmentProjects(files, deptFolder, sortBy = 'default') {
    const dept = normalizeFolder(deptFolder);
    if (!dept) return [];
    const prefix = `${dept}/`;
    const list = Array.isArray(files) ? files : [];

    const deptFiles = list.filter((file) => {
      if (!isMarkdownFile(file)) return false;
      if (!file.path.startsWith(prefix)) return false;
      if (isExcludedPath(file.path)) return false;
      const fm = getFrontmatter(file);
      if (safeStr(fm.review_status) === 'draft') return false;
      return true;
    });

    const deptAttachments = list.filter((file) => {
      if (isMarkdownFile(file)) return false;
      if (!file?.path?.startsWith(prefix)) return false;
      if (isExcludedPath(file.path)) return false;
      return isAttachmentFile(file);
    });

    const overviews = deptFiles.filter(f => safeStr(getFrontmatter(f).type) === 'project_overview');

    const projects = overviews.map((overview) => {
      const fm = getFrontmatter(overview);
      const projectDir = dirOf(overview.path);
      const projectDirPrefix = projectDir ? `${projectDir}/` : prefix;
      const fallbackName = projectDir ? projectDir.split('/').pop() : baseNameOf(overview);
      const projectName = safeStr(fm.project) || fallbackName;
      const rawStatus = safeStr(fm.status);
      const status = PROJECT_STATUS_ORDER.includes(rawStatus) ? rawStatus : '进行中';
      const { updated, sortMs } = resolveUpdatedInfo(fm, overview);

      const subNotes = deptFiles
        .filter((f) => {
          if (f.path === overview.path) return false;
          if (!f.path.startsWith(projectDirPrefix)) return false;
          return safeStr(getFrontmatter(f).type) !== 'project_overview';
        })
        .map((f) => {
          const sfm = getFrontmatter(f);
          const noteType = KNOWLEDGE_TYPES.includes(safeStr(sfm.type)) ? safeStr(sfm.type) : 'topic';
          const validity = VALIDITY_STATES.includes(safeStr(sfm.validity)) ? safeStr(sfm.validity) : 'current';
          const info = resolveUpdatedInfo(sfm, f);
          return {
            file: f,
            path: f.path,
            basename: baseNameOf(f),
            type: noteType,
            validity,
            summary: safeStr(sfm.summary),
            updated: info.updated,
            sortMs: info.sortMs
          };
        })
        .sort((a, b) => b.sortMs - a.sortMs || a.basename.localeCompare(b.basename, 'zh-CN'));

      const attachments = deptAttachments
        .filter((f) => f.path.startsWith(projectDirPrefix))
        .map((f) => {
          const name = fileNameOf(f);
          const ext = getAttachmentExt(f);
          const basename = f.basename ? String(f.basename) : name.replace(/\.[^.]+$/, '');
          return {
            file: f,
            path: f.path,
            name,
            basename,
            ext,
            mtime: Number(f?.stat?.mtime || 0)
          };
        })
        .sort((a, b) => b.mtime - a.mtime || a.name.localeCompare(b.name, 'zh-CN'));

      const unlinkedAttachments = attachments.filter(att => !isAttachmentLinked(att, overview));
      const projectKind = normalizeProjectKind(fm.project_kind);
      const usedModules = normalizeStringArray(fm.used_modules);

      return {
        file: overview,
        overviewPath: overview.path,
        projectDir,
        department: safeStr(fm.department) || dept,
        project: projectName,
        projectKind,
        usedModules,
        status,
        pinned: fm.pinned === true,
        summary: safeStr(fm.summary),
        progress: safeStr(fm.progress),
        nextStep: safeStr(fm.next_step),
        updated,
        sortMs,
        subNotes,
        subNoteCount: subNotes.length,
        attachments,
        attachmentCount: attachments.length,
        unlinkedAttachments
      };
    });

    projects.sort((a, b) => {
      if (sortBy === 'updated') {
        return b.sortMs - a.sortMs || a.project.localeCompare(b.project, 'zh-CN');
      }
      if (sortBy === 'name') {
        return a.project.localeCompare(b.project, 'zh-CN');
      }
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const rankA = PROJECT_STATUS_ORDER.indexOf(a.status);
      const rankB = PROJECT_STATUS_ORDER.indexOf(b.status);
      if (rankA !== rankB) return rankA - rankB;
      return b.sortMs - a.sortMs || a.project.localeCompare(b.project, 'zh-CN');
    });

    return projects;
  }

  function collectDepartmentRecentNotes(files, deptFolder, { includeOverviews = false, includeInactive = false, limit = 12 } = {}) {
    const dept = normalizeFolder(deptFolder);
    if (!dept) return [];
    const prefix = `${dept}/`;
    const list = Array.isArray(files) ? files : [];

    const items = [];
    for (const file of list) {
      if (!isMarkdownFile(file)) continue;
      if (!file.path.startsWith(prefix)) continue;
      if (isExcludedPath(file.path)) continue;
      const fm = getFrontmatter(file);
      if (safeStr(fm.review_status) === 'draft') continue;
      const rawType = safeStr(fm.type);
      if (!includeOverviews && rawType === 'project_overview') continue;
      const rawValidity = safeStr(fm.validity);
      const validity = VALIDITY_STATES.includes(rawValidity) ? rawValidity : 'current';
      if (!includeInactive && validity !== 'current') continue;
      const { updated, sortMs } = resolveUpdatedInfo(fm, file);
      const rel = file.path.slice(prefix.length);
      const fallbackProject = rel.includes('/') ? rel.split('/')[0] : dept;
      items.push({
        file,
        path: file.path,
        basename: baseNameOf(file),
        type: rawType || 'note',
        project: safeStr(fm.project) || fallbackProject,
        validity,
        summary: safeStr(fm.summary),
        updated,
        sortMs,
        mtime: Number(file?.stat?.mtime || 0)
      });
    }

    items.sort((a, b) => b.sortMs - a.sortMs || b.mtime - a.mtime || a.basename.localeCompare(b.basename, 'zh-CN'));
    return items.slice(0, Math.max(1, Number(limit) || 12));
  }

  function yamlQuote(val) {
    return JSON.stringify(String(val ?? '').replace(/\r?\n/g, ' ').trim());
  }

  function buildConventionsMarkdown() {
    return `# 知识库规范（LLM Wiki 2.0 模型无关契约）

> 本文件由 SummitDesk 初始化/升级维护，定义知识库的目录边界、三类项目模型、活动→模块双向沉淀规范、全局目录 \`_wiki/index.md\` 与标准化审批入库协议。**任何大模型（Claude / Gemini / Codex / 本地模型）接入本库均须遵守本契约。**

## 1. 目录边界与系统文件

- \`AGENTS.md\`：全库模型无关标准入口（\`CLAUDE.md\` / \`GEMINI.md\` 为其轻指针）。
- \`_wiki/index.md\`：**全局总目录地图**（由 SummitDesk 在新建、同步附件与审批入库时确定性自动重建；任何大模型问答或编译前必须先读此目录）。
- \`_wiki/LOCAL_RULES.md\`：本知识库专属规则（如隐私脱敏名单、跨文档联动明细）；**插件「升级契约」时严格保留不覆盖**。
- \`_wiki/CONVENTIONS.md\` & \`_wiki/log.md\`：本契约规范与倒序操作日志。
- \`_收件箱/\`：日常口述逐字稿、会议速记与碎片纯文字素材（\`.md\`/\`.txt\`），等待大模型编译。
- \`_待审批/\`：大模型生成的结构化 JSON 审批提案（\`<proposal_id>.json\`），由 SummitDesk「审批中心」渲染 Diff 与入库。**审批通过或拒绝后立即删除临时 JSON，并在 \`_wiki/log.md\` 记录归档。**
- \`_原始归档/\`：已审批入库的原始 \`_收件箱/\` 素材归档处（被拒绝且选择归档的进入 \`_原始归档/已拒绝/\`）。
- \`.obsidian/\`：Obsidian 插件与工作区配置目录。
- 以上系统目录以及任何 \`review_status: draft\` 笔记均不进入业务项目扫描。

## 2. 三类项目模型（\`project_kind\`）与附件约定

根目录按部门组织（如 \`社群/\`、\`后勤/\`、\`IT/\`、\`可复用资产/\`），部门下保持两级扁平结构 \`<部门>/<项目>/<项目>.md\`（同名总览页，兼容历史 \`_项目总览.md\`，统一以 \`type: project_overview\` 识别），通过 Frontmatter 中的 \`project_kind\` 区分三种形态（缺失时默认视为 \`initiative\`）：

1. \`direction\`（**长期主题**）：如「社群整体发展与思考」「组织AI工具链与知识库演进规划」，承载长期命题、策略思考与年度决策。
2. \`initiative\`（**活动/交付项目**）：如「2026春季校友沙龙」，承载具体方案、预算结算、学员反馈、附件及 \`used_modules\`（双链引用所复用的模块）。
3. \`asset\`（**可复用模块/资产**）：如「模块-破冰工作坊」，承载标准执行要点与 **\`## 历次活动应用记录表\`**；部门专属模块放本部门，跨部门通用资产放 \`可复用资产/\`。

\`\`\`yaml
---
type: project_overview
project_kind: initiative # direction | initiative | asset
department: "社群"
project: "2026春季校友沙龙"
status: 进行中 # 进行中 | 筹备中 | 暂停 | 已归档
pinned: false
used_modules:
  - "[[模块-破冰工作坊]]"
summary: "一句话说明项目目标"
progress: "当前阶段进展"
next_step: "下一步行动"
updated: 2026-12-02
---
\`\`\`

- **项目附件（\`附件/\`）**：人工放入 \`<部门>/<项目>/附件/\` 的 \`.jpg\` / \`.png\` / \`.pdf\` / \`.txt\` 文件，须在项目总览页（\`<项目>.md\`）的 \`## 项目附件\` 小节与相关知识页中用 \`[[附件名.ext]]\` 建立双链。SummitDesk 部门卡片会自动检测未关联附件并提供一键同步。

## 3. 知识页分类、时效性（\`validity\`）与双向沉淀原则

具体知识页存放在所属项目目录下，遵循**单一主归属原则**（跨项目关联通过 \`[[双链]]\` 表达）：

- \`type\` 可选值：\`object\`（对象/实体）、\`case\`（案例）、\`topic\`（专题/方法论）、\`decision\`（决策记录）、\`log\`（日志/复盘）、\`thought\`（思考/洞察）
- \`validity\` 可选值：
  - \`current\`：当前有效（默认）
  - \`superseded\`：已被新结论/新方案替代（不删档，正文标注替代去向）
  - \`invalid\`：已失效/作废
- **活动→模块双向复利沉淀原则**：每当处理包含活动学员反馈或执行复盘的素材时，大模型必须在**同一份审批提案**中同时生成多个联动 \`actions\`：既更新该活动项目（\`initiative\`）下的反馈/复盘页，又向对应 \`asset\` 模块总览页的 \`## 历次活动应用记录表\` 追加一行历史效果记录。

\`\`\`yaml
---
type: decision
department: "社群"
project: "2026春季校友沙龙"
validity: current
summary: "一句话概括结论"
updated: 2026-12-02
---
\`\`\`

## 4. 标准化审批提案 JSON 协议（\`_待审批/<proposal_id>.json\`）

当用户对任意大模型发出 **「处理新信息」** 口令时，模型先阅读 \`_wiki/index.md\`，再读取 \`_收件箱/\` 尚未生成提案的素材，在 \`_待审批/\` 下写入 JSON 提案（**严禁直接修改正式知识页或移动 \`_收件箱/\` 原件**）：

\`\`\`json
{
  "proposal_id": "prop-YYYYMMDD-slug",
  "status": "pending",
  "source_file": "_收件箱/原始文件名.txt",
  "source_summary": "一句话概括原始素材要点",
  "created_at": "2026-12-02 14:30:00",
  "updated_at": "2026-12-02 14:30:00",
  "revision": 1,
  "feedback_history": [],
  "actions": [
    {
      "action_id": "act-1",
      "operation": "CREATE | UPDATE",
      "target_path": "部门/项目/文档名.md",
      "department": "社群 | 后勤 | IT | 可复用资产",
      "ai_summary": "一句话说明新建或修改原因",
      "conflict_warning": null,
      "original_sha256": "UPDATE 时必填目标文件当前 SHA-256（用于防覆盖校验），CREATE 为 null",
      "proposed_content": "完整 Markdown（含规范 YAML 与 [[双链]]）；UPDATE 时也可改用 edits 数组",
      "edits": null,
      "enabled": true
    }
  ]
}
\`\`\`

当用户在 SummitDesk 点击「打回重编」并下达 **「按批注重编」** 时，大模型读取 \`status: "needs_rewrite"\` 的 JSON 中的 \`feedback_history\`，修订 \`actions\`、刷新 \`original_sha256\`、递增 \`revision\` 并把 \`status\` 改回 \`"pending"\`。

## 5. 知识库体检（Lint）规范

当用户发出 **「知识库体检」** 口令时，可先建议用户在 SummitDesk 运行「知识库一键体检」获取确定性扫描结果，或结合 \`_wiki/index.md\` 执行只读健康审计并向用户输出体检报告（如需修复则生成 \`_待审批/*.json\`）：
1. 检查根目录游离/空文件、断链 \`[[...]]\` 与 \`_wiki/index.md\` 中标注「未挂链 N 个」的项目附件；
2. 检查已落地 \`initiative\` 的 \`used_modules\` 是否都能在全库 \`asset\` 模块中找到，并核对对应模块 \`## 历次活动应用记录表\` 是否遗漏该次活动效果沉淀；
3. 检查同主题笔记是否存在未标 \`superseded\` 的口径冲突，以及长期挂起的「待核验/待补录」项。

## 6. 迭代版本记录与替代标注边界

- 发生实质口径变更时，**禁止在知识页正文堆积 AI 修订流水账**；若新方案根本替代旧版，保留旧页并改 \`validity: superseded\`（首行注明替代去向）；若就地迭代，文末仅留 1 行/次的精简「关键决策变更」（日期 + 变更结论），完整审批轨迹统一记入 \`_wiki/log.md\`。
- 组织级隐私脱敏、实名名单与全库联动细则见 \`_wiki/LOCAL_RULES.md\`（若存在）。
`;
  }

  function buildLocalRulesMarkdown() {
    return `# _wiki/LOCAL_RULES.md — 本库专属规则（升级契约时保留）

> 本文件由知识库所有者自行维护，SummitDesk 执行「同步/升级知识库契约」时**绝不覆盖**。可将组织级隐私脱敏名单、跨部门口径联动检查表或特定书写规范写在此处。

## 一、人名与隐私脱敏规则
- （按需填写：哪些内部工作人员/嘉宾可实名，哪些普通参与者反馈必须匿名脱敏。）

## 二、口径联动检查清单
- （按需填写：改动某类战略/预算/模块时，需联动核对哪些关联文档与总览页。）
`;
  }

  function buildAgentsMd() {
    return `# AGENTS.md — 跨模型知识库标准工作入口

本知识库遵循 **LLM Wiki 2.0** 模型无关契约。无论你使用 Claude、Gemini、Codex、Cursor 还是本地开源 Agent，开始任何任务前请按以下顺序先读取上下文：
1. \`@_wiki/CONVENTIONS.md\`（目录边界、三类项目 \`project_kind\`、YAML 与 JSON 协议）
2. \`@_wiki/index.md\`（全库项目总目录与跨部门可复用模块速查表）
3. \`@_wiki/LOCAL_RULES.md\`（若存在：本库专属隐私脱敏与全库联动规则，插件升级时保留）

## 一、日常检索与问答规则
1. **先查地图再精读**：优先依据 \`_wiki/index.md\` 定位相关部门/项目/可复用模块与 \`validity: current\` 现行知识页，不盲目全库扫描，也不引用 \`_收件箱/\`、\`_待审批/\`、\`_原始归档/\`、\`_wiki/\` 或 \`review_status: draft\`。
2. **区分三类项目语义**：\`direction\`（长期主题/发展思考）、\`initiative\`（具体活动/交付，关注方案/预算/反馈/\`used_modules\`）、\`asset\`（可复用模块，关注标准要点与 \`## 历次活动应用记录表\`）。
3. **感知项目附件**：回答项目细节时结合项目总览页（\`<项目>.md\`，兼容历史 \`_项目总览.md\`）的 \`## 项目附件\` 及同目录 \`附件/\` 下的 \`.jpg\`/\`.png\`/\`.pdf\`/\`.txt\`；新建或更新知识页提及附件时使用 \`[[文件名.ext]]\` 双链。
4. **单一真源**：飞书日历与任务在 SummitDesk 工作台直连管理，不批量转存为笔记。

## 二、收到「处理新信息」口令时（Inbox → 审批提案）
1. 检查 \`_收件箱/\` 中尚无对应 \`_待审批/*.json\` 的 \`.md\` / \`.txt\` 文件。
2. 结合 \`_wiki/index.md\`、所属项目总览页与相关正式页判断归属与口径冲突；若新信息推翻旧结论/预算/评级，填写 \`conflict_warning\`。
3. **双向复利沉淀**：若素材涉及某次活动（\`initiative\`）的学员反馈或执行复盘，须在同一份提案 \`actions\` 中**同步更新活动反馈页与所用模块（\`asset\`）的 \`## 历次活动应用记录表\`**。
4. 只写 \`_待审批/prop-YYYYMMDD-<slug>.json\`（\`UPDATE\` 必须计算 \`original_sha256\`），**严禁直接修改正式目录或移动 \`_收件箱/\` 原件**。

## 三、收到「按批注重编」口令时
1. 扫描 \`_待审批/*.json\` 中 \`status === "needs_rewrite"\` 的提案。
2. 按 \`feedback_history\` 最新批注修订 \`actions\`、刷新 \`original_sha256\`、递增 \`revision\` 并将 \`status\` 改回 \`"pending"\`。

## 四、收到「知识库体检」口令时
1. 对照 \`_wiki/CONVENTIONS.md\` 第 5 节执行断链、未挂链附件、\`used_modules\` 漏记反馈表、以及未标 \`superseded\` 口径冲突审计，并输出修复建议（必要时生成 \`_待审批/\` 提案）。

## 五、精简演进与替代标注
1. 发生实质口径变更时，禁止在正文堆积冗长 AI 修订流水账；根本替代旧版时保留旧页并将 \`validity\` 改为 \`superseded\`（首行注明替代去向）；就地演进时文末仅留 1 行/次「关键决策变更」，完整记录见 \`_wiki/log.md\`。
`;
  }

  function buildClaudeMd() {
    return `# CLAUDE.md — Claude 接入指针

请在进行问答或整理前先读取并严格遵循 \`@AGENTS.md\`、\`@_wiki/CONVENTIONS.md\` 与 \`@_wiki/index.md\`。

- **日常问答**：先查 \`_wiki/index.md\`，优先引用 \`validity: current\` 页面并忽略 \`_收件箱/\`、\`_待审批/\`、\`_原始归档/\` 与草稿。
- **「处理新信息」**：编译 \`_收件箱/\` 到 \`_待审批/prop-*.json\`（附带活动/模块双向更新，严禁越权改正式笔记）。
- **「按批注重编」 / 「知识库体检」**：均按 \`@AGENTS.md\` 第 3、4 节规范执行。
`;
  }

  function buildGeminiMd() {
    return `# GEMINI.md — Gemini 接入指针

请在进行问答或整理前先读取并严格遵循 \`@AGENTS.md\`、\`@_wiki/CONVENTIONS.md\` 与 \`@_wiki/index.md\`。

- **日常问答**：先查 \`_wiki/index.md\`，优先引用 \`validity: current\` 页面并忽略 \`_收件箱/\`、\`_待审批/\`、\`_原始归档/\` 与草稿。
- **「处理新信息」**：编译 \`_收件箱/\` 到 \`_待审批/prop-*.json\`（附带活动/模块双向更新，严禁越权改正式笔记）。
- **「按批注重编」 / 「知识库体检」**：均按 \`@AGENTS.md\` 第 3、4 节规范执行。
`;
  }

  function buildInitialLogMarkdown() {
    return `# 知识库入库与审批日志

> 本文件由 SummitDesk「审批中心」按时间倒序自动维护，记录每次审批入库、跳过、拒绝与归档明细。

`;
  }

  function buildProjectOverviewMarkdown({
    department,
    project,
    projectKind = 'initiative',
    status = '进行中',
    summary = '',
    progress = '',
    nextStep = '',
    usedModules = [],
    updated = formatLocalDate()
  }) {
    const safeStatus = PROJECT_STATUS_ORDER.includes(status) ? status : '进行中';
    const safeKind = normalizeProjectKind(projectKind);
    const modules = normalizeStringArray(usedModules);
    const modulesYaml = (safeKind === 'initiative' || modules.length > 0)
      ? (modules.length
        ? `\nused_modules:\n${modules.map(m => `  - ${yamlQuote(m)}`).join('\n')}`
        : '\nused_modules: []')
      : '';
    const title = String(project || '').replace(/[\r\n]/g, ' ').trim();
    const introBlock = summary ? `${summary}\n\n` : '';

    let body = '';
    if (safeKind === 'direction') {
      body = `## 核心命题与长期脉络\n\n${introBlock}## 核心知识页\n\n## 项目附件\n\n`;
    } else if (safeKind === 'asset') {
      body = `## 模块定位与适用场景\n\n${introBlock}## 标准执行要点\n\n## 历次活动应用记录表\n\n| 活动 | 日期 | 规模 | 反馈与效果 | 翻车点与改进 |\n| --- | --- | --- | --- | --- |\n\n## 核心知识页\n\n## 项目附件\n\n`;
    } else {
      const moduleLines = modules.length ? `${modules.map(m => `- ${m}`).join('\n')}\n\n` : '';
      body = `## 项目背景与目标\n\n${introBlock}## 复用模块与关联资产\n\n${moduleLines}## 关键数据与反馈沉淀\n\n## 核心知识页\n\n## 项目附件\n\n`;
    }

    return `---
type: project_overview
project_kind: ${safeKind}
department: ${yamlQuote(department)}
project: ${yamlQuote(project)}
status: ${safeStatus}
pinned: false${modulesYaml}
summary: ${yamlQuote(summary)}
progress: ${yamlQuote(progress)}
next_step: ${yamlQuote(nextStep)}
updated: ${yamlQuote(updated)}
---

# ${title}

${body}`;
  }

  function escapeCell(text) {
    return String(text || '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').trim() || '—';
  }

  function collectDepartmentBundles(activeFiles) {
    const priorityDepts = ['社群', '后勤', 'IT', '可复用资产'];
    const deptSet = new Set();
    for (const f of activeFiles) {
      const norm = String(f.path).replace(/\\/g, '/');
      if (!norm.includes('/')) continue;
      const top = norm.split('/')[0];
      if (!top || top === '工作日志') continue;
      deptSet.add(top);
    }
    const departments = [...deptSet].sort((a, b) => {
      const ia = priorityDepts.indexOf(a);
      const ib = priorityDepts.indexOf(b);
      if (ia !== -1 || ib !== -1) {
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      }
      return a.localeCompare(b, 'zh-CN');
    });
    return departments.map((dept) => ({
      dept,
      projects: collectDepartmentProjects(activeFiles, dept, 'default')
    }));
  }

  function buildWikiIndexMarkdown(files, { generatedAt = formatLocalDate() } = {}) {
    const list = Array.isArray(files) ? files : [];
    const activeFiles = list.filter((f) => {
      if (!f || typeof f.path !== 'string') return false;
      if (isExcludedPath(f.path)) return false;
      const fm = getFrontmatter(f);
      if (safeStr(fm.review_status) === 'draft') return false;
      return true;
    });

    const deptBundles = collectDepartmentBundles(activeFiles);
    const allProjects = deptBundles.flatMap(b => b.projects);
    const allAssets = allProjects.filter(p => p.projectKind === 'asset');
    const totalCurrentNotes = allProjects.reduce((acc, p) => acc + p.subNotes.filter(n => n.validity === 'current').length, 0);
    const totalAttachments = allProjects.reduce((acc, p) => acc + p.attachmentCount, 0);
    const totalUnlinked = allProjects.reduce((acc, p) => acc + p.unlinkedAttachments.length, 0);

    const lines = [
      '# 知识库全局总目录（_wiki/index.md）',
      '',
      `> 最近重建：${generatedAt} ｜ 由 SummitDesk 自动维护。任何大模型（Claude / Gemini / Codex / 本地模型）回答问题或处理 \`_收件箱/\` 前请先通读本页定位目标文档。`,
      '',
      `- **全库概览**：${deptBundles.length} 个部门 ｜ ${allProjects.length} 个项目/主题 ｜ ${allAssets.length} 个可复用模块 ｜ ${totalCurrentNotes} 篇现行知识页 ｜ ${totalAttachments} 个附件${totalUnlinked ? `（其中未挂链 ${totalUnlinked} 个）` : ''}`,
      '',
      '## 跨部门可复用模块速查表',
      ''
    ];

    if (allAssets.length) {
      lines.push('| 模块 | 归属部门 | 状态 | 一句话定位 |');
      lines.push('| --- | --- | --- | --- |');
      for (const asset of allAssets) {
        lines.push(`| [[${asset.overviewPath}\\|${escapeCell(asset.project)}]] | ${escapeCell(asset.department)} | ${escapeCell(asset.status)} | ${escapeCell(asset.summary)} |`);
      }
    } else {
      lines.push('_暂无标记为 `project_kind: asset` 的可复用模块。_');
    }
    lines.push('');

    for (const { dept, projects } of deptBundles) {
      lines.push(`## 部门：${dept}`);
      lines.push('');
      if (!projects.length) {
        lines.push('_暂无 `type: project_overview` 项目。_', '');
        continue;
      }
      for (const kind of PROJECT_KINDS) {
        const group = projects.filter(p => p.projectKind === kind);
        if (!group.length) continue;
        lines.push(`### ${PROJECT_KIND_LABELS[kind]} (${kind})`);
        lines.push('');
        for (const p of group) {
          const attNote = p.attachmentCount
            ? ` · 附件 ${p.attachmentCount} 个${p.unlinkedAttachments.length ? `（未挂链 ${p.unlinkedAttachments.length} 个）` : ''}`
            : '';
          const modNote = p.usedModules.length ? ` · 复用模块：${p.usedModules.join('、')}` : '';
          if (p.status === '已归档') {
            const subCountNote = p.subNotes.length ? ` · 含 ${p.subNotes.length} 篇归档页` : '';
            lines.push(`- **[[${p.overviewPath}|${p.project}]]** \`${p.status}\`${p.summary ? ` — ${p.summary}` : ''}${subCountNote}${attNote}`);
            continue;
          }
          lines.push(`- **[[${p.overviewPath}|${p.project}]]** \`${p.status}\`${p.summary ? ` — ${p.summary}` : ''}${modNote}${attNote}`);
          const activeSubs = p.subNotes.filter(n => n.validity === 'current');
          for (const sub of activeSubs) {
            lines.push(`  - [${sub.type}] [[${sub.path}|${sub.basename}]]${sub.summary ? ` — ${sub.summary}` : ''}`);
          }
          const inactiveCount = p.subNotes.length - activeSubs.length;
          if (inactiveCount > 0) {
            lines.push(`  - _（另有 ${inactiveCount} 篇已替代/已失效历史页）_`);
          }
        }
        lines.push('');
      }
    }

    const workLogs = activeFiles
      .filter(f => isMarkdownFile(f) && String(f.path).replace(/\\/g, '/').startsWith('工作日志/'))
      .map((f) => {
        const fm = getFrontmatter(f);
        const info = resolveUpdatedInfo(fm, f);
        return { path: f.path, basename: baseNameOf(f), summary: safeStr(fm.summary), updated: info.updated, sortMs: info.sortMs };
      })
      .sort((a, b) => b.sortMs - a.sortMs || b.basename.localeCompare(a.basename, 'zh-CN'))
      .slice(0, 10);

    if (workLogs.length) {
      lines.push('## 近期工作日志', '');
      for (const lg of workLogs) {
        lines.push(`- [[${lg.path}|${lg.basename}]]${lg.summary ? ` — ${lg.summary}` : ''}`);
      }
      lines.push('');
    }

    return lines.join('\n');
  }

  function buildKnowledgeNoteMarkdown({
    type = 'topic',
    department,
    project,
    title,
    summary = '',
    validity = 'current',
    updated = formatLocalDate()
  }) {
    const safeType = KNOWLEDGE_TYPES.includes(type) ? type : 'topic';
    const safeValidity = VALIDITY_STATES.includes(validity) ? validity : 'current';
    return `---
type: ${safeType}
department: ${yamlQuote(department)}
project: ${yamlQuote(project)}
validity: ${safeValidity}
summary: ${yamlQuote(summary)}
updated: ${yamlQuote(updated)}
---

# ${String(title || '').replace(/[\r\n]/g, ' ').trim()}

${summary ? '> ' + summary.replace(/[\r\n]/g, ' ').trim() + '\n\n' : ''}## 正文

`;
  }

  function appendSectionLines(content, headingText, lines) {
    const cleanLines = (Array.isArray(lines) ? lines : []).filter(Boolean);
    if (!cleanLines.length) return content;
    const escapedHeading = headingText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const headingRe = new RegExp(`^##\\s+${escapedHeading}\\s*$`, 'm');
    const match = headingRe.exec(content);
    const block = cleanLines.join('\n');
    if (!match) {
      const sep = content.endsWith('\n') ? '' : '\n';
      return `${content}${sep}\n## ${headingText}\n\n${block}\n`;
    }
    const afterHeadingIdx = match.index + match[0].length;
    const rest = content.slice(afterHeadingIdx);
    const nextHeadingMatch = /\n##\s+/.exec(rest);
    if (nextHeadingMatch) {
      const insertAt = afterHeadingIdx + nextHeadingMatch.index;
      const before = content.slice(0, insertAt).replace(/\s*$/, '');
      const after = content.slice(insertAt);
      return `${before}\n${block}\n${after}`;
    }
    const trimmed = content.replace(/\s*$/, '');
    return `${trimmed}\n${block}\n`;
  }

  function hasWikiLink(content, targetName) {
    const clean = String(targetName || '').trim();
    if (!clean) return false;
    const escaped = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\[\\[${escaped}(?:\\||\\]\\])`).test(content);
  }

  function appendBacklinkToOverview(content, noteName) {
    const cleanName = String(noteName || '').replace(/\.md$/i, '').trim();
    if (!cleanName || hasWikiLink(content, cleanName)) return content;
    return appendSectionLines(content, '核心知识页', [`- [[${cleanName}]]`]);
  }

  function appendAttachmentsToOverview(content, attachments = []) {
    const toAppend = [];
    for (const att of Array.isArray(attachments) ? attachments : []) {
      const attName = typeof att === 'string' ? att.trim() : String(att?.name || '').trim();
      if (attName && !hasWikiLink(content, attName)) {
        toAppend.push(`- [[${attName}]]`);
      }
    }
    return toAppend.length ? appendSectionLines(content, '项目附件', toAppend) : content;
  }

  async function ensureVaultFolder(vault, folderPath, normalize = (p) => String(p || '')) {
    const clean = normalize(folderPath).replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    let cur = '';
    for (const part of clean.split('/').filter(Boolean)) {
      cur = cur ? `${cur}/${part}` : part;
      if (!(await vault.adapter.exists(cur))) {
        try { await vault.createFolder(cur); }
        catch (error) { if (!(await vault.adapter.exists(cur))) throw error; }
      }
    }
  }

  async function writeVaultFile(vault, filePath, content, normalize = (p) => String(p || '')) {
    const norm = normalize(filePath);
    const slash = norm.lastIndexOf('/');
    if (slash > 0) await ensureVaultFolder(vault, norm.slice(0, slash), normalize);
    const existing = vault.getAbstractFileByPath?.(norm);
    if (existing && typeof vault.modify === 'function') {
      await vault.modify(existing, content);
      return existing;
    }
    if (await vault.adapter?.exists?.(norm) && typeof vault.adapter?.write === 'function') {
      await vault.adapter.write(norm, content);
      return vault.getAbstractFileByPath?.(norm) || null;
    }
    if (typeof vault.create === 'function') return vault.create(norm, content);
    if (typeof vault.adapter?.write === 'function') await vault.adapter.write(norm, content);
    return null;
  }

  function findOverviewFile(app, folderOrFilePath, isFilePath = false, normalize = (p) => String(p || '')) {
    const raw = String(folderOrFilePath || '');
    const dir = isFilePath
      ? (raw.includes('/') ? raw.slice(0, raw.lastIndexOf('/')) : '')
      : normalize(raw).replace(/\/+$/, '');
    if (!dir) return null;
    const prefix = `${dir}/`;
    for (const f of app?.vault?.getMarkdownFiles?.() || []) {
      if (f.path.startsWith(prefix) && app.metadataCache?.getFileCache?.(f)?.frontmatter?.type === 'project_overview') {
        return f;
      }
    }
    const dirName = dir.split('/').pop();
    return app?.vault?.getAbstractFileByPath?.(`${prefix}${dirName}.md`)
      || app?.vault?.getAbstractFileByPath?.(`${prefix}_项目总览.md`)
      || null;
  }

  function auditWikiHealth(files) {
    const list = Array.isArray(files) ? files : [];
    const ENTRY_FILES = new Set(['AGENTS.md', 'CLAUDE.md', 'GEMINI.md']);
    const PENDING_RE = /(待核验|待补录|待确认|待补|\bTODO\b|\bTBD\b)/g;

    const emptyOrRootStray = [];
    const brokenLinks = [];
    const unlinkedAttachments = [];
    const pendingMarkers = [];
    const moduleSyncIssues = [];

    const activeFiles = [];
    const allRelSet = new Set();
    const allBasenameSet = new Set();

    for (const f of list) {
      if (!f || typeof f.path !== 'string') continue;
      const norm = String(f.path).replace(/\\/g, '/');
      if (isExcludedPath(norm)) continue;
      const name = fileNameOf(f);
      if (name.startsWith('.')) continue;

      if (Number(f?.stat?.size) === 0) {
        emptyOrRootStray.push({ path: norm, reason: '空文件 (0B)' });
      } else if (!norm.includes('/') && !ENTRY_FILES.has(norm)) {
        emptyOrRootStray.push({ path: norm, reason: '根目录游离文件' });
      }

      const fm = getFrontmatter(f);
      if (safeStr(fm.review_status) === 'draft') continue;
      activeFiles.push(f);

      allRelSet.add(norm);
      if (isMarkdownFile(f)) {
        allRelSet.add(norm.replace(/\.md$/i, ''));
        allBasenameSet.add(baseNameOf(f));
      }
      allBasenameSet.add(name);
    }

    for (const f of activeFiles) {
      if (!isMarkdownFile(f)) continue;
      const norm = String(f.path).replace(/\\/g, '/');
      if (ENTRY_FILES.has(norm) || typeof f.content !== 'string') continue;

      const stripped = f.content.replace(/```[\s\S]*?```/g, '');
      const linkScan = stripped.replace(/`[^`\n]*`/g, '');
      const seenLinks = new Set();
      for (const m of linkScan.matchAll(/\[\[([^\]]+)\]\]/g)) {
        const target = m[1].split(/\\?\|/)[0].split('#')[0].trim();
        if (!target || target.includes('...') || target === '文件名.ext' || target === '附件名.ext') continue;
        if (seenLinks.has(target)) continue;
        if (!allRelSet.has(target) && !allBasenameSet.has(target)) {
          seenLinks.add(target);
          brokenLinks.push({ path: norm, link: target });
        }
      }

      let count = 0;
      const samples = [];
      for (const line of stripped.split(/\r?\n/)) {
        const hits = line.match(PENDING_RE);
        if (hits) {
          count += hits.length;
          if (samples.length < 2) samples.push(line.trim().slice(0, 90));
        }
      }
      if (count > 0) {
        pendingMarkers.push({ path: norm, count, samples });
      }
    }

    const deptBundles = collectDepartmentBundles(activeFiles);
    const allProjects = deptBundles.flatMap(b => b.projects);
    const assetByName = new Map();
    for (const p of allProjects) {
      if (p.projectKind === 'asset') {
        assetByName.set(p.project, p);
        assetByName.set(baseNameOf(p.file), p);
      }
    }

    for (const p of allProjects) {
      if (p.unlinkedAttachments.length > 0) {
        unlinkedAttachments.push({
          department: p.department,
          project: p.project,
          overviewPath: p.overviewPath,
          attachments: p.unlinkedAttachments.map(a => a.name)
        });
      }
      for (const rawMod of p.usedModules) {
        const cleanMod = String(rawMod).replace(/^\[\[|\]\]$/g, '').split(/\\?\|/)[0].split('#')[0].trim();
        if (!cleanMod) continue;
        const asset = assetByName.get(cleanMod);
        if (!asset) {
          moduleSyncIssues.push({
            kind: 'missing_asset',
            projectPath: p.overviewPath,
            project: p.project,
            moduleName: cleanMod
          });
          continue;
        }
        const hasExecutedLog = p.projectKind === 'initiative'
          && p.status !== '筹备中'
          && p.subNotes.some(n => n.type === 'log' || n.type === 'case');
        const assetContent = typeof asset.file?.content === 'string' ? asset.file.content : '';
        if (hasExecutedLog && assetContent) {
          const matched = assetContent.includes(p.project) || p.subNotes.some(n => assetContent.includes(n.basename));
          if (!matched) {
            moduleSyncIssues.push({
              kind: 'missing_back_record',
              projectPath: p.overviewPath,
              project: p.project,
              assetPath: asset.overviewPath,
              assetName: asset.project
            });
          }
        }
      }
    }

    pendingMarkers.sort((a, b) => b.count - a.count || a.path.localeCompare(b.path, 'zh-CN'));
    const pendingMarkerTotal = pendingMarkers.reduce((acc, item) => acc + item.count, 0);

    return {
      summary: {
        emptyOrRootStray: emptyOrRootStray.length,
        brokenLinks: brokenLinks.length,
        unlinkedAttachments: unlinkedAttachments.reduce((acc, u) => acc + u.attachments.length, 0),
        pendingMarkerFiles: pendingMarkers.length,
        pendingMarkerTotal,
        moduleSyncIssues: moduleSyncIssues.length
      },
      emptyOrRootStray,
      brokenLinks,
      unlinkedAttachments,
      pendingMarkers,
      moduleSyncIssues
    };
  }

  async function openVaultFile(ctx, file) {
    if (!file) return;
    try {
      const leaf = ctx?.app?.workspace?.getLeaf?.(false) || ctx?.app?.workspace?.getLeaf?.(true);
      await leaf?.openFile?.(file);
    } catch {}
  }

  function bindClickableRow(rowEl, handler) {
    if (!rowEl || typeof handler !== 'function') return;
    rowEl.addEventListener('click', (e) => {
      if (e.target?.closest?.('button')) return;
      handler(e);
    });
    rowEl.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handler(e);
      }
    });
  }

  return {
    formatLocalDate,
    isExcludedPath,
    normalizeProjectKind,
    collectDepartmentProjects,
    collectDepartmentRecentNotes,
    buildConventionsMarkdown,
    buildLocalRulesMarkdown,
    buildAgentsMd,
    buildClaudeMd,
    buildGeminiMd,
    buildWikiIndexMarkdown,
    buildInitialLogMarkdown,
    buildProjectOverviewMarkdown,
    buildKnowledgeNoteMarkdown,
    appendBacklinkToOverview,
    appendAttachmentsToOverview,
    auditWikiHealth,
    ensureVaultFolder,
    writeVaultFile,
    findOverviewFile,
    openVaultFile,
    bindClickableRow
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = {
    WIKI_EXCLUDED_DIRS,
    PROJECT_STATUS_ORDER,
    PROJECT_KINDS,
    PROJECT_KIND_LABELS,
    KNOWLEDGE_TYPES,
    VALIDITY_STATES,
    PROJECT_ATTACHMENT_EXTS,
    createWikiContractCore
  };
}
