/* Minimal Focus Countdown Timer card (kind: "focus-timer") with presets, custom minutes, mute toggle, and cross-switch persistence. */
;(() => {
  const PRESET_MINUTES = [15, 25, 45, 60];
  const runtimeStateById = new Map();

  function clampMinutes(val, fallback = 25) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return fallback;
    return Math.max(1, Math.min(180, Math.round(n)));
  }

  function formatMmSs(totalSec) {
    const s = Math.max(0, Math.ceil(totalSec));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  function playChime() {
    try {
      const Ctx = (typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext))
        || (typeof globalThis !== 'undefined' && (globalThis.AudioContext || globalThis.webkitAudioContext));
      if (!Ctx) return;
      const ctx = new Ctx();
      const now = ctx.currentTime || 0;
      const notes = [660, 880];
      notes.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.0001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.16 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.16 + 0.14);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.15);
      });
      setTimeout(() => { try { ctx.close?.(); } catch {} }, 600);
    } catch {}
  }

  function getRuntimeState(card) {
    const key = card?.id || '__default_focus_timer__';
    const cfg = card?.focusTimer || {};
    const cfgMin = clampMinutes(cfg.defaultMinutes, 25);
    let st = runtimeStateById.get(key);
    if (!st) {
      st = {
        durationSec: cfgMin * 60,
        remainingSec: cfgMin * 60,
        running: false,
        endAt: 0,
        muted: Boolean(cfg.muted),
        lastCfgMin: cfgMin,
        lastCfgMuted: Boolean(cfg.muted),
        intervalId: null,
        completeTimeoutId: null
      };
      runtimeStateById.set(key, st);
    } else {
      if (!st.running && st.remainingSec === st.durationSec && cfgMin !== st.lastCfgMin) {
        st.durationSec = cfgMin * 60;
        st.remainingSec = cfgMin * 60;
        st.lastCfgMin = cfgMin;
      }
      if (Boolean(cfg.muted) !== st.lastCfgMuted) {
        st.muted = Boolean(cfg.muted);
        st.lastCfgMuted = Boolean(cfg.muted);
      }
    }
    return st;
  }

  function clearCompleteTimeout(st) {
    if (st.completeTimeoutId != null) {
      clearTimeout(st.completeTimeoutId);
      st.completeTimeoutId = null;
    }
  }

  function triggerComplete(st) {
    if (!st.running && st.remainingSec === 0) return;
    clearCompleteTimeout(st);
    if (st.intervalId != null) {
      clearInterval(st.intervalId);
      st.intervalId = null;
    }
    st.running = false;
    st.endAt = 0;
    st.remainingSec = 0;
    if (typeof re !== 'undefined' && re.Notice) {
      new re.Notice('专注倒计时结束，休息一下吧！', 8000);
    }
    if (!st.muted) playChime();
  }

  function scheduleCompleteTimeout(st, onAfterComplete) {
    clearCompleteTimeout(st);
    if (!st.running) return;
    const delayMs = Math.max(0, st.endAt - Date.now());
    st.completeTimeoutId = setTimeout(() => {
      st.completeTimeoutId = null;
      if (!st.running) return;
      triggerComplete(st);
      onAfterComplete?.();
    }, delayMs);
    if (typeof st.completeTimeoutId?.unref === 'function') st.completeTimeoutId.unref();
  }

  function getRemainingSec(st) {
    if (!st.running) return st.remainingSec;
    return Math.max(0, Math.ceil((st.endAt - Date.now()) / 1000));
  }

  const cardDef = {
    kind: 'focus-timer',
    templates: [{
      id: 'focus-timer',
      name: '专注倒计时',
      icon: 'timer',
      build: () => ({
        kind: 'focus-timer',
        title: '专注倒计时',
        w: 3,
        h: 3,
        focusTimer: { defaultMinutes: 25, muted: false }
      })
    }],
    liveness: { mode: 'static' },
    cloneConfig: (src, dst) => {
      if (src?.focusTimer) dst.focusTimer = { ...src.focusTimer };
    },
    render(ctx, card, containerEl, component) {
      const root = containerEl.createDiv({ cls: 'sd-card sd-focus-timer' });
      const st = getRuntimeState(card);

      if (ctx?.plugin && !ctx.plugin.__sdFocusTimerCleanup && typeof ctx.plugin.register === 'function') {
        ctx.plugin.__sdFocusTimerCleanup = true;
        ctx.plugin.register(() => {
          for (const item of runtimeStateById.values()) {
            clearCompleteTimeout(item);
            if (item.intervalId != null) {
              clearInterval(item.intervalId);
              item.intervalId = null;
            }
          }
        });
      }

      const clearTick = () => {
        if (st.intervalId != null) {
          clearInterval(st.intervalId);
          st.intervalId = null;
        }
      };
      clearTick();
      if (typeof component?.register === 'function') {
        component.register(() => clearTick());
      }

      // Header: presets + custom minutes + mute
      const head = root.createDiv({ cls: 'sd-timer-head' });
      const presetGroup = head.createDiv({ cls: 'sd-seg-group sd-timer-presets' });
      const presetBtns = PRESET_MINUTES.map((mins) => {
        const btn = presetGroup.createEl('button', {
          cls: 'sd-seg-btn',
          text: `${mins}m`,
          attr: { type: 'button', title: `设为 ${mins} 分钟` }
        });
        btn.addEventListener('click', () => {
          applyDurationMinutes(mins);
        });
        return { mins, btn };
      });

      const headRight = head.createDiv({ cls: 'sd-timer-head-right' });
      const customInput = headRight.createEl('input', {
        cls: 'sd-input sd-timer-custom-min',
        type: 'number',
        value: String(Math.round(st.durationSec / 60)),
        attr: { min: '1', max: '180', 'aria-label': '自定义分钟', title: '自定义时长（1-180 分钟）' }
      });
      const muteBtn = headRight.createEl('button', {
        cls: `sd-icon-btn sd-timer-mute${st.muted ? ' is-muted' : ''}`,
        text: st.muted ? '🔇' : '🔔',
        attr: {
          type: 'button',
          'aria-pressed': st.muted ? 'true' : 'false',
          title: st.muted ? '已静音（点击开启提示音）' : '提示音已开启（点击静音）'
        }
      });

      // Center: readout + thin progress bar
      const main = root.createDiv({ cls: 'sd-timer-main' });
      const readout = main.createDiv({ cls: 'sd-timer-readout' });
      const track = main.createDiv({ cls: 'sd-timer-track' });
      const progressFill = track.createDiv({ cls: 'sd-timer-progress' });

      // Bottom: primary start/pause + reset
      const actions = root.createDiv({ cls: 'sd-timer-actions' });
      const toggleBtn = actions.createEl('button', {
        cls: 'sd-btn sd-btn-primary sd-timer-toggle',
        attr: { type: 'button' }
      });
      const resetBtn = actions.createEl('button', {
        cls: 'sd-btn-ghost sd-timer-reset',
        text: '重置',
        attr: { type: 'button' }
      });

      let wasConnected = Boolean(root.isConnected);

      const notifyComplete = () => {
        triggerComplete(st);
      };

      const syncUi = () => {
        if (st.running && getRemainingSec(st) <= 0) {
          notifyComplete();
        }
        const rem = getRemainingSec(st);
        const total = Math.max(1, st.durationSec);
        const elapsedRatio = Math.max(0, Math.min(1, 1 - rem / total));
        const activeMins = Math.round(st.durationSec / 60);

        readout.textContent = formatMmSs(rem);
        progressFill.style.transform = `scaleX(${elapsedRatio})`;
        root.classList.toggle('is-running', st.running);
        root.classList.toggle('is-done', !st.running && rem === 0);

        for (const item of presetBtns) {
          item.btn.classList.toggle('is-active', item.mins === activeMins);
        }
        if (typeof document === 'undefined' || document.activeElement !== customInput) {
          customInput.value = String(activeMins);
        }

        if (st.running) {
          toggleBtn.textContent = '暂停';
        } else if (rem > 0 && rem < st.durationSec) {
          toggleBtn.textContent = '继续';
        } else {
          toggleBtn.textContent = '开始专注';
        }

        resetBtn.disabled = !st.running && rem === st.durationSec;
        muteBtn.textContent = st.muted ? '🔇' : '🔔';
        muteBtn.classList.toggle('is-muted', st.muted);
        muteBtn.setAttribute('aria-pressed', st.muted ? 'true' : 'false');
        muteBtn.setAttribute('title', st.muted ? '已静音（点击开启提示音）' : '提示音已开启（点击静音）');
      };

      const ensureInterval = () => {
        clearTick();
        if (!st.running) return;
        st.intervalId = setInterval(() => {
          if (root.isConnected) wasConnected = true;
          else if (wasConnected) {
            clearTick();
            return;
          }
          syncUi();
        }, 500);
      };

      function applyDurationMinutes(mins) {
        const clamped = clampMinutes(mins, 25);
        clearTick();
        clearCompleteTimeout(st);
        st.running = false;
        st.endAt = 0;
        st.durationSec = clamped * 60;
        st.remainingSec = clamped * 60;
        syncUi();
      }

      const commitCustomInput = () => {
        const parsed = Number(customInput.value);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          customInput.value = String(Math.round(st.durationSec / 60));
          return;
        }
        applyDurationMinutes(parsed);
      };

      customInput.addEventListener('change', commitCustomInput);
      customInput.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commitCustomInput();
          customInput.blur?.();
        }
      });

      muteBtn.addEventListener('click', () => {
        st.muted = !st.muted;
        syncUi();
      });

      toggleBtn.addEventListener('click', () => {
        if (st.running) {
          st.remainingSec = getRemainingSec(st);
          st.running = false;
          st.endAt = 0;
          clearTick();
          clearCompleteTimeout(st);
        } else {
          if (st.remainingSec <= 0) st.remainingSec = st.durationSec;
          st.endAt = Date.now() + st.remainingSec * 1000;
          st.running = true;
          ensureInterval();
          scheduleCompleteTimeout(st, () => { if (root.isConnected) syncUi(); });
        }
        syncUi();
      });

      resetBtn.addEventListener('click', () => {
        clearTick();
        clearCompleteTimeout(st);
        st.running = false;
        st.endAt = 0;
        st.remainingSec = st.durationSec;
        syncUi();
      });

      syncUi();
      if (st.running) {
        ensureInterval();
        scheduleCompleteTimeout(st, () => { if (root.isConnected) syncUi(); });
      }
    },
    renderEditor(containerEl, editorModal) {
      const card = editorModal.card;
      if (!card.focusTimer) card.focusTimer = { defaultMinutes: 25, muted: false };
      new re.Setting(containerEl)
        .setName('默认专注时长（分钟）')
        .setDesc('设置计时器初始化时的默认分钟数（1–180）。')
        .addText((t) => {
          t.setValue(String(clampMinutes(card.focusTimer.defaultMinutes, 25))).onChange((v) => {
            const n = Number(v);
            if (!Number.isFinite(n) || n <= 0) return;
            card.focusTimer.defaultMinutes = clampMinutes(n, 25);
            editorModal.opts.save();
          });
          if (t.inputEl) t.inputEl.type = 'number';
        });
      new re.Setting(containerEl)
        .setName('默认静音')
        .setDesc('开启后倒计时结束仅弹 Obsidian 通知，不播放提示音。')
        .addToggle((tg) => tg
          .setValue(Boolean(card.focusTimer.muted))
          .onChange((v) => {
            card.focusTimer.muted = Boolean(v);
            editorModal.opts.save();
          }));
    }
  };

  if (typeof summitRegisterCard === 'function') {
    summitRegisterCard(cardDef, {
      kindLabel: '专注倒计时',
      templateLabel: '专注倒计时',
      description: '极简工作倒计时（预设/自定义时长、切页不中断、到点通知与提示音）'
    });
  }
})();
