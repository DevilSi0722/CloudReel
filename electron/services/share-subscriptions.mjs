import {randomUUID} from 'node:crypto';
import path from 'node:path';
import {isVideo} from '../core/media.mjs';
import {broadcast} from '../core/variety.mjs';

const CHECK_INTERVAL = 15 * 60_000;
const subtitle = /\.(srt|ass|ssa|vtt|sub|idx)$/i;
const working = new Set(['submitting', 'submitted', 'renaming', 'importing']);
const secretName = id => `shareSubscription:${id}`;

export class ShareSubscriptions {
  constructor(transfers, {available = () => true, blocked = () => false} = {}) {
    this.transfers = transfers;
    this.store = transfers.store;
    this.available = available;
    this.blocked = blocked;
    this.nextCheck = new Map();
  }

  records() { return this.store.data.shareSubscriptions ??= []; }

  status() {
    const account = String(this.store.data.baiduWebProfile?.uk ?? '');
    return this.records().map(record => {
      const initial = this.initialJob(record);
      const checking = this.active === record.id || working.has(initial?.status);
      const message = checking ? '正在检查或保存更新…'
        : !this.available() || account !== record.account ? '等待连接订阅时使用的百度账号'
        : initial && initial.status !== 'complete' ? (record.message || initial.message)
        : record.message || '等待检查更新';
      return {id:record.id, title:record.title, directory:record.directory,
        target:record.target, checking, message, checkedAt:record.checkedAt};
    });
  }

  async prepare({entry, selected, directory, info, account, season, content}) {
    if (!entry.directories.has(directory)) throw new Error('请选择分享内的文件夹。');
    if (selected.some(file => file.isdir || entry.fileDirectories?.get(file.fs_id)!==directory)) {
      throw new Error('请进入要订阅的分享文件夹，只选择当前文件夹里的文件。');
    }
    const scope = directory === '/' ? null : [...entry.files.values()].find(file => file.isdir && file.path === directory);
    if (directory !== '/' && !scope) throw new Error('请重新打开要订阅的文件夹。');
    const duplicate = this.records().find(value => value.account === account && value.shareId === entry.shareId &&
      value.ownerId === entry.ownerId && value.directoryId === scope?.fs_id && value.parentTargetId === String(info.fs_id));
    if (duplicate) throw new Error('这个分享目录已订阅到此位置，可在设置中查看。');
    if (this.records().length >= 30) throw new Error('订阅已达 30 个，请先停止不再使用的订阅。');
    const source = await this.transfers.walkShare(entry,directory);
    return {id:randomUUID(), title:entry.work.title, directory, directoryId:scope?.fs_id,
      parent:scope && entry.parents?.get(directory), parentTargetId:String(info.fs_id), targetFsId:String(info.fs_id),
      target:info.path, account, shareId:entry.shareId, ownerId:entry.ownerId, work:entry.work, season, content:entry.work.variety && ['main','bonus'].includes(content)?content:'all',
      seen:[...new Set([...source, ...selected].map(file => file.fs_id))]};
  }

  register(record, entry, job) {
    if(job?.status==='complete')this.useDestination(record,job);
    else if(job)record.initialJobId=job.id;
    // Persist only the encrypted canonical link. Cookies and tokens are read afresh.
    this.store.setSecret(secretName(record.id),entry.url);
    this.records().push(record);
  }

  useDestination(record, job) {
    record.target=job.target;
    record.targetFsId=job.targetFsId;
    delete record.initialJobId;
  }

  onSaved(job) {
    for(const record of this.records()) {
      if(record.initialJobId===job.id)this.useDestination(record,job);
      else if(job.sourceIds && record.account===job.account && record.shareId===job.shareId &&
        record.ownerId===job.ownerId && record.targetFsId===job.targetFsId) {
        record.seen=[...new Set([...record.seen,...job.sourceIds])];
      }
    }
  }

  initialJob(record) { return this.transfers.jobs().find(job => job.id===record.initialJobId); }

  stop(id) {
    if (this.active===id) throw new Error('请等本次更新结束后再停止订阅。');
    const index=this.records().findIndex(record=>record.id===id);
    if(index===-1)return;
    this.records().splice(index,1);
    this.nextCheck.delete(id);
    this.store.setSecret(secretName(id),null);
    this.transfers.save();
  }

  start() {
    if (this.timer || this.closed) return;
    // Check for due work frequently enough to retry when another operation finishes.
    this.timer=setInterval(()=>this.kick(),60_000);
    this.timer.unref?.();
    this.kick();
  }

  kick() { void this.check().catch(()=>{}); }

  close() { this.closed=true; clearInterval(this.timer); }

  async check(id) {
    const manual=typeof id==='string';
    if (this.closed || this.transfers.busy || this.blocked()) {
      if(manual)throw new Error('请等当前网盘操作结束后再检查。');
      return;
    }
    if (!this.available()) {
      if(manual)throw new Error('请先连接订阅时使用的百度账号。');
      return;
    }
    const account=String(this.store.data.baiduWebProfile?.uk ?? '');
    if(!manual && this.store.data.items?.some(item=>item.deferredName?.account===account && item.episodeMetadata?.tmdbId)){
      this.transfers.running.add('pending-names');
      try { await this.transfers.finishDeferredNames(account); }
      catch { /* Refresh the stable ID on the next pass before any new write. */ }
      finally {this.transfers.running.delete('pending-names');}
    }
    const records=this.records().filter(record=>record.account===account &&
      (manual ? record.id===id : (this.nextCheck.get(record.id)??0)<=Date.now()));
    if (manual && !records.length) throw new Error('请使用创建订阅时的百度账号。');
    for(const record of records) {
      if(this.closed || this.transfers.busy || this.blocked())break;
      if(!this.records().includes(record))continue;
      this.nextCheck.set(record.id,Date.now()+CHECK_INTERVAL);
      this.active=record.id;
      this.transfers.running.add(record.id);
      this.transfers.notify();
      try {await this.sync(record);}
      catch(error) {record.message=this.errorMessage(error);}
      finally {
        record.checkedAt=new Date().toISOString();
        this.active=null;
        this.transfers.running.delete(record.id);
        this.transfers.save();
      }
    }
  }

