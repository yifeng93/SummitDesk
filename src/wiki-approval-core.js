/* Pure logic core for Claudian staging JSON proposals, path safety, line diffs, staleness checks, and _wiki/log.md. */
function createWikiApprovalCore() {
  function sha256Text(text) {
    const crypto = require('node:crypto');
    return crypto.createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex');
  }

  function validateSafeTargetPath(rawPath) {
    const cleaned = String(rawPath || '').trim().replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+/, '');
    if (!cleaned) throw new Error('目标路径不能为空。');
    const parts = cleaned.split('/').filter(Boolean);
    const excluded = typeof WIKI_EXCLUDED_DIRS !== 'undefined'
      ? WIKI_EXCLUDED_DIRS
      : ['_收件箱', '_待审批', '_原始归档', '_wiki', '.obsidian'];
    if (
      !parts.length ||
      parts.some(p => p === '.' || p === '..' || excluded.includes(p))
    ) {
      throw new Error(`非法的目标路径（禁止越界或写入系统保留目录）：${rawPath}`);
    }
    if (!parts[parts.length - 1].toLowerCase().endsWith('.md')) {
      parts[parts.length - 1] = `${parts[parts.length - 1]}.md`;
    }
    return parts.join('/');
  }

  function applyPatchEdits(originalContent, edits = []) {
    let result = String(originalContent || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const warnings = [];
    for (const edit of Array.isArray(edits) ? edits : []) {
      const replacement = String(edit?.replace ?? '').replace(/\r\n/g, '\n').replace(/^\n+|\n+$/g, '');
      if (edit?.mode === 'replace' && String(edit.find || '').trim()) {
        const findStr = String(edit.find).replace(/\r\n/g, '\n');
        if (result.includes(findStr)) {
          result = result.replace(findStr, replacement);
          continue;
        }
        const origLines = result.split('\n');
        const findLines = findStr.replace(/^\n+|\n+$/g, '').split('\n').map(l => l.trimEnd());
        let matchedIdx = -1;
        for (let i = 0; i <= origLines.length - findLines.length; i++) {
          let ok = true;
          for (let k = 0; k < findLines.length; k++) {
            if (origLines[i + k].trimEnd() !== findLines[k]) { ok = false; break; }
          }
          if (ok) { matchedIdx = i; break; }
        }
        if (matchedIdx >= 0) {
          const repLines = replacement ? replacement.split('\n') : [];
          origLines.splice(matchedIdx, findLines.length, ...repLines);
          result = origLines.join('\n');
          continue;
        }
        warnings.push(`未精确匹配片段，改为末尾追加：${findLines[0].slice(0, 30)}`);
        result = result.replace(/\s*$/, '') + '\n\n' + replacement + '\n';
      } else if (replacement) {
        result = result.replace(/\s*$/, '') + '\n\n' + replacement + '\n';
      }
    }
    if (!result.endsWith('\n')) result += '\n';
    return { content: result, warnings };
  }

  function parseProposalJson(rawText, filePath = '') {
    let parsed;
    try {
      parsed = typeof rawText === 'string' ? JSON.parse(rawText) : rawText;
    } catch (error) {
      throw new Error(`无法解析审批提案 JSON (${filePath})：${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error(`审批提案格式无效 (${filePath})`);
    }
    const actions = (Array.isArray(parsed.actions) ? parsed.actions : []).map((a, idx) => ({
      action_id: String(a?.action_id || `act-${idx + 1}`),
      operation: a?.operation === 'UPDATE' ? 'UPDATE' : 'CREATE',
      target_path: String(a?.target_path || ''),
      department: String(a?.department || ''),
      ai_summary: String(a?.ai_summary || ''),
      conflict_warning: a?.conflict_warning ? String(a.conflict_warning) : null,
      original_sha256: a?.original_sha256 ? String(a.original_sha256) : null,
      proposed_content: typeof a?.proposed_content === 'string' ? a.proposed_content : null,
      edits: Array.isArray(a?.edits) ? a.edits : null,
      enabled: a?.enabled !== false
    }));
    return {
      filePath: String(filePath || ''),
      proposal_id: String(parsed.proposal_id || filePath.split('/').pop()?.replace(/\.json$/i, '') || 'proposal'),
      status: String(parsed.status || 'pending'),
      source_file: String(parsed.source_file || ''),
      source_summary: String(parsed.source_summary || ''),
      created_at: String(parsed.created_at || ''),
      updated_at: String(parsed.updated_at || ''),
      revision: Number(parsed.revision || 1),
      feedback_history: Array.isArray(parsed.feedback_history) ? parsed.feedback_history : [],
      actions
    };
  }

  function checkActionStaleness(action, diskContent) {
    const hasDisk = typeof diskContent === 'string';
    if (action?.operation === 'UPDATE') {
      if (!hasDisk) {
        return { isStale: true, reason: `目标文档 ${action.target_path} 在磁盘上不存在，无法执行 UPDATE。` };
      }
      if (action.original_sha256 && sha256Text(diskContent) !== action.original_sha256) {
        return { isStale: true, reason: `目标文档 ${action.target_path} 在提案生成后已被修改（SHA 不匹配）。` };
      }
      return { isStale: false, reason: '' };
    }
    if (hasDisk) {
      return { isStale: true, reason: `目标文档 ${action.target_path} 已存在（提案为新建 CREATE）。` };
    }
    return { isStale: false, reason: '' };
  }

  function computeLineDiff(original, proposed) {
    const a = String(original ?? '').replace(/\r\n/g, '\n').split('\n');
    const b = String(proposed ?? '').replace(/\r\n/g, '\n').split('\n');
    if (a.length === 1 && a[0] === '' && b.length > 0) {
      return b.map((line, i) => ({ kind: 'insert', leftNum: null, rightNum: i + 1, leftText: '', rightText: line }));
    }
    // LCS DP for clean line diff (cap at 2000 lines per side to stay fast)
    const maxLines = 2000;
    const n = Math.min(a.length, maxLines);
    const m = Math.min(b.length, maxLines);
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        if (a[i] === b[j]) dp[i][j] = 1 + dp[i + 1][j + 1];
        else dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
    const rows = [];
    let i = 0, j = 0;
    while (i < n && j < m) {
      if (a[i] === b[j]) {
        rows.push({ kind: 'equal', leftNum: i + 1, rightNum: j + 1, leftText: a[i], rightText: b[j] });
        i++; j++;
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        rows.push({ kind: 'delete', leftNum: i + 1, rightNum: null, leftText: a[i], rightText: '' });
        i++;
      } else {
        rows.push({ kind: 'insert', leftNum: null, rightNum: j + 1, leftText: '', rightText: b[j] });
        j++;
      }
    }
    while (i < n) { rows.push({ kind: 'delete', leftNum: i + 1, rightNum: null, leftText: a[i], rightText: '' }); i++; }
    while (j < m) { rows.push({ kind: 'insert', leftNum: null, rightNum: j + 1, leftText: '', rightText: b[j] }); j++; }
    if (a.length > maxLines || b.length > maxLines) {
      rows.push({
        kind: 'truncated',
        omittedLeft: Math.max(0, a.length - maxLines),
        omittedRight: Math.max(0, b.length - maxLines)
      });
    }
    return rows;
  }

  function formatTimestamp(date = new Date()) {
    const p = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}:${p(date.getSeconds())}`;
  }

  function prependLogEntry(existingLog, { timestamp = formatTimestamp(), outcome = 'approved', sourceFile = '', archivedTo = '', applied = [], skipped = [], reason = '' } = {}) {
    const base = String(existingLog || '').trim() || '# 知识库入库与审批日志\n\n> 本文件由 SummitDesk「审批中心」按时间倒序自动维护，记录每次审批入库、跳过、拒绝与归档明细。\n';
    const titleLabel = outcome === 'rejected' ? '已拒绝提案' : '审批入库';
    const lines = [`## [${timestamp}] ${titleLabel}：${sourceFile || '未知素材'}`];
    if (outcome === 'rejected') {
      lines.push(`- **处理结果**：已拒绝并移除提案${archivedTo ? `（原文件已归档至 \`${archivedTo}\`）` : '（原文件保留在收件箱）'}`);
      if (reason) lines.push(`- **原因/备注**：${reason}`);
    } else {
      lines.push(`- **原始文件归档**：\`${archivedTo || '未找到原文件（已跳过移动）'}\``);
      for (const item of applied) {
        lines.push(`- **已执行 [${item.operation}]**：\`${item.target_path}\` — ${item.ai_summary || ''}`);
      }
      for (const item of skipped) {
        lines.push(`- **已跳过 [${item.operation}]**：\`${item.target_path}\` —（未勾选）${item.ai_summary || ''}`);
      }
    }
    const block = lines.join('\n') + '\n\n';
    const marker = '> 本文件由 SummitDesk「审批中心」按时间倒序自动维护，记录每次审批入库、跳过、拒绝与归档明细。';
    if (base.includes(marker)) {
      const idx = base.indexOf(marker) + marker.length;
      const head = base.slice(0, idx);
      const tail = base.slice(idx).replace(/^\s+/, '');
      return `${head}\n\n${block}${tail ? tail + '\n' : ''}`;
    }
    const nl = base.indexOf('\n');
    if (nl > 0) {
      const head = base.slice(0, nl);
      const tail = base.slice(nl + 1).replace(/^\s+/, '');
      return `${head}\n\n${block}${tail ? tail + '\n' : ''}`;
    }
    return `${block}${base}\n`;
  }

  function summarizeDiffStats(rows) {
    let added = 0;
    let removed = 0;
    let unchanged = 0;
    for (const r of Array.isArray(rows) ? rows : []) {
      if (r?.kind === 'insert') added++;
      else if (r?.kind === 'delete') removed++;
      else if (r?.kind === 'equal') unchanged++;
    }
    return { added, removed, unchanged };
  }

  function foldDiffRows(rows, contextLines = 3) {
    const list = Array.isArray(rows) ? rows : [];
    const ctx = Math.max(0, Number(contextLines) || 0);
    if (!list.length || !list.some(r => r?.kind === 'insert' || r?.kind === 'delete' || r?.kind === 'truncated')) {
      return list;
    }
    if (list.length <= ctx * 2 + 2) return list;

    const visible = new Array(list.length).fill(false);
    for (let i = 0; i < list.length; i++) {
      if (list[i]?.kind === 'truncated') {
        visible[i] = true;
      } else if (list[i]?.kind !== 'equal') {
        const from = Math.max(0, i - ctx);
        const to = Math.min(list.length - 1, i + ctx);
        for (let k = from; k <= to; k++) visible[k] = true;
      }
    }

    const out = [];
    let hiddenBuf = [];
    const flushHidden = () => {
      if (!hiddenBuf.length) return;
      if (hiddenBuf.length >= 4) {
        out.push({ kind: 'fold', count: hiddenBuf.length, rows: hiddenBuf });
      } else {
        out.push(...hiddenBuf);
      }
      hiddenBuf = [];
    };

    for (let i = 0; i < list.length; i++) {
      if (visible[i]) {
        flushHidden();
        out.push(list[i]);
      } else {
        hiddenBuf.push(list[i]);
      }
    }
    flushHidden();
    return out;
  }

  function pairDiffRows(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const paired = [];
    let i = 0;
    while (i < list.length) {
      const r = list[i];
      if (!r) { i++; continue; }
      if (r.kind === 'fold') {
        paired.push({ kind: 'fold', count: r.count, rows: r.rows });
        i++;
      } else if (r.kind === 'truncated') {
        paired.push({ kind: 'truncated', omittedLeft: r.omittedLeft, omittedRight: r.omittedRight });
        i++;
      } else if (r.kind === 'equal') {
        paired.push({
          kind: 'equal',
          left: { num: r.leftNum, text: r.leftText },
          right: { num: r.rightNum, text: r.rightText }
        });
        i++;
      } else {
        const dels = [];
        const ins = [];
        while (i < list.length && (list[i]?.kind === 'delete' || list[i]?.kind === 'insert')) {
          if (list[i].kind === 'delete') dels.push(list[i]);
          else ins.push(list[i]);
          i++;
        }
        const max = Math.max(dels.length, ins.length);
        for (let k = 0; k < max; k++) {
          const d = dels[k] || null;
          const n = ins[k] || null;
          paired.push({
            kind: 'change',
            left: d ? { num: d.leftNum, text: d.leftText } : null,
            right: n ? { num: n.rightNum, text: n.rightText } : null
          });
        }
      }
    }
    return paired;
  }

  function buildProcessInboxPrompt() {
    return '处理新信息：请按 @AGENTS.md、@_wiki/CONVENTIONS.md 与 @_wiki/index.md 检查 _收件箱/ 中待处理素材，在 _待审批/ 下生成结构化 JSON 审批提案。';
  }

  function buildRewritePrompt(proposal, feedback) {
    const pathRef = proposal?.filePath || `_待审批/${proposal?.proposal_id || 'proposal'}.json`;
    return `按批注重编：请读取 ${pathRef} 中的最新批注「${String(feedback || '').trim()}」，修订 actions 并把 status 改回 pending。`;
  }

  return {
    sha256Text,
    validateSafeTargetPath,
    applyPatchEdits,
    parseProposalJson,
    checkActionStaleness,
    computeLineDiff,
    summarizeDiffStats,
    foldDiffRows,
    pairDiffRows,
    formatTimestamp,
    prependLogEntry,
    buildProcessInboxPrompt,
    buildRewritePrompt
  };
}

if (typeof module !== 'undefined' && module.exports && typeof bs === 'undefined') {
  module.exports = { createWikiApprovalCore };
}
