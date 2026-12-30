import {useEffect, useMemo, useState} from 'react';
import {Cloud, Film, Heart, Play, Search, SlidersHorizontal} from 'lucide-react';
import type {AppState, Collection, LibraryPreferences} from './types';
import {Empty, type Run} from './ui';
import {Artwork} from './Details';
import {continueHidden, episodeLabel, latestTime, progressOf, resumeItem, watchSummary} from './library';
import {MoreButton, useWatchMenu, WatchBadge, type WatchResult} from './WatchActions';
import FeaturedCarousel from './FeaturedCarousel';
import PosterCard from './PosterCard';
import {featuredDay, selectFeatured} from '../electron/core/featured.mjs';

type LibraryViewName = 'home' | 'movies' | 'shows' | 'variety' | 'favorites';
const titles = {home: '现在观看', movies: '电影', shows: '剧集', variety:'综艺', favorites: '收藏'};
const defaults = {status: 'all', source: 'all', sort: 'recent', genre: 'all', year: 'all'};
export default function LibraryView({state, view, query, run, open, connectBaidu, onWatch}: {state: AppState; view: LibraryViewName; query: string; run: Run; open: (group: Collection, itemId?: string) => void; connectBaidu: () => void; onWatch: (result: WatchResult) => void}) {
  const [prefs, setPrefs] = useState({...defaults, ...state.libraryPreferences}), [filters, setFilters] = useState(false);
  const [edition,setEdition] = useState({day:featuredDay(),round:0,exclude:[] as string[]});
  useEffect(()=>{
    const check=()=>{const day=featuredDay();setEdition(old=>old.day===day?old:{day,round:0,exclude:[]});};
    const timer=window.setInterval(check,60000);document.addEventListener('visibilitychange',check);
    return()=>{clearInterval(timer);document.removeEventListener('visibilitychange',check);};
  },[]);
  useEffect(() => {if (state.libraryPreferences) setPrefs({...defaults, ...state.libraryPreferences});}, [state.libraryPreferences]);
  const update = (values: LibraryPreferences) => {setPrefs(old => ({...old, ...values})); void run('library:preferences', values);};
  const menu = useWatchMenu(run, onWatch);
  const groups = useMemo(() => {
    const byId = new Map(state.items.map(item => [item.id, item]));
    return state.collections.map(group => {const entries = group.itemIds.map(id => byId.get(id)!).filter(Boolean); return {group, entries, summary: watchSummary(entries), item: resumeItem(group, entries), time: Math.max(0, ...entries.map(latestTime)), hidden: continueHidden(entries)};});
  }, [state.collections, state.items]);
  const scope = groups.filter(({group, summary}) => view === 'favorites' ? summary.favorite : view === 'movies' ? group.kind === 'movie' : view === 'shows' ? group.kind === 'episode' && !group.variety : view==='variety'?group.variety:true);
  const genres = [...new Set(scope.flatMap(({group}) => group.catalog?.genres ?? []))].sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const years = [...new Set(scope.flatMap(({group}) => group.year ? [String(group.year)] : []))].sort().reverse();
  const library = scope.filter(({group, entries, summary, item}) =>
    (prefs.source === 'all' || entries.some(item => item.source === prefs.source)) &&
    (prefs.status === 'all' || prefs.status === 'watched' && summary.complete || prefs.status === 'unwatched' && !summary.complete || prefs.status === 'in-progress' && !summary.complete && (summary.watched > 0 || Boolean(item && progressOf(item) > 0 && progressOf(item) < 95))) &&
    (prefs.genre === 'all' || group.catalog?.genres?.includes(prefs.genre)) && (prefs.year === 'all' || String(group.year) === prefs.year) &&
    `${group.title} ${group.catalog?.originalTitle ?? ''} ${entries.map(item => item.filename).join(' ')}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  ).sort((a, b) => prefs.sort === 'title' ? a.group.title.localeCompare(b.group.title, 'zh-CN', {numeric: true}) : prefs.sort === 'rating' ? (b.group.catalog?.rating ?? 0) - (a.group.catalog?.rating ?? 0) : prefs.sort === 'year' ? (b.group.year ?? 0) - (a.group.year ?? 0) : prefs.sort === 'watched' ? b.time - a.time : Date.parse(b.group.addedAt) - Date.parse(a.group.addedAt));
  const plainHome = view === 'home' && !query && prefs.status === 'all' && prefs.source === 'all' && prefs.genre === 'all' && prefs.year === 'all';
  const continued = groups.filter(entry => !entry.hidden && entry.time > 0 && entry.item && !entry.summary.complete && progressOf(entry.item) < 95).sort((a, b) => b.time - a.time);
  const featured = useMemo(()=>selectFeatured(groups,edition),[groups,edition]);
  const refreshFeatured=()=>setEdition(old=>({day:featuredDay(),round:old.round+1,exclude:featured.map(entry=>entry.group.id)}));
  return <>
    <div className="page-heading"><div><h1>{query ? '搜索结果' : titles[view]}</h1><p className="heading-caption">{state.items.length ? `${scope.length} 部作品` : '你的私人片库'}</p></div>{!!state.items.length && <div className="library-controls"><button className={`icon-button ${filters ? 'selected' : ''}`} title="筛选片库" aria-label="筛选片库" aria-expanded={filters} onClick={() => setFilters(value => !value)}><SlidersHorizontal size={17} /></button><select aria-label="片库排序" value={prefs.sort} onChange={e => update({sort: e.target.value})}><option value="recent">最近添加</option><option value="title">按名称</option><option value="rating">评分最高</option><option value="year">年份最新</option><option value="watched">最近观看</option></select></div>}</div>
    {!!state.items.length && <div className="library-filter-bar"><div className="watch-tabs" aria-label="观看状态筛选">{[{id: 'all', label: '全部'}, {id: 'unwatched', label: '未看完'}, {id: 'in-progress', label: '观看中'}, {id: 'watched', label: '已看完'}].map(({id, label}) => <button key={id} aria-pressed={prefs.status === id} className={prefs.status === id ? 'active' : ''} onClick={() => update({status: id})}>{label}</button>)}</div>{filters && <div className="library-filters"><select aria-label="筛选媒体来源" value={prefs.source} onChange={e => update({source: e.target.value})}><option value="all">全部来源</option><option value="baidu">百度网盘</option><option value="local">本地视频</option></select><select aria-label="筛选类型" value={prefs.genre} onChange={e => update({genre: e.target.value})}><option value="all">全部类型</option>{[...new Set([...genres, ...(prefs.genre !== 'all' ? [prefs.genre] : [])])].map(genre => <option key={genre}>{genre}</option>)}</select><select aria-label="筛选年份" value={prefs.year} onChange={e => update({year: e.target.value})}><option value="all">全部年份</option>{[...new Set([...years, ...(prefs.year !== 'all' ? [prefs.year] : [])])].map(year => <option key={year}>{year}</option>)}</select><button className="text-button" onClick={() => update(defaults)}>重置</button></div>}</div>}
    {!state.items.length ? <div className="welcome"><span className="welcome-icon"><Film size={38} strokeWidth={1} /></span><h2>好故事，尽在你的影院</h2><p>连接百度网盘，或添加本地影视目录。<br />电影与剧集，自动汇聚于此。</p><div className="welcome-actions"><button className="button primary" onClick={connectBaidu}><Cloud size={16} />连接百度网盘</button><button className="button secondary" onClick={() => run('library:importFolder')}>添加影视目录</button></div></div> : <>
      {plainHome && featured.length > 0 && <FeaturedCarousel items={featured} active={!state.player} menuOpen={Boolean(menu.menu)} open={open} context={menu.open} refresh={refreshFeatured} />}
      {plainHome && continued.length > 0 && <section className="library-section"><div className="section-heading"><h2>继续观看</h2></div><div className="continue-grid">{continued.slice(0, 4).map(({group, entries, item}) => <article className="continue-card" key={group.id} onContextMenu={event => menu.open(event, entries, group.title)}><div className="continue-art"><button className="continue-details" aria-label={`${group.title} 详情`} onClick={() => open(group, item?.id)}><Artwork src={item?.episodeMetadata?.still ?? group.catalog?.backdrop ?? group.catalog?.poster} title={group.title} wide /></button><button className="continue-play" title="继续播放" aria-label={`继续观看 ${group.title}`} onClick={() => run('player:play', {id: item!.id})}><Play size={20} fill="currentColor" /></button><WatchBadge entries={entries} /><span className="poster-progress"><i style={{width: `${item ? progressOf(item) : 0}%`}} /></span></div><div className="card-caption-row"><button className="continue-caption" onClick={() => open(group, item?.id)}><strong>{group.title}</strong><small>{item && `${progressOf(item)<=0 ? '接下来 · ' : ''}${episodeLabel(item)}`}</small></button><MoreButton label={`${group.title} 更多操作`} onClick={event => menu.open(event, entries, group.title)} /></div></article>)}</div></section>}
      <section className="library-section"><div className="section-heading"><h2>{query ? '搜索结果' : plainHome ? '最近添加' : '全部作品'}</h2><span>{library.length}</span></div>{library.length ? <div className="media-grid">{(plainHome ? library.slice(0, 30) : library).map(({group, entries, summary, item}) => <article className="collection-card" key={group.id} onContextMenu={event => menu.open(event, entries, group.title)}><PosterCard src={group.catalog?.poster} title={group.title} onClick={() => open(group)}><WatchBadge entries={entries} />{summary.favorite && <span className="favorite-badge" aria-label="已收藏"><Heart size={12} fill="currentColor" /></span>}{group.kind === 'episode' && <span className="episode-badge">{summary.total} {group.variety?'条':'集'}</span>}{item && progressOf(item) > 0 && progressOf(item) < 95 && <span className="poster-progress"><i style={{width: `${progressOf(item)}%`}} /></span>}</PosterCard><div className="card-caption-row"><button className="collection-caption" onClick={() => open(group)}><h3>{group.title}</h3><p>{group.year ?? (group.kind === 'episode' ? '剧集' : '电影')}{group.catalog?.rating ? <span>★ {group.catalog.rating.toFixed(1)}</span> : null}</p></button><MoreButton label={`${group.title} 更多操作`} onClick={event => menu.open(event, entries, group.title)} /></div></article>)}</div> : <Empty icon={view === 'favorites' ? <Heart size={27} /> : <Search size={27} />} title={view === 'favorites' && !scope.length ? '把喜欢的故事留在这里' : '没有找到相关作品'} text={view === 'favorites' && !scope.length ? '右键封面或在详情页加入收藏。' : '试试其他片名，或更改筛选条件。'} />}</section>
    </>}
    {menu.menu}
  </>;
}
