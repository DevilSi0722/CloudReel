import {AssistantSettingsForm} from './Assistant';
import {Sparkles} from 'lucide-react';
import {rootType} from '../electron/core/variety.mjs';
import {useRef, useState, type ReactNode, type RefObject} from 'react';
import {Check, ChevronDown, Cloud, Film, Folder, Gauge, LoaderCircle, Plus, RefreshCw, Settings2, SlidersHorizontal, Trash2} from 'lucide-react';
import type {AppState, PlaybackDefaults} from './types';
import {Toggle, type Run} from './ui';
import AppUpdates from './AppUpdates';
import {BaiduFolderPicker} from './Sources';
import WatchSyncSettings from './WatchSyncSettings';

function SettingsSection({title, description, status, icon, children, sectionRef}: {title: string; description: string; status?: string; icon: ReactNode; children: ReactNode; sectionRef?: RefObject<HTMLDetailsElement | null>}) {
  return <details ref={sectionRef} className="settings-disclosure"><summary><span className="settings-section-icon">{icon}</span><span className="settings-section-copy"><strong>{title}</strong><small>{description}</small></span>{status && <span className="settings-section-status">{status}</span>}<ChevronDown size={17} className="disclosure-chevron" /></summary><div className="settings-disclosure-body">{children}</div></details>;
}

export default function Settings({state, run, connectBaidu, connectTrakt, metadata}: {state: AppState; run: Run; connectBaidu: () => void; connectTrakt: () => void; metadata: ReactNode}) {
  const [saving, setSaving] = useState<string | null>(null);
  const syncSection = useRef<HTMLDetailsElement>(null);
  const showSync = () => {if(syncSection.current) {syncSection.current.open = true;syncSection.current.scrollIntoView({block: 'start'});syncSection.current.querySelector('summary')?.focus({preventScroll:true});}};
  const change = async (key: string, value: boolean) => {setSaving(key); try {await run('settings:save', {[key]: value});} finally {setSaving(null);}};
  return <div className="settings-page">
    <div className="page-heading"><div><h1>设置</h1><p className="heading-caption">让你的影院，更合你的习惯。</p></div><span className="settings-save-status" role="status">{saving ? <><LoaderCircle size={13} className="spin" />正在保存</> : <><Check size={13} />常用设置自动保存</>}</span></div>
    <h3 className="group-label">账号与连接</h3>
    <section className="settings-group settings-accounts" aria-label="账号连接">
      <div className="account-row"><span className="service-icon"><Cloud size={23} /></span><div className="row-copy"><h2>百度网盘</h2><p>{state.accounts.baidu.connected ? state.accounts.baidu.profile?.netdisk_name || '已连接' : '连接你的云端片库'}</p></div><button className="button secondary compact" onClick={connectBaidu}>{state.accounts.baidu.connected ? '管理登录' : '登录'}</button></div>
      <div className="account-row"><span className="service-icon trakt"><Check size={23} /></span><div className="row-copy"><h2>Trakt</h2><p>{state.accounts.trakt.connected ? state.accounts.trakt.profile?.username || '已连接' : '在不同设备间接着看'}</p></div>{state.accounts.trakt.connected ? <><span className="connected-label"><i className="status-dot" />已连接</span><button className="button secondary compact" onClick={showSync}>管理同步{state.pendingCount > 0 && <span>{state.pendingCount}</span>}</button></> : <button className="button secondary compact" onClick={connectTrakt}>登录</button>}</div>
    </section>
    <h3 className="group-label">日常使用</h3>
    <section className="settings-group" aria-label="常用设置">
      {([
        ['autoNext', '自动播放下一集', '一集结束，故事继续', state.settings.autoNext],
        ['autoRefresh', '自动刷新片库', '每 15 分钟在后台检查；每次启动都会静默刷新', state.settings.autoRefresh !== false]
      ] as const).map(([key, title, text, checked]) => <div className="setting-row" key={key}><div><strong>{title}</strong><p>{text}</p></div><Toggle label={title} checked={checked} disabled={saving !== null} onChange={() => void change(key, !checked)} /></div>)}
    </section>
    <h3 className="group-label">更多偏好</h3>
    <div className="settings-sections">
      {state.assistant && <SettingsSection title="AI 助手" description="模型服务、选源偏好与自动保存" icon={<Sparkles size={20} />} status={state.assistant.settings.enabled?'已启用':'未启用'}>
        <AssistantSettingsForm settings={state.assistant.settings} run={run}/>
      </SettingsSection>}
      <SettingsSection title="播放偏好" description="音轨、字幕与默认倍速" icon={<Gauge size={20} />} status={`${state.playbackDefaults?.speed ?? 1}×`}><PlaybackSettings state={state} run={run} /></SettingsSection>
      {!!state.shareSubscriptions?.length && <SettingsSection title="分享订阅" description="管理从发现页订阅的百度网盘分享" icon={<Cloud size={20} />} status={`${state.shareSubscriptions.length} 项`}>
        <ShareSubscriptions state={state} run={run} />
      </SettingsSection>}
      <SettingsSection title="观看同步" description="Trakt 连接、续播进度与已看记录" icon={<RefreshCw size={20} />} status={state.pendingCount ? `${state.pendingCount} 条待同步` : state.accounts.trakt.connected ? 'Trakt 已连接' : '尚未连接'} sectionRef={syncSection}><WatchSyncSettings state={state} run={run} connect={connectTrakt} /></SettingsSection>
      <SettingsSection title="海报与影片资料" description="自动识别、资料更新与 TMDB 连接" icon={<Film size={20} />} status={state.scrape.connectionError ? '连接异常' : state.scrape.tmdbConfigured ? 'TMDB 已配置' : '公开数据源'}>{metadata}</SettingsSection>
      <SettingsSection title="影视目录" description="管理网盘挂载与本地文件夹" icon={<Folder size={20} />} status={`${state.scanRoots?.length ?? 0} 个目录`}><ScanFolders state={state} run={run} /></SettingsSection>
      <SettingsSection title="高级设置" description="播放器路径与网盘接入方式" icon={<SlidersHorizontal size={20} />} status={state.runtime.mpvReady ? '播放器已就绪' : '待配置播放器'}><AdvancedSettings state={state} run={run} /></SettingsSection>
    </div>
    <AppUpdates state={state} run={run}/>
  </div>;
}

