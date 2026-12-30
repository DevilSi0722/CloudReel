import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {AssistantProvider} from '../electron/services/assistant-provider.mjs';
import {Assistant} from '../electron/services/assistant.mjs';
import {chooseFiles} from '../electron/core/assistant-selection.mjs';
import {BaiduShareService} from '../electron/services/baidu-share.mjs';
import {LibraryScanner} from '../electron/services/scanner.mjs';
import {memoryStore} from './helpers.mjs';

const intent={action:'add',title:'星际穿越',alias:'Interstellar',year:2014,kind:'movie',quality:'2160p',chinese:false,complete:false,season:0,episode:0};
const prefs={enabled:true,model:'example',baseUrl:'https://example.com/v1',quality:'2160p',chinese:true,hevc:true};
const file=(fs_id,name,size=2**30)=>({fs_id,server_filename:name,path:'/分享/'+name,isdir:0,size});
const movie={kind:'movie',title:'星际穿越',originalTitle:'Interstellar',year:2014};
const files=[file('1','星际穿越.1080p.mkv'),file('2','Interstellar.4K.HEVC.mkv'),file('3','Interstellar.4K.HEVC.chs.srt',100),file('4','预告.4K.mkv'),file('5','广告.exe')];

test('local chat endpoint: key stays bound to its endpoint, JSON fallback, capability probe and model list',async t=>{
  const calls=[];
  const server=createServer(async(req,res)=>{
    let body='';for await(const part of req)body+=part;
    const query=body&&JSON.parse(body);
    calls.push({path:req.url,key:!!req.headers.authorization,query});
    if(req.url.endsWith('/models'))return res.end(JSON.stringify({data:[{id:'local'}]}));
    if(query.tools){res.writeHead(400);return res.end();}
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify(intent)}}]}));
  });
  server.listen(0,'127.0.0.1');await once(server,'listening');t.after(()=>server.close());
  const store=memoryStore(),provider=new AssistantProvider(store);
  const baseUrl='http://127.0.0.1:'+server.address().port+'/v1';
  provider.save({...prefs,baseUrl,key:'dummy'});
  assert.equal(JSON.stringify(provider.settings()).includes('dummy'),false);
  assert.deepEqual(await provider.models({...prefs,baseUrl}),['local']);
  assert.match(await provider.test(provider.settings()),/JSON/);
  assert.equal(calls.length,3);
  assert.equal(calls[1].query.tools[0].function.name,'find_media');
  assert.equal(calls[2].query.tools,undefined);
  assert.ok(calls.every(c=>c.key));
  await provider.models({...prefs,baseUrl:baseUrl+'/other'});
  assert.equal(calls.at(-1).key,false);
  assert.throws(()=>provider.save({...prefs,baseUrl:'http://example.com'}),/HTTPS/);
});
test('untrusted model cannot choose a destination, run a different tool or leak raw error responses',async()=>{
  const store=memoryStore();
  let message={tool_calls:[{function:{name:'find_media',arguments:JSON.stringify(intent)}}]};
  const provider=new AssistantProvider(store,async()=>Response.json({choices:[{message}]}));
  provider.save(prefs);
  assert.deepEqual((await provider.interpret('星际穿越')).intent,intent);
  message.tool_calls[0].function.name='delete';
  await assert.rejects(provider.interpret('星际穿越'),/不支持/);
  message={content:JSON.stringify({...intent,path:'/other'})};
  await assert.rejects(provider.interpret('星际穿越'),/不完整/);
  provider.fetcher=async()=>new Response('private response',{status:401});
  await assert.rejects(provider.interpret('test'),e=>e.message.includes('401')&&!e.message.includes('private'));
});
test('only paired subtitles and requested quality are selected. Explicit file quality beats the description',()=>{
  assert.deepEqual(chooseFiles(files,movie,'4K',{...intent,chinese:true},prefs).fsIds,['2','3']);
  assert.equal(chooseFiles(files.slice(0,1),movie,'4K',intent,prefs),null);
  assert.equal(chooseFiles(files.slice(1,2),movie,'无字幕', {...intent,chinese:true},prefs),null);
});
test('series selection checks episode identity, completeness, duplicates and season',()=>{
  const series={title:'硅谷',kind:'episode',season:4,episodeCount:3};
  const list=['硅谷.S04E02.mkv','硅谷.S04E03.mkv','硅谷.S03E01.mkv','预告.mp4','硅谷.S04E02.1080p.mkv'].map((name,i)=>file(String(i+1),name));
  const request={quality:'auto',season:4,complete:true};
  assert.equal(chooseFiles(list,series,'',request,prefs),null);
  assert.deepEqual(chooseFiles(list,series,'',request,prefs,[{episode:1}]).fsIds,['5','2']);
  assert.deepEqual(chooseFiles(list,series,'',{...request,complete:false,episode:3},prefs).fsIds,['2']);
});

