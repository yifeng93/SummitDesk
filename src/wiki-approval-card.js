/* Visual Approval Center card (kind: "wiki-approval") for Claudian Inbox -> Staging JSON -> Wiki flow. */
;(() => {
  async function copyText(text) {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {}
    try {
      const electron = require('electron');
      if (electron?.clipboard?.writeText) {
        electron.clipboard.writeText(text);
        return true;
      }
    } catch {}
    return false;
  }

  function showNotice(msg, ms = 6000) {
    if (typeof re !== 'undefined' && re.Notice) new re.Notice(msg, ms);
  }

  function openInboxPreview(ctx, filePath, content) {
    if (typeof re !== 'undefined' && typeof re.Modal === 'function' && ctx?.app) {
      class InboxPreviewModal extends re.Modal {
        onOpen() {
          this.modalEl?.classList?.add('sd-modal');
          this.titleEl?.setText?.(`收件箱预览：${filePath.split('/').pop()}`);
          const pre = this.contentEl.createEl('pre', {
            cls: 'sd-inbox-preview-body',
            text: content || '（空文件）'
          });
          pre.textContent = content || '（空文件）';
        }
        onClose() { this.contentEl.empty(); }
      }
      new InboxPreviewModal(ctx.app).open();
      return;
    }
    showNotice(`${filePath}：${String(content || '').slice(0, 120)}`, 8000);
  }

  const cardStateMap = new WeakMap();

  function getState(card) {
    let st = cardStateMap.get(card);
    if (!st) {
      const cfg = card?.wikiApproval || {};
      st = {
        inboxFolder: cfg.inboxFolder || '_收件箱',
        stagingFolder: cfg.stagingFolder || '_待审批',
        selectedPath: '',
        forceOverwrite: false,
        rejectArchive: false,
        actionViewModes: new Map(),
        expandedHunks: new Map(),
        fullDiffKeys: new Set()
      };
      cardStateMap.set(card, st);
    }
    return st;
  }

  async function ensureFolder(vault, folderPath) {
    const clean = re.normalizePath(folderPath).replace(/^\/+|\/+$/g, '');
    if (!clean) return;
    const parts = clean.split('/').filter(Boolean);
    let cur = '';
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!(await vault.adapter.exists(cur))) {
        try { await vault.createFolder(cur); }
        catch (err) { if (!(await vault.adapter.exists(cur))) throw err; }
      }
    }
  }

  async function writeVaultText(vault, filePath, content) {
    const norm = re.normalizePath(filePath);
    const slash = norm.lastIndexOf('/');
    if (slash > 0) await ensureFolder(vault, norm.slice(0, slash));
    const existing = vault.getAbstractFileByPath?.(norm);
    if (existing && typeof vault.modify === 'function') {
      await vault.modify(existing, content);
      return existing;
    }
    if (await vault.adapter.exists(norm)) {
      await vault.adapter.write(norm, content);
      return vault.getAbstractFileByPath?.(norm) || null;
    }
    return vault.create(norm, content);
  }

  async function moveToArchive(vault, sourcePath, rejected = false) {
    if (!sourcePath) return '';
    const norm = re.normalizePath(sourcePath);
    if (!(await vault.adapter.exists(norm))) return '';
    const destDir = rejected ? '_原始归档/已拒绝' : '_原始归档';
    await ensureFolder(vault, destDir);
    const baseName = norm.split('/').pop();
    let dest = `${destDir}/${baseName}`;
    if (await vault.adapter.exists(dest)) {
      const dot = baseName.lastIndexOf('.');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      dest = dot > 0
        ? `${destDir}/${baseName.slice(0, dot)}_${stamp}${baseName.slice(dot)}`
        : `${destDir}/${baseName}_${stamp}`;
    }
    await vault.adapter.rename(norm, dest);
    return dest;
  }

  function findOverviewForPath(app, targetPath) {
    const dir = targetPath.includes('/') ? targetPath.slice(0, targetPath.lastIndexOf('/')) : '';
    if (!dir) return null;
    const prefix = `${dir}/`;
    const mdFiles = app.vault.getMarkdownFiles?.() || [];
    for (const f of mdFiles) {
      if (!f.path.startsWith(prefix)) continue;
      const fm = app.metadataCache?.getFileCache?.(f)?.frontmatter;
      if (fm?.type === 'project_overview') return f;
    }
    return app.vault.getAbstractFileByPath?.(`${prefix}_项目总览.md`) || null;
  }

  const cardDef = {
    kind: 'wiki-approval',
    templates: [{
      id: 'wiki-approval',
      name: '知识库入库审批',
      icon: 'file-check-2',
      build: () => ({
        kind: 'wiki-approval',
        title: '知识库入库审批中心',
        w: 12,
        h: 9,
        wikiApproval: { inboxFolder: '_收件箱', stagingFolder: '_待审批' }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.wikiApproval) dst.wikiApproval = { ...src.wikiApproval };
    },
    async render(ctx, card, containerEl) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-wiki-approval' });
      const vault = ctx?.app?.vault;
      if (!vault?.adapter?.list) {
        root.createDiv({ cls: 'sd-empty-inline', text: '当前环境不支持读取审批目录。' });
        return;
      }

      const st = getState(card);
      const approvalCore = createWikiApprovalCore();
      const contractCore = createWikiContractCore();

      let inboxFiles = [];
      let proposals = [];
      const parseErrors = [];

      try {
        if (await vault.adapter.exists(st.inboxFolder)) {
          const listed = await vault.adapter.list(st.inboxFolder);
          inboxFiles = (listed.files || []).filter(p => /\.(md|txt)$/i.test(p) && !p.split('/').pop().startsWith('.')).sort();
        }
        if (await vault.adapter.exists(st.stagingFolder)) {
          const listed = await vault.adapter.list(st.stagingFolder);
          const jsonFiles = (listed.files || []).filter(p => /\.json$/i.test(p) && !p.split('/').pop().startsWith('.')).sort();
          for (const jf of jsonFiles) {
            try {
              const raw = await vault.adapter.read(jf);
              proposals.push(approvalCore.parseProposalJson(raw, jf));
            } catch (err) {
              parseErrors.push(`${jf}: ${err.message}`);
            }
          }
        }
      } catch (err) {
        root.createDiv({ cls: 'sd-error-inline', text: `读取收件箱或待审批队列失败：${err.message}` });
        return;
      }

      // Top toolbar
      const toolbar = root.createDiv({ cls: 'sd-card-toolbar sd-approval-toolbar' });
      const summaryLeft = toolbar.createDiv({ cls: 'sd-approval-stats' });
      summaryLeft.createSpan({ cls: 'sd-pill', text: `收件箱：${inboxFiles.length}` });
      summaryLeft.createSpan({ cls: 'sd-pill is-active', text: `待审批：${proposals.length}` });

      const topActions = toolbar.createDiv({ cls: 'sd-dept-actions' });
      const copyPromptBtn = topActions.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '复制「处理新信息」口令',
        attr: { type: 'button' }
      });
      copyPromptBtn.addEventListener('click', async () => {
        const prompt = approvalCore.buildProcessInboxPrompt();
        await copyText(prompt);
        showNotice('已复制口令，直接粘贴到 Claudian 发送即可生成提案。');
      });

      const rebuildBtn = topActions.createEl('button', {
        cls: 'sd-btn-ghost',
        text: '重建总目录',
        attr: { type: 'button', title: '根据正式文档与附件重建 _wiki/index.md' }
      });
      rebuildBtn.addEventListener('click', async () => {
        try {
          if (ctx?.plugin?.wikiScaffold?.rebuildWikiIndex) {
            await ctx.plugin.wikiScaffold.rebuildWikiIndex();
            showNotice('已重建 _wiki/index.md 全局总目录。');
          } else {
            showNotice('总目录服务尚未就绪。');
          }
        } catch (error) {
          showNotice(`重建总目录失败：${error.message}`, 7000);
        }
      });

      const refreshBtn = topActions.createEl('button', {
        cls: 'sd-icon-btn',
        text: '↻',
        attr: { type: 'button', title: '刷新待审批队列' }
      });
      refreshBtn.addEventListener('click', () => {
        containerEl.empty();
        cardDef.render(ctx, card, containerEl);
      });

      if (parseErrors.length) {
        root.createDiv({ cls: 'sd-error-inline', text: `部分提案 JSON 解析失败：${parseErrors.join('；')}` });
      }

      const layout = root.createDiv({ cls: 'sd-approval-layout' });
      const leftPane = layout.createDiv({ cls: 'sd-approval-sidebar' });
      const rightPane = layout.createDiv({ cls: 'sd-approval-detail' });

      // Left: staging queue + inbox files
      leftPane.createDiv({ cls: 'sd-approval-sec-title', text: '待审批提案' });
      if (!proposals.length) {
        leftPane.createDiv({ cls: 'sd-empty-inline', text: '暂无待审批 JSON 提案。往 _收件箱/ 放入文字素材后让 Claudian「处理新信息」。' });
      } else {
        if (!st.selectedPath || !proposals.some(p => p.filePath === st.selectedPath)) {
          st.selectedPath = proposals[0].filePath;
        }
        const qList = leftPane.createDiv({ cls: 'sd-approval-queue' });
        const selectProposalAt = async (idx, restoreFocus = false) => {
          const target = proposals[idx];
          if (!target) return;
          st.selectedPath = target.filePath;
          st.forceOverwrite = false;
          containerEl.empty();
          await cardDef.render(ctx, card, containerEl);
          if (restoreFocus) {
            const nextEl = containerEl.querySelector(`.sd-approval-queue-item[data-idx="${idx}"]`);
            nextEl?.focus?.();
          }
        };
        proposals.forEach((prop, idx) => {
          const hasConflict = prop.actions.some(a => Boolean(a.conflict_warning));
          const titleStr = prop.source_summary || prop.proposal_id;
          const subStr = `${prop.source_file || prop.proposal_id} · ${prop.actions.length} 个动作`;
          const qItem = qList.createDiv({
            cls: `sd-approval-queue-item${prop.filePath === st.selectedPath ? ' is-selected' : ''}`,
            attr: { role: 'button', tabindex: '0', 'data-idx': String(idx), title: titleStr }
          });
          const qTop = qItem.createDiv({ cls: 'sd-approval-q-top' });
          qTop.createSpan({ cls: 'sd-approval-q-title', text: titleStr, attr: { title: titleStr } });
          if (hasConflict) qTop.createSpan({ cls: 'sd-badge-conflict', text: '冲突' });
          if (prop.status === 'needs_rewrite') qTop.createSpan({ cls: 'sd-badge-rewrite', text: '待重编' });
          qItem.createDiv({ cls: 'sd-approval-q-sub', text: subStr, attr: { title: subStr } });
          qItem.addEventListener('click', () => selectProposalAt(idx, false));
          qItem.addEventListener('keydown', (e) => {
            if (e.key === 'ArrowDown') {
              e.preventDefault();
              selectProposalAt(Math.min(proposals.length - 1, idx + 1), true);
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              selectProposalAt(Math.max(0, idx - 1), true);
            } else if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              selectProposalAt(idx, true);
            }
          });
        });
      }

      leftPane.createDiv({ cls: 'sd-approval-sec-title', text: `收件箱素材 (${inboxFiles.length})` });
      if (!inboxFiles.length) {
        leftPane.createDiv({ cls: 'sd-empty-inline', text: '_收件箱/ 当前为空' });
      } else {
        const iList = leftPane.createDiv({ cls: 'sd-approval-inbox-list' });
        for (const fPath of inboxFiles) {
          const item = iList.createDiv({
            cls: 'sd-approval-inbox-item is-clickable',
            text: fPath.split('/').pop(),
            attr: { role: 'button', tabindex: '0', title: `点击预览：${fPath}` }
          });
          const handlePreview = async () => {
            try {
              const raw = await vault.adapter.read(fPath);
              openInboxPreview(ctx, fPath, raw);
            } catch (err) {
              showNotice(`无法读取收件箱文件：${err.message}`);
            }
          };
          item.addEventListener('click', handlePreview);
          item.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePreview();
            }
          });
        }
      }

      // Right: selected proposal details
      const selected = proposals.find(p => p.filePath === st.selectedPath) || proposals[0];
      if (!selected) {
        rightPane.createDiv({ cls: 'sd-empty-state' }).createDiv({ cls: 'sd-empty-title', text: '全部提案已审批清空' });
        return;
      }

      const detailScroll = rightPane.createDiv({ cls: 'sd-approval-detail-scroll' });
      const dHead = detailScroll.createDiv({ cls: 'sd-approval-d-head' });
      dHead.createDiv({ cls: 'sd-approval-d-title', text: selected.source_summary || selected.proposal_id });
      dHead.createDiv({
        cls: 'sd-approval-d-meta',
        text: `来源：${selected.source_file || '未指定'} · 修订 v${selected.revision} · 状态：${selected.status === 'needs_rewrite' ? '待重编' : '待审批'}`
      });

      const resolvedActions = [];
      for (const act of selected.actions) {
        let diskContent = null;
        try {
          if (act.target_path && await vault.adapter.exists(act.target_path)) {
            diskContent = await vault.adapter.read(act.target_path);
          }
        } catch {}

        let finalContent = act.proposed_content;
        if (finalContent == null && act.operation === 'UPDATE' && Array.isArray(act.edits) && diskContent !== null) {
          finalContent = approvalCore.applyPatchEdits(diskContent, act.edits).content;
        }
        if (finalContent == null) finalContent = '';
        act.proposed_content = finalContent;

        const staleness = approvalCore.checkActionStaleness(act, diskContent);
        resolvedActions.push({ act, diskContent, staleness });

        const allDiffRows = approvalCore.computeLineDiff(diskContent ?? '', act.proposed_content);
        const diffStats = approvalCore.summarizeDiffStats(allDiffRows);
        const foldedPreview = approvalCore.foldDiffRows(allDiffRows, 3);
        const hasFoldable = foldedPreview.some(r => r.kind === 'fold');
        const modeKey = `${selected.proposal_id}:${act.action_id}`;
        if (!st.expandedHunks.has(modeKey)) st.expandedHunks.set(modeKey, new Set());

        const actCard = detailScroll.createDiv({ cls: 'sd-approval-action-card' });
        const actHead = actCard.createDiv({ cls: 'sd-approval-act-head' });
        const enableCb = actHead.createEl('input', { type: 'checkbox' });
        enableCb.checked = act.enabled;
        enableCb.addEventListener('change', () => { act.enabled = enableCb.checked; });

        actHead.createSpan({
          cls: `sd-op-badge ${act.operation === 'UPDATE' ? 'is-update' : 'is-create'}`,
          text: act.operation
        });
        const pathInput = actHead.createEl('input', {
          cls: 'sd-input sd-approval-path-input',
          type: 'text',
          value: act.target_path
        });
        pathInput.addEventListener('input', () => { act.target_path = pathInput.value.trim(); });

        const statsEl = actHead.createSpan({ cls: 'sd-diff-stats' });
        statsEl.createSpan({ cls: 'sd-diff-stat-add', text: `+${diffStats.added}` });
        statsEl.createSpan({ cls: 'sd-diff-stat-del', text: `-${diffStats.removed}` });

        const curMode = st.actionViewModes.get(modeKey) || 'diff';
        let fullToggleBtn = null;
        if (hasFoldable) {
          fullToggleBtn = actHead.createEl('button', {
            cls: 'sd-btn-ghost',
            text: st.fullDiffKeys.has(modeKey) ? '仅看变更' : '展开全文',
            attr: { type: 'button' }
          });
        }
        const modeBtn = actHead.createEl('button', {
          cls: 'sd-btn-ghost',
          text: curMode === 'diff' ? '编辑正文' : '查看 Diff',
          attr: { type: 'button' }
        });

        if (act.ai_summary) actCard.createDiv({ cls: 'sd-approval-act-summary', text: act.ai_summary });
        if (act.conflict_warning) {
          actCard.createDiv({ cls: 'sd-approval-conflict-banner', text: `⚠ 冲突预警：${act.conflict_warning}` });
        }
        if (staleness.isStale) {
          actCard.createDiv({ cls: 'sd-approval-stale-banner', text: `⚠ 磁盘状态变更：${staleness.reason}` });
        }

        const contentArea = actCard.createDiv({ cls: 'sd-approval-act-body' });
        const renderDiffLine = (table, r) => {
          const rowEl = table.createDiv({ cls: `sd-diff-row sd-diff-${r.kind}` });
          rowEl.createSpan({ cls: 'sd-diff-num', text: r.leftNum ? String(r.leftNum) : '' });
          rowEl.createSpan({ cls: 'sd-diff-num', text: r.rightNum ? String(r.rightNum) : '' });
          rowEl.createSpan({
            cls: 'sd-diff-sign',
            text: r.kind === 'insert' ? '+' : r.kind === 'delete' ? '-' : ' '
          });
          rowEl.createSpan({
            cls: 'sd-diff-text',
            text: r.kind === 'delete' ? r.leftText : r.rightText
          });
        };

        const renderActBody = (mode) => {
          contentArea.empty();
          if (fullToggleBtn) fullToggleBtn.hidden = mode !== 'diff';
          if (mode === 'edit') {
            const ta = contentArea.createEl('textarea', { cls: 'sd-input sd-approval-textarea', value: act.proposed_content });
            ta.value = act.proposed_content;
            ta.addEventListener('input', () => { act.proposed_content = ta.value; });
          } else {
            const table = contentArea.createDiv({ cls: 'sd-diff-table' });
            const showFull = st.fullDiffKeys.has(modeKey);
            const displayRows = showFull ? allDiffRows : foldedPreview;
            const expandedSet = st.expandedHunks.get(modeKey);
            displayRows.forEach((r, hunkIdx) => {
              if (r.kind === 'fold' && !expandedSet.has(hunkIdx)) {
                const foldBtn = table.createEl('button', {
                  cls: 'sd-diff-fold-row',
                  text: `··· 展开省略的 ${r.count} 行 ···`,
                  attr: { type: 'button' }
                });
                foldBtn.addEventListener('click', () => {
                  expandedSet.add(hunkIdx);
                  renderActBody('diff');
                });
              } else if (r.kind === 'fold') {
                for (const inner of r.rows) renderDiffLine(table, inner);
              } else {
                renderDiffLine(table, r);
              }
            });
          }
        };
        renderActBody(curMode);
        if (fullToggleBtn) {
          fullToggleBtn.addEventListener('click', () => {
            if (st.fullDiffKeys.has(modeKey)) {
              st.fullDiffKeys.delete(modeKey);
              fullToggleBtn.textContent = '展开全文';
            } else {
              st.fullDiffKeys.add(modeKey);
              fullToggleBtn.textContent = '仅看变更';
            }
            renderActBody('diff');
          });
        }
        modeBtn.addEventListener('click', () => {
          const next = (st.actionViewModes.get(modeKey) || 'diff') === 'diff' ? 'edit' : 'diff';
          st.actionViewModes.set(modeKey, next);
          modeBtn.textContent = next === 'diff' ? '编辑正文' : '查看 Diff';
          renderActBody(next);
        });
      }

      // Sticky Bottom Decision Bar & Collapsible Rewrite Drawer
      const footer = rightPane.createDiv({ cls: 'sd-approval-footer' });
      const rewriteDrawer = footer.createDiv({ cls: 'sd-approval-rewrite-drawer' });
      rewriteDrawer.hidden = true;
      const feedbackInput = rewriteDrawer.createEl('textarea', {
        cls: 'sd-input sd-approval-feedback',
        placeholder: '填写打回批注意见（Cmd/Ctrl + Enter 提交，例如：请拆成两篇、补充供应商风险）…'
      });
      const rewriteActions = rewriteDrawer.createDiv({ cls: 'sd-approval-rewrite-actions' });
      const cancelRewriteBtn = rewriteActions.createEl('button', {
        cls: 'sd-btn-ghost',
        text: '取消',
        attr: { type: 'button' }
      });
      cancelRewriteBtn.addEventListener('click', () => { rewriteDrawer.hidden = true; });
      const submitRewriteBtn = rewriteActions.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '提交打回并复制口令',
        attr: { type: 'button' }
      });

      const decisionBar = footer.createDiv({ cls: 'sd-approval-decision-bar' });
      const decisionLeft = decisionBar.createDiv({ cls: 'sd-approval-decision-left' });
      const approveBtn = decisionLeft.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '确认审批入库',
        attr: { type: 'button' }
      });
      const forceLabel = decisionLeft.createEl('label', { cls: 'sd-check-label' });
      const forceCb = forceLabel.createEl('input', { cls: 'sd-approval-force-overwrite', type: 'checkbox' });
      forceCb.checked = st.forceOverwrite;
      forceCb.addEventListener('change', () => { st.forceOverwrite = forceCb.checked; });
      forceLabel.createSpan({ text: '强制覆写已变更目标' });

      const decisionRight = decisionBar.createDiv({ cls: 'sd-approval-decision-right' });
      const rewriteBtn = decisionRight.createEl('button', {
        cls: 'sd-btn',
        text: '打回重编',
        attr: { type: 'button' }
      });
      const rejectArchLabel = decisionRight.createEl('label', { cls: 'sd-check-label' });
      const rejectArchCb = rejectArchLabel.createEl('input', { cls: 'sd-approval-reject-archive', type: 'checkbox' });
      rejectArchCb.checked = st.rejectArchive;
      rejectArchCb.addEventListener('change', () => { st.rejectArchive = rejectArchCb.checked; });
      rejectArchLabel.createSpan({ text: '拒绝同时归档原件' });
      const rejectBtn = decisionRight.createEl('button', {
        cls: 'sd-btn sd-btn-danger-ghost',
        text: '拒绝并删除提案',
        attr: { type: 'button' }
      });

      approveBtn.addEventListener('click', async () => {
        try {
          const enabledItems = resolvedActions.filter(x => x.act.enabled);
          for (const item of enabledItems) {
            item.act.target_path = approvalCore.validateSafeTargetPath(item.act.target_path);
            let latestDisk = null;
            if (await vault.adapter.exists(item.act.target_path)) {
              latestDisk = await vault.adapter.read(item.act.target_path);
            }
            const staleCheck = approvalCore.checkActionStaleness(item.act, latestDisk);
            if (staleCheck.isStale && !st.forceOverwrite) {
              showNotice(`存在过期或覆写冲突：${staleCheck.reason}。请勾选「强制覆写已变更目标」或打回重编。`, 9000);
              return;
            }
          }

          const applied = [];
          const skipped = [];
          for (const { act } of resolvedActions) {
            if (!act.enabled) { skipped.push(act); continue; }
            const writtenFile = await writeVaultText(vault, act.target_path, act.proposed_content);
            if (act.operation === 'CREATE') {
              const overviewFile = findOverviewForPath(ctx.app, act.target_path);
              if (overviewFile) {
                const oldOv = await vault.read(overviewFile);
                const noteName = (writtenFile?.basename || act.target_path.split('/').pop().replace(/\.md$/i, ''));
                const nextOv = contractCore.appendBacklinkToOverview(oldOv, noteName);
                if (nextOv !== oldOv) await vault.modify(overviewFile, nextOv);
              }
            }
            applied.push(act);
          }

          const archivedTo = await moveToArchive(vault, selected.source_file, false);
          const logPath = '_wiki/log.md';
          const prevLog = (await vault.adapter.exists(logPath))
            ? await vault.adapter.read(logPath)
            : contractCore.buildInitialLogMarkdown();
          const nextLog = approvalCore.prependLogEntry(prevLog, {
            outcome: 'approved',
            sourceFile: selected.source_file,
            archivedTo,
            applied,
            skipped
          });
          await writeVaultText(vault, logPath, nextLog);
          await vault.adapter.remove(selected.filePath);
          try { await ctx?.plugin?.wikiScaffold?.rebuildWikiIndex?.(); } catch {}

          showNotice(`入库完成：执行 ${applied.length} 个动作，已归档原素材并清理提案。`);
          st.selectedPath = '';
          st.forceOverwrite = false;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          showNotice(`审批入库失败：${error.message}`, 9000);
        }
      });

      const submitRewrite = async () => {
        const fb = feedbackInput.value.trim();
        if (!fb) {
          showNotice('请先填写打回修改意见。');
          return;
        }
        try {
          const nextJson = {
            ...selected,
            status: 'needs_rewrite',
            updated_at: approvalCore.formatTimestamp(),
            feedback_history: [...(selected.feedback_history || []), { timestamp: approvalCore.formatTimestamp(), feedback: fb }]
          };
          delete nextJson.filePath;
          await vault.adapter.write(selected.filePath, JSON.stringify(nextJson, null, 2));
          await copyText(approvalCore.buildRewritePrompt(selected, fb));
          showNotice('已写回批注并复制「按批注重编」口令，可直接发给 Claudian。');
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          showNotice(`写回重编状态失败：${error.message}`);
        }
      };

      submitRewriteBtn.addEventListener('click', submitRewrite);
      feedbackInput.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          submitRewrite();
        }
      });
      rewriteBtn.addEventListener('click', () => {
        if (!feedbackInput.value.trim() && rewriteDrawer.hidden) {
          rewriteDrawer.hidden = false;
          feedbackInput.focus?.();
          return;
        }
        submitRewrite();
      });

      rejectBtn.addEventListener('click', async () => {
        try {
          const archivedTo = rejectArchCb.checked ? await moveToArchive(vault, selected.source_file, true) : '';
          const logPath = '_wiki/log.md';
          const prevLog = (await vault.adapter.exists(logPath))
            ? await vault.adapter.read(logPath)
            : contractCore.buildInitialLogMarkdown();
          const nextLog = approvalCore.prependLogEntry(prevLog, {
            outcome: 'rejected',
            sourceFile: selected.source_file,
            archivedTo,
            reason: feedbackInput.value.trim()
          });
          await writeVaultText(vault, logPath, nextLog);
          await vault.adapter.remove(selected.filePath);
          showNotice('已拒绝并删除提案。');
          st.selectedPath = '';
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          showNotice(`拒绝提案失败：${error.message}`);
        }
      });
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.wikiApproval) card.wikiApproval = { inboxFolder: '_收件箱', stagingFolder: '_待审批' };
      new re.Setting(containerEl)
        .setName('收件箱目录')
        .addText(t => t.setValue(card.wikiApproval.inboxFolder || '_收件箱').onChange(v => {
          card.wikiApproval.inboxFolder = v.trim() || '_收件箱';
          editorModal.opts.save();
        }));
      new re.Setting(containerEl)
        .setName('待审批目录')
        .addText(t => t.setValue(card.wikiApproval.stagingFolder || '_待审批').onChange(v => {
          card.wikiApproval.stagingFolder = v.trim() || '_待审批';
          editorModal.opts.save();
        }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '知识入库审批',
      templateLabel: '知识入库审批',
      description: '可视化审阅 Claudian 生成的待入库提案 Diff、冲突预警与一键入库'
    });
  }
})();