  errorMessage(error) {
    // Provider/browser errors can contain a URL. Only expose known text.
    const message=String(error.message);
    if (/^(分享已|分享目录过大|请先连接|请重新登录|百度账号已变更|百度要求安全验证|百度没有接受分享提取码|保存目录不可用|上次保存|文件已保存|百度未能完成)/.test(message) && !/https?:/i.test(message)) return message;
    return '暂时无法检查更新，下次会重试。';
  }

  async resume(job) {
    const transfers=this.transfers;
    if(job.status==='complete')return;
    if(job.status==='failed' || !job.copyConfirmed&&!job.taskId) throw new Error('上次保存未确认，请先查看网盘结果。');
    if(job.copyConfirmed)await transfers.finish(job);
    else await transfers.poll(job);
    if(job.status!=='complete')throw new Error(job.message);
  }

  async sync(record) {
    const transfers=this.transfers;
    await transfers.account(record,true);
    if(this.closed)return;
    if(record.initialJobId) {
      const initial=this.initialJob(record);
      if(!initial)throw new Error('上次保存记录已失效，请先查看网盘结果。');
      await this.resume(initial);
      this.useDestination(record,initial);
      transfers.save();
    }
    if(record.pending) {
      const job=record.pending;
      if (!job.attempted && !job.taskId && !job.copyConfirmed || job.retryable) delete record.pending;
      else {
        await this.resume(job);
        this.completeBatch(record);
      }
    }
    if(this.closed)return;
    const link=this.store.secret(secretName(record.id));
    const entry=await transfers.serial(()=>transfers.readShare(link));
    if(entry.shareId!==record.shareId || entry.ownerId!==record.ownerId) throw new Error('分享已变更，请从发现页重新订阅。');
    if(record.directoryId) {
      let folder;
      for(let page=1;page<=100;page++) {
        const listing=await transfers.listDirectory(entry,record.parent ?? path.posix.dirname(record.directory),page);
        folder=listing.files.find(file=>file.isdir && file.fs_id===record.directoryId);
        if(folder || !listing.hasMore)break;
      }
      if(!folder)throw new Error('分享已移除订阅的文件夹，请检查分享内容。');
      record.directory=folder.path;
    }
    const files=await transfers.walkShare(entry,record.directory);
    const target=await transfers.web.fileInfo(record.targetFsId);
    if(!target || Number(target.isdir)!==1 || target.path==='/') throw new Error('保存目录不可用，请检查网盘。');
    record.target=target.path;
    const seen=new Set(record.seen), unseen=files.filter(file=>!seen.has(file.fs_id));
    const used=new Set(), selected=[];
    // A provider batch can otherwise mix copies with identical names from
    // separate folders. Leave those for a subsequent batch.
    const choose=file=>{
      const name=file.server_filename.toLowerCase();
      if(used.has(name)||selected.length>=60)return;
      used.add(name);
      selected.push(file);
    };
    const sidecars=new Map();
    for(const file of unseen.filter(file=>subtitle.test(file.server_filename))) {
      const dir=path.posix.dirname(file.path);
      if(!sidecars.has(dir))sidecars.set(dir,[]);
      sidecars.get(dir).push(file);
    }
    const videos=unseen.filter(file=>{
      if(!isVideo(file.server_filename))return false;
      const category=broadcast(file.server_filename).category;
      return record.content==='main' ? category==='正片' : record.content==='bonus' ? ['正片','加更'].includes(category) : true;
    });
    for(const video of videos) {
      choose(video);
      if(selected.at(-1)!==video)continue;
      const stem=video.server_filename.slice(0,-path.posix.extname(video.server_filename).length).toLowerCase()+'.';
      for(const file of sidecars.get(path.posix.dirname(video.path)) ?? []) {
        if(file.server_filename.toLowerCase().startsWith(stem))choose(file);
      }
    }
    if(!selected.length) {
      record.message=record.lastAdded ? `已同步 ${record.lastAdded} 个新视频 · 暂无更新` : '暂无更新';
      return;
    }
    if(this.closed)return;
    const job=record.pending={id:randomUUID(),title:record.title,account:record.account,shareId:record.shareId,
      ownerId:record.ownerId,target:target.path,targetFsId:record.targetFsId,scoped:true,normalize:true,
      status:'submitting',naming:{roots:selected,plan:await transfers.plan(selected,record.work,record.season),
        selection:record.work.selection,beforeIds:[],results:[]}};
    transfers.save();
    await transfers.submit(job,entry,selected);
    if(job.status==='complete') {
      this.completeBatch(record);
      if(videos.some(video=>!selected.includes(video)))this.nextCheck.set(record.id,Date.now());
    } else {
      if(job.retryable)delete record.pending;
      throw new Error(job.message);
    }
  }

  completeBatch(record) {
    const job=record.pending;
    record.seen=[...new Set([...record.seen,...job.naming.roots.map(file=>file.fs_id)])];
    record.lastAdded=job.naming.roots.filter(file=>isVideo(file.server_filename)).length;
    record.message=`已同步 ${record.lastAdded} 个新视频`;
    if(job.namingSummary?.skipped)record.message+=` · ${job.namingSummary.skipped} 项保留原名`;
    delete record.pending;
    this.transfers.save();
  }
}