function fixture({request=intent,work=movie,source=files,confirm=false}={}) {
  const store=memoryStore();
  store.data.settings.autoScrape=true;
  store.upsert=items=>store.data.items.push(...items);
  const parent=work.kind==='movie'?'/infuse电影':'/infuse电视剧';
  store.data.scanRoots=[{path:parent,source:'baidu',fsId:'100'}];
  const cloud=[{fs_id:'100',path:parent,isdir:1,server_filename:parent.slice(1)}];
  const web={
    connected:true,check:async()=>true,sessionVariables:async()=>({uk:'1000',bdstoken:'dummy'}),
    fileInfo:async id=>cloud.find(f=>f.fs_id===id),
    list:async path=>({files:cloud.filter(f=>f.path.slice(0,f.path.lastIndexOf('/'))===path),hasMore:false}),
    request:async(route,params,{body})=>{
      assert.equal(route,'/api/create');
      const path=new URLSearchParams(body).get('path');
      const folder={path,isdir:1,fs_id:'101',server_filename:path.split('/').at(-1)};
      cloud.push(folder);return folder;
    },
    renameFile:async(f,name)=>Object.assign(f,{server_filename:name,path:f.path.slice(0,f.path.lastIndexOf('/')+1)+name})
  };
  const scanner=new LibraryScanner(store,web);
  const transfers=new BaiduShareService({store,web,prepareWork:async w=>({...w,selection:{source:'tmdb',id:'123',kind:w.kind}}),
    importDirectory:async target=>{
      const count=await scanner.importBaiduDirectory(target.path,target);
      for(const i of store.data.items)if(i.catalog?.pending)i.catalog.pending=false;
      return count;
    }});
  let writes=0;
  transfers.readShare=async()=>({shareId:'200',ownerId:'201'});
  transfers.listDirectory=async()=>({files:source,hasMore:false});
  transfers.request=async(route,params,{body})=>{
    assert.equal(route,'/share/transfer');
    writes++;
    const form=new URLSearchParams(body);
    const list=JSON.parse(form.get('fsidlist')).map(n=>{
      const f=source.find(f=>f.fs_id===String(n));
      const fs_id=String(300+n);
      cloud.push({...f,fs_id,path:form.get('path')+'/'+f.server_filename});
      return {from_fs_id:f.fs_id,to_fs_id:fs_id};
    });
    return {extra:{list}};
  };
  const discovery={
    catalog:async()=>({movies:[{id:'1',title:work.title}]}),
    detail:async()=>({work,resources:[{id:'bad',title:'4K',provider:'baidu'},{id:'ok',title:'正片',provider:'baidu'}]}),
    resolve:async id=>{if(id==='bad')throw new Error('分享已失效');return 'fixture';}
  };
  const assistant=new Assistant({store,discovery,transfers,metadata:{running:false},account:()=>web.connected&&'1000',
    provider:{settings:()=>({...prefs,confirm}),interpret:async()=>({intent:request})},
    notify:()=>{},blocked:()=>false,quota:()=>{}});
  const send=async input=>{
    assistant.start(typeof input==='string'?{text:input}:input);
    await assistant.active;
    return assistant.current;
  };
  return {send,store,discovery,assistant,web,writes:()=>writes,cloud,transfers};
}

