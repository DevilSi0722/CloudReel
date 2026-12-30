// Broadcast identity is independent of the provider's season and episode.
export function rootType(path) {
  const name = path?.split(/[\\/]/).filter(Boolean).at(-1)?.replace(/^infuse\s*/i, '');
  return /^(综艺|綜藝|variety)$/i.test(name) ? 'variety'
    : /^(电视剧|剧集|tv shows?|series)$/i.test(name) ? 'episode'
    : /^(电影|movies?)$/i.test(name) ? 'movie' : 'auto';
}
const chinese = value => {
  if (!value) return;
  if (/^\d+$/.test(value)) return Number(value);
  const digits = value.replace(/[零〇一二两三四五六七八九]/g, ch => String('零一二三四五六七八九'.indexOf(ch==='两'?'二':ch==='〇'?'零':ch)));
  const [hundreds,rest] = digits.includes('百') ? digits.split('百') : [0,digits];
  const [tens,ones] = rest.includes('十') ? rest.split('十') : [0,rest];
  return Number(hundreds===''?1:hundreds)*100 + Number(tens===''?1:tens)*10 + Number(ones);
};
const number = '[零〇一二两三四五六七八九十百0-9]+';
const issueRE = new RegExp('第\\s*('+number+')\\s*期');
const seasonRE = new RegExp('第\\s*('+number+')\\s*季|(?:^|[^a-z0-9])S(?:eason)?[ ._-]*(\\d{1,2})(?!\\d)','i');
const dateRE = /(?<!\d)((?:19|20)\d{2})(?:[年._ -](\d{1,2})[月._ -](\d{1,2})日?|(\d{2})(\d{2}))(?!\d)/;
const codeRE = /(?:^|[^a-z0-9])S(\d{1,2})[ ._-]*E(\d{1,4})(?!\d)/i;
const extras = /还有加更|還有加更|加更(?:版)?|会员版|超前营业|纯享(?:版)?|先导(?:片|篇)?|番外(?:篇)?|花絮|预告(?:片)?|幕后|彩蛋|特辑|Plus版/i;
export const seasonOf = value => chinese(value?.match(seasonRE)?.slice(1).find(Boolean));
export const isVarietyName = value => issueRE.test(value) || /(?:19|20)\d{6}期|加更版?|纯享版/.test(value);

