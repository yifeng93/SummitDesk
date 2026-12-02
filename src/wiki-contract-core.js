/* Pure Obsidian Wiki/LLM knowledge-base contract scanner, sorters, and Markdown/YAML generators. */
const WIKI_EXCLUDED_DIRS = ['_收件箱', '_wiki', '.obsidian'];
const PROJECT_STATUS_ORDER = ['进行中', '筹备中', '暂停', '已归档'];
const KNOWLEDGE_TYPES = ['object', 'case', 'topic', 'decision', 'log', 'thought'];
const VALIDITY_STATES = ['current', 'superseded', 'invalid'];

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
        subNoteCount: subNotes.length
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

> 本文件由 SummitDesk 初始化生成，定义个人/部门知识库的目录边界、Frontmatter 元数据契约与 LLM（Claudian）协作规则。

## 1. 目录边界与排除规则

- \`_收件箱/\`：临时收件箱与未审核草稿区，**不进入正式项目与最近更新统计**。
- \`_wiki/\`：存放本规范等系统元文档，**不进入业务项目扫描**。
- \`.obsidian/\`：Obsidian 插件与工作区配置目录。
- 任何笔记若包含 \`review_status: draft\`，均视为未定稿草稿，默认被仪表盘与知识问答忽略。

## 2. 项目总览页契约（\`type: project_overview\`）

每个部门目录下按项目建子目录，默认总览页为 \`<部门>/<项目>/_项目总览.md\`（也可按需重命名，只要保留 \`type: project_overview\`）：

\`\`\`yaml
---
type: project_overview
department: "社群部门"
project: "会员成长体系"
status: 进行中 # 进行中 | 筹备中 | 暂停 | 已归档
pinned: false
summary: "一句话说明项目目标"
progress: "当前阶段进展"
next_step: "下一步行动"
updated: 2026-12-02
---
\`\`\`

## 3. 知识页分类与时效性（\`validity\`）

具体知识页存放在所属项目目录下，遵循**单一主归属原则**（只归属一个主项目目录，跨项目关联通过 \`[[双链]]\` 表达）：

- \`type\` 可选值：\`object\`（对象/实体）、\`case\`（案例）、\`topic\`（专题/方法论）、\`decision\`（决策记录）、\`log\`（日志/复盘）、\`thought\`（思考/洞察）
- \`validity\` 可选值：
  - \`current\`：当前有效（默认）
  - \`superseded\`：已被新结论/新方案替代（请在正文标注替代去向，不直接删档）
  - \`invalid\`：已失效/作废

\`\`\`yaml
---
type: decision
department: "社群部门"
project: "会员成长体系"
validity: current
summary: "一句话概括结论"
updated: 2026-12-02
---
\`\`\`

## 4. 二期预留说明

- \`_收件箱/\` 与 \`review_status: draft\` 为后续 LLM 自动归档/人工审核流预留边界，当前请保持人工确认后再移出 \`_收件箱/\`。
`;
  }

  function buildClaudeMd() {
    return `# CLAUDE.md — SummitDesk 知识库协作指令

请在进行知识检索、问答、新建或整理笔记前，先读取并严格遵循 \`@_wiki/CONVENTIONS.md\`。

## 核心规则
1. **忽略未定稿区域**：自动忽略 \`_收件箱/\`、\`_wiki/\` 以及任何带有 \`review_status: draft\` 的笔记，除非用户显式要求检查草稿。
2. **优先权威现行页**：回答业务问题时优先引用 \`validity: current\`（或未标记失效）的知识页，避免把 \`validity: superseded\` / \`validity: invalid\` 的旧结论当作当前规范。
3. **单一真源**：项目进展以各项目目录下的 \`type: project_overview\` 总览页为准；飞书日历与任务在飞书客户端/SummitDesk 工作台内管理，不把飞书任务批量写成 Markdown 笔记。
4. **规范建页**：新建或修订知识页时，务必补全 \`type\`、\`department\`、\`project\`、\`validity\`、\`updated\` 等规范 YAML 字段，并在项目总览页 \`## 核心知识页\` 下维护双链。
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

  function appendBacklinkToOverview(content, noteName) {
    const cleanName = String(noteName || '').replace(/\.md$/i, '').trim();
    if (!cleanName) return content;
    const escaped = cleanName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const existsRe = new RegExp(`\\[\\[${escaped}(?:\\||\\]\\])`);
    if (existsRe.test(content)) return content;

    const line = `- [[${cleanName}]]`;
    const headingRe = /^##\s+核心知识页\s*$/m;
    const match = headingRe.exec(content);
    if (!match) {
      const sep = content.endsWith('\n') ? '' : '\n';
      return `${content}${sep}\n## 核心知识页\n\n${line}\n`;
    }
    const afterHeadingIdx = match.index + match[0].length;
    const rest = content.slice(afterHeadingIdx);
    const nextHeadingMatch = /\n##\s+/.exec(rest);
    if (nextHeadingMatch) {
      const insertAt = afterHeadingIdx + nextHeadingMatch.index;
      const before = content.slice(0, insertAt).replace(/\s*$/, '');
      const after = content.slice(insertAt);
      return `${before}\n${line}\n${after}`;
    }
    const trimmed = content.replace(/\s*$/, '');
    return `${trimmed}\n${line}\n`;
  }

  return {
    formatLocalDate,
    isExcludedPath,
    collectDepartmentProjects,
    collectDepartmentRecentNotes,
    buildConventionsMarkdown,
    buildClaudeMd,
    buildProjectOverviewMarkdown,
    buildKnowledgeNoteMarkdown,
    appendBacklinkToOverview
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = {
    WIKI_EXCLUDED_DIRS,
    PROJECT_STATUS_ORDER,
    KNOWLEDGE_TYPES,
    VALIDITY_STATES,
    createWikiContractCore
  };
}
