import {isVarietyName, varietyIdentity, matchBroadcast} from './variety.mjs';
import path from 'node:path';
import {isVideo} from './media.mjs';
import {baseSeriesTitle,normalizeTitle} from './identification.mjs';
import {discoveryEpisode,namedSeason} from './discovery-episodes.mjs';
export {namedSeason} from './discovery-episodes.mjs';

const saneNumber=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
export const safeName=value=>{let name=String(value||'').normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g,' ').replace(/\s+/g,' ').replace(/[. ]+$/g,'').trim();while(Buffer.byteLength(name)>150)name=Array.from(name).slice(0,-1).join('');if(/^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(name))name+='_';return name.trim();};

export function discoveryWork(snapshot) {
  const heading=String(snapshot.heading||'').replace(/^#\s*/,''),local=String(snapshot.workTitle||heading).trim();
  const text=String(snapshot.facts||snapshot.text||'').slice(0,6000);
  const season=namedSeason(heading),episodes=Number(text.match(/集数\s*[:：]\s*(\d+)/)?.[1])||undefined;
  const year=Number(text.match(/(?:首播|上映日期|上映时间)\s*[:：]\s*((?:19|20)\d{2})/)?.[1])||undefined;
  const variety=/(?:类型|分類|分类)\s*[:：][^：:]{0,90}(?:综艺|綜藝|真人秀|脱口秀)|期数\s*[:：]\s*\d+/.test(text);
  const seriesPremiere=episodes!==1 && /首播\s*[:：]/.test(text) && !/上映(?:日期|时间)\s*[:：]/.test(text);
  const kind=variety||season!==undefined||episodes>1||seriesPremiere?'episode':'movie';
  const title=kind==='episode'?baseSeriesTitle(local):local;
  const original=heading.startsWith(local)?heading.slice(local.length).trim():'';
  return {...(variety?{variety:true}:{}),title:safeName(title),originalTitle:kind==='episode'?baseSeriesTitle(original):original,kind,year,season:kind==='episode'?season:undefined,episodeCount:episodes};
}

const excluded=file=>/(?:^|[\/ ._\[（(-])(?:sample|trailer|teaser|extras?|featurettes?|花絮|预告(?:片)?|特典|采访|制作特辑)(?=$|[\/ ._\]）)-])/i.test(file.path);
const collection=file=>/合集|全[一二三四五六七八九十\d]+季|[1-9一二三四五六七八九]+\s*[-~至]\s*[1-9一二三四五六七八九]+\s*季|电影集合|collection|complete.series/i.test(file.path);
export function quality(filename) {
  filename=String(filename).normalize('NFKC').replace(/_/g,' ');
  const tokens=[];
  for(const [pattern,value] of [[/\b2160p\b|\b4K\b/i,'2160p'],[/\b1080[pi]\b/i,'1080p'],[/\b720p\b/i,'720p'],[/\bBluRay\b|蓝光/i,'BluRay'],[/\bWEB[ ._-]?DL\b/i,'WEB-DL'],[/\bREMUX\b/i,'REMUX'],[/\b(?:DV|DOVI)\b|Dolby.Vision/i,'DV'],[/\bHDR10\+(?!\w)/i,'HDR10+'],[/\bHDR(?:10)?(?![\w+])/i,'HDR'],[/\bx265\b|\bHEVC\b/i,'HEVC'],[/\bx264\b|\bAVC\b/i,'AVC']])if(pattern.test(filename))tokens.push(value);
  const part=filename.match(/(?:^|[ ._-])(?:CD|Part|Disc)[ ._-]*(\d{1,2})(?=[ ._-]|$)/i);if(part)tokens.unshift('CD'+part[1]);
  return tokens.length?' - '+tokens.join(' '):'';
}
const subtitle=/\.(?:srt|ass|ssa|vtt|sub|idx)$/i;

// A plan never invents episode numbers from list order. Only the transferred
// copy is renamed; paths here identify files in the public share, not the user library.
export function varietyStem(title,item) {
  const {variety:v,season,episode}=item;
  if(!Number.isInteger(episode) || episode<1 || !Number.isInteger(season) || season<0 || season>99 || episode>9999)return;
  const code='S'+String(season).padStart(2,'0')+'E'+String(episode).padStart(2,'0');
  const label=(v.issue?'第'+v.issue+'期':'')+(v.part||'')+(v.edition==='正片'?'':v.edition);
  return [title,code,season===0&&v.season?'第'+v.season+'季':'',v.shared&&v.part&&!v.part.startsWith('Part')?'Part'+({上:1,中:2,下:3})[v.part]:'',label,v.date].filter(Boolean).join('.');
}

export function namingPlan(files,work,{season,rows=[],matchesAlias}={}) {
  if(season!==undefined&&!saneNumber(season,0,99))throw new Error('季数需要在 0 至 99 之间。');
  const title=safeName(work?.title),plans=[];
  const supported=title&&['movie','episode'].includes(work?.kind);
  const videos=files.filter(file=>!file.isdir&&isVideo(file.server_filename)),features=videos.filter(file=>!excluded(file));
  for(const file of videos) {
    let identity=null,reason='',deferred;
    if(!supported)reason='缺少作品信息';
    else if(work.variety || isVarietyName(file.server_filename)) {
      const item=varietyIdentity(file,title,season??work.season);
      const match=matchBroadcast(item,rows);
      if (work.season && item.variety.season && item.variety.season!==work.season) reason='季数与所选作品不符，保留原名';
      else if(!match && item.episode && rows.length) reason='节目编号和播出资料不一致，保留原名';
      else if(!match && !item.episode) {
        reason='尚未确认综艺分集，保留原名';
        if(work.variety && (item.variety.issue || item.variety.date))deferred={title,kind:'episode',season:item.season,variety:item.variety};
      }
      else {
        if(match) {
          item.season=match.season_number; item.episode=match.episode_number;
          item.variety.shared=Boolean(item.variety.part&&!match.broadcast?.part);
        }
        identity={season:item.season,episode:item.episode,variety:item.variety,kind:'episode'};
        if(!varietyStem(title,identity))reason='无法确认综艺编号，保留原名';
      }
    }
    else if(excluded(file)||collection(file))reason='合集或附加内容保留原名';
    else if(work.kind==='episode'){const result=discoveryEpisode(file,work,season);identity=result.identity;reason=result.reason||'';}
    else if(/S\d{1,2}[ ._-]*E\d{1,3}|第[零一二三四五六七八九十\d]+集/i.test(file.server_filename))reason='疑似剧集，保留原名';
    else if(features.length>1&&!matchesAlias?.(file.server_filename)&&![work.title,work.originalTitle].filter(Boolean).some(value=>normalizeTitle(file.server_filename).includes(normalizeTitle(value))))reason='包含多个影片，保留原名';
    else identity={};
    const extension=path.posix.extname(file.server_filename);
    const stem=identity?.variety?varietyStem(title,identity):work?.kind==='episode'&&identity?`${title} - S${String(identity.season).padStart(2,'0')}E${String(identity.episode).padStart(2,'0')}`:title+(saneNumber(work?.year,1800,2199)?` (${work.year})`:'');
    const name=reason?file.server_filename:stem+quality(file.server_filename)+extension;
    plans.push({sourceId:String(file.fs_id),sourcePath:file.path,original:file.server_filename,name,reason,...(deferred?{deferred}:{}),identity:reason?null:{title:work.title,year:work.year,kind:work.kind,...identity},size:file.size});
  }
  // Allocate collisions in the preview too, so versions and their subtitles
  // have the same proposed names before and after saving.
  const reserved=new Map();
  for(const file of files){const directory=path.posix.dirname(file.path);if(!reserved.has(directory))reserved.set(directory,[]);reserved.get(directory).push(file.server_filename);}
  for(const plan of plans.filter(value=>!value.reason)){const names=reserved.get(path.posix.dirname(plan.sourcePath));plan.name=availableName(plan.name,names,plan.original);names.push(plan.name);}
  const videoPlans=[...plans];
  for(const file of files.filter(file=>!file.isdir&&subtitle.test(file.server_filename))) {
    const matches=videoPlans.filter(plan=>!plan.reason&&path.posix.dirname(plan.sourcePath)===path.posix.dirname(file.path)&&file.server_filename.toLowerCase().startsWith(plan.original.slice(0,-path.posix.extname(plan.original).length).toLowerCase()+'.'));
    if(matches.length!==1)continue;
    const video=matches[0],stem=video.original.slice(0,-path.posix.extname(video.original).length);
    const name=video.name.slice(0,-path.posix.extname(video.name).length)+file.server_filename.slice(stem.length);
    plans.push({sourceId:String(file.fs_id),sourcePath:file.path,original:file.server_filename,name,reason:Buffer.byteLength(name)>250?'字幕名称过长，保留原名':'',identity:null,size:file.size,videoSourceId:video.sourceId,subtitleSuffix:file.server_filename.slice(stem.length)});
  }
  return plans;
}

export function availableName(name,reserved,current) {
  const taken=new Set(reserved.filter(value=>value!==current).map(value=>value.toLocaleLowerCase()));
  if(!taken.has(name.toLocaleLowerCase()))return name;
  const extension=path.posix.extname(name),stem=name.slice(0,-extension.length);
  for(let version=2;version<10000;version++){const candidate=`${stem} - 版本 ${version}${extension}`;if(!taken.has(candidate.toLocaleLowerCase()))return candidate;}
  throw new Error('同名版本过多，请更换保存目录。');
}
