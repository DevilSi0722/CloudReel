import {app,BrowserWindow,ipcMain} from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import {fileURLToPath,pathToFileURL} from 'node:url';
const root=process.env.CLOUDREEL_PACKAGE_ROOT||fileURLToPath(new URL('../../',import.meta.url));
app.setName('CloudReel-Discovery-UI');app.setPath('userData',process.env.CLOUDREEL_TEST_DIRECTORY);
let window,provider,liveCatalog;
const state={settings:{baiduMode:'web',autoSync:false,autoScrape:false},accounts:{baidu:{connected:true,mode:'web',profile:{}},trakt:{connected:false}},items:[],collections:[],logs:[],pendingCount:0,scrape:{running:false},scan:{running:false},scanRoots:[],discoveryTransfers:[],runtime:{desktop:true,version:'0.3.26',mpvReady:true},player:null};
state.scanRoots=[
  {id:'movie',source:'baidu',enabled:true,path:'/infuse电影',fsId:'301'},
  {id:'show',source:'baidu',enabled:true,path:'/infuse电视剧'}
];
const calls=[],wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));let pageThreeFailed=false;
const until=async check=>{for(let i=0;i<100;i++){if(await check())return;await wait(40);}throw new Error('UI timeout');};
app.whenReady().then(async()=>{
  if(process.env.CLOUDREEL_DISCOVERY_LIVE_IMAGES){
    const {DiscoveryBrowser}=await import(pathToFileURL(path.join(root,'electron/services/discovery-browser.mjs')).href);
    const {DiscoveryService}=await import(pathToFileURL(path.join(root,'electron/services/discovery.mjs')).href);
    provider=new DiscoveryService({createBrowser:()=>new DiscoveryBrowser('https://sidhub.cc')});liveCatalog=await provider.catalog();
    assert.equal(liveCatalog.movies.length,20);
  }
  ipcMain.handle('cloudreel:invoke',async(_event,method,payload)=>{
    calls.push({method,payload});let value=state;
    if(method==='discovery:catalog') {
      await wait(payload.query==='旧查询'?400:60);
      if(!payload.query&&payload.page===3&&!pageThreeFailed){pageThreeFailed=true;return {ok:false,error:'暂时无法读取下一页，请重试。'};}
      const start=payload.page===2?20:payload.page===3?40:1;
      value={movies:Array.from({length:payload.query?2:20},(_,index)=>({id:String(start+index),title:payload.query?payload.query+' '+(index+1):liveCatalog?.movies[index]?.title||'影视作品 '+(start+index),poster:liveCatalog?.movies[index]?.poster||null})),next:!payload.query&&payload.page<3?'next':null};
    }
    if(method==='discovery:detail') value={title:'硅谷 第四季',overview:'理想与现实之间，总有新的故事。选择版本后，将影片保存到自己的云端影院。',poster:null,resources:[...Array.from({length:14},(_,index)=>({id:'r'+index,title:'硅谷 第四季 · 1080P · 中英字幕 · 资源 '+(index+1),provider:'baidu'})),{id:'quark1',title:'夸克版本 1',provider:'quark'},{id:'quark2',title:'夸克版本 2',provider:'quark'},{id:'xunlei1',title:'迅雷版本',provider:'xunlei'},{id:'unknown1',title:'未标注版本',provider:'unknown'}]};
    if(method==='discovery:preview') value={handle:'preview',work:{title:'硅谷',kind:'episode',season:4,year:2014},directory:'/',page:1,hasMore:false,files:[{fs_id:'100',server_filename:'硅谷 第四季',path:'/Silicon.Valley',isdir:1,size:0}]};
    if(method==='discovery:naming'){await wait(100);value={total:110,renamed:109,skipped:1,files:[{original:'Silicon.Valley.S04E03.mkv',name:'硅谷 - S04E03.mkv',reason:'',directory:'/Silicon.Valley'},...Array.from({length:108},(_,i)=>({original:`${i+4} 4K.mkv`,name:`硅谷 - S04E${i+4} - 2160p.mkv`,reason:'',directory:'/Silicon.Valley'})),{original:'第01-02集.mkv',name:'第01-02集.mkv',reason:'包含多集或多个集数，保留原名',directory:'/Silicon.Valley/待确认'}]};}
    if(method==='discovery:files') value={directory:'/Silicon.Valley',page:1,hasMore:false,files:[{fs_id:'101',server_filename:'Silicon.Valley.S04E03.mkv',path:'/Silicon.Valley/Silicon.Valley.S04E03.mkv',isdir:0,size:1024**3}]};
    if(method==='baidu:folders') {
      const files=payload.directory==='/'?[{fs_id:'300',server_filename:'电影',path:'/Movies',isdir:1,size:0},{fs_id:'302',server_filename:'infuse电视剧',path:'/infuse电视剧',isdir:1,size:0}]:[];
      value={files,hasMore:false,nextStart:files.length};
    }
    if(method==='discovery:stopSubscription') {state.shareSubscriptions=[];value=state;}
    if(method==='discovery:checkSubscription') {state.shareSubscriptions[0].message='Updated';value=state;}
    if(method==='discovery:transfer') {if(payload.subscribe)state.shareSubscriptions=[{id:'subscription',title:'Fixture',directory:payload.directory,target:payload.target.path,message:'Pending',checking:false}];state.discoveryTransfers=[{id:'job',status:'submitted',title:'硅谷 第四季',target:'/Movies',message:'百度正在保存文件',at:new Date().toISOString(),count:0,canCheck:true}];window.webContents.send('cloudreel:state',state);value=state.discoveryTransfers[0];}
    return {ok:true,value};
  });
  window=new BrowserWindow({show:false,width:1380,height:900,webPreferences:{preload:path.join(root,'electron/preload.cjs'),contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,offscreen:true}});
  for(const method of ['show','showInactive','focus'])window[method]=()=>{throw new Error('visibility prohibited');};
  await window.loadFile(path.join(root,'dist/index.html'));const js=script=>window.webContents.executeJavaScript(script);
  const click=label=>js(`Array.from(document.querySelectorAll('button')).find(button=>button.textContent.trim()===${JSON.stringify(label)}).click()`);
  const capture=async name=>{if(!process.env.CLOUDREEL_UI_OUTPUT)return;fs.mkdirSync(process.env.CLOUDREEL_UI_OUTPUT,{recursive:true});await wait(300);window.webContents.invalidate();await window.webContents.capturePage();await wait(120);fs.writeFileSync(path.join(process.env.CLOUDREEL_UI_OUTPUT,name),(await window.webContents.capturePage()).toPNG());};
  await until(()=>js("Boolean(document.querySelector('.nav-item'))"));assert.equal(calls.some(call=>call.method==='discovery:catalog'),false);
  await click('发现');await until(()=>js("document.querySelectorAll('.discovery-card').length===20"));
  assert.equal(calls.find(call=>call.method==='discovery:catalog').payload.order,'hot');
  assert.equal(await js("document.querySelector('.discovery-sort button[aria-pressed=true]').textContent"),'近期热门');
  if(liveCatalog){await until(()=>js("Array.from(document.querySelectorAll('.discovery-cover img')).filter(img=>img.naturalWidth>0).length>=6"));console.log(JSON.stringify({liveArtworkLoaded:await js("Array.from(document.querySelectorAll('.discovery-cover img')).filter(img=>img.naturalWidth>0).length")}));}
  await capture('discovery-grid.png');
  await js("window.scrollTo(0,document.documentElement.scrollHeight)");await until(()=>js("document.querySelectorAll('.discovery-card').length===39"));
  assert.equal(calls.filter(call=>call.method==='discovery:catalog'&&call.payload.page===2).length,1,'one request per automatic page, with duplicate cards merged');
  await js("window.scrollTo(0,document.documentElement.scrollHeight)");await until(()=>js("Boolean(document.querySelector('.discovery-page-error'))"));await wait(250);
  assert.equal(calls.filter(call=>call.method==='discovery:catalog'&&call.payload.page===3).length,1,'pagination failures do not repeatedly retry');
  assert.equal(await js("document.querySelectorAll('.discovery-card').length"),39,'a pagination failure preserves loaded cards');
  await click('重试加载');await until(()=>js("document.querySelectorAll('.discovery-card').length===59"));
  await js("window.scrollTo(0,document.documentElement.scrollHeight)");await wait(200);assert.equal(calls.some(call=>call.method==='discovery:catalog'&&call.payload.page>3),false);
  // Navigate from a later loaded page, scroll the detail independently, then
  // return before paint without a catalogue refetch or extra pagination.
  await js("document.querySelectorAll('.discovery-card')[38].scrollIntoView({block:'center',behavior:'instant'})");await wait(80);
  const catalogScroll=await js('window.scrollY'),catalogCalls=calls.filter(call=>call.method==='discovery:catalog').length;
  assert.ok(catalogScroll>600);
  await js("document.querySelectorAll('.discovery-card')[38].click()");await until(()=>js("document.querySelectorAll('.discovery-resource').length===12"));
  assert.equal(await js('window.scrollY'),0,'details start at their own top');
  await js("window.scrollTo(0,document.documentElement.scrollHeight)");await click('返回发现');
  await until(()=>js("document.querySelectorAll('.discovery-card').length===59"));
  assert.equal(await js('window.scrollY'),catalogScroll,'return restores the exact catalogue offset');
  await capture('discovery-return-position.png');
  assert.equal(await js("document.activeElement===document.querySelectorAll('.discovery-card')[38]"),true,'keyboard focus returns without scrolling');
  assert.equal(calls.filter(call=>call.method==='discovery:catalog').length,catalogCalls);
  await js("document.activeElement.click()");await until(()=>js("Boolean(document.querySelector('.discovery-detail'))"));await click('返回发现');await wait(100);
  assert.equal(await js('window.scrollY'),catalogScroll,'repeated visits preserve the same position');
  await js("window.scrollTo(0,0)");
  await js("document.querySelector('[aria-label=\"刷新发现页\"]').click()");await until(()=>calls.some(call=>call.method==='discovery:catalog'&&call.payload.fresh===true));await until(()=>js("!document.querySelector('[aria-label=\"刷新发现页\"]').disabled"));
  await js("document.querySelector('.discovery-tabs button:nth-child(3)').click()");await until(()=>calls.some(call=>call.method==='discovery:catalog'&&call.payload.category==='shows'));
  await js("(()=>{const input=document.querySelector('[aria-label=\"搜索片源\"]');const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;setter.call(input,'旧查询');input.dispatchEvent(new Event('input',{bubbles:true}));})()");await wait(370);
  await js("(()=>{const input=document.querySelector('[aria-label=\"搜索片源\"]');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'硅谷');input.dispatchEvent(new Event('input',{bubbles:true}));})()");
  await until(()=>js("document.querySelector('.discovery-card strong')?.textContent==='硅谷 1'"));assert.equal(await js("Boolean(document.querySelector('.view-discovery'))"),true);
  await js("document.querySelector('.discovery-card').click()");await until(()=>js("document.querySelectorAll('.discovery-resource').length===12"));
  assert.equal(await js("document.querySelector('.discovery-provider-tabs button[aria-pressed=true]').dataset.provider"),'baidu');
  assert.equal(await js("[...document.querySelectorAll('.discovery-resource .discovery-provider')].every(node=>node.textContent==='百度网盘')"),true);
  await js("document.querySelector('[data-provider=quark]').click()");assert.equal(await js("document.querySelectorAll('.discovery-resource:disabled').length"),2);
  await js("document.querySelector('[data-provider=all]').click()");await click('显示更多资源');assert.equal(await js("document.querySelectorAll('.discovery-resource').length"),18);
  assert.equal(await js("document.querySelectorAll('.discovery-resource:disabled').length"),3,'other providers are labelled without pretending to support saving');
  await js("document.querySelector('[data-provider=baidu]').click()");
  await click('显示更多资源');assert.equal(await js("document.querySelectorAll('.discovery-resource').length"),14);await capture('discovery-detail.png');
  await js("document.querySelector('.discovery-resource').click()");await until(()=>js("Boolean(document.querySelector('.share-file'))"));
  assert.equal(await js("document.querySelector('.share-destination p').textContent"),'/infuse电视剧');
  assert.equal(await js("document.querySelector('.share-save-footer .primary').disabled"),true);
  await js("document.querySelector('.share-file input').click()");await js("document.querySelector('.share-file>button').click()");await until(()=>js("document.querySelector('.share-file button span')?.textContent.includes('S04E03')"));
  assert.equal(await js("document.querySelector('.share-file input').checked"),false,'opening a selected folder must not retain whole-season selection');
  await js("document.querySelector('.share-file input').click()");
  assert.equal(await js("document.querySelector('.share-destination + label input').checked"),true);
  await click('选择文件夹');await until(()=>js("document.querySelectorAll('.folder-choice').length===2"));
  assert.equal(await js("document.querySelector('.folder-picker-footer button').disabled"),true,'root cannot trigger a whole-account ingestion');
  assert.equal(await js("document.querySelectorAll('[role=dialog]').length"),1,'destination picker has one focus trap');
  await js("document.querySelector('.folder-choice').click()");await until(()=>js("document.querySelector('.folder-picker-selection p')?.textContent==='/Movies'"));await until(()=>js("!document.querySelector('.folder-picker-footer button').disabled"));await click('保存到此文件夹');
  await until(()=>js("Boolean(document.querySelector('.share-save-footer'))"));await until(()=>js("Boolean(document.querySelector('.share-naming details'))"));assert.equal(calls.some(call=>call.method==='library:mountBaidu'),false);
  assert.equal(await js("document.querySelector('.share-naming input[type=checkbox]').checked"),true);
  assert.equal(await js("document.querySelector('[aria-label=\"保存剧集季数\"]').value"),'4');
  await js("document.querySelector('.share-naming summary').click()");assert.equal(await js("document.querySelector('.share-naming-preview span').textContent"),'硅谷 - S04E03.mkv');
  assert.equal(await js("document.querySelectorAll('.share-naming-preview>div').length"),20);
  await js("document.querySelector('.share-naming-preview>.text-button').click()");assert.equal(await js("document.querySelectorAll('.share-naming-preview>div').length"),70);
  await js("document.querySelector('.share-naming-preview>.text-button').click()");assert.equal(await js("document.querySelectorAll('.share-naming-preview>div').length"),110,'every file beyond the old 100-item cap can be inspected');
  await js("document.querySelector('.share-naming-filter input').click()");assert.equal(await js("document.querySelectorAll('.share-naming-preview>div').length"),1);
  assert.equal(await js("document.querySelector('.share-naming-preview del').textContent"),'第01-02集.mkv');assert.match(await js("document.querySelector('.share-naming-reason').textContent"),/多集/);
  assert.equal(await js("document.querySelector('.share-naming-preview small').textContent"),'/Silicon.Valley/待确认');await capture('discovery-naming-uncertain.png');
  window.setSize(980,680);await wait(100);await js("document.querySelector('.share-save-footer .primary').scrollIntoView({block:'nearest'})");
  assert.equal(await js("(()=>{const r=document.querySelector('.share-save-footer .primary').getBoundingClientRect();return r.bottom<=innerHeight&&r.right<=innerWidth&&r.left>=0;})()"),true,'expanded preview keeps saving reachable in a small window');await capture('discovery-naming-small.png');window.setSize(1380,900);await wait(100);
  await js("document.querySelector('.share-naming-filter input').click()");assert.equal(await js("document.querySelectorAll('.share-naming-preview>div').length"),20);
  await capture('discovery-naming.png');await js("document.querySelector('.share-naming summary').click()");
  assert.equal(await js("document.querySelector('.share-destination p').textContent"),'/Movies');assert.equal(await js("document.querySelector('.share-save-footer .primary').disabled"),false);await capture('discovery-save.png');
  window.setSize(980,720);await wait(100);
  await js("document.querySelector('.share-save-footer .primary').scrollIntoView({block:'nearest'})");
  const bounds=await js("(()=>{const r=document.querySelector('.share-save-footer .primary').getBoundingClientRect();return {inside:r.bottom<=innerHeight&&r.right<=innerWidth&&r.left>=0};})()");assert.equal(bounds.inside,true);
  assert.equal(await js("document.querySelector('.share-destination + label input').checked"),false);
  await js("document.querySelector('.share-subscribe input').click()");
  assert.match(await js("document.querySelector('.share-subscribe p').textContent"),/硅谷 第四季.*新增/);
  await until(()=>js("!document.querySelector('.share-save-footer .primary').disabled"));
  await click('保存并加入片库');await until(()=>js("Boolean(document.querySelector('.discovery-submitted'))"));
  const writes=calls.filter(call=>call.method==='discovery:transfer');assert.equal(writes.length,1);assert.deepEqual(writes[0].payload,{handle:'preview',fsIds:['101'],target:{path:'/Movies',fsId:'300'},mount:false,createFolder:false,subscribe:true,directory:'/Silicon.Valley',autoRename:true,season:4});
  await click('继续浏览');await until(()=>js("!document.querySelector('[role=dialog]')"));
  assert.equal(await js("Boolean(document.querySelector('.discovery-tasks')) || document.querySelector('.discovery-page').textContent.includes('保存记录')"),false);
  state.discoveryTransfers[0]={...state.discoveryTransfers[0],status:'complete',message:'已加入片库'};window.webContents.send('cloudreel:state',state);await wait(80);
  await click('返回发现');await wait(80);assert.equal(await js("document.querySelector('.discovery-page').textContent.includes('保存记录')"),false,'completed transfers do not leave history on the page');
  await capture('discovery-without-history.png');
  await click('设置');
  await until(()=>js("Boolean(document.querySelector('.share-subscriptions'))"));
  await js("document.querySelector('.share-subscriptions').closest('details').querySelector('summary').click()");
  await click('检查更新');await until(()=>js("document.querySelector('.share-subscriptions').textContent.includes('Updated')"));
  assert.ok(calls.some(call=>call.method==='discovery:checkSubscription'&&call.payload==='subscription'));
  await click('停止订阅');await until(()=>js("!document.querySelector('.share-subscriptions')"));
  await checkShareControls();
  assert.equal(BrowserWindow.getAllWindows().some(view=>view.isVisible()),false);
  console.log(JSON.stringify({nativeDiscovery:true,recentPopular:true,infiniteScroll:true,paginationRetry:true,restoredCataloguePosition:true,noTransferHistory:true,providerFilters:true,staleSearchIgnored:true,progressiveResources:true,singleEpisodeSelection:true,destinationWithoutMount:true,transferSubmittedOnce:true,responsiveSave:true,visibleWindows:0}));provider?.close();window.destroy();app.quit();
}).catch(error=>{console.error(error.stack);provider?.close();window?.destroy();app.exit(1);});

