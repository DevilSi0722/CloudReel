import assert from 'node:assert/strict';
import test from 'node:test';
import path from 'node:path';
import {BaiduShareService} from '../electron/services/baidu-share.mjs';
import {LibraryScanner} from '../electron/services/scanner.mjs';
import {Store} from '../electron/core/store.mjs';

const show={title:'两京十五日',kind:'episode',year:2026,selection:{source:'tmdb',id:'42',kind:'episode'}};
const share='https://pan.baidu.com/s/1DEMO?pwd=test';
const file=(name,id,dir='/Series/4K',isdir=0)=>({fs_id:String(id),path:`${dir==='/'?'':dir}/${name}`,server_filename:name,size:isdir?0:100,isdir});
const result=value=>new Response(JSON.stringify({errno:0,...value}));
const settled=async service=>{for(let n=0;n<500&&service.busy;n++)await new Promise(resolve=>setTimeout(resolve,2));assert.equal(service.busy,false);};

function setup() {
  const source=[file('4K',10,'/Series',1),file('1080p',11,'/Series',1),file('06.mp4',106),file('07.mp4',107),file('99.mp4',199,'/Series/1080p')];
  const destination=file('已有作品目录',300,'/Movies',1);
  const own=[destination,file('两京十五日 - S01E07.mp4',700,destination.path),file('私人影片.mp4',701,destination.path)];
  const store={data:{items:[{id:'baidu:700',fsId:'700',source:'baidu',path:own[1].path,progress:{position:20}}],baiduWebProfile:{uk:'123'}},persist(){},upsert:Store.prototype.upsert,item:Store.prototype.item};
  const secrets=new Map(),writes=[],renames=[],reads=[];
  store.setSecret=(key,value)=>value===null?secrets.delete(key):secrets.set(key,value);
  store.secret=key=>secrets.get(key);
  let delayTask=false, failRename=false, failTransfer=false, loseTransferReceipt=false, taskDone=false, pendingCopies;
  let uk='123',shareId='50';
  const web={connected:true,check:async()=>true,sessionVariables:async()=>({uk,bdstoken:'test-token'}),
    fileInfo:async id=>own.find(file=>file.fs_id===String(id)),
    list:async dir=>({files:own.filter(file=>path.posix.dirname(file.path)===dir),hasMore:false}),
    request:async (route,_params,options)=>{
      assert.equal(route,'/api/create');
      const directory=new URLSearchParams(options.body).get('path');
      writes.push({create:directory});
      const created=file(path.posix.basename(directory),310,path.posix.dirname(directory),1);own.push(created);return created;
    },
    renameFile:async (file,name)=>{
      if(failRename)throw new Error('rename interrupted');
      renames.push(file.fs_id);file.server_filename=name;file.path=path.posix.join(path.posix.dirname(file.path),name);return file;
    }};
  function service() {
    const scanner=new LibraryScanner(store,web);
    return new BaiduShareService({store,web,pollDelay:1,
      createBrowser:()=>({previewShare:async current=>{assert.equal(current,share);return {snapshot:{url:share,text:'分享文件  保存到网盘',title:'百度网盘',fileRows:2}};},
        shareMetadata:async()=>({shareId,ownerId:'60'}),destroy(){}}),
      browserSession:{cookies:{get:async()=>[{name:'BDCLND',value:'test-sekey'}]},fetch:async (input,options)=>{
        const url=new URL(input);
        if(url.pathname==='/share/list') {
          const dir=url.searchParams.get('dir');reads.push(dir);
          assert.equal(url.searchParams.get('shareid'),shareId);
          return result({list:source.filter(file=>path.posix.dirname(file.path)===(dir==='/'?'/Series':dir)),has_more:0});
        }
        if(url.pathname==='/share/taskquery') {
          if(!taskDone)throw Error('connection interrupted');
          return result({status:'success',extra:{list:pendingCopies}});
        }
        assert.equal(url.pathname,'/share/transfer');assert.equal(url.searchParams.get('ondup'),'newcopy');
        const params=new URLSearchParams(options.body),destination=params.get('path'),ids=JSON.parse(params.get('fsidlist'));
        writes.push({destination,ids});
        if(failTransfer)return result({errno:-30});
        const copies=ids.map(id=>{
          const original=source.find(file=>file.fs_id===String(id));
          const collision=own.some(file=>file.path===`${destination}/${original.server_filename}`);
          const copy=file(collision?'保留副本 '+original.server_filename:original.server_filename,800+own.length,destination);
          own.push(copy);return {from_fs_id:original.fs_id,to_fs_id:copy.fs_id};
        });
        if(loseTransferReceipt)throw Error('connection interrupted');
        if(delayTask){pendingCopies=copies;return result({task_id:99});}
        return result({extra:{list:copies}});
      }},
      importDirectory:target=>scanner.importBaiduDirectory(target.path,target)});
  }
  async function open(instance) {
    const preview=await instance.inspect(share,show.title,show);
    await instance.list({handle:preview.handle,directory:'/Series/4K'});
    return {handle:preview.handle,fsIds:['107'],target:{fsId:'300'},directory:'/Series/4K',autoRename:true,season:1,mount:false,createFolder:false};
  }
  return {source,own,store,writes,renames,reads,secrets,service,open,
    interrupt:()=>{delayTask=true;},resume:()=>{taskDone=true;},changeAccount:()=>{uk='999';store.data.baiduWebProfile.uk=uk;},changeShare:()=>{shareId='51';},
    setFailRename:value=>{failRename=value;},setLoseReceipt:value=>{loseTransferReceipt=value;},setFailTransfer:value=>{failTransfer=value;}};
}

