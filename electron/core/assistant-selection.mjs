import {normalizeTitle} from './identification.mjs';
import {namingPlan,quality} from './discovery-naming.mjs';

const resolution=text=>quality(text).match(/\b(2160p|1080p|720p)\b/)?.[1];
const chinese=text=>!/(无字|无中|无字幕|纯英|生肉)/i.test(text) &&
  /中文字幕|中英(?:双字|字幕)|中字|简中|繁中|简繁|双语字幕|内[封嵌]中|(?:^|\W)(?:chs|cht|zh|chi)(?:\W|$)/i.test(text);
const skip=/预告|花絮|解说|速看|广告|抢先版|枪版|样片|彩蛋|提取码|预览|trailer|sample|extras?\/|camrip|\bhdcam\b/i;

export function resourceScore(text,prefs,intent) {
  const size=resolution(text), preferred=intent.quality==='auto'?prefs.quality:intent.quality;
  return (size && size===preferred?50:size==='2160p'?25:size==='1080p'?20:size?5:0)
    + ((prefs.chinese || intent.chinese)&&chinese(text)?18:0)
    + (prefs.hevc && quality(text).includes('HEVC')?6:0)
    + (/\bHDR|蓝光/i.test(text)?3:0);
}

export function existingItems(items,work,intent) {
  const names=[work.title,work.originalTitle,...(work.namingTitles||[])].map(normalizeTitle).filter(Boolean);
  return items.filter(item=>{
    if(item.unavailable || item.kind!==work.kind || item.variety)return false;
    if(item.kind==='episode' && ((item.season??1)!==(intent.season||work.season||1) ||
        intent.episode && item.episode!==intent.episode))return false;
    if(work.selection?.source==='tmdb' && item.catalog?.source==='tmdb')return String(item.catalog.id)===String(work.selection.id);
    const year=item.catalog?.year??item.year;
    if(work.kind==='movie' && year && work.year && year!==work.year)return false;
    return [item.catalog?.title,item.catalog?.originalTitle,item.seriesTitle,item.title].some(t=>names.includes(normalizeTitle(t)));
  }).sort((a,b)=>(a.episode||0)-(b.episode||0));
}

// Select individual files only. Keep subtitle pairing, season/episode detection
// and all exclusions from the same naming plan that the transfer will use.
export function chooseFiles(files,work,description,intent,prefs,existing=[]) {
  // A share may label each encode with the numbered short title. Only accept
  // that prefix at a number boundary (e.g. 雷神4 must not match 雷神40).
  const prefix=work.title.split(/[:：]/)[0].trim();
  const short=normalizeTitle(prefix);
  const shortMatch=name=>{
    const stem=String(name).normalize('NFKC').toLowerCase();
    const start=stem.indexOf(prefix.toLowerCase());
    return /\d$/.test(short) && start>=0 && !/\d/.test(stem[start+prefix.length]||'');
  };
  const plan=namingPlan(files,work,{matchesAlias:shortMatch});
  const byEpisode=new Map(), known=new Set(existing.map(item=>item.episode??0));
  const videos=plan.filter(row=>row.identity && !row.reason && !row.identity.variety && !skip.test(row.sourcePath));
  const season=intent.season||work.season||1;
  for(const row of videos) {
    const {episode=0}=row.identity;
    if(known.has(episode) || work.kind==='episode' && (row.identity.season!==season || intent.episode && intent.episode!==episode))continue;
    if(work.kind==='movie' && /(?:^|\W)(?:part|cd|disc)[ ._-]*\d/i.test(row.original))continue;
    const subs=plan.filter(s=>s.videoSourceId===row.sourceId && !s.reason);
    const text=row.original+' '+description;
    const sourceQuality=quality(description).match(/\b(?:2160p|1080p|720p)\b/g);
    const size=resolution(row.original) || (sourceQuality?.length===1?sourceQuality[0]:undefined);
    const hasChinese=chinese(row.original) || subs.some(s=>chinese(s.subtitleSuffix)) ||
      (!/无字|无中|生肉/.test(row.original) && chinese(description));
    if(intent.quality!=='auto' && size!==intent.quality || intent.chinese && !hasChinese)continue;
    const score=resourceScore(row.original+(size?' '+size:'')+(hasChinese?' 中字':''),prefs,intent)
      + Math.min(4,Math.log2(1+Number(row.size||0)/1024**3));
    if(!byEpisode.has(episode)||byEpisode.get(episode).score<score) {
      byEpisode.set(episode,{row,subs,score,size,hasChinese,hevc:quality(text).includes('HEVC')});
    }
  }
  if(!byEpisode.size)return null;
  const entries=[...byEpisode.values()];
  const rows=entries.flatMap(e=>[e.row,...e.subs]);
  const count=entries.length;
  const total=work.episodeCount;
  const partial=work.kind==='episode' && !intent.episode && (!total ||
    Array.from({length:Math.min(total,1000)},(_,i)=>i+1).some(n=>!known.has(n)&&!byEpisode.has(n)));
  if(intent.complete && partial)return null;
  const size=entries.every(e=>e.size===entries[0].size)?entries[0].size:null;
  const bytes=rows.reduce((n,r)=>n+Number(r.size||0),0);
  const labels=[work.kind==='episode' && (intent.episode?'第 '+intent.episode+' 集':count+' 集'),
    size==='2160p'?'4K':size,entries.every(e=>e.hasChinese)&&'标注中字',
    entries.every(e=>e.hevc)&&'HEVC',bytes>0&&(bytes/1024**3).toFixed(1)+' GB'].filter(Boolean);
  const names=[work.title,work.originalTitle,...(work.namingTitles||[])].map(normalizeTitle).filter(Boolean);
  const preferred=entries.every(e=>(intent.quality!=='auto'||prefs.quality==='auto'||prefs.quality===e.size) &&
    (!prefs.chinese||e.hasChinese) && (!prefs.hevc||e.hevc));
  const uncertain=work.kind==='movie' && !shortMatch(entries[0].row.original) &&
    !names.some(name=>(name!==short || !/\d$/.test(short)) && normalizeTitle(entries[0].row.original).includes(name));
  return {fsIds:rows.map(r=>r.sourceId),videoIds:entries.map(e=>e.row.sourceId),bytes,
    score:entries.reduce((n,e)=>n+e.score,0)/count + (partial?Math.min(50,count):100) - (uncertain?45:0),
    labels:labels.join(' · '),partial,uncertain,preferred,example:entries[0].row.original};
}
