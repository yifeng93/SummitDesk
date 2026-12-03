const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../src/workbench-polish.js'),'utf8');
function harness(releaseNotes){
  const events={},bookmarkEvents={},subscriptions=[],commands=[],refreshes=[],cleanups=[],timers=new Map;let nextTimer=0;
  class View{constructor(){this.plugin={settings:{}};this.contentEl={querySelector:()=>null};this.cardRefreshers=new Map;this.scrollTop=137;this.search='正在检索';}render(){this.fullRenders=(this.fullRenders||0)+1;}refreshCards(kinds){refreshes.push(kinds);return kinds.length;}onPaneMenu(menu){menu.items.push({title:'原有菜单'});}}
  class Plugin{async onload(){}whenHomeLayoutReady(fn){this.app.workspace.onLayoutReady(fn)}register(fn){cleanups.push(fn)}addCommand(c){commands.push(c);}registerEvent(s){subscriptions.push(s);}}
  class Settings{homeSection(){}}
  const sandbox={window:{setTimeout:fn=>{const id=++nextTimer;timers.set(id,fn);return id},clearTimeout:id=>timers.delete(id)},bs:Plugin,En:View,gs:Settings,Io:()=>({kind:'none'}),le:settings=>settings.lowPower===true,require:()=>({Notice:class{},Setting:class{}})};
  if(releaseNotes)Object.assign(sandbox,{jl:releaseNotes,nf:(a,b)=>a.localeCompare(b,undefined,{numeric:true})>0});
  vm.createContext(sandbox);vm.runInContext(source,sandbox);
  const plugin=new Plugin;plugin.settings={liveRefresh:true};plugin.seenActiveHomeLeaves=new WeakSet;plugin.refreshDataCards=k=>{refreshes.push(k);return k.length};plugin.liveRefreshDebounced=Object.assign(()=>plugin.runLiveRefresh(),{cancel(){}});
  plugin.app={workspace:{on:(kind,callback)=>{events[kind]=callback;return{kind}},onLayoutReady:callback=>callback()},internalPlugins:{getPluginById:()=>({instance:{on:(kind,callback)=>{bookmarkEvents[kind]=callback;return{kind:'bookmark-'+kind}}}})}};
  return{plugin,View,cleanups,events,bookmarkEvents,subscriptions,commands,refreshes,releaseNotes:sandbox.jl,flush:()=>{for(const fn of timers.values())fn();timers.clear()},core:sandbox.carrotWorkbenchCore()};
}
test('returning Home refreshes local data even when live refresh is off, preserving the view and search',()=>{
  const h=harness(),view=new h.View;h.plugin.settings.liveRefresh=false;
  const reference=view.cardRefreshers;h.plugin.maybeRefreshOnFocus({view});assert.equal(h.refreshes.length,0);h.flush();
  assert.ok(h.refreshes[0].includes('recent'));assert.ok(h.refreshes[0].includes('bookmarks'));
  assert.ok(h.refreshes[0].includes('tasks'));assert.equal(view.fullRenders,undefined);
  assert.equal(view.cardRefreshers,reference);assert.equal(view.search,'正在检索');assert.equal(view.scrollTop,137);
  for(const external of ['schedule','reading','rss','jira','git','web','dataview'])assert.ok(!h.refreshes[0].includes(external));
});
test('background file and bookmark updates respect live refresh and low power, with managed subscriptions',async()=>{
  const h=harness();await h.plugin.onload();h.events['file-open']();h.bookmarkEvents.changed();
  assert.equal(h.refreshes.length,2);assert.equal(h.subscriptions.length,2);
  h.plugin.settings.liveRefresh=false;h.events['file-open']();assert.equal(h.refreshes.length,2);
  h.plugin.settings.liveRefresh=true;h.plugin.settings.lowPower=true;h.bookmarkEvents.changed();assert.equal(h.refreshes.length,2);
  h.commands.find(c=>c.id==='refresh-workbench-data').callback();assert.equal(h.refreshes.length,3);
});
test('other views never refresh Home, and the menu keeps existing items and refuses layout editing',()=>{
  const h=harness();h.plugin.maybeRefreshOnFocus({view:{}});assert.equal(h.refreshes.length,0);
  const view=new h.View,menu={items:[],addItem(callback){const item={setTitle(title){this.title=title;return this},setIcon(){return this},onClick(run){this.run=run;return this}};callback(item);this.items.push(item)}};
  view.onPaneMenu(menu);assert.equal(menu.items[0].title,'原有菜单');assert.equal(menu.items[1].title,'刷新工作台数据');
  view.arrangeMode=true;menu.items[1].run();assert.equal(h.refreshes.length,0);
  view.arrangeMode=false;menu.items[1].run();assert.equal(h.refreshes.length,1);
});
test('title protection defaults off and preserves explicit background-aware choices',()=>{
  const {core}=harness(),image={kind:'image',value:'wallpaper.png',layout:'full',opacity:1};
  assert.equal(core.titleMode(), 'none');assert.equal(core.titleMode({}), 'none');
  assert.equal(core.protectTitle({},image),false);assert.equal(core.protectTitle({headerReadability:'none'},image),false);
  assert.equal(core.protectTitle({headerReadability:'auto'},image),true);
  assert.equal(core.protectTitle({headerReadability:'auto'}, {...image,layout:'banner'}),false);assert.equal(core.protectTitle({headerReadability:'auto'}, {...image,opacity:0}),false);
  assert.equal(core.protectTitle({}, {kind:'none'}),false);assert.equal(core.protectTitle({headerReadability:'always'},{kind:'none'}),true);
  assert.equal(core.titleMode({headerReadability:'legacy-or-broken'}),'none');
});

