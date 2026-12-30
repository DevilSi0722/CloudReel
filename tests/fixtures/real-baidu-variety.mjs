import {spawn} from 'node:child_process';
import {app,BrowserWindow,safeStorage,session} from 'electron';
import {memoryStore} from '../helpers.mjs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
const rootDir=process.env.CLOUDREEL_PACKAGE_ROOT||process.cwd();
const resources=process.env.CLOUDREEL_PACKAGE_ROOT?path.dirname(rootDir):process.resourcesPath;
const load=relative=>import(pathToFileURL(path.join(rootDir,'electron',relative)).href);
const {PlayerService,discoverMpv}=await load('services/player.mjs');
const {NativeVideoHost}=await load('services/native-video.mjs');
const {episodeChoices}=await load('core/versions.mjs');
const {groupLibrary,identifyLibrary}=await load('core/identification.mjs');
const {varietyStem}=await load('core/discovery-naming.mjs');
const {Store}=await load('core/store.mjs');
const {MetadataService}=await load('services/metadata.mjs');
const {createMetadataFetcher}=await load('services/desktop-network.mjs');
const {createBaiduLogin}=await load('services/baidu-login.mjs');
const {LibraryScanner}=await load('services/scanner.mjs');
app.setName('CloudReel-Variety-Check');
app.setPath('userData',process.env.CLOUDREEL_TEST_DIRECTORY);
const emit=value=>console.log('REAL_PLAYBACK_RESULT '+JSON.stringify(value));
let stage='init';
async function check(){
  await app.whenReady();
  const store=memoryStore(),login=createBaiduLogin(store,()=>{},()=>null);
  stage='restore';await login.restore();assert.ok(login.service.connected);
  const cloud=login.service, target='/infuse综艺';
  async function listing(dir){
    const files=[];
    for(let start=0;start<100000;){const page=await cloud.list(dir,start);files.push(...page.files);if(!page.hasMore)return files;assert.ok(page.nextStart>start);start=page.nextStart;}
    throw new Error('pagination');
  }
  stage='resolve root';const root=(await listing('/')).find(x=>x.path===target&&Number(x.isdir)===1);assert.ok(root);
  stage='tmdb';
  const original=new Store(process.env.CLOUDREEL_SOURCE_PROFILE,safeStorage);
  emit({mounted:original.data.scanRoots.some(x=>x.path===target)});
  const metadata=new MetadataService(store,{cache:async()=>undefined},{fetcher:createMetadataFetcher(session.fromPartition('cloudreel-metadata')),tmdbToken:original.secret('tmdbToken')});
  assert.ok(metadata.configured());
  stage='mount';const scanner=new LibraryScanner(store,cloud);const mount=await scanner.mountBaidu({path:target,fsId:root.fs_id});await scanner.active;assert.equal(mount.error,null);
  stage='identify';
  const groups=groupLibrary(store.data.items);emit(groups.map(g=>[g.totalEpisodes,g.seasons]));
  await metadata.run({background:true});
  stage='rescan';
  scanner.refresh([mount.id],{background:true});await scanner.active;
  assert.equal(mount.error,null);
  const rescanned=groupLibrary(store.data.items);
  assert.deepEqual(rescanned.map(g=>[g.title,g.seasons,g.totalEpisodes]),groups.map(g=>[g.title,g.seasons,g.totalEpisodes]));
  assert.ok(store.data.items.every(i=>i.variety && i.episodeMetadata?.tmdbId && i.episodeMetadata.airDate===i.variety.date));
  const mapped=store.data.items.map(i=>[i.filename,varietyStem(i.title,i),i.episodeMetadata?.title]);
  emit({matched:mapped.filter(x=>x[1]&&x[2]).length,unique:new Set(mapped.map(x=>x[1])).size});
  assert.equal(groups.length,1);
  assert.equal(new Set(mapped.map(x=>x[1])).size,mount.count);
  assert.ok(mapped.every(x=>x[1]&&x[2]));
  stage='upgrade';
  const ids=new Set(store.data.items.map(i=>i.id));
  const catalogId=store.data.items[0].catalog.id;
  const prior=original.data.items.filter(i=>!i.unavailable && !ids.has(i.id) && i.catalog?.source==='tmdb' && i.catalog.id===catalogId && i.catalog.kind==='episode' && i.source==='baidu');
  store.data.items.unshift(...structuredClone(prior));
  identifyLibrary(store.data.items);
  const upgraded=groupLibrary(store.data.items);
  assert.equal(upgraded.length,1);
  assert.equal(upgraded[0].totalEpisodes,mount.count);
  emit({additionalCopies:prior.length,logicalEpisodes:upgraded[0].totalEpisodes});
  stage='player';
  const window=new BrowserWindow({show:false,width:1280,height:800,webPreferences:{backgroundThrottling:false}});
  for(const method of ['show','showInactive','focus'])window[method]=()=>{throw new Error('visibility prohibited');};
  const host=new NativeVideoHost(()=>window,()=>1);
  host.layout({x:0,y:0,width:1280,height:800});
  const player=new PlayerService(store,cloud,{}, {eligible:()=>false,start:async()=>{},checkpoint:async()=>{}},{
    resolveMpv:()=>discoverMpv('',resources,rootDir),videoHost:host,inputConfig:path.join(process.env.CLOUDREEL_PACKAGE_ROOT?path.join(resources,'player'):path.join(rootDir,'electron'),'player-keys.conf'),
    spawnPlayer:(binary,args,options)=>{const quiet=[...args];quiet.splice(quiet.indexOf('--'),0,'--mute=yes');return spawn(binary,quiet,options);}
  });
  try{
    const choices=episodeChoices(upgraded[0].itemIds.map(id=>store.item(id)));
    const main=choices.filter(i=>i.variety.category==='正片'),extras=choices.filter(i=>i.variety.category==='加更');
    emit({main:main.length,extras:extras.length,uniqueIds:new Set(choices.map(i=>i.episodeMetadata.tmdbId)).size});
    assert.equal(player.nextItem(main[0]).id,main[1].id);
    assert.equal(player.nextItem(main.at(-1)),null);
    for(const item of [main[0],main[1],extras.at(-1)]){
      stage='play '+item.season+':'+item.episode;
      await player.play(item.id,true);
      const deadline=Date.now()+60000;
      while(!player.session?.videoParams || !player.session.videoTarget || !(player.session.position>1)){
        assert.ok(Date.now()<deadline);await new Promise(resolve=>setTimeout(resolve,150));
      }
      emit({decoded:stage});await player.stop();
    }
  }finally{await player.stop();host.destroy();window.destroy();}
  emit({videos:mount.count,visible:BrowserWindow.getAllWindows().some(w=>w.isVisible())});
}
check().then(()=>app.quit(),error=>{emit({stage,error:error.name});app.exit(1);});
