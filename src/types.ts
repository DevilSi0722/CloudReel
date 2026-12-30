export type Progress = { position: number; duration: number; percent: number; updatedAt: string };
export type Catalog = { source: 'tmdb' | 'douban' | 'tvmaze'; id: string; kind: 'movie' | 'episode'; title: string; originalTitle?: string; year?: number; overview?: string; poster?: string; backdrop?: string; logo?: string; logoLanguage?: string | null; rating?: number; genres?: string[]; runtime?: number; cast?: {name: string; character?: string}[]; director?: string; tagline?: string; imdb?: string };
export type Collection = { variety?:boolean; id: string; kind: 'movie' | 'episode'; title: string; year?: number; catalog?: Catalog; itemIds: string[]; seasons: number[]; totalEpisodes: number; addedAt: string };
export type CatalogResult = Catalog & { query?: string };
export type VideoStatus = {source: 'SDR' | 'HDR10' | 'HLG' | 'Dolby Vision' | null; output: 'SDR' | 'HDR' | null; mapped: boolean; nativeDolbyVision: boolean; dolbyVisionProfile?: number; peakNits?: number; outputTransfer?: string; outputPrimaries?: string; pixelFormat?: string; decoder?: string; renderer?: string};
export type PlayerStatus = {chapters?: {id: number; time: number; title: string}[]; markers?: {introEnd?: number; creditsStart?: number; introEndScope?: string; creditsStartScope?: string};  switching?: {itemId: string; title: string} | null; loadError?: string | null; subtitleStyle?: {delay: number; size: number; font: string}; subtitlesLoading?: boolean; upNext?: {itemId: string; remaining: number; paused: boolean} | null; seek?: {id: string; target: number; pending: boolean; error?: string}; video?: VideoStatus; boosting?: boolean; hint?: {text: string; until: number}; itemId: string; title: string; paused: boolean; position: number; duration: number; speed: number; volume: number; muted: boolean; buffering: boolean; buffered?: {start: number; end: number}[]; ready: boolean; embedded: boolean; fullscreen: boolean; aid: number | string; sid: number | string; tracks: {id: number; type: 'audio' | 'sub'; title?: string; lang?: string; codec?: string; selected?: boolean}[] };
export type MediaItem = {
  variety?: {season?:number;issue?:number;date?:string;part?:string;edition:string;category:string;shared?:boolean};
  id: string; source: 'baidu' | 'local'; fsId?: string; filename: string; path: string; size: number; fileModifiedAt?: number;
  title: string; year?: number; kind: 'movie' | 'episode'; season?: number; episode?: number; addedAt: string;
  progress?: Progress; remoteProgress?: { progress: number; paused_at: string; source?: 'playback' | 'history' }; syncedAt?: string;
  remoteWatching?: {startedAt: string; expiresAt: string}; remoteNext?: {watchedAt: string};
  metadata?: { type: string; ids: { trakt: number; tmdb?: number; imdb?: string }; year?: number; overview?: string; episodeTitle?: string };
  catalog?: Catalog; seriesTitle?: string; inferredTitle?: string; identificationLocked?: boolean;
  episodeMetadata?: { title?: string; overview?: string; still?: string; runtime?: number; airDate?: string };
  externalSubtitles?: string[]; favorite?: boolean; continueHiddenAt?: string; versionPreferred?: boolean; unavailable?: boolean; technical?: {width?: number; height?: number; codec?: string; dynamicRange?: string; audio?: string; channels?: string; fps?: number; duration?: number; bitDepth?: number; dolbyVisionProfile?: number; verified?: boolean; probedAt?: string; fileSize?: number; fileModifiedAt?: number; audioTracks?: MediaTrackInfo[]; subtitles?: MediaTrackInfo[]};
  watchState?: {watched: boolean; updatedAt: string; pending: boolean; jobId?: string; syncedAt?: string; error?: string};
  watchHistory?: {watched: boolean; checkedAt: string; lastWatchedAt?: string};
};
export type LibraryPreferences = {status?: string; sort?: string; source?: string; genre?: string; year?: string};
export type Settings = { baiduMode: 'web' | 'oauth'; baiduClientId: string; traktClientId: string; traktRedirectUri: string; mpvPath: string; rootDir: string; autoSync: boolean; autoScrape: boolean; autoNext: boolean; autoRefresh?: boolean };
export type MediaTrackInfo = {codec: string; lang: string; title: string; channels: string; sampleRate?: number; selected: boolean};
export type PlaybackDefaults = {audioLanguage: string; subtitleLanguage: string; speed: number; subtitleDelay: number; subtitleSize: number; subtitleFont: string; rememberPlayback: boolean; skipIntro?: 'manual' | 'auto' | 'off'};
export type ScanRoot = {mediaType?:'auto'|'episode'|'movie'|'variety';id: string; source: 'local' | 'baidu'; path: string; fsId?: string; enabled: boolean; lastScannedAt?: string; count?: number; error?: string | null};
export type AssistantSettings = {
  enabled:boolean; baseUrl:string; model:string; hasKey:boolean; quality:string;
  chinese:boolean; hevc:boolean; confirm:boolean;
};
export type AssistantTurn = {
  id:string; text:string; steps:string[]; status:'running'|'done'|'choice'|'error';
  message:string; options?:string[]; itemId?:string; canStop?:boolean;
};
export type AppState = {
  assistant?: {settings:AssistantSettings; turns:AssistantTurn[]};
  update?: AppUpdate;
  fileTask?: {running: boolean; cancelling?: boolean; action?: 'rename' | 'delete'; done: number; total: number};
  discoveryTransfers?: TransferTask[];
  shareSubscriptions?: ShareSubscription[];
  mediaProbes?: Record<string,{running: boolean; error?: string | null}>; playbackDefaults?: PlaybackDefaults; scanRoots?: ScanRoot[];
  libraryPreferences?: LibraryPreferences;
  settings: Settings; items: MediaItem[]; collections: Collection[]; pendingCount: number; hasBaiduSecret: boolean; hasTmdbToken: boolean;
  scrape: {running: boolean; background?: boolean; done: number; total: number; matched: number; failed: number; current: string; error: string | null; tmdbConfigured: boolean; connectionError?: string | null};
  accounts: { baidu: Account; trakt: Account };
  logs: { id: string; at: string; level: string; message: string }[];
  player: null | PlayerStatus;
  scan: { running: boolean; background?: boolean; count: number; directory: string; error: string | null };
  runtime: { mpvReady: boolean; version: string; desktop: boolean; fullscreen?: boolean; playerOverlay?: boolean; windowChrome?: boolean };
};
export type AppUpdate = {supported:boolean;phase:'idle'|'unsupported'|'checking'|'current'|'available'|'downloading'|'downloaded'|'installing'|'error';version:string|null;notes:string;percent:number;transferred:number;total:number;error:string|null;checkedAt:string|null};
export type BaiduQuota = {loading: boolean; total: number | null; used: number | null; available: number | null; updatedAt: string | null; error: string | null};
export type Account = { quota?: BaiduQuota; connected: boolean; configured: boolean; mode?: 'web' | 'oauth'; checking?: boolean; loginOpen?: boolean; authorizing?: boolean; authorizationError?: string | null; profile: Record<string, string | number> | null;
  sync?: {pulling: boolean; lastPulledAt?: string; positions?: number; watched?: number; remotePositions?: number; error?: string | null; warning?: string | null; watching?: {itemId: string; title: string; season?: number; episode?: number; expiresAt: string} | null}; };