test('a deferred focus repaint is canceled when focus moves or the plugin unloads',async()=>{
  const h=harness();await h.plugin.onload();const leaf={view:new h.View};
  h.plugin.maybeRefreshOnFocus(leaf);h.plugin.app.workspace.activeLeaf={view:{}};h.flush();assert.equal(h.refreshes.length,0);
  h.plugin.app.workspace.activeLeaf=leaf;h.plugin.maybeRefreshOnFocus(leaf);h.cleanups.forEach(fn=>fn());h.flush();assert.equal(h.refreshes.length,0);
});

test('release notes preserve the shared 2.2.0 entry and insert a sorted fallback only when missing',()=>{
 const notes=[{version:'2.2.2'},{version:'2.2.0',markdown:'统一文案'}];
 assert.equal(harness(notes).releaseNotes,notes);
 const patched=harness([{version:'2.1.9'},{version:'2.2.2'}]).releaseNotes;
 assert.deepEqual(Array.from(patched,entry=>entry.version),['2.2.2','2.2.0','2.1.9']);
});

test('En.prototype.render packs switcher, compact search bar, subtle SummitDesk mark, and arrange button into single .sd-topbar row outside arrangeMode',()=>{
  const {JSDOM}=require('jsdom');
  const dom=new JSDOM('<!doctype html><html><body></body></html>');
  const {document}=dom.window;
  const h=harness();
  const buildDome=(view,arrangeMode=false)=>{
    view.arrangeMode=arrangeMode;
    view.plugin.settings={
      showTitle:false,
      showSearch:true,
      searchPlaceholder:'',
      dashboards:[{id:'d1',name:'日常工作台'},{id:'d2',name:'审批中心'},{id:'d3',name:'社群'}],
      activeDashboardId:'d1'
    };
    const root=document.createElement('div');
    root.className='hearth-view';
    const inner=document.createElement('div');
    inner.className='hearth-inner';
    const swZone=document.createElement('div');
    swZone.className='hearth-dash-switcher-zone';
    const sw=document.createElement('div');
    sw.className='hearth-dash-switcher';
    for(const num of ['1','2','3']){
      const b=document.createElement('button');
      b.className='hearth-dash-btn';
      b.textContent=num;
      sw.append(b);
    }
    swZone.append(sw);
    const header=document.createElement('div');
    header.className='hearth-header';
    const searchWrap=document.createElement('div');
    searchWrap.className='hearth-search-wrap';
    const searchCol=document.createElement('div');
    searchCol.className='hearth-search-col';
    const search=document.createElement('div');
    search.className='hearth-search';
    const inp=document.createElement('input');
    inp.className='hearth-search-input';
    inp.placeholder='在库中搜索…';
    search.append(inp);
    const filters=document.createElement('div');
    filters.className='hearth-filters';
    searchCol.append(search,filters);
    searchWrap.append(searchCol);
    header.append(searchWrap);
    const dash=document.createElement('div');
    dash.className='hearth-dashboard';
    const toolbar=document.createElement('div');
    toolbar.className=arrangeMode?'hearth-toolbar is-arranging':'hearth-toolbar';
    const arrangeZone=document.createElement('div');
    arrangeZone.className='hearth-arrange-zone';
    const toolBtn=document.createElement('button');
    toolBtn.className='hearth-tool-btn';
    arrangeZone.append(toolBtn);
    toolbar.append(arrangeZone);
    dash.append(toolbar);
    inner.append(swZone,header,dash);
    root.append(inner);
    view.contentEl=root;
    view.render();
    return root;
  };

  const view=new h.View();
  const root=buildDome(view,false);
  assert.ok(root.classList.contains('sd-topbar-enabled'));
  const topbar=root.querySelector('.sd-topbar');
  assert.ok(topbar,'expected .sd-topbar');
  assert.equal(root.querySelector('.hearth-inner').firstElementChild,topbar);
  assert.deepEqual(
    [...topbar.querySelectorAll('.sd-topbar-left .sd-dash-btn-label')].map(el=>el.textContent),
    ['日常工作台','审批中心','社群']
  );
  const inp=topbar.querySelector('.sd-topbar-center .hearth-search-input');
  assert.ok(inp);
  assert.match(inp.placeholder,/搜索.*>/);
  const brand=topbar.querySelector('.sd-topbar-right .sd-brand-mark');
  assert.equal(brand?.textContent,'SummitDesk');
  assert.ok(topbar.querySelector('.sd-topbar-right .hearth-arrange-zone'));
  assert.ok(root.querySelector('.hearth-header')?.classList.contains('sd-header-collapsed'));
  assert.ok(root.querySelector('.hearth-toolbar')?.classList.contains('sd-toolbar-collapsed'));

  // arrangeMode leaves native toolbar intact
  const editView=new h.View();
  const editRoot=buildDome(editView,true);
  assert.equal(editRoot.querySelector('.sd-topbar'),null);
  assert.equal(editRoot.classList.contains('sd-topbar-enabled'),false);
});

