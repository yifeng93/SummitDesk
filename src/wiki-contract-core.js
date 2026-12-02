/* Pure Obsidian Wiki/LLM knowledge-base contract scanner, sorters, and Markdown/YAML generators. */
const WIKI_EXCLUDED_DIRS = ['_收件箱', '_待审批', '_原始归档', '_wiki', '.obsidian'];
const PROJECT_STATUS_ORDER = ['进行中', '筹备中', '暂停', '已归档'];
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

      return {
        file: overview,
        overviewPath: overview.path,
        projectDir,
        department: safeStr(fm.department) || dept,
        project: projectName,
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
    return `# 知识库规范（Wiki & LLM 契约）

> 本文件由 SummitDesk 初始化生成，定义知识库的目录边界、Frontmatter 元数据契约、项目附件规则与 Claudian 审批入库协议。

## 1. 目录边界与排除规则

- \`_收件箱/\`：日常口述逐字稿、会议速记与碎片纯文字素材（\`.md\`/\`.txt\`），等待 Claudian 编译。
- \`_待审批/\`：Claudian 生成的结构化 JSON 审批提案（\`<proposal_id>.json\`），由 SummitDesk「审批中心」渲染 Diff 与入库。**审批通过或拒绝后立即删除临时 JSON，并在 \`_wiki/log.md\` 记录归档。**
- \`_原始归档/\`：已审批入库的原始 \`_收件箱/\` 素材归档处（被拒绝且选择归档的进入 \`_原始归档/已拒绝/\`）。
- \`_wiki/\`：存放本规范 \`CONVENTIONS.md\` 与倒序操作日志 \`log.md\`。
- \`.obsidian/\`：Obsidian 插件与工作区配置目录。
- 以上 5 个系统目录以及任何 \`review_status: draft\` 笔记均不进入业务项目扫描。

## 2. 项目总览页与附件约定（\`type: project_overview\`）

根目录直接按部门组织（如 \`社群/\`、\`后勤/\`、\`IT/\`、\`可复用资产/\`），部门下按项目建子目录，总览页默认命名为 \`<部门>/<项目>/_项目总览.md\`（支持自定义文件名，只要保留 \`type: project_overview\`）：

\`\`\`yaml
---
type: project_overview
department: "社群"
project: "会员成长体系"
status: 进行中 # 进行中 | 筹备中 | 暂停 | 已归档
pinned: false
summary: "一句话说明项目目标"
progress: "当前阶段进展"
next_step: "下一步行动"
updated: 2026-12-02
---
\`\`\`

- **项目附件（\`附件/\`）**：人工放入 \`<部门>/<项目>/附件/\` 的 \`.jpg\` / \`.png\` / \`.pdf\` / \`.txt\` 文件，须在 \`_项目总览.md\` 的 \`## 项目附件\` 小节与相关知识页中用 \`[[附件名.ext]]\` 建立双链。SummitDesk 部门卡片会自动检测未关联附件并提供一键同步。

## 3. 知识页分类与时效性（\`validity\`）

具体知识页存放在所属项目目录下，遵循**单一主归属原则**（跨项目关联通过 \`[[双链]]\` 表达）：

- \`type\` 可选值：\`object\`（对象/实体）、\`case\`（案例）、\`topic\`（专题/方法论）、\`decision\`（决策记录）、\`log\`（日志/复盘）、\`thought\`（思考/洞察）
- \`validity\` 可选值：
  - \`current\`：当前有效（默认）
  - \`superseded\`：已被新结论/新方案替代（不删档，正文标注替代去向）
  - \`invalid\`：已失效/作废

\`\`\`yaml
---
type: decision
department: "社群"
project: "会员成长体系"
validity: current
summary: "一句话概括结论"
updated: 2026-12-02
---
\`\`\`

## 4. Claudian 审批提案 JSON 协议（\`_待审批/<proposal_id>.json\`）

当用户对 Claudian 说 **「处理新信息」** 时，Claudian 读取 \`_收件箱/\` 尚未生成提案的素材，结合既有正式知识页内容，在 \`_待审批/\` 下写入 JSON 提案（**严禁直接修改正式知识页或移动 \`_收件箱/\` 原件**）：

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

当用户在 SummitDesk 点击「打回重编」并对 Claudian 说 **「按批注重编」** 时，Claudian 读取 \`status: "needs_rewrite"\` 的 JSON 中的 \`feedback_history\`，修订 \`actions\`、递增 \`revision\` 并把 \`status\` 改回 \`"pending"\`。
`;
  }

  function buildClaudeMd() {
    return `# CLAUDE.md — SummitDesk 知识库协作与入库指令

请在进行知识检索、问答、整理或生成审批提案前，先读取并严格遵循 \`@_wiki/CONVENTIONS.md\`。

## 一、日常检索与问答规则
1. **忽略中间区与草稿**：默认忽略 \`_收件箱/\`、\`_待审批/\`、\`_原始归档/\`、\`_wiki/\` 以及 \`review_status: draft\` 的笔记。
2. **优先权威现行页**：优先引用 \`validity: current\`（或未标失效）的知识页，避免把 \`superseded\` / \`invalid\` 的旧结论当作当前规范。
3. **感知项目附件**：回答某项目问题时，请查看其 \`_项目总览.md\` 的 \`## 项目附件\` 及同目录 \`附件/\` 下的 \`.jpg\`/\`.png\`/\`.pdf\`/\`.txt\`；新建或更新知识页提及附件时务必使用 \`[[文件名.ext]]\` 双链。
4. **单一真源**：飞书日历与任务在 SummitDesk 工作台内直连管理，不把飞书任务批量写成 Markdown 笔记。

## 二、收到「处理新信息」口令时（Inbox → 审批提案）
1. 检查 \`_收件箱/\` 中所有尚无对应 \`_待审批/*.json\` 的 \`.md\` / \`.txt\` 文件。
2. 结合各项目 \`_项目总览.md\` 与相关正式文档判断归属与冲突（如新信息推翻了原有预算、供应商评级或 SOP，必须填写醒目的 \`conflict_warning\`）。
3. 为每份素材在 \`_待审批/\` 下生成 \`prop-YYYYMMDD-<slug>.json\`（严格遵循 \`@_wiki/CONVENTIONS.md\` 第 4 节 JSON 结构，\`UPDATE\` 动作务必计算目标文件当前 \`original_sha256\`）。
4. **严禁越权落库**：只写 \`_待审批/*.json\`，绝不直接改写正式目录文件或移动 \`_收件箱/\` 原件（这些动作由用户在 SummitDesk「审批中心」点击确认后执行）。

## 三、收到「按批注重编」口令时
1. 扫描 \`_待审批/*.json\` 中 \`status === "needs_rewrite"\` 的提案。
2. 严格按 \`feedback_history\` 中最新批注重写 \`actions\`（\`CREATE\` / \`UPDATE\`），刷新 \`original_sha256\`、递增 \`revision\`，并将 \`status\` 改回 \`"pending"\`。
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
    status = '进行中',
    summary = '',
    progress = '',
    nextStep = '',
    updated = formatLocalDate()
  }) {
    const safeStatus = PROJECT_STATUS_ORDER.includes(status) ? status : '进行中';
    return `---
type: project_overview
department: ${yamlQuote(department)}
project: ${yamlQuote(project)}
status: ${safeStatus}
pinned: false
summary: ${yamlQuote(summary)}
progress: ${yamlQuote(progress)}
next_step: ${yamlQuote(nextStep)}
updated: ${yamlQuote(updated)}
---

# ${String(project || '').replace(/[\r\n]/g, ' ').trim()}

## 项目背景与目标

${summary ? summary + '\n' : ''}
## 核心知识页

## 项目附件

`;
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

  function appendBacklinkToOverview(content, noteName) {
    const cleanName = String(noteName || '').replace(/\.md$/i, '').trim();
    if (!cleanName) return content;
    const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existsRe = new RegExp(`\\[\\[${escaped}(?:\\||\\]\\])`);
    if (existsRe.test(content)) return content;
    return appendSectionLines(content, '核心知识页', [`- [[${cleanName}]]`]);
  }

  function appendAttachmentsToOverview(content, attachments = []) {
    let next = content;
    const toAppend = [];
    for (const att of Array.isArray(attachments) ? attachments : []) {
      const attName = typeof att === 'string' ? att.trim() : String(att?.name || '').trim();
      if (!attName) continue;
      const escaped = attName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const existsRe = new RegExp(`\\[\\[${escaped}(?:\\||\\]\\])`);
      if (!existsRe.test(next)) {
        toAppend.push(`- [[${attName}]]`);
      }
    }
    if (!toAppend.length) return next;
    return appendSectionLines(next, '项目附件', toAppend);
  }

  return {
    formatLocalDate,
    isExcludedPath,
    collectDepartmentProjects,
    collectDepartmentRecentNotes,
    buildConventionsMarkdown,
    buildClaudeMd,
    buildInitialLogMarkdown,
    buildProjectOverviewMarkdown,
    buildKnowledgeNoteMarkdown,
    appendBacklinkToOverview,
    appendAttachmentsToOverview
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = {
    WIKI_EXCLUDED_DIRS,
    PROJECT_STATUS_ORDER,
    KNOWLEDGE_TYPES,
    VALIDITY_STATES,
    PROJECT_ATTACHMENT_EXTS,
    createWikiContractCore
  };
}
