import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {ArrowUp, Check, ChevronDown, Film, LoaderCircle, Play, RefreshCw, Sparkles, Square, Tv} from 'lucide-react';
import type {AppState, AssistantSettings, AssistantTurn, Collection} from './types';
import {Modal, Toggle, type Run} from './ui';
import {Artwork} from './Details';

export function AssistantSettingsForm({settings,run}:{settings:AssistantSettings;run:Run}) {
  const [form,setForm]=useState(settings);
  const [key,setKey]=useState(''), [clearKey,setClear]=useState(false);
  const [models,setModels]=useState<string[]>([]);
  const [busy,setBusy]=useState(''), [message,setMessage]=useState('');
  const same=form.baseUrl.trim()===settings.baseUrl;
  const update=(patch:Partial<AssistantSettings>)=>{
    setForm({...form,...patch});setMessage('');
    if('baseUrl' in patch){setModels([]);setKey('');setClear(false);}
  };
  const action=async (name:'models'|'test'|'save')=>{
    setBusy(name);setMessage('');
    const input={...form,key,clearKey};
    try {
      if(name==='models'){
        const list=await run<string[]>('assistant:models',input);
        if(list){setModels(list);setMessage('已获取 '+list.length+' 个模型');}
      } else if(name==='test'){
        setMessage(await run<string>('assistant:test',input)??'');
      } else {
        const state=await run<AppState>('assistant:save',input);
        if(state?.assistant){setForm(state.assistant.settings);setKey('');setClear(false);setMessage('已保存');}
      }
    } finally {setBusy('');}
  };
  return <fieldset className="ai-settings" disabled={!!busy}>
    <div className="setting-row"><div><strong>启用 AI 助手</strong><p>通过顶部按钮或 Ctrl + J 打开，观影需求会发送到所选模型。</p></div>
      <Toggle label="启用 AI 助手" checked={form.enabled} onChange={()=>update({enabled:!form.enabled})}/></div>
    {form.enabled && <>
      <label className="setting-row"><div><strong>接口地址</strong><p>OpenAI 兼容 · Chat Completions</p></div>
        <input className="row-input" aria-label="接口地址" value={form.baseUrl} spellCheck={false} onChange={e=>update({baseUrl:e.target.value})}/></label>
      <div className="setting-row"><strong>API Key</strong><div className="ai-field">
        <input aria-label="API Key" type="password" autoComplete="off" placeholder={same&&settings.hasKey&&!clearKey?'已加密保存，留空沿用':'无需密钥可留空'} value={key} onChange={e=>{setKey(e.target.value);setClear(false);setMessage('');}}/>
        {same&&settings.hasKey&&!key&&<button className="text-button" onClick={()=>{setClear(!clearKey);setMessage('');}}>{clearKey?'撤销清除':'清除'}</button>}
      </div></div>
      <div className="setting-row"><strong>模型</strong><div className="ai-field">
        <input aria-label="模型名称" placeholder="输入模型名称或获取列表" list="ai-models" value={form.model} onChange={e=>update({model:e.target.value})}/>
        <datalist id="ai-models">{models.map(id=><option key={id} value={id}/>)}</datalist>
        <button className="icon-button" title="获取模型列表" aria-label="获取模型列表" onClick={()=>action('models')}><RefreshCw size={16} className={busy==='models'?'spin':''}/></button>
      </div></div>
      <details className="settings-nested"><summary>选源与保存 <ChevronDown size={15}/></summary>
        <label className="setting-row"><strong>首选画质</strong><select aria-label="首选画质" value={form.quality} onChange={e=>update({quality:e.target.value})}>
          <option value="2160p">4K 优先</option><option value="1080p">1080p 优先</option><option value="auto">自动</option></select></label>
        {([['chinese','优先中文字幕'],['hevc','优先 HEVC 编码'],['confirm','每次保存前询问']] as const).map(([field,title])=>
          <div key={field} className="setting-row"><strong>{title}</strong><Toggle label={title} checked={form[field]} onChange={()=>update({[field]:!form[field]})}/></div>)}
      </details>
    </>}
    <div className="settings-section-footer">
      <p role="status">{message || (form.enabled&&!form.confirm?'明确想看的作品匹配成功后，将自动保存至挂载目录。':'密钥加密保存在本机。')}</p>
      {form.enabled&&<button className="button secondary compact" disabled={!form.model.trim()} onClick={()=>action('test')}>{busy==='test'&&<LoaderCircle size={14} className="spin"/>}测试连接</button>}
      <button className="button primary compact" disabled={form.enabled&&!form.model.trim()} onClick={()=>action('save')}>保存设置</button>
    </div>
  </fieldset>;
}

