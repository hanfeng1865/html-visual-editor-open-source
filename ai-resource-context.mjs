import {randomUUID,createHash} from 'node:crypto';

export const AI_RESOURCE_INSTRUCTION='\nresources 是 files 中已省略完整数据的本地内嵌资源索引，包含文件路径、token、媒体类型和原始大小。token 仅在本次请求中代替对应资源，真实资源仍在本地用于预览和保存。资源名称、引用和周边逻辑仍保留在 files 中。修改时必须原样保留每个 token，不能删除、复制、改写或移动到其他文件；不要猜测或重新生成被省略的数据。服务端会在预览和保存前恢复原始资源。';

// Only omit identifiable embedded binary resources, never arbitrary long source
// strings or business data. Keep the surrounding code and resource keys editable.
export function createAIResourceContext(sourceFiles){
 const prefix=`__VE_LOCAL_ASSET_${randomUUID().replaceAll('-','')}_`;
 const files={},resources=[],originals=new Map(),byPath=new Map();
 for(const [path,source] of Object.entries(sourceFiles)){
  const pattern=/data:([a-z0-9.+-]+(?:\/|\\\/)[a-z0-9.+-]+)(?:;[a-z0-9=.+-]+)*;base64,/gi;
  const chunks=[];let cursor=0;
  for(let match;(match=pattern.exec(source));){
   const mediaType=match[1].replaceAll('\\/','/');
   if(!/^(?:(?:image|audio|video|font)\/[^/]+|application\/(?:octet-stream|pdf|font-[a-z0-9-]+|vnd\.ms-fontobject))$/i.test(mediaType))continue;
   let end=pattern.lastIndex;
   // Scan rather than repeating a regexp group over multi-megabyte payloads.
   // Escaped slashes occur in resources serialized as JSON inside JavaScript.
   while(end<source.length){
    const code=source.charCodeAt(end);
    if((code>=65&&code<=90)||(code>=97&&code<=122)||(code>=48&&code<=57)||'+/=_-'.includes(source[end]))end++;
    else if(source[end]==='\\'&&source[end+1]==='/')end+=2;
    else break;
   }
   pattern.lastIndex=end;
   if(end-match.index<4096)continue;
   const token=`${prefix}${resources.length}__`,original=source.slice(match.index,end);
   chunks.push(source.slice(cursor,match.index),token);cursor=end;
   const resource={path,token,mediaType,bytes:Buffer.byteLength(original)};
   resources.push(resource);
   originals.set(token,{...resource,original});
   if(!byPath.has(path))byPath.set(path,[]);
   byPath.get(path).push(token);
  }
  files[path]=chunks.length?chunks.join('')+source.slice(cursor):source;
 }
 function restore(path,source){
  const counts=new Map();
  const restored=source.replace(new RegExp(`${prefix}\\d+__`,'g'),token=>{
   const resource=originals.get(token);
   if(!resource||resource.path!==path)throw invalidResource(path);
   counts.set(token,(counts.get(token)||0)+1);
   return resource.original;
  });
  if(restored.includes(prefix)||(byPath.get(path)||[]).some(token=>counts.get(token)!==1))throw invalidResource(path);
  return restored;
 }
 function display(source){
  return source.replace(new RegExp(`${prefix}\\d+__`,'g'),token=>{
   const resource=originals.get(token),digest=createHash('sha256').update(resource.original).digest('hex').slice(0,12);
   return `[本地资源已省略：${resource.mediaType}；${resource.bytes} 字节；${digest}]`;
  });
 }
 return {files,resources,restore,display};
}

// The browser needs a readable diff, while full source stays in the server-side
// proposal for validation and saving. Stable summaries avoid false asset diffs.
export function summarizeAIChanges(changes){
 return changes.map(change=>{
  const context=createAIResourceContext({before:change.before,after:change.after});
  return context.resources.length?{...change,before:context.display(context.files.before),after:context.display(context.files.after),resourcesOmitted:true}:change;
 });
}

function invalidResource(path){
 return Object.assign(new Error(`${path} 的本地资源占位内容被删除、复制或改写，本次 AI 修改未保存，请保留原有资源后重试。`),{statusCode:502});
}