const playbackFallback: PlaybackDefaults = {audioLanguage:'auto',subtitleLanguage:'zh-Hans',speed:1,subtitleDelay:0,subtitleSize:44,subtitleFont:'Microsoft YaHei',rememberPlayback:true};
function PlaybackSettings({state, run}: {state: AppState; run: Run}) {
  const [form, setForm] = useState({...playbackFallback, ...state.playbackDefaults}), [saved, setSaved] = useState(false), [busy, setBusy] = useState(false);
  const update = (values: Partial<PlaybackDefaults>) => {setForm(old => ({...old, ...values})); setSaved(false);};
  const languages = [['auto','自动'],['zh-Hans','简体中文'],['zh-Hant','繁体中文'],['zh','中文'],['en','英语'],['ja','日语'],['ko','韩语'],['no','关闭']];
  return <>
    <div className="setting-row"><div><strong>按作品记忆</strong><p>同一部剧沿用音轨、字幕、倍速与字幕样式</p></div><Toggle checked={form.rememberPlayback} label="按作品记忆播放偏好" onChange={() => update({rememberPlayback: !form.rememberPlayback})} /></div>
    {(['audioLanguage', 'subtitleLanguage'] as const).map(key => <label className="setting-row" key={key}><strong>{key === 'audioLanguage' ? '首选音轨' : '首选字幕'}</strong><select aria-label={key === 'audioLanguage' ? '首选音轨语言' : '首选字幕语言'} value={form[key]} onChange={event => update({[key]: event.target.value})}>{languages.map(([id, title]) => <option key={id} value={id}>{title}</option>)}</select></label>)}
    <label className="setting-row"><strong>默认倍速</strong><select aria-label="默认倍速" value={form.speed} onChange={event => update({speed: Number(event.target.value)})}>{[.5,.75,1,1.25,1.5,1.75,2,3,4].map(speed => <option key={speed} value={speed}>{speed}×</option>)}</select></label>
    <label className="setting-row"><div><strong>跳过片头</strong><p>使用你为影片标记的时间，片尾始终手动跳过</p></div><select aria-label="跳过片头方式" value={form.skipIntro ?? 'manual'} onChange={event => update({skipIntro: event.target.value as PlaybackDefaults['skipIntro']})}><option value="manual">显示跳过按钮</option><option value="auto">自动跳过片头</option><option value="off">关闭提示</option></select></label>
    <details className="settings-nested"><summary>字幕样式 <ChevronDown size={15} /></summary><div>
      <label className="setting-row"><strong>字幕字号</strong><input className="row-input small" aria-label="默认字幕字号" type="number" min="20" max="80" value={form.subtitleSize} onChange={event => update({subtitleSize: Number(event.target.value)})} /></label>
      <label className="setting-row"><strong>字幕字体</strong><select aria-label="默认字幕字体" value={form.subtitleFont} onChange={event => update({subtitleFont: event.target.value})}>{['Microsoft YaHei','Microsoft YaHei UI','SimHei','SimSun','Arial','Segoe UI'].map(font => <option key={font}>{font}</option>)}</select></label>
    </div></details>
    <div className="settings-section-footer"><p>用于新作品，也可在播放器中单独调整。</p><button className="button secondary compact" disabled={busy} onClick={async () => {setBusy(true); try {if (await run('playback:defaults', form)) setSaved(true);} finally {setBusy(false);}}}>{busy ? <LoaderCircle size={14} className="spin" /> : saved ? <Check size={14} /> : null}{saved ? '已保存' : '保存播放偏好'}</button></div>
  </>;
}

