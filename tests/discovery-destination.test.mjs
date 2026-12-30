import {test} from 'node:test';
import assert from 'node:assert/strict';
import {discoveryDestination} from '../electron/core/discovery-destination.mjs';

const root=(path,fsId,mediaType)=>({source:'baidu',enabled:true,path,fsId,mediaType});
const folder=(path,fs_id)=>({path,fs_id,isdir:1});
const show={kind:'episode',title:'硅谷',season:4};
const roots=[root('/infuse电影','1'),root('/infuse电视剧',undefined,'auto'),root('/infuse综艺','3','variety')];

test('legacy TV mount resolves its exact ID across folder pages and reuses an existing series',async()=>{
  const calls=[];
  const result=await discoveryDestination(roots,show,'all',async(dir,start)=>{
    calls.push([dir,start]);
    if(dir==='/')return start===0?{files:[folder('/infuse电视剧2','22')],hasMore:true,nextStart:200}
      :{files:[folder('/infuse电视剧','2')]};
    return {files:[folder('/infuse电视剧/硅谷','99')]};
  });
  assert.deepEqual(calls,[['/',0],['/',200],['/infuse电视剧',0]]);
  assert.deepEqual(result,{target:{path:'/infuse电视剧/硅谷',fsId:'99'},createFolder:false});
});

test('explicit catalogue categories route movies directly and shows to a series subfolder',async()=>{
  const mounts=[root('/TV','7','episode'),...roots];
  const movie=await discoveryDestination(mounts,show,'movies',()=>assert.fail('movie needs no subfolder lookup'));
  assert.deepEqual(movie,{target:{path:'/infuse电影',fsId:'1'},createFolder:false});
  const episode=await discoveryDestination(mounts,{kind:'movie',title:'新剧'},'shows',async()=>({files:[]}));
  assert.deepEqual(episode,{target:{path:'/TV',fsId:'7'},createFolder:true});
  const existing=await discoveryDestination(mounts,show,'all',async()=>({files:[folder('/TV/硅谷 - Season 04','10')]}));
  assert.equal(existing.target.fsId,'10');
  assert.equal(existing.createFolder,false);
  const variety=await discoveryDestination(mounts,{...show,variety:true},'shows',async()=>({files:[]}));
  assert.equal(variety.target.fsId,'3');
});

test('missing, disabled and local mounts never redirect a show to a movie folder',async()=>{
  const mounts=[...roots,{...root('/剧集','10'),enabled:false},{...root('/剧集','11'),source:'local'}];
  assert.equal(await discoveryDestination(mounts,show,'all',async()=>({files:[]})),null);
  assert.equal(await discoveryDestination([roots[0]],show,'shows',()=>assert.fail()),null);
});