test('automatic save uses the real transfer, organizer and scanner, then resolves the exact new playable item',async()=>{
  const f=fixture();
  const result=await f.send('我想看星际穿越，要4K');
  assert.equal(result.status,'done',result.message);
  assert.equal(result.itemId,'baidu:302');
  assert.equal(f.store.data.items.length,1);
  const item=f.store.item(result.itemId);
  assert.equal(item.path,'/infuse电影/星际穿越 (2014) - 2160p HEVC.mkv');
  assert.equal(item.catalog.id,'123');
  assert.ok(f.cloud.some(v=>v.path==='/infuse电影/星际穿越 (2014) - 2160p HEVC.chs.srt'));
  assert.equal((await f.send('我想看星际穿越')).itemId,item.id);
  assert.equal(f.writes(),1);
});
test('season request creates a directory and adds only confirmed episodes of that season',async()=>{
  const f=fixture({request:{...intent,title:'硅谷',alias:'',kind:'episode',year:0,season:4,quality:'auto'},
    work:{title:'硅谷',kind:'episode',season:4,episodeCount:2},
    source:[file('1','硅谷.S04E02.mkv'),file('2','硅谷.S04E01.mkv'),file('3','硅谷.S03E03.mkv')]});
  const result=await f.send('我想看硅谷第四季');
  assert.equal(result.status,'done',result.message);
  assert.equal(result.itemId,'baidu:302');
  assert.deepEqual(f.store.data.items.map(v=>v.path).sort(),[1,2].map(n=>'/infuse电视剧/硅谷 - Season 04/硅谷 - S04E0'+n+'.mkv'));
});
test('search and manual mode pause before writing, choices expire and changed accounts cannot receive the save',async()=>{
  for(const opts of [{confirm:true},{request:{...intent,action:'search'}}]){
    const f=fixture(opts);
    const turn=await f.send('星际穿越');
    assert.equal(turn.status,'choice');
    assert.equal(f.writes(),0);
    const input={id:turn.id,index:0};
    if(opts.confirm)f.web.connected=false;
    await f.send(input);
    assert.equal(f.writes(),opts.confirm?0:1);
    assert.throws(()=>f.assistant.start(input),/过期/);
  }
});
test('no automatic transfer on ambiguity, missing mount or cancellation',async()=>{
  const f=fixture({request:{...intent,year:0}});
  f.discovery.catalog=async()=>({movies:[{id:'1',title:movie.title},{id:'2',title:movie.title}]});
  const turn=await f.send('我想看星际穿越');
  assert.equal(turn.options.length,2);
  f.store.data.scanRoots=[];
  assert.match((await f.send({id:turn.id,index:1})).message,/挂载/);
  f.assistant.start({text:'星际穿越'});
  f.assistant.stop();await f.assistant.active;
  assert.match(f.assistant.current.message,/停止/);
  assert.equal(f.writes(),0);
});


test('local safeguards keep search-only, negated and uncertain file requests out of automatic saves',async()=>{
  for(const text of ['只搜星际穿越','星际穿越不要保存','可以帮我保存星际穿越吗？']){
    const f=fixture();
    assert.equal((await f.send(text)).status,'choice');
    assert.equal(f.writes(),0);
  }
  const f=fixture({source:[file('1','正片.4K.mkv')]});
  assert.equal((await f.send('我想看星际穿越')).status,'choice');
  assert.equal(f.writes(),0);
});

test('a numbered subtitle title matches without a model alias and honors a literal resolution',async()=>{
  const f=fixture({request:{...intent,title:'雷神4',alias:'',year:0,quality:'auto'},
    work:{title:'雷神4：爱与雷霆',kind:'movie',year:2022},
    source:[file('1','雷神4.1080p.mkv'),file('2','雷神4.2160p.mkv')]});
  const turn=await f.send('我想看雷神4，要1080p');
  assert.equal(turn.itemId,'baidu:301',turn.message);
  assert.equal(f.writes(),1);
});