function ScanFolders({state, run}: {state: AppState; run: Run}) {
  const [picking, setPicking] = useState(false);
  return <>
    {state.scanRoots?.length ? state.scanRoots.map(root => <div className="setting-row" key={root.id}><span className="service-icon neutral">{root.source === 'baidu' ? <Cloud size={20} /> : <Folder size={20} />}</span><div className="scan-folder-copy"><strong title={root.path}>{root.path}</strong><p>{root.error || (root.lastScannedAt ? `${root.count ?? 0} 个视频 · ${new Date(root.lastScannedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}` : '等待扫描')}</p></div><select aria-label={'媒体类型 '+root.path} value={root.mediaType??rootType(root.path)} disabled={state.scan.running} onChange={event=>run('library:rootType',{id:root.id,mediaType:event.target.value})}><option value="auto">自动识别</option><option value="movie">电影</option><option value="episode">电视剧</option><option value="variety">综艺</option></select><button className="icon-button" aria-label={`刷新目录 ${root.path}`} disabled={state.scan.running && !state.scan.background} onClick={() => run('library:refresh', {ids:[root.id]})}><RefreshCw size={16} /></button><button className="icon-button" aria-label={`停止监测目录 ${root.path}`} title="停止监测，保留影片" disabled={state.scan.running} onClick={() => run('library:removeRoot', root.id)}><Trash2 size={16} /></button></div>) : <p className="settings-empty">添加影视目录后，可在这里管理自动扫描。</p>}
    <div className="settings-section-footer"><p>挂载后自动入库，刷新时保留影片资料与观看记录。</p><button className="button secondary compact" disabled={state.scan.running && !state.scan.background || !state.accounts.baidu.connected} onClick={() => setPicking(true)}><Cloud size={14} />挂载网盘文件夹</button><button className="button secondary compact" disabled={state.scan.running && !state.scan.background} onClick={() => run('library:importFolder')}><Plus size={14} />添加本地目录</button></div>
    {picking && state.accounts.baidu.connected && <BaiduFolderPicker state={state} run={run} onClose={() => setPicking(false)} />}
  </>;
}

