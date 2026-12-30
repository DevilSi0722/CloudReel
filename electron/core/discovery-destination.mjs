import {rootType} from './variety.mjs';

// Search just the parent listing, including pages containing only non-folders.
async function findFolder(list, parent, names) {
  const paths = names.map(name => (parent === '/' ? '' : parent) + '/' + name);
  let fallback = null;
  for (let start = 0; start < 20000;) {
    const {files,hasMore,nextStart} = await list(parent,start);
    for (const file of files) {
      if (Number(file.isdir) !== 1 || !file.fs_id || !paths.includes(file.path)) continue;
      const target = {path:file.path,fsId:String(file.fs_id)};
      if (file.path === paths[0]) return target;
      fallback = target;
    }
    if (!hasMore || !(nextStart > start)) break;
    start = nextStart;
  }
  return fallback;
}

export async function discoveryDestination(roots, work, category, list) {
  const kind = work?.variety ? 'variety' : category === 'shows' ? 'episode' : category === 'movies' ? 'movie' : work?.kind;
  if (!kind) return null;
  const active = roots.filter(r => r.source === 'baidu' && r.enabled !== false && r.path && r.path !== '/');
  const root = active.find(r => r.mediaType === kind) ?? active.find(r =>
    (!r.mediaType || r.mediaType === 'auto') && rootType(r.path) === kind);
  if (!root) return null;
  const path = root.path.replace(/\/+$/, '');
  // Older path-only mounts predate folder IDs. Resolve the exact directory,
  // never a similarly named sibling or the first unrelated mount.
  const slash = path.lastIndexOf('/');
  const target = root.fsId ? {path,fsId:String(root.fsId)}
    : await findFolder(list, path.slice(0,slash) || '/', [path.slice(slash+1)]);
  if (!target) return null;
  if (kind === 'movie' || !work?.title) return {target,createFolder:false};
  const names = [work.title];
  if (kind === 'episode' && work.season != null) {
    names.push(work.title + ' - Season ' + String(work.season).padStart(2,'0'));
  }
  const existing = await findFolder(list,path,names);
  return {target:existing ?? target,createFolder:!existing};
}
