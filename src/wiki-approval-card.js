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
        sidebarCollapsed: false,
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

  async function moveToArchive(contractCore, vault, sourcePath, rejected = false) {
    if (!sourcePath) return '';
    const norm = re.normalizePath(sourcePath);
    if (!(await vault.adapter.exists(norm))) return '';
    const destDir = rejected ? '_原始归档/已拒绝' : '_原始归档';
    await contractCore.ensureVaultFolder(vault, destDir, re.normalizePath);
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
      const sidebarToggleBtn = summaryLeft.createEl('button', {
        cls: 'sd-btn-ghost sd-approval-sidebar-toggle',
        text: st.sidebarCollapsed ? '展开列表' : '收起列表',
        attr: { type: 'button', 'aria-expanded': st.sidebarCollapsed ? 'false' : 'true', title: '收起或展开左侧列表，腾出全宽 Diff 视野' }
      });
      const inboxStat = summaryLeft.createDiv({ cls: 'sd-stat-item' });
      inboxStat.createSpan({ cls: 'sd-stat-label', text: '收件箱' });
      inboxStat.createSpan({ cls: 'sd-stat-value', text: String(inboxFiles.length) });
      const pendingStat = summaryLeft.createDiv({ cls: `sd-stat-item${proposals.length > 0 ? ' is-highlight' : ''}` });
      pendingStat.createSpan({ cls: 'sd-stat-label', text: '待审批' });
      pendingStat.createSpan({ cls: 'sd-stat-value', text: String(proposals.length) });

      const topActions = toolbar.createDiv({ cls: 'sd-dept-actions' });
      const copyPromptBtn = topActions.createEl('button', {
        cls: 'sd-btn sd-btn-primary',
        text: '复制「处理新信息」口令',
        attr: { type: 'button' }
      });
      copyPromptBtn.addEventListener('click', async () => {
        const prompt = approvalCore.buildProcessInboxPrompt();
        await copyText(prompt);
        showNotice('已复制口令，直接粘贴到 AI 助手 / Claudian 发送即可生成提案。');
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

      const healthBtn = topActions.createEl('button', {
        cls: 'sd-btn-ghost',
        text: '知识库体检',
        attr: { type: 'button', title: '零 Token 扫描断链、游离空文件、未挂链附件与待核验清单' }
      });
      healthBtn.addEventListener('click', () => {
        if (ctx?.plugin?.wikiScaffold?.openHealthModal) {
          ctx.plugin.wikiScaffold.openHealthModal();
        } else {
          showNotice('知识库体检服务尚未就绪。');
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

      const layout = root.createDiv({ cls: `sd-approval-layout${st.sidebarCollapsed ? ' is-sidebar-collapsed' : ''}` });
      const leftPane = layout.createDiv({ cls: 'sd-approval-sidebar' });
      const rightPane = layout.createDiv({ cls: 'sd-approval-detail' });
      sidebarToggleBtn.addEventListener('click', () => {
        st.sidebarCollapsed = !st.sidebarCollapsed;
        layout.classList.toggle('is-sidebar-collapsed', st.sidebarCollapsed);
        sidebarToggleBtn.textContent = st.sidebarCollapsed ? '展开列表' : '收起列表';
        sidebarToggleBtn.setAttribute('aria-expanded', st.sidebarCollapsed ? 'false' : 'true');
      });

      // Left: staging queue + inbox files
      const qSecHead = leftPane.createDiv({ cls: 'sd-approval-sec-title' });
      qSecHead.createSpan({ text: '待审批提案' });
      qSecHead.createSpan({ cls: 'sd-badge-count', text: String(proposals.length) });
      if (!proposals.length) {
        leftPane.createDiv({ cls: 'sd-empty-inline', text: '暂无待审批 JSON 提案。往 _收件箱/ 放入文字素材后让 AI 助手 / Claudian「处理新信息」。' });
      } else {
        if (!st.selectedPath || !proposals.some(p => p.filePath === st.selectedPath)) {
          st.selectedPath = proposals[0].filePath;
        }
        const qList = leftPane.createDiv({ cls: 'sd-approval-queue' });
        const selectProposalAt = async (idx, restoreFocus = false) => {
          const target = proposals[idx];
          if (!target) return;
          delete root.dataset.sdDirty;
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

      const iSecHead = leftPane.createDiv({ cls: 'sd-approval-sec-title' });
      iSecHead.createSpan({ text: '收件箱素材' });
      iSecHead.createSpan({ cls: 'sd-badge-count', text: String(inboxFiles.length) });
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

      const markDirty = () => { root.dataset.sdDirty = 'true'; };
      const resolvedActions = [];
      for (const act of selected.actions) {
        let diskContent = null;
        try {
          if (act.target_path && await vault.adapter.exists(act.target_path)) {
            diskContent = await vault.adapter.read(act.target_path);
          }
        } catch {}

        let finalContent = act.proposed_content;
        let patchWarnings = [];
        if (finalContent == null && act.operation === 'UPDATE' && Array.isArray(act.edits) && diskContent !== null) {
          const patched = approvalCore.applyPatchEdits(diskContent, act.edits);
          finalContent = patched.content;
          patchWarnings = Array.isArray(patched.warnings) ? patched.warnings : [];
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
        pathInput.addEventListener('input', () => {
          act.target_path = pathInput.value.trim();
          markDirty();
        });

        const statsEl = actHead.createSpan({ cls: 'sd-diff-stats' });
        statsEl.createSpan({ cls: 'sd-diff-stat-add', text: `+${diffStats.added}` });
        statsEl.createSpan({ cls: 'sd-diff-stat-del', text: `-${diffStats.removed}` });

        const isUpdate = act.operation === 'UPDATE';
        const curMode = st.actionViewModes.get(modeKey) || (isUpdate ? 'split' : 'diff');
        const singleActCls = selected.actions.length === 1 ? ' is-single-action' : '';
        let fullToggleBtn = null;
        if (hasFoldable) {
          fullToggleBtn = actHead.createEl('button', {
            cls: 'sd-btn-ghost',
            text: st.fullDiffKeys.has(modeKey) ? '仅看变更' : '展开全文',
            attr: { type: 'button' }
          });
        }
        const modeSeg = actHead.createDiv({ cls: 'sd-seg-group sd-mode-seg' });
        const modeBtns = [];
        if (isUpdate) {
          modeBtns.push({
            id: 'split',
            el: modeSeg.createEl('button', {
              cls: `sd-seg-btn${curMode === 'split' ? ' is-active' : ''}`,
              text: '双栏',
              attr: { type: 'button' }
            })
          });
        }
        modeBtns.push({
          id: 'diff',
          el: modeSeg.createEl('button', {
            cls: `sd-seg-btn${curMode === 'diff' ? ' is-active' : ''}`,
            text: isUpdate ? '单栏' : 'Diff',
            attr: { type: 'button' }
          })
        });
        modeBtns.push({
          id: 'edit',
          el: modeSeg.createEl('button', {
            cls: `sd-seg-btn${curMode === 'edit' ? ' is-active' : ''}`,
            text: '编辑',
            attr: { type: 'button' }
          })
        });

        if (act.ai_summary) actCard.createDiv({ cls: 'sd-approval-act-summary', text: act.ai_summary });
        if (patchWarnings.length) {
          actCard.createDiv({ cls: 'sd-approval-conflict-banner', text: `⚠ 补丁回退警告：${patchWarnings.join('；')}` });
        }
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

        const renderTruncatedRow = (table, r) => {
          const extra = Math.max(Number(r.omittedLeft || 0), Number(r.omittedRight || 0));
          table.createDiv({
            cls: 'sd-diff-truncated',
            text: `⚠ 文件超过 2000 行，已省略尾部约 ${extra} 行差异；请切至「编辑」模式核对全文。`
          });
        };

        const renderSplitCell = (rowEl, side, cell, isChange) => {
          const cls = ['sd-diff-split-cell', side === 'left' ? 'is-left' : 'is-right'];
          if (!cell) cls.push('is-empty');
          else if (isChange) cls.push(side === 'left' ? 'sd-diff-delete' : 'sd-diff-insert');
          const cellEl = rowEl.createDiv({ cls: cls.join(' ') });
          cellEl.createSpan({ cls: 'sd-diff-num', text: cell?.num ? String(cell.num) : '' });
          cellEl.createSpan({ cls: 'sd-diff-text', text: cell ? cell.text : '' });
        };

        const renderSplitLine = (table, sr) => {
          const rowEl = table.createDiv({ cls: `sd-diff-split-row${sr.kind === 'change' ? ' is-change' : ''}` });
          renderSplitCell(rowEl, 'left', sr.left, sr.kind === 'change');
          renderSplitCell(rowEl, 'right', sr.right, sr.kind === 'change');
        };

        const renderActBody = (mode) => {
          contentArea.empty();
          if (fullToggleBtn) fullToggleBtn.hidden = mode === 'edit';
          if (mode === 'edit') {
            const ta = contentArea.createEl('textarea', { cls: 'sd-input sd-approval-textarea', value: act.proposed_content });
            ta.value = act.proposed_content;
            ta.addEventListener('input', () => {
              act.proposed_content = ta.value;
              markDirty();
            });
            return;
          }
          const isSplit = mode === 'split';
          const table = contentArea.createDiv({
            cls: `sd-diff-table${isSplit ? ' sd-diff-split' : ''}${singleActCls}`
          });
          const showFull = st.fullDiffKeys.has(modeKey);
          const displayRows = showFull ? allDiffRows : foldedPreview;
          const expandedSet = st.expandedHunks.get(modeKey);
          const iterRows = isSplit ? approvalCore.pairDiffRows(displayRows) : displayRows;

          iterRows.forEach((r, hunkIdx) => {
            if (r.kind === 'truncated') {
              renderTruncatedRow(table, r);
            } else if (r.kind === 'fold' && !expandedSet.has(hunkIdx)) {
              const foldBtn = table.createEl('button', {
                cls: 'sd-diff-fold-row',
                text: `··· 展开省略的 ${r.count} 行 ···`,
                attr: { type: 'button' }
              });
              foldBtn.addEventListener('click', () => {
                expandedSet.add(hunkIdx);
                renderActBody(mode);
              });
            } else if (r.kind === 'fold') {
              if (isSplit) {
                for (const sr of approvalCore.pairDiffRows(r.rows)) renderSplitLine(table, sr);
              } else {
                for (const inner of r.rows) renderDiffLine(table, inner);
              }
            } else if (isSplit) {
              renderSplitLine(table, r);
            } else {
              renderDiffLine(table, r);
            }
          });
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
            renderActBody(st.actionViewModes.get(modeKey) || curMode);
          });
        }
        const switchMode = (next) => {
          st.actionViewModes.set(modeKey, next);
          for (const b of modeBtns) b.el.classList.toggle('is-active', b.id === next);
          renderActBody(next);
        };
        for (const b of modeBtns) {
          b.el.addEventListener('click', () => switchMode(b.id));
        }
      }

      // Sticky Bottom Decision Bar & Collapsible Rewrite Drawer
      const footer = rightPane.createDiv({ cls: 'sd-approval-footer' });
      const rewriteDrawer = footer.createDiv({ cls: 'sd-approval-rewrite-drawer' });
      rewriteDrawer.hidden = true;
      const feedbackInput = rewriteDrawer.createEl('textarea', {
        cls: 'sd-input sd-approval-feedback',
        placeholder: '填写打回批注意见（Cmd/Ctrl + Enter 提交，例如：请拆成两篇、补充供应商风险）…'
      });
      feedbackInput.addEventListener('input', () => {
        if (feedbackInput.value.trim()) markDirty();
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

      let isSubmitting = false;
      const setDecisionBusy = (busy) => {
        isSubmitting = busy;
        approveBtn.disabled = busy;
        rewriteBtn.disabled = busy;
        submitRewriteBtn.disabled = busy;
        rejectBtn.disabled = busy;
      };

      approveBtn.addEventListener('click', async () => {
        if (isSubmitting) return;
        setDecisionBusy(true);
        const applied = [];
        const skipped = [];
        let currentTarget = '';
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

          for (const { act } of resolvedActions) {
            if (!act.enabled) { skipped.push(act); continue; }
            currentTarget = act.target_path;
            const writtenFile = await contractCore.writeVaultFile(vault, act.target_path, act.proposed_content, re.normalizePath);
            if (act.operation === 'CREATE') {
              const overviewFile = contractCore.findOverviewFile(ctx.app, act.target_path, true, re.normalizePath);
              if (overviewFile) {
                const oldOv = await vault.read(overviewFile);
                const noteName = (writtenFile?.basename || act.target_path.split('/').pop().replace(/\.md$/i, ''));
                const nextOv = contractCore.appendBacklinkToOverview(oldOv, noteName);
                if (nextOv !== oldOv) await vault.modify(overviewFile, nextOv);
              }
            }
            applied.push(act);
          }

          currentTarget = '';
          const archivedTo = await moveToArchive(contractCore, vault, selected.source_file, false);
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
          await contractCore.writeVaultFile(vault, logPath, nextLog, re.normalizePath);
          await vault.adapter.remove(selected.filePath);
          try { await ctx?.plugin?.wikiScaffold?.rebuildWikiIndex?.(); } catch {}

          showNotice(`入库完成：执行 ${applied.length} 个动作，已归档原素材并清理提案。`);
          delete root.dataset.sdDirty;
          st.selectedPath = '';
          st.forceOverwrite = false;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          if (applied.length > 0) {
            showNotice(
              `入库中断：已写入 ${applied.length} 个（${applied.map(a => a.target_path).join('、')}），${currentTarget ? `写入「${currentTarget}」` : '后续收尾'}失败：${error.message}；提案 JSON 已保留。`,
              10000
            );
          } else {
            showNotice(`审批入库失败：${error.message}`, 9000);
          }
        } finally {
          setDecisionBusy(false);
        }
      });

      const submitRewrite = async () => {
        if (isSubmitting) return;
        const fb = feedbackInput.value.trim();
        if (!fb) {
          showNotice('请先填写打回修改意见。');
          return;
        }
        setDecisionBusy(true);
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
          showNotice('已写回批注并复制「按批注重编」口令，可直接发给 AI 助手 / Claudian。');
          delete root.dataset.sdDirty;
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          showNotice(`写回重编状态失败：${error.message}`);
        } finally {
          setDecisionBusy(false);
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
        if (isSubmitting) return;
        setDecisionBusy(true);
        try {
          const archivedTo = rejectArchCb.checked ? await moveToArchive(contractCore, vault, selected.source_file, true) : '';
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
          await contractCore.writeVaultFile(vault, logPath, nextLog, re.normalizePath);
          await vault.adapter.remove(selected.filePath);
          showNotice('已拒绝并删除提案。');
          delete root.dataset.sdDirty;
          st.selectedPath = '';
          containerEl.empty();
          cardDef.render(ctx, card, containerEl);
        } catch (error) {
          showNotice(`拒绝提案失败：${error.message}`);
        } finally {
          setDecisionBusy(false);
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
      description: '可视化审阅 AI 生成的待入库提案 Diff、冲突预警与一键入库'
    });
  }
})();