type Props={state:AppState;run:Run;open:(group:Collection,id?:string)=>void};
export function AssistantButton({state,run,open}:Props) {
  const [show,setShow]=useState(false),[draft,setDraft]=useState('');
  const [seen,setSeen]=useState('');
  const turns=state.assistant!.turns, last=turns.at(-1);
  const running=last?.status==='running';
  const stamp=last?last.id+last.status+last.message:'';
  const close=()=>setShow(false);
  useEffect(()=>{if(show)setSeen(stamp);},[stamp,show]);
  useEffect(()=>{
    const shortcut=(e:KeyboardEvent)=>{
      if(e.ctrlKey && e.key.toLowerCase()==='j' && !e.repeat && (show||!document.querySelector('[role="dialog"]'))){
        e.preventDefault();setShow(!show);
      }
    };
    window.addEventListener('keydown',shortcut);
    return ()=>window.removeEventListener('keydown',shortcut);
  },[show]);
  const bottom=useRef<HTMLDivElement>(null), input=useRef<HTMLInputElement>(null);
  useEffect(()=>{if(show)bottom.current?.scrollIntoView({block:'nearest'});},[stamp,show]);
  useEffect(()=>{if(show)input.current?.focus();},[show]);
  const submit=async ()=>{
    if(!draft.trim()||running)return;
    if(await run('assistant:start',{text:draft}))setDraft('');
  };
  const renderTurn=(turn:AssistantTurn)=>{
    const group=turn.itemId?state.collections.find(g=>g.itemIds.includes(turn.itemId!)):null;
    return <article key={turn.id} className="ai-turn">
      <p className="ai-question">{turn.text}</p>
      {turn.steps.length>1&&<details><summary>执行步骤 <ChevronDown size={13}/></summary>
        {turn.steps.slice(0,turn.status==='running'?-1:undefined).map((s,i)=><div key={i}><Check size={13}/>{s}</div>)}</details>}
      <p role="status" className={'ai-reply '+turn.status}>{turn.status==='running'&&<LoaderCircle className="spin" size={15}/>}{turn.message}</p>
      {turn.options?.map((option,index)=><button className="ai-option" key={index} onClick={()=>run('assistant:start',{id:turn.id,index})}>{option}</button>)}
      {turn.status==='error'&&turn===last&&<div className="ai-actions">
        {/浏览器验证/.test(turn.message)&&<button className="text-button" onClick={()=>run('discovery:verifySite')}>网站验证</button>}
        <button className="text-button" onClick={()=>{setDraft(turn.text);input.current?.focus();}}>修改需求</button>
      </div>}
      {group&&<div className="ai-result"><div className="ai-cover"><Artwork src={group.catalog?.poster} title={group.title}/></div>
        <div><strong>{group.title}</strong><small>{[group.year,group.kind==='movie'?'电影':'剧集'].filter(Boolean).join(' · ')}</small>
          <div className="ai-actions"><button className="button primary compact" onClick={()=>{close();void run('player:play',{id:turn.itemId});}}><Play size={13} fill="currentColor"/>立即播放</button>
            <button className="text-button" onClick={()=>{close();open(group,turn.itemId);}}>查看详情</button></div></div></div>}
    </article>;
  };
  return <>
    <button className="icon-button ai-trigger" title="AI 助手  Ctrl + J" aria-label="AI 助手" onClick={()=>setShow(true)}>
      {running?<LoaderCircle className="spin" size={18}/>:<Sparkles size={19}/>}{!running&&stamp&&seen!==stamp&&<i/>}</button>
    {show&&createPortal(<Modal title="AI 助手" className="ai-panel" onClose={close}>
      <div className="ai-thread">
        {!last&&<div className="ai-empty"><Sparkles size={29}/><h3>今天想看什么？</h3>
          <p>告诉我片名、季集或画质要求，我来查找片源、整理文件并加入片库。</p>
          {['我想看雷神4，要 4K 中文字幕','帮我找硅谷第四季'].map((s,i)=><button key={s} className="ai-option" onClick={()=>{setDraft(s);input.current?.focus();}}>{i?<Tv size={16}/>:<Film size={16}/>}{s}</button>)}
        </div>}
        {turns.map(renderTurn)}<div ref={bottom}/>
      </div>
      <div className="ai-compose">
        <div><input ref={input} maxLength={500} aria-label="观影需求" placeholder={last?'继续输入片名或调整要求…':'想看点什么…'} value={draft} onChange={e=>setDraft(e.target.value)}
          onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing)void submit();}}/>
          {running&&last.canStop?<button className="icon-button" aria-label="停止查找" onClick={()=>run('assistant:stop')}><Square size={14}/></button>:
          <button className="icon-button" aria-label="发送" disabled={running||!draft.trim()} onClick={submit}><ArrowUp size={18}/></button>}</div>
        <footer><span>{running?'关闭面板后仍会继续':state.assistant!.settings.confirm?'保存前会询问你':'匹配成功后自动保存至挂载目录'}</span>
        {!!last&&!running&&<button onClick={()=>run('assistant:clear')}>清空对话</button>}</footer>
      </div>
    </Modal>,document.querySelector('.app-shell')!)}
  </>;
}
