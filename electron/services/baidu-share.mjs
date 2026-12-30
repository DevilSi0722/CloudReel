import {buildFilePlan} from '../core/file-management.mjs';
import {isVarietyName} from '../core/variety.mjs';
import {createHash, randomUUID} from 'node:crypto';
import path from 'node:path';
import {ShareSubscriptions} from './share-subscriptions.mjs';
import {baiduShare, sharePageState} from '../core/discovery.mjs';
import {namingPlan,safeName} from '../core/discovery-naming.mjs';
import {directoryFiles,organizeSavedCopies,transferReceipt} from './discovery-organizer.mjs';

const id = value => /^\d{1,24}$/.test(String(value)) && /[1-9]/.test(String(value)) ? String(value) : null;
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const cleanFile = file => {
  const fsId = id(file.fs_id);
  if (!fsId || typeof file.server_filename !== 'string' || typeof file.path !== 'string' || !file.path.startsWith('/') || /[\u0000-\u001f]/.test(file.path) || file.path.split('/').some(part=>part==='.'||part==='..') || file.path.split('/').at(-1)!==file.server_filename) throw new Error('分享返回了无效的文件信息。');
  return {fs_id:fsId, server_filename:file.server_filename, path:file.path, size:Number(file.size) || 0, isdir:Number(file.isdir) === 1 ? 1 : 0};
};

export async function shareJson(fetcher, route, params = {}, options = {}) {
  const url = new URL(route, 'https://pan.baidu.com');
  if (url.origin !== 'https://pan.baidu.com' || !['/share/list','/share/transfer','/share/taskquery'].includes(url.pathname)) throw new Error('无效的分享请求。');
  for (const [key,value] of Object.entries({web:1,clienttype:0,app_id:250528,...params})) if (value !== undefined) url.searchParams.set(key,String(value));
  let response;
  try {response = await fetcher(url.href,{...options, credentials:'include', cache:'no-store', signal:options.signal || AbortSignal.timeout(25000), headers:{Referer:'https://pan.baidu.com/',...options.headers}});} catch {throw new Error('网盘请求中断，请检查网络后确认任务状态。');}
  let data;
  try {data = JSON.parse(await response.text(),(key,value,context) => /(?:^|_)(?:fs_id|fsid|shareid|share_id|uk|taskid|task_id)$/.test(key) && typeof value === 'number' ? context?.source ?? String(value) : value);}
  catch {throw new Error('网盘暂时没有返回有效结果，可能需要在官方页面完成验证。');}
  if (!response.ok || Number(data.errno ?? 0) !== 0) {
    const code = Number(data.errno);
    const hints = {'-6':'百度登录已失效，请重新登录。','-9':'分享已失效或文件不存在，请换一个资源。','-12':'分享提取码不正确，请换一个资源。','-62':'百度要求安全验证，请打开官方页面完成验证后重试。','12':'部分文件无法转存，请确认分享仍然有效。','4':'提取码验证失败，请打开官方页面检查。','-30':'网盘空间不足，请清理空间后再保存。'};
    const error = new Error(hints[code] || `百度没有完成请求（${Number.isFinite(code) ? code : response.status}），请在官方页面检查。`); error.code = code; throw error;
  }
  return data;
}

