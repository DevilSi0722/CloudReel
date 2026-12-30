import {setTimeout as delay} from 'node:timers/promises';
import {randomUUID} from 'node:crypto';
import {normalizeTitle} from '../core/identification.mjs';
import {discoveryDestination} from '../core/discovery-destination.mjs';
import {chooseFiles,existingItems,resourceScore} from '../core/assistant-selection.mjs';
import {AssistantProvider} from './assistant-provider.mjs';

const queries=intent=>[...new Set([intent.title,intent.alias].filter(Boolean))];
const label=work=>[work.title,work.year,work.kind==='movie'?'电影':work.season?'第 '+work.season+' 季':'剧集'].filter(Boolean).join(' · ');
const safeError=error=>error?.message && !/https?:|cookie|token|bearer|sekey|password|api[_-]?key=/i.test(error.message)
  ?error.message.slice(0,180):'请求未完成，请检查网络和账号后再试。';

export class Assistant {
  constructor({store,discovery,transfers,metadata,account,blocked,notify,quota,provider=new AssistantProvider(store)}) {
    Object.assign(this,{store,discovery,transfers,metadata,account,blocked,notify,quota,provider});
    this.turns=[];
  }
  snapshot() {return {settings:this.provider.settings(),turns:this.turns};}
  save(input) {
    if(this.busy)throw new Error('请等待当前助手任务完成。');
    const before=this.provider.settings();
    this.provider.save(input);
    const after=this.provider.settings();
    if(!after.enabled||after.baseUrl!==before.baseUrl||after.model!==before.model||input.key||input.clearKey)this.clear();
    else if(this.pending){
      this.pending=null;
      this.update({status:'done',options:[],message:'保存偏好已更新，请重新查找。'});
    }
    this.notify();
  }
  clear() {
    if(this.busy)throw new Error('请先停止当前任务。');
    this.turns=[];this.pending=null;this.previous=null;this.notify();
  }
  update(fields) {Object.assign(this.current,fields);this.notify();}
  stage(message) {
    this.current.steps.push(message);
    this.update({message});
  }
  done(message,itemId) {this.update({status:'done',message,itemId});}
  ask(message,choices) {
    this.pending=choices;
    this.update({status:'choice',message,options:choices.map(c=>c.label)});
  }
  start({text,id,index}={}) {
    if(this.busy)throw new Error('请等待当前任务完成。');
    const prefs=this.provider.settings();
    if(!prefs.enabled)throw new Error('请先在设置中启用 AI 助手。');
    let next;
    if(id!==undefined) {
      if(id!==this.current?.id||!Number.isInteger(index)||!this.pending?.[index])throw new Error('选项已过期，请重新搜索。');
      next=this.pending[index].run;
    } else {
      if(typeof text!=='string'||!text.trim()||text.length>500)throw new Error('请输入 1–500 字的观影需求。');
      if(this.pending)this.update({status:'done',options:[],message:'已根据新消息调整需求。'});
      this.current={id:randomUUID(),text:text.trim(),steps:[]};
      this.turns=[...this.turns.slice(-9),this.current];
      next=()=>this.find(text.trim(),prefs);
    }
    this.pending=null;
    this.busy=true;
    this.controller=new AbortController();
    this.update({status:'running',options:[],canStop:true});
    this.active=Promise.resolve().then(next).catch(error=>{
      if(this.signal.aborted)this.done('已停止查找。');
      else this.update({status:'error',message:safeError(error)});
    }).finally(()=>{this.busy=false;this.notify();});
  }
  get signal() {return this.controller.signal;}
  stop() {if(this.busy && this.current.canStop)this.controller.abort();}
  close() {this.controller?.abort();}
  async find(text,prefs) {
    this.stage('理解观影需求');
    const {intent}=await this.provider.interpret(text,this.previous,this.signal);
    this.signal.throwIfAborted();
    if(intent.action==='clarify'||/删除|覆盖|清空|替换/.test(text)) {
      return this.done('请告诉我一部电影或一季剧集的名字，也可以加上年份、季集和画质。');
    }
    const literal=normalizeTitle(intent.title).length>0 && normalizeTitle(text).includes(normalizeTitle(intent.title));
    const requested=text.match(/(?:^|[^a-z0-9])(4k|2160p|1080p|720p)(?![a-z0-9])/i)?.[1]?.toLowerCase();
    if(requested && !/优先|最好|或者|也行|不要|不想|不用|不需要/.test(text))intent.quality=requested==='4k'?'2160p':requested;
    const auto=literal && intent.action==='add' && !prefs.confirm &&
      /想看|要看|添加|转存|保存|入库|加到|加进|加入|下载|帮我存|帮我加|\b(?:add|save|watch)\b/i.test(text) &&
      !/不要|先别|别存|不保存|只搜|只查|仅查|只看一下|先搜|只找|不用|取消|推荐|先不|别加|不想|不存|不加|不需要|先查|能否|能不能|可以吗|[？?]|\b(?:not|never|don't)\b/i.test(text);
    this.previous=intent;
    this.stage('检查片库');
    if(intent.kind==='movie' && literal) {
      const hits=existingItems(this.store.data.items,intent,intent);
      if(hits.length && new Set(hits.map(i=>i.catalog?.year??i.year)).size===1)return this.done('片库中已有《'+hits[0].title+'》。',hits[0].id);
    }
    this.stage('在 SeedHub 搜索《'+intent.title+'》');
    const details=[],seen=new Set();
    for(const query of queries(intent)) {
      const {movies}=await this.discovery.catalog({query});
      this.signal.throwIfAborted();
      const title=normalizeTitle(query);
      const rank=m=>normalizeTitle(m.title)===title?2:normalizeTitle(m.title).includes(title)?1:0;
      const ordered=movies.slice().sort((a,b)=>rank(b)-rank(a));
      for(const movie of ordered.slice(0,6)) {
        if(seen.has(movie.id))continue;
        seen.add(movie.id);
        const detail=await this.discovery.detail(movie.id);
        this.signal.throwIfAborted();
        const w=detail.work;
        if(!w?.title||w.variety||intent.kind!=='unknown'&&intent.kind!==w.kind||
           intent.year&&w.year&&w.year!==intent.year||intent.season&&w.season&&intent.season!==w.season)continue;
        const names=[w.title,w.originalTitle].map(normalizeTitle).filter(Boolean);
        const typed=normalizeTitle(intent.title);
        const exact=names.includes(typed) || /\d$/.test(typed) && normalizeTitle(w.title.split(/[:：]/)[0])===typed;
        const alias=intent.alias&&names.includes(normalizeTitle(intent.alias));
        if(!exact&&!alias&&!names.some(n=>n.includes(title)||title.includes(n)))continue;
        details.push({detail,exact,alias});
      }
      if(details.some(v=>v.exact||v.alias))break;
    }
    if(!details.length)throw new Error('没有找到匹配的电影或剧集，试试完整片名或原名。');
    const matches=details.filter(v=>v.exact||v.alias);
    const options=matches.length?matches:details;
    const first=options[0];
    const w=first.detail.work;
    const confident=first.exact && !(w.kind==='episode' && !intent.season && w.season>1);
    const choose=detail=>this.inspect(detail,intent,prefs,auto);
    if(options.length===1 && confident && (!intent.year||intent.year===w.year) &&
       (!intent.season||intent.season===w.season||intent.season===1&&!w.season))return choose(first.detail);
    this.ask('请选择要查找的作品。',options.map(({detail})=>({label:label(detail.work),run:()=>choose(detail)})));
  }
  async inspect(detail,intent,prefs,auto) {
    const work=detail.work;
    const local=existingItems(this.store.data.items,work,intent);
    if(local.length && (work.kind==='movie'||intent.episode))return this.done('片库中已有所选内容。',local[0].id);
    const account=this.account();
    if(!account)throw new Error('请先使用百度网盘网页登录。');
    this.stage('筛选百度网盘资源');
    const ranked=detail.resources.filter(r=>['baidu','unknown'].includes(r.provider))
      .sort((a,b)=>Number(b.provider==='baidu')-Number(a.provider==='baidu') ||
        resourceScore(b.title,prefs,intent)-resourceScore(a.title,prefs,intent));
    const candidates=[];
    let failure,read=false;
    const shortlist=ranked.slice(0,5);
    for(const [index,resource] of shortlist.entries()) {
      this.update({message:'正在核对分享文件 · '+(index+1)+' / '+shortlist.length});
      try {
        this.signal.throwIfAborted();
        const url=await this.discovery.resolve(resource.id);
        this.signal.throwIfAborted();
        const preview=await this.transfers.inspect(url,work.title,work);
        this.signal.throwIfAborted();
        const {handle,work:matched}=preview;
        const existing=existingItems(this.store.data.items,matched,intent);
        if(existing.length && (matched.kind==='movie'||intent.episode||matched.episodeCount && new Set(existing.map(i=>i.episode)).size===matched.episodeCount))
          return this.done('片库中已有所选内容。',existing[0].id);
        const roots=[...preview.files];
        let page=preview;
        for(let i=2;page.hasMore;i++) {
          if(i>10)throw new Error('分享过大，请在发现页手动选择。');
          this.signal.throwIfAborted();
          page=await this.transfers.list({handle,page:i});
          roots.push(...page.files);
        }
        const files=await this.transfers.selectedFiles(handle,roots,this.signal);
        this.signal.throwIfAborted();
        read=true;
        const selected=chooseFiles(files,matched,resource.title,intent,prefs,existing);
        if(selected)candidates.push({...selected,handle,work:matched});
        if(candidates.length>=3 || auto && selected && !selected.partial && !selected.uncertain &&
           selected.preferred)break;
      } catch(error) {
        this.signal.throwIfAborted();
        if(/安全验证|浏览器验证|登录/.test(error.message)){
          if(candidates.length)break;
          throw error;
        }
        failure=error;
      }
    }
    this.signal.throwIfAborted();
    if(!candidates.length) {
      if(!read && failure)throw failure;
      throw new Error(ranked.length?'没有找到符合条件且能确认命名的正片，请调整画质、字幕或季集要求。':'这个作品暂无百度网盘资源。');
    }
    const ordered=candidates.sort((a,b)=>b.score-a.score);
    const best=ordered[0];
    this.stage('已匹配《'+best.work.title+'》 · '+best.labels);
    const destination=await this.destination(best.work);
    const save=candidate=>this.saveFiles(candidate,intent,destination,account);
    if(auto && !best.partial && !best.uncertain)return save(best);
    this.ask('保存到 '+destination.target.path+(destination.createFolder?' 下的新剧集目录':'')+'？',
      ordered.map(c=>({label:'保存 '+c.labels+(c.partial?' · 集数未确认完整':'')+' · '+c.example,run:()=>save(c)})));
  }
  async destination(work) {
    const result=await discoveryDestination(this.store.data.scanRoots,work,'all',(dir,start)=>this.transfers.web.list(dir,start));
    this.signal.throwIfAborted();
    if(!result)throw new Error('请先在设置中挂载百度网盘的'+(work.kind==='movie'?'电影':'电视剧')+'目录。');
    return result;
  }
  async saveFiles(candidate,intent,expected,account) {
    const {work,handle,fsIds}=candidate;
    const destination=await this.destination(work);
    const info=await this.transfers.web.fileInfo(destination.target.fsId);
    this.signal.throwIfAborted();
    if(expected.target.fsId!==destination.target.fsId||expected.target.path!==info.path||expected.createFolder!==destination.createFolder||
       account!==this.account())throw new Error('账号或保存位置已变化，请重新查找。');
    if(this.blocked())throw new Error('网盘正在处理其他任务，请稍后重试。');
    const existing=existingItems(this.store.data.items,work,intent);
    const selected=this.transfers.selection(this.transfers.entry(handle),fsIds);
    const plan=await this.transfers.plan(selected,work);
    this.signal.throwIfAborted();
    if(account!==this.account()||this.blocked())throw new Error('账号或网盘任务已变化，请重新查找。');
    if(work.variety||plan.length!==fsIds.length||plan.some(p=>p.reason || p.identity && existing.some(i=>i.episode===p.identity.episode)))
      throw new Error('文件已存在或命名信息发生变化，请重新查找。');
    this.update({canStop:false});
    this.stage('正在保存到 '+destination.target.path);
    const task=await this.transfers.transfer({handle,fsIds,...destination,autoRename:true,mount:false},{expectedAccount:account});
    await this.track(task.id,candidate);
  }
  async track(id,candidate) {
    const job=this.transfers.jobs().find(j=>j.id===id);
    if(!job)throw new Error('找不到转存任务，请检查网盘。');
    let status;
    while(['submitting','submitted','renaming','importing'].includes(job.status)) {
      if(status!==job.status){status=job.status;this.stage(job.message);}
      await delay(400,undefined,{signal:this.signal});
    }
    this.quota();
    if(job.status!=='complete') {
      if(this.transfers.taskStatus(job).canCheck)return this.ask(job.message,[{label:'检查保存结果',run:async()=>{
        this.update({canStop:false});
        await this.transfers.check(id);
        return this.track(id,candidate);
      }}]);
      throw new Error(job.message);
    }
    this.stage('核对片库与影片资料');
    const ids=candidate.videoIds.map(sourceId=>job.naming.results.find(r=>r.sourceId===sourceId&&r.complete)?.fsId);
    const items=ids.map(fsId=>this.store.data.items.find(item=>item.id==='baidu:'+fsId&&!item.unavailable));
    if(items.some(item=>!item))throw new Error('已保存，部分文件尚未入库，请刷新片库。');
    const first=items.sort((a,b)=>(a.episode??0)-(b.episode??0))[0];
    if(this.store.data.settings.autoScrape) {
      for(let i=0;i<60 && this.metadata.running && items.some(item=>!item.catalog||item.catalog.pending);i++)
        await delay(500,undefined,{signal:this.signal});
    }
    const note=items.every(item=>item.catalog&&!item.catalog.pending)?'资料已匹配':
      !this.store.data.settings.autoScrape?'自动获取资料已关闭':this.metadata.running?'资料正在后台更新':'资料待匹配';
    this.done('已加入片库 · '+candidate.labels+' · '+note,first.id);
  }
}
