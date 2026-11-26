import {loadAIFrame,compareAIErrors} from './ai-editor.mjs';

const abortError=()=>new DOMException('已取消页面检查','AbortError');
function checkAbort(signal) {if(signal?.aborted)throw abortError();}
function cancellable(promise,signal) {
  checkAbort(signal);
  if(!signal)return promise;
  return new Promise((resolve,reject)=>{
    const aborted=()=>{cleanup();reject(abortError());};
    const cleanup=()=>signal.removeEventListener('abort',aborted);
    signal.addEventListener('abort',aborted,{once:true});
    promise.then(value=>{cleanup();resolve(value);},error=>{cleanup();reject(error);});
    if(signal.aborted)aborted();
  });
}
function settle(signal) {
  return new Promise((resolve,reject)=>{
    checkAbort(signal);
    const cleanup=()=>{clearTimeout(timer);signal?.removeEventListener('abort',aborted);};
    const aborted=()=>{cleanup();reject(abortError());};
    const timer=setTimeout(()=>{cleanup();resolve();},1000);
    signal?.addEventListener('abort',aborted,{once:true});
    if(signal?.aborted)aborted();
  });
}
function idCounts(doc) {
  const counts=new Map();
  for(const element of doc.querySelectorAll('[id]'))if(element.id)counts.set(element.id,(counts.get(element.id)||0)+1);
  return counts;
}
function pageURL(proposal,kind,path) {
  const url=new URL(proposal[kind==='preview'?'previewUrl':'baselineUrl']||`/ai-${kind}/${encodeURIComponent(proposal.id)}/`,location.href);
  const prefix=`/ai-${kind}/${encodeURIComponent(proposal.id)}/`;
  url.pathname=prefix+path.split('/').map(encodeURIComponent).join('/');
  url.search='';url.hash='';return url.href;
}

export async function verifyPrototypePages(proposal,{currentEntry,width=1280,height=900,signal}={}) {
  checkAbort(signal);
  const failures=[];
  const normalize=path=>String(path||'').replace(/^\.\//,'').replace(/^\//,'');
  const seen=new Set();
  for(const change of proposal.changes||[]) {
    checkAbort(signal);
    const path=normalize(change.path);
    if(!/\.html?$/i.test(path)||path===normalize(currentEntry)||change.before===change.after||seen.has(path))continue;
    seen.add(path);
    const container=document.createElement('div');
    container.inert=true;container.setAttribute('aria-hidden','true');
    container.style.cssText='position:fixed;left:-100000px;top:0;pointer-events:none;';
    const frames=[document.createElement('iframe'),document.createElement('iframe')];
    for(const frame of frames) {
      frame.setAttribute('sandbox','allow-scripts allow-same-origin');
      frame.width=String(width);frame.height=String(height);
    }
    document.body.append(container);
    try {
      await cancellable(Promise.all(frames.map((frame,index)=>loadAIFrame(frame,pageURL(proposal,index?'baseline':'preview',path),container))),signal);
      checkAbort(signal);
      await settle(signal);
      checkAbort(signal);
      const [preview,baseline]=frames.map(frame=>frame.contentDocument);
      if(!preview?.documentElement||!baseline?.documentElement)throw new Error('无法读取页面检查结果');
      const previewErrors=frames[0].contentWindow.__veAIErrors,baselineErrors=frames[1].contentWindow.__veAIErrors;
      if(!Array.isArray(previewErrors)||!Array.isArray(baselineErrors))throw new Error('页面错误监测未就绪，无法完成检查');
      const errors=compareAIErrors(previewErrors,baselineErrors);
      for(const error of errors.introduced)failures.push(`${path}：${typeof error==='string'?error:error.message}`);
      const before=idCounts(baseline);
      for(const [id,count] of idCounts(preview))if(count>1&&count>(before.get(id)||0))failures.push(`${path}：重复的组件标识 ${id}`);
    } catch(error) {
      if(signal?.aborted||error.name==='AbortError')throw abortError();
      failures.push(`${path}：${error.message}`);
    } finally {
      // Complete any pending load listeners before removing an aborted frame.
      for(const frame of frames){frame.dispatchEvent(new Event('load'));frame.remove();}
      container.remove();
    }
  }
  checkAbort(signal);
  return failures;
}
