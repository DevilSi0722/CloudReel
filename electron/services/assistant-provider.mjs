const defaults = {
  enabled:false, baseUrl:'https://api.openai.com/v1', model:'',
  quality:'2160p', chinese:true, hevc:true, confirm:false
};

function validate(input, requireModel=true) {
  let url;
  try { url=new URL(input.baseUrl); } catch { throw new Error('请填写完整的模型接口地址。'); }
  const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      !(url.protocol==='https:' || local && url.protocol==='http:')) {
    throw new Error('请使用 HTTPS 或本机 HTTP 地址，密钥请单独填写。');
  }
  const baseUrl=url.href.replace(/\/+$/,'').replace(/\/chat\/completions$/,'');
  const model=typeof input.model==='string'?input.model.trim():'';
  if ((requireModel && !model) || model.length>200) throw new Error('请填写模型名称。');
  return {baseUrl,model,enabled:input.enabled===true,confirm:input.confirm===true,
    quality:['2160p','1080p','auto'].includes(input.quality)?input.quality:defaults.quality,
    chinese:input.chinese!==false,hevc:input.hevc!==false};
}

const properties={
  action:{type:'string',enum:['add','search','clarify']},
  title:{type:'string'}, alias:{type:'string'}, kind:{type:'string',enum:['movie','episode','unknown']},
  year:{type:'integer'}, season:{type:'integer'}, episode:{type:'integer'},
  quality:{type:'string',enum:['2160p','1080p','720p','auto']},
  chinese:{type:'boolean'}, complete:{type:'boolean'}
};
const schema={type:'object',properties,required:Object.keys(properties),additionalProperties:false};
const tool={type:'function',function:{name:'find_media',description:'解析一部电影或一季电视剧的观看需求',parameters:schema}};
const prompt=[
  '你是云映的影视检索助手。仅输出一个满足以下格式的 JSON 对象或调用 find_media。不要编造搜索结果。',
  '明确想看、添加、保存一部作品用 add。仅查询、找资源或不确定是否要保存用 search。拒绝删除、覆盖、批量、多季、推荐等其他操作，用 clarify。',
  'title 为用户提及的片名原文，保留续集编号，不含季集和年份。alias 为对应的完整中文片名或原名，不确定留空。',
  'kind 为 movie 或 episode，不确定 unknown。year、season、episode 仅在用户明确指定时填写，否则为 0。',
  'quality 仅硬性要求时填 2160p（4K）、1080p 或 720p，其他为 auto。chinese 表示要求中文字幕，complete 表示必须整季齐全。',
  '根据上一条需求处理追问。没有指定作品或其他要求用 clarify，空字段用空字符串、0、false、unknown、auto。',
  JSON.stringify(schema)
].join('\n');

function parseIntent(value) {
  const invalid=()=>{throw new Error('模型返回的观影需求不完整，请换个说法或更换模型。');};
  let result;
  try { result=JSON.parse(value.trim().replace(/^```(?:json)?\s*|\s*```$/gi,'')); } catch { invalid(); }
  if(!result || typeof result!=='object' || Array.isArray(result))invalid();
  for(const [key,rule] of Object.entries(properties)) {
    const v=result[key];
    if ((rule.type==='integer'?!Number.isInteger(v):typeof v!==rule.type) ||
        rule.enum && !rule.enum.includes(v) || typeof v==='string' && (v.length>80 || /[\/\\\x00-\x1f]/.test(v)))invalid();
  }
  if(Object.keys(result).some(key=>!Object.hasOwn(properties,key)) ||
      result.year && (result.year<1880 || result.year>2199) ||
      result.season<0 || result.season>99 || result.episode<0 || result.episode>999 ||
      result.kind==='movie' && (result.season || result.episode) ||
      result.action!=='clarify' && !result.title.trim())invalid();
  return {...result,title:result.title.trim(),alias:result.alias.trim()};
}

export class AssistantProvider {
  constructor(store,fetcher=fetch) {this.store=store;this.fetcher=fetcher;}
  settings() {
    return {...defaults,...this.store.data.assistantSettings,hasKey:Boolean(this.store.data.secrets.assistantKey)};
  }
  config(input,requireModel=true) {
    const settings=validate(input,requireModel);
    // A saved key belongs to exactly one endpoint, including its path.
    const same=this.settings().baseUrl===settings.baseUrl;
    const key=input.clearKey?'':input.key?.trim() || (same && this.store.secret('assistantKey')) || '';
    if(key.length>4096 || /[\r\n]/.test(key))throw new Error('请检查 API Key。');
    return {...settings,key};
  }
  save(input) {
    const {key,...settings}=this.config(input,input.enabled);
    const previous=this.store.data.assistantSettings;
    this.store.data.assistantSettings=settings;
    try {this.store.setSecret('assistantKey',key||null);}
    catch(error){this.store.data.assistantSettings=previous;throw error;}
  }
  async request(config,route,body,signal) {
    const timeout=AbortSignal.timeout(45000);
    let response;
    try {
      response=await this.fetcher(config.baseUrl+'/'+route,{
        method:body?'POST':'GET',redirect:'error',signal:signal?AbortSignal.any([timeout,signal]):timeout,
        headers:{'Content-Type':'application/json',...(config.key?{Authorization:'Bearer '+config.key}:{})},
        body:body?JSON.stringify(body):undefined
      });
      if(response.ok)return await response.json();
    } catch {
      signal?.throwIfAborted();
      throw new Error(timeout.aborted?'模型响应超时，请重试。':'模型服务连接失败，请检查接口地址和网络。');
    }
    const status=response.status;
    const message=([401,403].includes(status)?'请检查 API Key 和访问权限。':status===429?'请求过于频繁或额度不足。':'请检查接口地址与模型名称。');
    throw Object.assign(new Error('模型服务返回 HTTP '+status+'，'+message),{status});
  }
  async models(input) {
    const result=await this.request(this.config(input,false),'models');
    const list=(Array.isArray(result?.data)?result.data:[]).map(v=>v?.id).filter(id=>typeof id==='string'&&id.length<=200);
    if(!list.length)throw new Error('未获取到模型，请手动填写模型名称。');
    return [...new Set(list)].sort().slice(0,1000);
  }
  async interpret(text,previous,signal,input=this.settings()) {
    const config=this.config(input);
    const messages=[{role:'system',content:prompt}];
    if(previous)messages.push({role:'assistant',content:JSON.stringify(previous)});
    messages.push({role:'user',content:text});
    const chat=async extra=>(await this.request(config,'chat/completions',{model:config.model,messages,stream:false,...extra},signal))?.choices?.[0]?.message;
    let message;
    try {
      message=await chat({tools:[tool],tool_choice:{type:'function',function:{name:'find_media'}}});
    } catch(error) {
      if(![400,422,501].includes(error.status))throw error;
      message=await chat({});
    }
    const calls=message?.tool_calls;
    if(calls?.length && (calls.length!==1 || calls[0]?.function?.name!=='find_media'))throw new Error('模型返回了不支持的操作。');
    const value=calls?.length?calls[0].function.arguments:message?.content;
    return {intent:parseIntent(value),mode:calls?.length?'工具调用':'JSON 解析'};
  }
  async test(input) {
    const {intent,mode}=await this.interpret('我想看电影《星际穿越》，要 4K',null,null,input);
    if(intent.title!=='星际穿越'||intent.quality!=='2160p'||intent.action!=='add')throw new Error('模型已连接，但未能正确理解测试片名或画质。');
    return '连接成功 · '+mode;
  }
}