test('debounces vault/metadataCache bursts into one refresh and protects dirty wiki-approval drafts', async () => {
  const { JSDOM } = require('jsdom');
  const dom = new JSDOM('<!doctype html><html><body><div class="sd-wiki-approval" data-sd-dirty="true"></div></body></html>');
  const events = {}, metaEvents = {}, vaultEvents = {}, timers = new Map(), refreshes = [];
  let nextTimer = 0;
  class View { constructor(){ this.plugin={settings:{}}; } render(){} refreshCards(k){ refreshes.push(k); return k.length; } onPaneMenu(){} }
  class Plugin { async onload(){} whenHomeLayoutReady(){} register(){} addCommand(){} registerEvent(){} }
  class Settings { homeSection(){} }
  const sandbox = {
    document: dom.window.document,
    window: {
      setTimeout: (fn, ms) => { const id = ++nextTimer; timers.set(id, { fn, ms }); return id; },
      clearTimeout: (id) => timers.delete(id)
    },
    bs: Plugin, En: View, gs: Settings, Io: () => ({ kind: 'none' }), le: () => false,
    require: () => ({ Notice: class {}, Setting: class {} })
  };
  vm.createContext(sandbox);
  vm.runInContext(source, sandbox);
  const plugin = new Plugin();
  plugin.settings = {};
  plugin.refreshDataCards = (k) => { refreshes.push(k); return k.length; };
  plugin.liveRefreshDebounced = Object.assign(() => {}, { cancel(){} });
  plugin.app = {
    workspace: { on: (k, cb) => { events[k] = cb; return {}; }, onLayoutReady: () => {} },
    metadataCache: { on: (k, cb) => { metaEvents[k] = cb; return {}; } },
    vault: { on: (k, cb) => { vaultEvents[k] = cb; return {}; } },
    internalPlugins: { getPluginById: () => null }
  };
  await plugin.onload();
  metaEvents.changed();
  vaultEvents.create();
  vaultEvents.rename();
  assert.equal(timers.size, 1, 'multiple events should coalesce into a single 300ms timer');
  for (const t of timers.values()) {
    assert.equal(t.ms, 300);
    t.fn();
  }
  assert.equal(refreshes.length, 1);
  assert.deepEqual(Array.from(refreshes[0]), ['dept-projects', 'dept-recent'], 'dirty approval card must be skipped');
});