function AdvancedSettings({state, run}: {state: AppState; run: Run}) {
  const [form, setForm] = useState({baiduMode: state.settings.baiduMode, baiduClientId: state.settings.baiduClientId, baiduSecret: '', mpvPath: state.settings.mpvPath}), [busy, setBusy] = useState(false), [saved, setSaved] = useState(false);
  const update = (key: string, value: string) => {setForm(old => ({...old, [key]: value})); setSaved(false);};
  return <div className="settings-advanced-fields">
    <p className="section-note">通常使用内置播放器和官方网页登录即可。</p>
    <label className="field">百度网盘登录方式<select aria-label="百度网盘登录方式" value={form.baiduMode} onChange={event => update('baiduMode', event.target.value)}><option value="web">官方网页登录（推荐）</option><option value="oauth">开放平台 OAuth</option></select></label>
    {form.baiduMode === 'oauth' && <><label className="field">百度 AppKey<input autoComplete="off" value={form.baiduClientId} onChange={event => update('baiduClientId', event.target.value)} /></label><label className="field">百度 SecretKey<input type="password" autoComplete="new-password" value={form.baiduSecret} onChange={event => update('baiduSecret', event.target.value)} placeholder={state.hasBaiduSecret ? '已保存，留空保留' : ''} /></label></>}
    <label className="field">自定义 mpv 路径<div className="input-with-button"><input aria-label="自定义 mpv 路径" value={form.mpvPath} onChange={event => update('mpvPath', event.target.value)} placeholder="自动使用内置播放器" /><button className="button secondary" onClick={async () => {const selected = await run<string>('mpv:select'); if (selected) update('mpvPath', selected);}}>选择</button></div></label>
    <button className="button secondary compact" disabled={busy} onClick={async () => {setBusy(true); try {if (await run('settings:save', form)) {setForm(old => ({...old, baiduSecret:''})); setSaved(true);}} finally {setBusy(false);}}}>{busy ? <LoaderCircle size={14} className="spin" /> : saved ? <Check size={14} /> : <Settings2 size={14} />}{saved ? '已保存' : '保存高级设置'}</button>
  </div>;
}

function ShareSubscriptions({state,run}:{state:AppState;run:Run}) {
  const [pending,setPending]=useState<string|null>(null);
  const action=async (method:string,id:string)=>{
    setPending(id);
    try {await run(method,id);} finally {setPending(null);}
  };
  return <div className="share-subscriptions">
    {state.shareSubscriptions?.map(record=><div className="setting-row share-subscription" key={record.id}>
      <div className="share-subscription-copy"><strong>{record.title}</strong>
        <p title={record.directory}>{record.directory==='/'?'分享内容':record.directory}</p>
        <p title={record.target}>保存到 {record.target}</p>
        <small role="status">{record.message}{record.checkedAt&&!record.checking ? ` · ${new Date(record.checkedAt).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}` : ''}</small>
      </div>
      <div className="share-subscription-actions">
        <button className="button secondary compact" disabled={pending!==null||record.checking||!state.accounts.baidu.connected} onClick={()=>void action('discovery:checkSubscription',record.id)}>{record.checking&&<LoaderCircle size={14} className="spin"/>}检查更新</button>
        <button className="text-button" disabled={pending!==null||record.checking} onClick={()=>void action('discovery:stopSubscription',record.id)}>停止订阅</button>
      </div>
    </div>)}
    <p className="section-note">云映运行时每 15 分钟检查一次，新增视频会直接加入片库。</p>
  </div>;
}
