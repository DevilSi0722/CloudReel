// Read-only discovery acceptance. Never log page content, URLs or credentials.
import {app} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {memoryStore} from '../helpers.mjs';
const root=process.env.CLOUDREEL_PACKAGE_ROOT || fileURLToPath(new URL('../../',import.meta.url));
const load=relative=>import(pathToFileURL(path.join(root,'electron',relative)).href);
const {createBaiduLogin}=await load('services/baidu-login.mjs');
const {DiscoveryBrowser}=await load('services/discovery-browser.mjs');
const {DiscoveryService}=await load('services/discovery.mjs');
const {BaiduShareService}=await load('services/baidu-share.mjs');
const {discoveryDestination}=await load('core/discovery-destination.mjs');
const {baiduShare,sharePageState}=await load('core/discovery.mjs');
app.setName('CloudReel-Preview-Acceptance');
app.setPath('userData',process.env.CLOUDREEL_TEST_DIRECTORY);
app.on('window-all-closed',()=>{});
const report=value=>console.log('REAL_PLAYBACK_RESULT '+JSON.stringify(value));
let stage='startup',discovery,shares,login,passed=0,attempts=0,assistantPassed;
app.whenReady().then(async()=>{
try {
  const store=memoryStore();
  login=createBaiduLogin(store,()=>{},()=>null);
  stage='restore';
  await login.restore();
  if(!login.service.connected)throw new Error('login unavailable');
  if(process.env.CLOUDREEL_VERIFY_DESTINATIONS==='1'){
    stage='destinations';
    const {scanRoots}=JSON.parse(await fs.readFile(path.join(process.env.CLOUDREEL_SOURCE_PROFILE,'state.json'),'utf8'));
    for(const kind of ['episode','movie']){
      const result=await discoveryDestination(scanRoots,{kind,title:'CloudReel-Preview-Test'},'all',(dir,start)=>login.service.list(dir,start));
      const info=await login.service.fileInfo(result.target.fsId);
      if(Number(info.isdir)!==1 || info.path!==result.target.path)throw new Error('folder mismatch');
      report({kind,verified:true,createFolder:result.createFolder});
    }
  }
  discovery=new DiscoveryService({createBrowser:()=>new DiscoveryBrowser('https://sidhub.cc')});
  const browserSession=login.browserSession;
  const createBrowser=()=>{
    const browser=new DiscoveryBrowser('https://pan.baidu.com',{browserSession});
    const preview=browser.previewShare.bind(browser);
    browser.previewShare=async url=>{
      const start=Date.now();
      const result=await preview(url);
      const {snapshot,submittedCode}=result;
      const state=sharePageState(snapshot);
      report({state,submittedCode,elapsed:Date.now()-start,rows:snapshot.fileRows,same:baiduShare(snapshot.url)?.shortId===baiduShare(url).shortId});
      return result;
    };
    return browser;
  };
  shares=new BaiduShareService({store,web:login.service,browserSession,createBrowser});
  if(process.env.CLOUDREEL_VERIFY_ASSISTANT==='1'){
    stage='assistant';
    const {Assistant}=await load('services/assistant.mjs');
    store.data.scanRoots=JSON.parse(await fs.readFile(path.join(process.env.CLOUDREEL_SOURCE_PROFILE,'state.json'),'utf8')).scanRoots;
    shares.transfer=()=>{throw new Error('Read-only acceptance');};
    const assistant=new Assistant({store,discovery,transfers:shares,notify:()=>{},account:()=>login.service.connected,
      provider:{settings:()=>({enabled:true,confirm:true,quality:'2160p',chinese:true,hevc:true}),
        interpret:async()=>({intent:{title:'雷神4',alias:'雷神4：爱与雷霆',action:'search',kind:'movie',quality:'auto',chinese:false,year:2022}})}});
    assistant.start({text:'搜索雷神4'});
    await assistant.active;
    const turn=assistant.snapshot().turns.at(-1);
    const ok=turn.status==='choice' && turn.message.startsWith('保存到');
    report({assistant:ok,status:turn.status,steps:turn.steps.length,options:turn.options?.length,reason:ok?undefined:
      ['匹配的电影','没有找到符合','登录','验证','网盘资源','失效','网站','请选择','目录','提取码','文件列表'].find(s=>turn.message.includes(s))});
    assistantPassed=ok;
    return;
  }
  stage='catalog';
  const {movies}=await discovery.catalog();
  const seen=new Set();
  outer:for(const movie of movies.slice(0,6)) {
    stage='detail';
    const detail=await discovery.detail(movie.id);
    const resources=detail.resources.filter(r=>r.provider==='baidu');

    for(const resource of resources.slice(0,2)){
      try {
        stage='resolve';
        const url=await discovery.resolve(resource.id);
        const share=baiduShare(url);
        if(!share?.password || seen.has(share.shortId))continue;
        seen.add(share.shortId);
        stage='inspect';
        attempts++;
        const result=await shares.inspect(url);
        if(result.files.length)passed++;
        report({listed:result.files.length});
      } catch(error){report({stage,failed:true,code:Number(error.code)||0});}
      if(passed>=2 || attempts>=4)break outer;
    }
  }
} catch {report({stage,failed:true});}
finally {
  if(assistantPassed===undefined)report({attempts,passed});
  shares?.close();discovery?.close();login?.close();
  app.exit((assistantPassed??(passed>=2))?0:1);
}
});
