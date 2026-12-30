import {test} from 'node:test';
import assert from 'node:assert/strict';
import {memoryStore} from './helpers.mjs';
import {groupLibrary,identifyLibrary,inferMedia} from '../electron/core/identification.mjs';
import {broadcast,matchBroadcast,displaySeason} from '../electron/core/variety.mjs';
import {episodeChoices} from '../electron/core/versions.mjs';
import {discoveryWork,namingPlan} from '../electron/core/discovery-naming.mjs';
import {buildFilePlan} from '../electron/core/file-management.mjs';
import {MetadataService} from '../electron/services/metadata.mjs';
import {PlayerService} from '../electron/services/player.mjs';
import {LibraryScanner} from '../electron/services/scanner.mjs';

const title='现在就出发', dir='/infuse综艺/'+title+' - Season 04';
const file=(name,id,folder=dir)=>({id:'baidu:'+id,fs_id:String(id),fsId:String(id),source:'baidu',isdir:0,filename:name,server_filename:name,path:folder+'/'+name,size:1024});
const rows=[
  [4,15,'2026-11-28','第8期上：清迈'],[4,16,'2026-11-29','第8期下：清迈'],
  [0,198,'2026-11-30','第4季 第8期加更'],[0,199,'2026-12-01','第4季 第8期还有加更']
].map(([season_number,episode_number,air_date,name],i)=>({id:i+10,season_number,episode_number,air_date,name,overview:'节目简介',broadcast:broadcast(name)}));
const files=[file(title+'.S4.2026.11.28-第8期上.mp4',1),file('2026.11.29-第8期下.mkv',2),
  file('2026.11.30-第八期加更.mp4',3,dir+'/'+title+' - Season 04'),file('2026.12.01-第八期还有加更.mp4',4)];
const work=discoveryWork({heading:title+' 第四季',workTitle:title,facts:'类型：真人秀 期数：12'});
test('nested broadcasts round-trip through discovery, standard filename, re-scan and bulk rename',()=>{
  assert.equal(work.variety,true);
  const plans=namingPlan(files,work,{rows});
  const items=plans.map((plan,i)=>{
    assert.equal(plan.reason,'');
    const f=file(plan.name,i+1,'/infuse综艺/'+title);
    const item={...f,...inferMedia(f),catalog:{source:'tmdb',title,id:'231620'}};
    assert.equal(item.season,rows[i].season_number);
    assert.equal(item.episode,rows[i].episode_number);
    assert.equal(displaySeason(item),4);
    assert.equal(buildFilePlan([f],[i+1],[item],{action:'rename',rule:{mode:'standard'}})[0].status,'unchanged');
    return item;
  });
  assert.match(plans[3].name,/S00E199\.第4季\.第8期还有加更/);
  const [group]=groupLibrary(items.reverse());assert.equal(group.totalEpisodes,4);assert.deepEqual(group.seasons,[4]);
  assert.deepEqual(group.itemIds,files.map(f=>f.id));
  const store=memoryStore();store.data.items=items;
  const player=new PlayerService(store,{},{},{},{});
  assert.equal(player.nextItem(store.item('baidu:1')).episode,16);
  assert.equal(player.nextItem(store.item('baidu:2')),null);
  assert.equal(player.nextItem(store.item('baidu:3')).episode,199);
});
test('dates, Chinese issues and ambiguous matches never generate a guessed episode',()=>{
  const date=inferMedia(file('20250503.mp4',1,'/infuse综艺/你好星期六'));
  assert.equal(date.episode,undefined);assert.equal(displaySeason(date),2025);
  assert.equal(broadcast('第十二期（上）').issue,12);
  assert.equal(broadcast('2025-02-30').date,undefined);
  assert.equal(namingPlan(files,work).every(p=>p.reason&&p.name===p.original),true);
  assert.equal(matchBroadcast(inferMedia(files[0]),[rows[0],{...rows[0],episode_number:22}]),undefined);
  assert.equal(inferMedia(file('电影.2024.1080p.mp4',1,'/infuse电影')).kind,'movie');
});
test('split files stay independent, picture quality remains a version',()=>{
  const entries=['上.1080p','下.1080p','上.4K','加更版'].map((s,i)=>file(title+'.S04E01.第1期'+s+'.mp4',i));
  identifyLibrary(entries);
  assert.equal(episodeChoices(entries).length,3);
  assert.equal(groupLibrary(entries)[0].totalEpisodes,3);
});
for(const mode of ['scan','subscription','locked'])test('incremental episode metadata: '+mode,async()=>{
  const store=memoryStore();store.setSecret('tmdbToken','fixture');store.upsert=items=>store.data.items.push(...items);
  const catalog={source:'tmdb',kind:'episode',title:'普通剧',id:'12',logoCheckedAt:new Date().toISOString()};
  const old={...file('普通剧.S01E01.mkv',10,'/剧集/普通剧'),catalog,metadataLocked:mode==='locked',episodeMetadata:{title:'旧资料'},progress:{position:40}};
  store.data.items=[old];
  const fresh=file('普通剧.S01E02.mkv',11,'/剧集/普通剧');
  const scanner=new LibraryScanner(store,{list:async()=>({files:[old,fresh]})});
  if(mode==='subscription')await scanner.importBaiduDirectory('/剧集/普通剧',{selection:catalog,identities:[{fsId:'11',kind:'episode',title:'普通剧',season:1,episode:2}]});
  else{scanner.add('baidu','/剧集/普通剧');scanner.refresh();await scanner.active;}
  const calls=[];
  const metadata=new MetadataService(store,{cache:async()=>undefined},{fetcher:async url=>{
    calls.push(new URL(url).pathname);
    return Response.json({episodes:[{id:23,episode_number:2,name:'第二集标题',overview:'第二集简介'}]});
  }});
  await metadata.schedule({background:true});
  assert.equal(store.item(fresh.id).episodeMetadata.title,'第二集标题');
  assert.equal(old.episodeMetadata.title,'旧资料');assert.equal(old.progress.position,40);
  assert.deepEqual(calls,['/3/tv/12/season/1']);
});