export type CloudFile = { fs_id: number | string; server_filename: string; path: string; size: number; isdir: number };
export type RenameRule = {mode: 'standard' | 'replace' | 'affix'; search: string; replacement: string; prefix: string; suffix: string};
export type FilePlan = {id: string; action: 'rename' | 'delete'; ready: number; files: {fsId: string; original: string; name: string; reason: string; companion: boolean; isDirectory?: boolean; status: 'ready' | 'blocked' | 'unchanged'}[]};
export type FileReport = {rootId?: string; directory?: string; action: 'rename' | 'delete'; success: number; failed: number; results: {fsId: string; original: string; status: 'success' | 'failed' | 'skipped'; message: string}[]};
export type MatchResult = { type: 'movie' | 'show'; title: string; year?: number; overview?: string; ids: { trakt: number } };
export type BaiduAuth = { mode?: 'web'; userCode: string; verificationUrl: string; qrcodeUrl?: string; expiresAt: number };
export type Bridge = { filePath?(file: File): string; invoke<T = unknown>(method: string, payload?: unknown): Promise<T>; onState(callback: (state: AppState) => void): () => void; onPlayerAction?(callback: (action: string) => void): () => void; onPlayerPointer?(callback: (inside: boolean) => void): () => void; onPlayerActivity?(callback: () => void): () => void };
declare global { interface Window { cloudreel?: Bridge } }
export type DiscoveryMovie = {id:string;url:string;title:string;poster:string|null};
export type DiscoveryProvider = 'baidu' | 'quark' | 'xunlei' | 'alipan' | 'unknown';
export type DiscoveryDetail = {title:string;overview:string;poster:string|null;resources:{id:string;title:string;provider:DiscoveryProvider}[]};
export type DiscoveryWork = {variety?:boolean;title:string;originalTitle?:string;kind:'movie'|'episode';year?:number;season?:number;selection?:{source:'tmdb';id:string;kind:'movie'|'episode'}};
export type NamingPreview = {total:number;renamed:number;skipped:number;files:{original:string;name:string;reason:string;directory?:string}[]};
export type SharePreview = {handle:string;files:CloudFile[];directory:string;page:number;hasMore:boolean;work?:DiscoveryWork};
export type TransferTask = {id:string;title:string;status:string;message:string;target:string;count:number;at:string;canCheck:boolean;subscriptionOnly?:boolean};

export type ShareSubscription = {id:string;title:string;directory:string;target:string;checking:boolean;message:string;checkedAt?:string};
