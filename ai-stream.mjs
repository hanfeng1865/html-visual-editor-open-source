// Decode SSE frames across arbitrary network and UTF-8 chunk boundaries.
// Bound each buffered event, not the lifetime stream: progress snapshots,
// provider metadata and reasoning can dwarf the actual generated content.
export async function readAIEvents(response,onEvent,{maxBytes=12*1024*1024}={}) {
  const reader=response.body.getReader(),decoder=new TextDecoder(),encoder=new TextEncoder();let buffer='',bufferBytes=0;
  function checkSize(bytes){if(bytes>maxBytes)throw new Error(`模型响应超过 ${maxBytes/1024/1024}MB 限制`);}
  function frame(value) {
    checkSize(encoder.encode(value).byteLength);
    const data=value.split(/\r?\n/).filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
    if(!data || data==='[DONE]')return;
    let event;try{event=JSON.parse(data);}catch{throw new Error('流式响应格式无效，请重试');}
    onEvent(event);
  }
  try {
    while(true){
      const {value,done}=await reader.read();
      const decoded=done?decoder.decode():decoder.decode(value,{stream:true});
      buffer+=decoded;bufferBytes+=encoder.encode(decoded).byteLength;
      let boundary;while((boundary=/\r?\n\r?\n/.exec(buffer))){
        const end=boundary.index+boundary[0].length;
        frame(buffer.slice(0,boundary.index));
        bufferBytes-=encoder.encode(buffer.slice(0,end)).byteLength;buffer=buffer.slice(end);
      }
      // Up to three trailing bytes may be an incomplete frame separator.
      const separatorPrefix=/(?:\r\n\r?|\n\r?|\r)$/.exec(buffer)?.[0].length||0;
      checkSize(bufferBytes-separatorPrefix);
      if(done){if(buffer.trim())frame(buffer);break;}
    }
  } finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
function partialSummary(content) {
  const match=/^\s*(?:```(?:json)?\s*)?\{\s*"summary"\s*:\s*"((?:\\.|[^"\\])*)/.exec(content);
  if(!match)return '';
  try{return JSON.parse('"'+match[1]+'"').slice(0,2000);}catch{return '';}
}
export async function readAIModelResponse(response,onProgress,{maxBytes=12*1024*1024,text=false,onUsage}={}) {
  if(!response.headers.get('content-type')?.includes('text/event-stream')) {
    const chunks=[];let size=0;
    for await(const chunk of response.body){size+=chunk.length;if(size>maxBytes)throw new Error(`模型响应超过 ${maxBytes/1024/1024}MB 限制`);chunks.push(chunk);}
    const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
    let result;try{result=JSON.parse(new TextDecoder().decode(bytes));}catch{throw new Error('模型接口未返回有效 JSON');}
    if(result.usage)onUsage?.(result.usage);
    if(text && typeof result.choices?.[0]?.message?.content==='string')onProgress?.({type:'text',text:result.choices[0].message.content});
    const summary=partialSummary(result.choices?.[0]?.message?.content||'');if(summary)onProgress?.({type:'summary',text:summary});
    return result;
  }
  const encoder=new TextEncoder();let content='',contentBytes=0,finishReason=null,lastSummary='',lastUpdate=0,usage,model;
  await readAIEvents(response,event=>{
    if(event.usage){usage=event.usage;onUsage?.(usage);}
    if(typeof event.model==='string')model=event.model;
    if(event.error)throw new Error('模型流式响应失败：'+(event.error.message||'接口错误'));
    const choice=event.choices?.[0];if(!choice)return;
    if(choice.finish_reason)finishReason=choice.finish_reason;
    if(typeof choice.delta?.content==='string'){
      const delta=choice.delta.content;
      contentBytes+=encoder.encode(delta).byteLength;
      // A surrogate pair split across JSON events encodes as four bytes once joined.
      if(/[\uD800-\uDBFF]$/.test(content) && /^[\uDC00-\uDFFF]/.test(delta))contentBytes-=2;
      if(contentBytes>maxBytes)throw new Error(`模型响应超过 ${maxBytes/1024/1024}MB 限制`);
      content+=delta;if(text)onProgress?.({type:'text',text:content});
    }
    // Only display the requested short plan; raw code and private reasoning fields
    // stay out of the process UI.
    const summary=partialSummary(content);
    if(summary && summary!==lastSummary){lastSummary=summary;onProgress?.({type:'summary',text:summary});}
    if(Date.now()-lastUpdate>=150){lastUpdate=Date.now();onProgress?.({type:'output',characters:content.length});}
  },{maxBytes});
  if(!finishReason)throw new Error('模型流式响应中断，未收到完整结果，请重试');
  return {choices:[{finish_reason:finishReason,message:{content}}],...(usage?{usage}:{}),...(model?{model}:{})};
}