test('old TV mount and standard variety mount share one set of broadcast choices after upgrade and rescan',()=>{
  const catalog={source:'tmdb',kind:'episode',id:'231620',title};
  const canonical=namingPlan(files,work,{rows}).map((plan,index)=>({
    ...file(plan.name,100+index,'/infuse综艺/'+title),mediaType:'variety',catalog,
    episodeMetadata:{title:rows[index].name,tmdbId:rows[index].id}
  }));
  const older=files.map((f,index)=>({
    ...f,path:f.path.replace('infuse综艺','infuse电视剧'),mediaType:'episode',catalog,
    kind:index<2?'episode':'movie',season:index<2?4:undefined,identificationLocked:index<2,metadataLocked:index<2,
    title,progress:index===0?{position:42}:undefined
  }));
  const items=[...older,...canonical];
  for (const order of [items,[...items].reverse()]){
    identifyLibrary(order);
    const groups=groupLibrary(order);
    assert.equal(groups.length,1);
    assert.deepEqual(groups[0].seasons,[4]);
    assert.equal(groups[0].totalEpisodes,4);
    const entries=groups[0].itemIds.map(id=>items.find(i=>i.id===id));
    assert.deepEqual(episodeChoices(entries).map(i=>i.episode),[15,16,198,199]);
    assert.deepEqual(older.map(i=>i.variety.category),['正片','正片','加更','加更']);
    assert.equal(older[0].progress.position,42);
    assert.equal(older[0].metadataLocked,true);
    assert.equal(older[0].episodeMetadata.tmdbId,rows[0].id);
    assert.equal(episodeChoices(entries)[1].mediaType,'variety');
    assert.equal(episodeChoices(entries,older[1].id)[1].id,older[1].id);
  }
});

test('ambiguous broadcasts and manually numbered files are not reassigned by size or title',()=>{
  const catalog={source:'tmdb',kind:'episode',id:'231620',title};
  const old={...files[0],catalog,kind:'episode',season:4,title,identificationLocked:true,metadataLocked:true};
  const manual={...old,id:'manual',episode:77};
  const variants=[15,16].map(n=>({...file(title+'.S04E'+n+'.第8期上.2026-11-28.mp4',100+n),catalog}));
  identifyLibrary([old,manual,...variants]);
  assert.equal(old.episode,undefined);
  assert.equal(old.variety.issue,8);
  assert.equal(manual.episode,77);
  assert.equal(manual.variety,undefined);
});