test('save directly to an existing folder, rename only new copies, and scope library ingestion to them',async()=>{
  const f=setup(),service=f.service();
  const input=await f.open(service);
  await service.transfer(input);await settled(service);
  assert.equal(service.status()[0].status,'complete');
  assert.deepEqual(f.writes,[{destination:'/Movies/已有作品目录',ids:[107]}]);
  assert.equal(f.renames.length,1);assert.notEqual(f.renames[0],'700');
  assert.equal(f.own.at(-1).server_filename,'两京十五日 - S01E07 - 版本 2.mp4');
  assert.equal(f.store.data.items.length,2,'an unrelated video already in the target was not imported');
  assert.equal(f.store.data.items[0].progress.position,20);
  assert.equal(f.store.data.items[1].episode,7);
  assert.equal(f.store.data.items[1].catalog.id,'42');
});

test('subscription reopens the same share after restart, saves only additions and matching subtitles, and can be stopped',async()=>{
  const f=setup();let service=f.service();
  await service.transfer({...await f.open(service),subscribe:true});await settled(service);
  const [record]=service.subscriptions.records();assert.equal(record.initialJobId,undefined);
  assert.equal(JSON.stringify(f.store.data).includes('pwd='),false);
  assert.equal(JSON.stringify(service.subscriptions.status()).includes('pan.baidu.com'),false);
  service.close();f.store.data=JSON.parse(JSON.stringify(f.store.data));service=f.service();
  f.source.push(file('08.mp4',108),file('08.chs.srt',208),file('预告.jpg',308),file('09.mp4',209,'/Series/1080p'));
  await service.subscriptions.check();
  assert.deepEqual(f.writes,[{destination:record.target,ids:[107]},{destination:record.target,ids:[108,208]}]);
  assert.deepEqual(f.own.slice(-2).map(file=>file.server_filename),['两京十五日 - S01E08.mp4','两京十五日 - S01E08.chs.srt']);
  assert.equal(f.store.data.items.at(-1).episode,8);
  await service.subscriptions.check(record.id);
  assert.equal(f.writes.length,2);
  service.subscriptions.stop(record.id);
  assert.equal(f.secrets.size,0);
  f.source.push(file('09.mp4',109));await service.subscriptions.check();
  assert.equal(f.writes.length,2);
});

