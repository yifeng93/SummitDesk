# `src/home-base.js` 底座钩子地图（免整读速查）

> **严禁整读 `src/home-base.js`（509 KB）、`main.js`（985 KB）或 `src/styles/base.css` / `styles.css`（439 KB）**。
> 本文档已锁定所有实测验证的压缩符号、偏移量与扩展范式；如需查证细节，只允许用 `node -e` 定点截取 ≤ 600 字符。

---

## 1. 核心全局符号（`src/home-base.js`）

| 符号 | 类型 / 用途 | 约略字符偏移 | 关键说明 |
| --- | --- | --- | --- |
| `re` | `require("obsidian")` | 头部 | 提供 `Plugin`, `Modal`, `Setting`, `Notice`, `TFile`, `normalizePath`, `addIcon`, `requestUrl` 等 |
| `ua` | 中文本地化字典 | 头部 | 包含 `ua.commands`, `ua.editors.kinds`, `ua.templates`, `ua.templateDescriptions`, `ua.cardPicker.categories` |
| `ls` | 卡片注册表对象 | `@487792` | `{ [kind]: CardDefinition }`；`function un(e){ return ls[e.kind] ?? XC }` |
| `Jo` | 已注册卡片类型数组 | `@488140` | `Object.keys(ls)`；`backup-reliability.js` 直接传 `{ kinds: Jo }` 做备份校验，**不要从中删除内建 kind** |
| `Il` | 卡片选择器分类数组 | `@488224` | `[{ category: "notes", templates: [...] }, ...]`；裁剪卡片时只改 `Il` / `ds` / `ZC` / `Pl` |
| `ds` / `ZC` / `im` / `Pl` | 选择器派生集合 | `@488500+` | `ds = Il.map(e=>e.category)`，`ZC = Il.flatMap(e=>e.templates)`，`im = Map<tplId, tpl>`，`Pl = ZC.map(id=>im.get(id))` |
| `Dt` | 主页视图 Type ID | `@533798` | 原值 `"carrot-home-view"`，Task 1b 改为 `"summit-desk-view"` |
| `En` | `ItemView` 视图类 | `@533820` | `getViewType()`, `getIcon()`, `render()`, `onPaneMenu(menu)`, `refreshCards(kinds)` |
| `bs` | `Plugin` 主类 | `@616390` | `onload()`, `loadSettings()`, `saveData()`, `brandIconId()`, `maybeRefreshOnFocus(leaf)`, `refreshDataCards(kinds)` |
| `gs` | `PluginSettingTab` 类 | 底座内 | 通过 `gs.prototype` 的 `activeRoute` / `renderIndex` / `renderInto` / `hide` 挂载新设置页 |

---

## 2. 卡片定义标准范式（参考内建 `Qc` @157517）

```js
const myCardDef = {
  kind: 'feishu-calendar',
  templates: [{
    id: 'feishu-calendar',
    name: '飞书日历',
    icon: 'calendar',
    build: () => ({ kind: 'feishu-calendar', title: '飞书日历', w: 4, h: 4, feishuCalendar: { view: 'today' } })
  }],
  liveness: { mode: 'static' },
  async render(ctx, card, containerEl, component) {
    // ctx.plugin / ctx.app / containerEl (Obsidian DOM)
  },
  // 注意参数顺序：第一参数是容器 DOM，第二参数是 editorModal（切勿写反！）
  renderEditor(containerEl, editorModal) {
    const card = editorModal.card;
    new re.Setting(containerEl)
      .setName('示例配置')
      .addText(t => t.setValue(card.title || '').onChange(v => {
        card.title = v;
        editorModal.opts.save();
      }));
  }
};
```

注册新卡片时（通过 `summitRegisterCard`）：
1. 写入 `ls[def.kind] = def`，并在 `Jo` 中追加 `def.kind`（去重）。
2. 将 `def.templates` 写入 `im`，并在 `Il` 顶部 `summit` 分类下追加模板 ID，同步重建 `ds` / `ZC` / `Pl`。
3. 写入 `ua.editors.kinds[def.kind]`、`ua.templates[tpl.id]`、`ua.templateDescriptions[tpl.id]`。

---

## 3. 设置页路由扩展范式（参考原 `top-area-settings.js`）

```js
const key = 'hearth-settings-tab';
const prevRoute = gs.prototype.activeRoute;
const prevIndex = gs.prototype.renderIndex;
const prevRender = gs.prototype.renderInto;
const prevHide = gs.prototype.hide;

gs.prototype.activeRoute = function () {
  const saved = this.app.loadLocalStorage(key);
  return (saved === 'feishu' || saved === 'wiki') ? saved : prevRoute.call(this);
};
// renderIndex: 在 .hearth-settings-index-head 后插入入口行，点击调用 this.navigate('feishu' | 'wiki')
// renderInto(container): 命中自定义 route 时渲染对应页面，否则回落 prevRender.call(this, container)
```

---

## 4. 备份与样式扩展注意点

- `src/backup-reliability.js` 使用 `carrotBackupReliabilityCore({ kinds: Jo })`：保持 `ls`/`Jo` 包含原有 29 种 + 新增 6 种（`focus-timer`、`feishu-calendar`、`feishu-tasks`、`dept-projects`、`dept-recent`、`wiki-approval`）= **35 种**卡片，避免破坏旧布局备份导入兼容性。
- `styles.css` 由 `scripts/build-runtime.cjs` 拼接 `src/styles/base.css`（只读原样保留）+ `src/styles/summit.css`（所有新增 `.sd-*` 样式）生成。