export class BaiduShareService {
  constructor({store, web, browserSession, notify = () => {}, importDirectory = async () => 0, prepareWork = async work => work, namingRows = async () => [], createBrowser, pollDelay = 2500, subscriptionOptions}) {
    Object.assign(this,{store,web,browserSession,notify,importDirectory,prepareWork,namingRows,pollDelay});
    this.createBrowser = createBrowser;
    this.subscriptions = new ShareSubscriptions(this, subscriptionOptions);
    this.handles = new Map(); this.queue = Promise.resolve(); this.running = new Set(); this.closed = false;
    for (const job of this.jobs()) if (['submitting','submitted','renaming','importing'].includes(job.status)) {job.status = 'uncertain'; job.message = '上次任务被中断，请检查网盘中的保存结果。';}
  }
  jobs() {return this.store.data.discoveryTransfers ??= [];}
  taskStatus({id,title,status,message,target,count,at,taskId,copyConfirmed,namingSummary}) {return {id,title,status,message,target,count,at,namingSummary,canCheck:Boolean(taskId||copyConfirmed)};}
  status() {return this.jobs().slice(0,20).map(job=>this.taskStatus(job));}
  save() {this.store.persist();this.notify();}
  get busy() {return this.running.size > 0;}
  async account(job, refresh = false) {
    if (this.closed) throw new Error('任务已停止。');
    if (!this.web.connected || refresh && this.web.check && !await this.web.check()) throw new Error('请重新登录提交任务时的百度账号。');
    const variables = await this.web.sessionVariables();
    if (!id(variables.uk) || String(variables.uk) !== job.account) throw new Error('百度账号已变更，请使用提交任务时的账号检查结果。');
    return variables;
  }
  serial(work) {const result = this.queue.then(work); this.queue = result.catch(() => {}); return result;}
  request(route,params,options) {return shareJson((...args) => this.browserSession.fetch(...args),route,params,options);}
  inspect(input, title = '', work = null) {
    return this.serial(async () => {
      const handle = randomUUID();
      const entry = {...await this.readShare(input),title:String(title).slice(0,200),work:work?await this.prepareWork(work):null,files:new Map(),directories:new Set(['/']),trees:new Map(),at:Date.now()};
      this.handles.set(handle,entry); if (this.handles.size > 30) this.handles.delete(this.handles.keys().next().value);
      try {const result = await this.list({handle,directory:'/',page:1}); return {handle,work:entry.work,...result};}
      catch (error) {this.handles.delete(handle);throw error;}
    });
  }
  async readShare(input) {
    const share=baiduShare(input);
    if (!share) throw new Error('无效的百度分享链接。');
    if (this.closed) throw new Error('任务已停止。');
    const browser=this.browser ??= this.createBrowser();
    const {snapshot}=await browser.previewShare(share.url);
    const state=sharePageState(snapshot);
    const hints={
      unavailable:'分享已失效，请选择其他资源。',
      'verification-required':'百度要求安全验证，请在官方页面验证后重试。',
      'password-rejected':'百度提示提取码不正确，请在官方页面核对或换一个资源。',
      'password-required':share.password?'提取页面未完成验证，请重新读取或在百度官方页面查看。':'分享链接未附提取码，请在百度官方页面输入。',
      'login-required':'请先登录百度网盘。'
    };
    if(state!=='files-visible')throw new Error(hints[state] || '没有读取到分享文件，请稍后重试。');
    const metadata=await browser.shareMetadata();
    if(!id(metadata.shareId)||!id(metadata.ownerId))throw new Error('未能读取分享身份。');
    const cookies=await this.browserSession.cookies.get({url:'https://pan.baidu.com'});
    let sekey=cookies.find(cookie=>cookie.name==='BDCLND')?.value || '';
    try {sekey=decodeURIComponent(sekey);} catch {}
    return {url:share.url,shareId:String(metadata.shareId),ownerId:String(metadata.ownerId),sekey};
  }
  entry(handle) {const entry = this.handles.get(handle); if (!entry || Date.now()-entry.at > 30*60000) throw new Error('分享预览已过期，请重新选择资源。');return entry;}
  async list({handle,directory = '/',page = 1}) {
    const entry = this.entry(handle);
    if (!entry.directories.has(directory) || !Number.isInteger(page) || page < 1 || page > 1000) throw new Error('请选择分享内的有效文件夹。');
    const result=await this.listDirectory(entry,directory,page);
    for (const file of result.files) {
      entry.files.set(file.fs_id,file);
      (entry.fileDirectories ??= new Map()).set(file.fs_id,directory);
      if (file.isdir) {
        entry.directories.add(file.path);
        (entry.parents ??= new Map()).set(file.path,directory);
      }
    }
    return result;
  }
  async listDirectory(entry,directory,page) {
    if(this.closed)throw new Error('任务已停止。');
    const data=await this.request('/share/list',{uk:entry.ownerId,shareid:entry.shareId,sekey:entry.sekey,root:directory==='/'?1:0,dir:directory,page,num:100,order:'name',desc:0});
    if(!Array.isArray(data.list))throw new Error('百度没有返回分享文件列表。');
    const files=data.list.map(cleanFile);
    if(directory!=='/'&&files.some(file=>path.posix.dirname(file.path)!==directory))throw new Error('分享文件路径异常。');
    return {files,hasMore:data.has_more!==undefined?Boolean(Number(data.has_more)):files.length===100,directory,page};
  }
  async walkShare(entry,directory) {
    const files=new Map(), visited=new Set(), queue=[directory];
    while(queue.length) {
      const current=queue.shift();
      if(visited.has(current))continue;
      visited.add(current);
      if(visited.size>200)throw new Error('分享目录过大，请订阅更具体的子文件夹。');
      for(let page=1;page<=100;page++) {
        const listing=await this.listDirectory(entry,current,page);
        for(const file of listing.files){if(file.isdir)queue.push(file.path);else files.set(file.fs_id,file);}
        if(files.size>5000)throw new Error('分享目录过大，请订阅更具体的子文件夹。');
        if(!listing.hasMore)break;
        if(page===100)throw new Error('分享目录过大，请订阅更具体的子文件夹。');
      }
    }
    return [...files.values()];
  }
  selection(entry,fsIds) {
    if (!Array.isArray(fsIds) || !fsIds.length || fsIds.length > 1000 || fsIds.some(value => !id(value) || !entry.files.has(String(value)))) throw new Error('请选择分享中的文件或文件夹。');
    return [...new Set(fsIds.map(String))].map(value => entry.files.get(value)).filter(file => !fsIds.some(other => {const parent = entry.files.get(String(other));return parent?.isdir && parent.fs_id !== file.fs_id && file.path.startsWith(parent.path + '/');}));
  }
  async selectedFiles(handle,selected,signal) {
    const entry=this.entry(handle);entry.trees??=new Map();const key=selected.map(file=>file.fs_id).sort().join(',');
    if(entry.trees.has(key))return entry.trees.get(key);
    const result=[...selected.filter(file=>!file.isdir)],queue=selected.filter(file=>file.isdir).map(file=>file.path),seen=new Set();
    while(queue.length) {
      const directory=queue.shift();if(seen.has(directory))continue;seen.add(directory);
      if(seen.size>200||result.length>5000)throw new Error('所选文件过多，请分批保存并命名。');
      for(let page=1;page<=100;page++) {
        signal?.throwIfAborted();
        const listing=await this.list({handle,directory,page});
        for(const file of listing.files){if(file.path.slice(0,file.path.lastIndexOf('/'))!==directory)throw new Error('分享文件路径异常。');if(file.isdir)queue.push(file.path);else result.push(file);}
        if(!listing.hasMore)break;
        if(page===100)throw new Error('所选文件过多，请分批保存并命名。');
      }
    }
    if(result.length>5000)throw new Error('所选文件过多，请分批保存并命名。');
    entry.trees.set(key,result);return result;
  }
  async finishDeferredNames(account) {
    const items=this.store.data.items.filter(item=>item.deferredName?.account===account && account && item.episodeMetadata?.tmdbId && item.variety && item.episode && !item.unavailable && !item.metadataLocked);
    for(const item of items.slice(0,12)) {
      if(this.closed || this.subscriptions.blocked())break;
      const expected=item.deferredName;
      if(item.path!==expected.path || item.size!==expected.size){delete item.deferredName;continue;}
      const file=await this.web.fileInfo(item.fsId);
      if(file.path!==expected.path || Number(file.size)!==expected.size || Number(file.isdir)!==0){delete item.deferredName;continue;}
      const files=await directoryFiles(this.web,path.posix.dirname(file.path));
      const plan=buildFilePlan(files,[item.fsId],[item],{action:'rename',rule:{mode:'standard'}});
      // Sidecars added later might belong to the user. Leave them for manual review.
      if(plan.length!==1 || plan[0].status!=='ready'){delete item.deferredName;continue;}
      await this.account({account});
      if(this.closed || this.subscriptions.blocked() || item.deferredName!==expected || item.metadataLocked)break;
      const updated=await this.web.renameFile(file,plan[0].name);
      item.path=updated.path;item.filename=plan[0].name;
      delete item.deferredName;this.save();
    }
    if(items.length)this.save();
  }
  async plan(files,work,season) {
    const variety=work?.variety || files.some(file=>isVarietyName(file.server_filename));
    if(variety && work && !work.variety) {
      const resolved=await this.prepareWork({...work,kind:'episode',variety:true,selection:work.kind==='episode'?work.selection:undefined});
      Object.assign(work,resolved);
    }
    const rows=variety && work ? await this.namingRows(work,files,season) : [];
    return namingPlan(files,work,{season,rows});
  }
  async naming({handle,fsIds,season}) {
    const entry=this.entry(handle),selected=this.selection(entry,fsIds);
    const plan=await this.plan(await this.selectedFiles(handle,selected),entry.work,season);
    return {total:plan.length,renamed:plan.filter(value=>!value.reason&&value.name!==value.original).length,skipped:plan.filter(value=>value.reason).length,files:plan.map(({original,name,reason,sourcePath})=>({original,name,reason,directory:sourcePath.slice(0,sourcePath.lastIndexOf('/'))||'/'}))};
  }
  async transfer({handle,fsIds,target,mount = true,autoRename = false,season,createFolder,subscribe = false,content = 'all',directory = '/'},{expectedAccount}={}) {
    if (!this.web.connected) throw new Error('请先登录百度网盘。');
    const reservation=randomUUID();
    let queued=false;
    try {
      const entry=this.entry(handle);
      const selected=subscribe && Array.isArray(fsIds) && !fsIds.length ? [] : this.selection(entry,fsIds);
      if (!id(target?.fsId)) throw new Error('请选择根目录下的影视文件夹作为保存目录。');
      const info=await this.web.fileInfo(target.fsId);
      if (Number(info.isdir)!==1 || typeof info.path!=='string' || info.path==='/' || !id(info.fs_id)) throw new Error('保存位置不是有效文件夹。');
      const variables=await this.web.sessionVariables();
      if (!id(variables.uk) || !variables.bdstoken) throw new Error('请重新登录百度网盘后保存。');
      const account=String(variables.uk);
      if(expectedAccount && (expectedAccount!==account || info.path!==target.path))throw new Error('百度账号或保存位置发生变化，请重新查找。');
      if ((autoRename || subscribe) && !entry.work?.title) throw new Error('未读取到作品信息，请重新打开资源。');
      const explicitPlacement=createFolder!==undefined;
      createFolder=selected.length>0 && (createFolder ?? autoRename);
      const key=createHash('sha256').update(JSON.stringify([account,entry.shareId,selected.map(file=>file.fs_id).sort(),String(info.fs_id),Boolean(createFolder)])).digest('hex');
      const previous=selected.length && this.jobs().find(value=>value.key===key && value.status!=='failed');
      if(previous&&!subscribe)return this.taskStatus(previous);
      if (this.closed || this.busy) throw new Error('请等待当前转存任务完成后再保存新的资源。');
      this.running.add(reservation);
      const namingFiles=autoRename && selected.length && !previous ? await this.selectedFiles(handle,selected) : [];
      const plan=autoRename ? await this.plan(namingFiles,entry.work,season) : [];
      if (this.closed) throw new Error('任务已停止。');
      const subscription=subscribe ? await this.subscriptions.prepare({entry,selected,directory,info,account,season,content}) : null;
      if (this.closed) throw new Error('任务已停止。');
      if (previous || !selected.length) {
        if(subscription){this.subscriptions.register(subscription,entry,previous || null);this.save();}
        return previous ? this.taskStatus(previous) : {id:subscription.id,status:'complete',message:'已订阅分享更新',subscriptionOnly:true};
      }
      const scoped=(explicitPlacement&&!createFolder) || Boolean(subscription);
      if((autoRename||scoped)&&new Set(selected.map(file=>file.server_filename.toLowerCase())).size!==selected.length)throw new Error('所选项目有同名文件或文件夹，请分批保存。');
      const job={id:reservation,key,title:entry.title||selected[0].server_filename,sourceIds:selected.map(file=>file.fs_id),status:'submitting',message:'正在提交转存',target:info.path,targetFsId:String(info.fs_id),count:0,at:new Date().toISOString(),mount:Boolean(mount),account,shareId:entry.shareId,ownerId:entry.ownerId,createFolder:Boolean(createFolder),scoped,normalize:Boolean(autoRename)};
      if(autoRename||scoped)job.naming={plan,roots:selected,beforeIds:[],results:[],selection:entry.work?.selection};
      if(subscription)this.subscriptions.register(subscription,entry,job);
      this.jobs().unshift(job);
      // Keep unfinished initial tasks referenced by subscriptions even if the
      // recent transfer list eventually rolls over.
      const initialJobs=new Set(this.subscriptions.records().map(record=>record.initialJobId));
      this.store.data.discoveryTransfers=this.jobs().filter((value,index)=>index<40 || initialJobs.has(value.id));
      this.save();
      queued=true;
      void this.submit(job,entry,selected).finally(()=>this.running.delete(reservation));
      return this.taskStatus(job);
    } finally {
      if(!queued)this.running.delete(reservation);
    }
  }
  async submit(job,entry,files) {
    let accepted=false, attempted=false;
    try {
      await this.account(job,true);
      if(this.closed)throw new Error('任务已停止。');
      if(job.createFolder)await this.createSaveFolder(job,entry.work??{title:job.title});
      else if (job.scoped) {
        const target=await this.web.fileInfo(job.targetFsId);
        if(Number(target.isdir)!==1 || target.path==='/')throw new Error('保存目录不可用。');
        job.target=target.path;
        job.naming.beforeIds=(await directoryFiles(this.web,target.path)).map(file=>String(file.fs_id));
      }
      const variables=await this.account(job);
      if(this.closed)throw new Error('任务已停止。');
      job.attempted=true;this.save();
      attempted=true;
      const data=await this.request('/share/transfer',{shareid:entry.shareId,from:entry.ownerId,sekey:entry.sekey,bdstoken:variables.bdstoken,ondup:'newcopy',async:1},{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({fsidlist:'['+files.map(file=>file.fs_id).join(',')+']',path:job.target}).toString()});
      accepted=true;
      job.copyReceipt=transferReceipt(data);
      const taskId=id(data.taskid)||id(data.task_id);
      if(taskId){job.taskId=taskId;job.status='submitted';job.message='百度正在保存文件';this.save();await this.poll(job);}
      else if(Array.isArray(data.extra?.list)&&data.extra.list.length)await this.finish(job);
      else {job.status='uncertain';job.message='请求已送达，但尚未确认保存结果，请先检查网盘。';this.save();}
    } catch(error) {
      const rejected=!accepted&&[-6,-9,-12,-62,-30,4].includes(error.code);
      job.retryable=!attempted||rejected;
      job.status=job.retryable?'failed':'uncertain';
      job.message=error.message;
      this.save();
    }
  }
  async createSaveFolder(job,work) {
    const parent=await this.web.fileInfo(job.targetFsId);
    if(Number(parent.isdir)!==1)throw new Error('保存目录不可用。');
    const siblings=await directoryFiles(this.web,parent.path),oldIds=new Set(siblings.map(file=>String(file.fs_id)));
    const base=safeName(work.title+(work.kind==='movie'&&work.year?` (${work.year})`:work.kind==='episode'&&!work.variety&&work.season!==undefined?` - Season ${String(work.season).padStart(2,'0')}`:''));
    const names=new Set(siblings.map(file=>file.server_filename.toLowerCase()));
    for(let index=1;index<=100;index++) {
      const name=base+(index>1?` (${index})`:''),path=parent.path.replace(/\/$/,'')+'/'+name;if(names.has(name.toLowerCase()))continue;
      const variables=await this.account(job);
      if(this.closed)throw new Error('任务已停止。');
      let created;
      try{created=await this.web.request('/api/create',{a:'commit',bdstoken:variables.bdstoken},{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({path,isdir:'1',block_list:'[]',rtype:'0'}).toString()});}
      catch(error){if(Number(error.code)===-8){names.add(name.toLowerCase());continue;}throw error;}
      if(!id(created.fs_id)||oldIds.has(String(created.fs_id)))throw new Error('没有确认独立保存文件夹，请检查网盘。');
      const confirmed=await this.web.fileInfo(created.fs_id);
      if(Number(confirmed.isdir)!==1||confirmed.path!==path)throw new Error('没有确认独立保存文件夹，请检查网盘。');
      job.mountPath=parent.path;job.mountFsId=String(parent.fs_id);job.target=confirmed.path;job.targetFsId=String(confirmed.fs_id);if(job.naming)job.naming.beforeIds=[];this.save();return;
    }
    throw new Error('保存目录同名文件夹过多，请更换目录。');
  }
  async poll(job) {
    for (let attempt=0;attempt<48 && !this.closed;attempt++) {
      const variables = await this.account(job);
      const data = await this.request('/share/taskquery',{taskid:job.taskId,shareid:job.shareId,from:job.ownerId,bdstoken:variables.bdstoken});
      const state = String(data.status ?? data.task_status ?? '');
      if (Number(data.task_errno || 0) !== 0 || ['failed','failure'].includes(state)) {job.status = 'failed';job.message = '百度未能完成转存，请在官方页面检查文件和空间。';this.save();return;}
      if (['success','done'].includes(state)) {const receipt=transferReceipt(data);if(receipt.length)job.copyReceipt=[...job.copyReceipt??[],...receipt];await this.finish(job);return;}
      await delay(this.pollDelay);
    }
    job.status = 'uncertain';job.message = '任务仍待确认，可以稍后检查状态。';this.save();
  }
  async check(jobId) {
    const job = this.jobs().find(value => value.id === jobId);
    if (!job || !job.taskId&&!job.copyConfirmed || this.running.has(job.id)) return this.status();
    if(this.busy)throw new Error('请等待当前转存任务完成后再检查。');
    this.running.add(job.id);job.status = 'submitted';job.message = '正在检查转存结果';this.save();
    void (job.copyConfirmed?this.finish(job):this.poll(job)).catch(error => {job.status = 'uncertain';job.message = error.message;this.save();}).finally(() => this.running.delete(job.id));
    return this.status();
  }
  async finish(job) {
    if(this.closed)return;
    job.copyConfirmed=true;
    this.save();
    let identities=[];
    if(job.naming) {
      job.status='renaming';job.message='已保存，正在整理文件';this.save();
      try {
        await this.account(job,true);
        const result=await organizeSavedCopies(job,this.web,()=>{
          if(this.closed)throw new Error('任务已停止。');
          return this.account(job);
        },()=>this.save());
        identities=result.identities;
        if(job.normalize!==false)job.namingSummary=result.counts;
      } catch {
        job.status='saved';job.message='文件已保存，正在等待网盘确认副本，可检查状态。';this.save();return;
      }
    }
    if(this.closed)return;
    job.status='importing';job.message='已保存，正在加入片库';this.save();
    try {
      await this.account(job,true);
      if(this.closed)return;
      job.count=await this.importDirectory({path:job.target,fsId:job.targetFsId,mount:job.mount,mountPath:job.mountPath,mountFsId:job.mountFsId,identities,selection:job.naming?.selection,...(job.scoped?{copies:job.naming.copies}:{})});
      job.status='complete';
      job.message=job.count?`已保存并添加 ${job.count} 个视频`:'已保存到网盘';
      if(job.namingSummary){
        const {renamed,unchanged,skipped,failed}=job.namingSummary;
        job.message+=` · 规范 ${renamed+unchanged} 项`+(skipped?`，${skipped} 项保留原名`:'')+(failed?`，${failed} 项命名未完成，可检查状态`:'');
        if(failed)job.status='saved';
      }
    } catch {job.status='saved';job.message='文件已保存，入库暂未完成，可检查状态。';}
    if(job.status==='complete')this.subscriptions.onSaved(job);
    this.save();
  }
  close() {this.closed=true;this.subscriptions.close();this.browser?.destroy();this.handles.clear();}
}