test('a subscription uses the created work folder for future saves and a manual save is not copied again',async()=>{
  const f=setup(),service=f.service();
  await service.transfer({...await f.open(service),createFolder:true,subscribe:true});await settled(service);
  const [record]=service.subscriptions.records();
  assert.match(record.target,/两京十五日$/);assert.equal(record.targetFsId,'310');
  f.source.push(file('08.mp4',108),file('09.mp4',109));
  const input=await f.open(service);
  await service.transfer({...input,target:{fsId:'310'},fsIds:['108']});await settled(service);
  await service.subscriptions.check(record.id);
  assert.deepEqual(f.writes.filter(write=>write.ids).map(write=>write.ids),[[107],[108],[109]]);
  assert.ok(f.writes.filter(write=>write.ids).every(write=>write.destination===record.target));
});

test('interrupted task polling resumes after restart without writing another transfer',async()=>{
  const f=setup();let service=f.service();
  const task=await service.transfer({...await f.open(service),fsIds:[],subscribe:true});
  assert.equal(task.subscriptionOnly,true);assert.equal(f.writes.length,0);
  f.source.push(file('08.mp4',108));f.interrupt();
  await service.subscriptions.check(task.id);
  assert.equal(service.subscriptions.records()[0].pending.taskId,'99');
  service.close();f.store.data=JSON.parse(JSON.stringify(f.store.data));service=f.service();f.resume();
  await service.subscriptions.check(task.id);
  assert.equal(f.writes.length,1);assert.equal(service.subscriptions.records()[0].pending,undefined);
  assert.equal(f.store.data.items.at(-1).episode,8);
});

test('a rename can resume from confirmed copy IDs and a different share or account cannot write',async()=>{
  const f=setup(),service=f.service();
  const {id}=await service.transfer({...await f.open(service),fsIds:[],subscribe:true});
  f.source.push(file('08.mp4',108));f.setFailRename(true);
  await service.subscriptions.check(id);assert.equal(f.writes.length,1);
  f.setFailRename(false);await service.subscriptions.check(id);assert.equal(f.writes.length,1);
  assert.equal(f.own.at(-1).server_filename,'两京十五日 - S01E08.mp4');
  assert.equal(f.store.data.items.at(-1).filename,'两京十五日 - S01E08.mp4');
  f.changeShare();f.source.push(file('09.mp4',109));await service.subscriptions.check(id);
  assert.match(service.subscriptions.status()[0].message,/分享已变更/);assert.equal(f.writes.length,1);
  f.changeAccount();await assert.rejects(service.subscriptions.check(id),/账号/);assert.equal(f.writes.length,1);
});

test('unknown transfer outcome cannot duplicate copies while an explicit space error can retry',async()=>{
  const f=setup(),service=f.service();
  const {id}=await service.transfer({...await f.open(service),fsIds:[],subscribe:true});
  f.source.push(file('08.mp4',108));f.setFailTransfer(true);
  await service.subscriptions.check(id);assert.equal(service.subscriptions.records()[0].pending,undefined);
  f.setFailTransfer(false);f.setLoseReceipt(true);
  await service.subscriptions.check(id);assert.equal(f.writes.length,2);
  f.setLoseReceipt(false);await service.subscriptions.check(id);
  assert.equal(f.writes.length,2);assert.match(service.subscriptions.status()[0].message,/上次保存未确认/);
});
test('variety subscriptions skip bonuses on request and name only confirmed copies after metadata arrives',async()=>{
  const f=setup(),service=f.service(),input=await f.open(service);
  service.entry(input.handle).work={...show,title:'综艺样例',variety:true};
  await service.transfer({...input,fsIds:[],subscribe:true,content:'main'});
  const [record]=service.subscriptions.records();
  f.source.push(file('2026.11.28-第8期上.mp4',120),file('2026.11.30-第8期加更.mp4',121));
  await service.subscriptions.check(record.id);
  assert.deepEqual(f.writes.map(x=>x.ids),[[120]]);
  const item=f.store.data.items.at(-1);
  assert.equal(item.variety.issue,8);
  assert.equal(item.episode,undefined);
  assert.equal(f.renames.length,0);
  item.episode=15;item.episodeMetadata={tmdbId:555};delete item.catalog.pending;
  await service.subscriptions.check();
  assert.equal(item.filename,'综艺样例.S01E15.第8期上.2026-11-28.mp4');
  assert.deepEqual(f.renames,[item.fsId]);
  assert.equal(item.deferredName,undefined);
});