async function checkShareControls(){
  const {DiscoveryBrowser}=await import(pathToFileURL(path.join(root,'electron/services/discovery-browser.mjs')).href);
  const browser=new DiscoveryBrowser('https://pan.baidu.com');
  const origin='https://pan.baidu.com';
  // In-memory partition, no provider traffic. The old selector missed the div
  // inside the label wrapper even when Baidu had already filled the code.
  browser.session.protocol.handle('https',request=>{
    const id=new URL(request.url).pathname.slice(4);
    const button=id==='legacy'?'<button disabled>访问文件</button>':'<div><div id="extract">提取文件</div></div>';
    const body=`<!doctype html><body>
      <input class="pickpw" value="${id==='legacy'?'':'t3St'}">
      <div style="display:none">提取文件</div>${button}
      ${id==='challenge'?'安全验证':''}
      <script>
        const input=document.querySelector('input'), control=document.querySelector('button,#extract');
        window.clicks=0;
        input.oninput=()=>control.disabled=false;
        control.onclick=()=>{
          window.clicks++;
          if(input.value==='t3St')setTimeout(()=>document.body.insertAdjacentHTML('beforeend','<span class="file-name">test</span>'),350);
        };
      </script>`;
    return new Response(body,{headers:{'Content-Type':'text/html;charset=utf-8'}});
  });
  try{
    for(const id of ['nested','legacy','challenge']){
      const result=await browser.previewShare(origin+'/s/1'+id+'?pwd=t3St');
      const expected=id==='challenge'?0:1;
      assert.equal(result.submittedCode,Boolean(expected));
      assert.equal(result.snapshot.fileRows,expected);
      assert.equal(await browser.window.webContents.executeJavaScript('window.clicks'),expected);
    }
  }finally{
    browser.session.protocol.unhandle('https');
    await browser.close();
  }
}
