/* SummitDesk branding, card picker pruning, zero-sample bootstrap, and card registration helper. */
;(() => {
  const SUMMIT_DEFAULTS = __SUMMIT_EMBEDDED_DEFAULTS__;
  const SUMMIT_ICON_ID = 'summit-desk';
  const SUMMIT_ICON_SVG = '<svg viewBox="0 0 100 100" fill="none" stroke="currentColor" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 76 L38 30 L56 58 L70 40 L88 76 Z"/><path d="M8 84 H92"/><path d="M38 30 L45 41 L52 35"/></svg>';
  const KEEP_TEMPLATE_IDS = new Set([
    'note', 'daily', 'recent', 'favorites', 'bookmarks',
    'clock', 'search', 'stats', 'links', 'commands', 'text', 'leaf'
  ]);

  if (typeof re !== 'undefined' && typeof re.addIcon === 'function') {
    re.addIcon(SUMMIT_ICON_ID, SUMMIT_ICON_SVG);
  }

  if (typeof bs !== 'undefined' && bs.prototype) {
    bs.prototype.brandIconId = function () { return SUMMIT_ICON_ID; };
    const prevLoadSettings = bs.prototype.loadSettings;
    bs.prototype.loadSettings = async function () {
      const saved = await this.loadData();
      const isFresh = saved == null || (typeof saved === 'object' && !Array.isArray(saved) && Object.keys(saved).length === 0);
      if (isFresh && SUMMIT_DEFAULTS && typeof SUMMIT_DEFAULTS === 'object' && Object.keys(SUMMIT_DEFAULTS).length > 0) {
        await this.saveData(JSON.parse(JSON.stringify(SUMMIT_DEFAULTS)));
      }
      if (typeof prevLoadSettings === 'function') {
        await prevLoadSettings.call(this);
      }
      this.isFirstRun = isFresh;
    };
  }

  if (typeof En !== 'undefined' && En.prototype) {
    En.prototype.getIcon = function () { return SUMMIT_ICON_ID; };
  }

  if (typeof ua !== 'undefined' && ua) {
    if (ua.view) ua.view.displayName = 'SummitDesk';
    if (ua.ribbon) ua.ribbon.openHome = '打开 SummitDesk 工作台';
    if (ua.commands) {
      ua.commands.openHome = '打开 SummitDesk 工作台';
      ua.commands.runSetup = '设置 SummitDesk（首次运行向导）';
    }
    if (ua.settings && ua.settings.about) {
      ua.settings.about.heading = '关于 SummitDesk';
      ua.settings.about.setup = '设置 SummitDesk';
    }
    if (ua.cardPicker && ua.cardPicker.categories) {
      ua.cardPicker.categories.summit = 'SummitDesk 核心卡片';
    }
    if (typeof aD !== 'undefined' && aD) {
      aD.summit = 'layout-grid';
    }
    if (!ua.editors) ua.editors = {};
    if (!ua.editors.kinds) ua.editors.kinds = {};
    if (!ua.templates) ua.templates = {};
    if (!ua.templateDescriptions) ua.templateDescriptions = {};
  }

  function rebuildPickerDerived() {
    if (typeof Il === 'undefined' || !Array.isArray(Il)) return;
    if (typeof ds !== 'undefined' && Array.isArray(ds)) {
      ds.splice(0, ds.length, ...Il.map(c => c.category));
    }
    if (typeof ZC !== 'undefined' && Array.isArray(ZC)) {
      ZC.splice(0, ZC.length, ...Il.flatMap(c => c.templates));
    }
    if (typeof Pl !== 'undefined' && Array.isArray(Pl) && typeof im !== 'undefined' && im && typeof im.get === 'function') {
      const next = ZC.map(id => im.get(id)).filter(Boolean);
      Pl.splice(0, Pl.length, ...next);
    }
  }

  if (typeof Il !== 'undefined' && Array.isArray(Il)) {
    const summitIdx = Il.findIndex(c => c.category === 'summit');
    const existingSummit = summitIdx >= 0 ? [...Il[summitIdx].templates] : [];
    const pruned = [];
    for (const cat of Il) {
      if (cat.category === 'summit') continue;
      const kept = (cat.templates || []).filter(id => KEEP_TEMPLATE_IDS.has(id));
      if (kept.length > 0) pruned.push({ category: cat.category, templates: kept });
    }
    Il.splice(0, Il.length, { category: 'summit', templates: existingSummit }, ...pruned);
    rebuildPickerDerived();
  }

  function summitRegisterCard(cardDef, meta = {}) {
    if (!cardDef || !cardDef.kind) throw new Error('summitRegisterCard requires cardDef.kind');
    if (typeof ls !== 'undefined' && ls) {
      ls[cardDef.kind] = cardDef;
    }
    if (typeof Jo !== 'undefined' && Array.isArray(Jo) && !Jo.includes(cardDef.kind)) {
      Jo.push(cardDef.kind);
    }
    if (typeof Il !== 'undefined' && Array.isArray(Il)) {
      let summitCat = Il.find(c => c.category === 'summit');
      if (!summitCat) {
        summitCat = { category: 'summit', templates: [] };
        Il.unshift(summitCat);
      }
      for (const tpl of cardDef.templates || []) {
        if (typeof im !== 'undefined' && im && typeof im.set === 'function') im.set(tpl.id, tpl);
        if (!summitCat.templates.includes(tpl.id)) summitCat.templates.push(tpl.id);
        if (typeof ua !== 'undefined' && ua) {
          ua.templates[tpl.id] = meta.templateLabels?.[tpl.id] || meta.templateLabel || tpl.name || cardDef.kind;
          if (meta.descriptions?.[tpl.id] || meta.description) {
            ua.templateDescriptions[tpl.id] = meta.descriptions?.[tpl.id] || meta.description;
          }
        }
      }
      rebuildPickerDerived();
    }
    if (typeof ua !== 'undefined' && ua) {
      ua.editors.kinds[cardDef.kind] = meta.kindLabel || cardDef.templates?.[0]?.name || cardDef.kind;
    }
    return cardDef;
  }

  globalThis.summitRegisterCard = summitRegisterCard;
  if (typeof window !== 'undefined') window.summitRegisterCard = summitRegisterCard;
})();