export function broadcast(value, season) {
  const text = value.normalize('NFKC').split(/[:：]/)[0];
  const match = text.match(dateRE), issueMatch = text.replace(dateRE,' ').match(issueRE);
  let date;
  if (match) {
    const candidate = [match[1],match[2]??match[4],match[3]??match[5]].map(x=>x.padStart(2,'0')).join('-'), time = Date.parse(candidate);
    if (Number.isFinite(time) && new Date(time).toISOString().startsWith(candidate)) date = candidate;
  }
  const issue = chinese(issueMatch?.[1]);
  const segment=Number(text.match(/(?:^|[ ._-])Part[ ._-]*(\d+)/i)?.[1])||undefined;
  const part = text.match(/(?:期|篇|集|[ ._(【\[-])\s*[(【\[]?([上中下])(?:篇|半|集|纯享|加更|[)】\]. _-]|$)/)?.[1]
    ?? (segment?'Part'+segment:undefined);
  const raw = text.match(extras)?.[0];
  const edition = raw?.replace('還','还').replace(/^加更版$/,'加更').replace(/^纯享版$/,'纯享') ?? '正片';
  const category = edition==='正片' ? '正片' : /加更|会员版|超前营业|plus/i.test(edition) ? '加更' : edition==='纯享' ? '纯享' : '其他';
  const declared = seasonOf(text.replace(codeRE,' '));
  return {issue, date, part, edition, category, season: declared ?? season};
}
export function varietyIdentity(item, forcedTitle, defaultSeason) {
  const path = (item.path || item.filename || '').replaceAll('\\','/');
  const dirs = path.split('/').filter(Boolean).slice(0,-1);
  const stem = (item.filename ?? path.split('/').at(-1)).normalize('NFKC').replace(/\.[^.]+$/, '');
  if (!forcedTitle && (item.mediaType==='movie' || item.mediaType==='episode'
    || item.mediaType!=='variety' && !dirs.some(d=>rootType(d)==='variety') && !isVarietyName(stem))) return;
  const code = stem.match(codeRE);
  const folderSeason = [...dirs].reverse().map(seasonOf).find(n=>n!==undefined);
  const v = broadcast(stem, folderSeason ?? defaultSeason ?? (code && +code[1] || undefined));
  if (v.date && !v.issue && !folderSeason && !seasonOf(stem.replace(codeRE,''))) v.season=undefined;
  if (v.part && /Part[ ._-]*\d/i.test(stem)) v.shared=true;
  const season = code ? +code[1] : v.season ?? 1;
  const episode = code ? +code[2] : undefined;
  if (!v.issue && !episode) v.issue=Number(stem.match(/(?:^|[ ._-])(?:EP?|Episode)[ ._-]*(\d{1,4})(?!\d)/i)?.[1])||undefined;
  if (!v.issue && !v.date && !episode && v.category==='正片') {
    v.issue = Number(stem.match(/^(?:EP?|第)?(\d{1,4})(?:集)?$/i)?.[1]) || undefined;
    if (!v.issue && !forcedTitle && item.mediaType!=='variety' && !dirs.some(d=>rootType(d)==='variety')) return;
  }
  const clean = s => s.replace(/\s*[-._ ]*(?:Season\s*\d+|S\d{1,2}|第[零〇一二两三四五六七八九十百\d]+季)\s*$/i,'')
    .replace(/\s*[(（]\d{4}[)）]$/,'').replace(/^[\s._-]+|[\s._-]+$/g,'').trim();
  const marker = [codeRE,seasonRE,dateRE,issueRE,extras].map(r=>stem.search(r)).filter(i=>i>=0);
  const prefix = marker.length ? clean(stem.slice(0,Math.min(...marker))) : '';
  const folder = [...dirs].reverse().map(clean).find(d=>d && rootType(d)==='auto' && !/^(?:extras?|specials?|正片|花絮|加更版?|纯享版?|预告|\d+p?|4k|season\s*\d+)$/i.test(d));
  const title = forcedTitle || folder || prefix || stem;
  return {title,kind:'episode',seriesTitle:title,season,episode,variety:v,searchTitles:[...new Set([title,prefix].filter(Boolean))],
    identification:{version:2,confidence:episode||v.issue||v.date?.length ? .98 : .65,reason:'综艺期数与播出日期'}};
}

export const displaySeason = item => item.variety?.season ?? (item.variety?.date ? Number(item.variety.date.slice(0,4)) : item.season ?? 1);
export const categoryOf = item => item.variety?.category ?? '正片';
export const categories = ['正片','加更','纯享','其他'];
export function broadcastLabel(item) {
  const v=item.variety;
  if(!v)return '';
  const label=v.issue ? '第'+v.issue+'期' : v.date || (item.episode ? '第'+item.episode+'集' : '');
  return [label+(v.part?'（'+v.part+'）':''),v.edition==='正片'?'':v.edition].filter(Boolean).join(' · ') || item.filename;
}
export function episodeKey(item) {
  const v=item.variety;
  if(!v) return (item.season??1)+':'+(item.episode??item.id);
  const key=item.episode ? item.season+':'+item.episode : v.issue||v.date ? [displaySeason(item),v.issue,v.date].join(':') : item.id;
  return [key,v.part,v.edition].join(':');
}
export function varietyOrder(a,b) {
  const x=a.variety,y=b.variety;
  const parts=['上','中','下'];
  return categories.indexOf(categoryOf(a))-categories.indexOf(categoryOf(b)) || displaySeason(a)-displaySeason(b)
    || (x?.issue && y?.issue ? x.issue-y.issue : 0)
    || (x?.date && y?.date ? x.date.localeCompare(y.date) : 0)
    || parts.indexOf(x?.part)-parts.indexOf(y?.part)
    || (x?.part && y?.part ? x.part.localeCompare(y.part,'zh-CN',{numeric:true}) : 0)
    || (a.episode??Infinity)-(b.episode??Infinity)
    || Number(b.mediaType==='variety')-Number(a.mediaType==='variety') || a.filename.localeCompare(b.filename,'zh-CN',{numeric:true});
}

// A date can have several broadcasts. Never assign a catalogue episode by file order.
export function matchBroadcast(item, rows) {
  const v=item.variety;
  if (item.episode) {
    const row=rows.find(r=>r.season_number===item.season && r.episode_number===item.episode);
    if(row && v){
      const x=row.broadcast ?? broadcast(row.name||'');
      if (v.issue && x.issue && v.issue!==x.issue || v.part && x.part && v.part!==x.part ||
          v.date && row.air_date && v.date!==row.air_date || v.category!=='正片' && v.edition!==x.edition)return;
    }
    return row;
  }
  if(!v || (!v.issue && !v.date)) return;
  const candidates=rows.filter(row=>{
    const x=row.broadcast ?? broadcast(row.name||'');
    if (v.season && row.season_number!==0 && row.season_number!==v.season) return false;
    if (x.season && v.season && x.season!==v.season || x.issue && v.issue && x.issue!==v.issue) return false;
    if (row.air_date && v.date && row.air_date!==v.date) return false;
    if (x.part && x.part!==v.part || x.edition!==v.edition) return false;
    if (row.season_number===0 && v.category==='正片')return false;
    if (!row.season_number && !x.season && !v.date) return false;
    return Boolean(v.date && row.air_date===v.date || v.issue && v.issue===x.issue);
  });
  return candidates.length===1 ? candidates[0] : undefined;
}
