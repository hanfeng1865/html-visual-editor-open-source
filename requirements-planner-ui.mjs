import {generationRestrictions,generationRestrictionItems,plannerPendingItems,riskBlocksGeneration,cleanPlannerDescription,generationStatus,generationIsActive} from './requirements-planner-policy.mjs';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const csvCell=value=>'"'+String(value??'').replace(/^[=+@\-\t\r]/,"'$&").replaceAll('"','""')+'"';
export function plannerCSV(end){return '\ufeff'+[['模块','功能点','功能说明'],...end.rows.map(r=>[r.module,r.feature,(r.supplement?'【闭环补充】':'')+cleanPlannerDescription(r.description)])].map(row=>row.map(csvCell).join(',')).join('\r\n');}
export function moduleRowSpans(rows){
 const spans=Array(rows.length).fill(0);
 for(let start=0;start<rows.length;){let end=start+1;while(rows[start].module?.trim()&&end<rows.length&&rows[end].module===rows[start].module)end++;spans[start]=end-start;start=end;}
 return spans;
}
export function validatePlannerScope(value,iterationId){
 const actual=(value?.state||value)?.iterationId;
 if(!actual)throw new Error('当前编辑器服务尚未支持按迭代保存需求，请重新启动本地编辑器服务后刷新页面。为避免混用旧清单，已停止读取。');
 if(actual!==iterationId)throw new Error('返回的需求不属于当前迭代，已停止读取，请刷新后重试。');
}
export function createRequirementsPlannerUI({endpoint,onPrototype,onSettings,embedded=false,onLeave,onBusyChange,onNavigate,onViewFlowchart,onViewPrototype,hasGeneration}){
 const dialog=document.createElement(embedded?'section':'dialog');dialog.className='rp-workspace'+(embedded?' rp-embedded':'');dialog.setAttribute('aria-label','需求梳理');if(!embedded)document.body.append(dialog);else {dialog.open=true;dialog.close=()=>onLeave?.();}
 let activeTab='features';
 let flowchartGenerating=false;
 let flowchartTask=null,flowchartJobId='',flowchartPreviousJob='',flowchartPreview=null,previewLoading=null,localViewer=null;
 const flowchartIdentity=flowchart=>flowchart?.id||flowchart?.createdAt;
 async function preview(){
  if(!previewLoading)previewLoading=import('./requirements-flowchart-preview.mjs').then(({createFlowchartPreview})=>flowchartPreview=createFlowchartPreview({onView:viewFlowchart}));
  return previewLoading;
 }
 async function mountPreview(){
  if(!state?.flowchart&&!flowchartGenerating)return;
  const target=state;
  try{
   const pane=await preview();if(target!==state)return;
   if(!flowchartGenerating)pane.show(state.flowchart);
   if(flowchartGenerating&&!pane.count)return;
   const host=dialog.querySelector('.rp-flowchart-host');if(host&&pane.element.parentElement!==host)host.replaceChildren(pane.element);
  }catch(e){error='流程图显示失败：'+e.message;addLog(error,'error');}
 }
 async function viewFlowchart(section){
  const scope=endpoint('/api/requirements-planner'),identity=flowchartGenerating?flowchartJobId:flowchartIdentity(state.flowchart),pending=flowchartTask;
  const options={title:section.title,html:section.html,readOnly,onSave:async({html})=>{
   if(pending)await pending;
   if(readOnly||scope!==endpoint('/api/requirements-planner')||identity!==flowchartIdentity(state.flowchart))throw new Error('当前流程图已变化，请保留草稿并重新打开这张图。');
   const value=await request({action:'edit-flowchart',flowchartId:identity,index:section.index,original:section.html,html});
   if(scope!==endpoint('/api/requirements-planner'))throw new Error('已保存到原迭代，请返回该迭代查看。');
   // Saving a diagram must not discard unrelated, unsaved requirement edits.
   state={...state,version:value.version,flowchart:value.flowchart};
   const {flowchartSections}=await import('./requirements-flowchart-document.mjs');
   const updated=flowchartSections(new DOMParser().parseFromString(value.flowchart.html,'text/html'))[section.index];
   section=updated;notice='这张流程图的修改已保存。';render();
   return {title:updated.title,html:updated.html};
  }};
  try{
   if(onViewFlowchart){await onViewFlowchart(options);return;}
   if(!localViewer){
    const {installDiagramUI}=await import('./diagram-ui.mjs');
    const link=document.createElement('link');link.rel='stylesheet';link.href=new URL('./diagram.css',import.meta.url);document.head.append(link);
    localViewer=installDiagramUI({endpoint,getContext:()=>({}),insert:()=>{},notify:message=>{notice=message;render();}});
   }
   localViewer.view(options);
  }catch(e){error=e.message;render();}
 }
 async function flowchartEvent(event){
  if(event.type==='flowchart-start')flowchartJobId=event.jobId;
  if(event.type!=='flowchart-part')return;
  flowchartJobId=event.jobId||flowchartJobId;
  const pane=await preview();pane.part(event);
  const host=dialog.querySelector('.rp-flowchart-host');if(host&&pane.element.parentElement!==host)host.replaceChildren(pane.element);
  currentStep=`已完成 ${pane.count} 张流程图，可先查看或放大编辑；其余流程继续生成中。`;
  for(const el of dialog.querySelectorAll('.rp-notice-message'))el.textContent=currentStep;
 }
 async function recoverFlowchart(url,jobId){
  let failures=0;
  while(url===endpoint('/api/requirements-planner')){
   const progressURL=new URL(url,location.href);progressURL.searchParams.set('view','flowchart');
   let latest;
   try{const response=await fetch(progressURL);latest=await response.json();if(!response.ok)throw new Error(latest.error||'暂时无法读取生成进度');failures=0;}
   catch(e){if(++failures>=3)throw new Error('暂时无法读取生成进度，请重新打开需求窗口查看；后台任务会继续。');await new Promise(resolve=>setTimeout(resolve,1500));continue;}
   if(url!==endpoint('/api/requirements-planner'))throw new Error('已切换迭代，请返回原迭代查看流程图。');
   const job=latest.flowchartJob;
   if(!jobId&&job?.id===flowchartPreviousJob)throw new Error('本次生成未启动，请重新生成；已有流程图已保留。');
   if(jobId&&job&&job.id!==jobId)throw new Error('生成任务已变化，请重新打开查看。');
   if(job?.status==='running'){
    flowchartJobId=job.id;
    for(const part of job.parts||[])await flowchartEvent({...part,type:'flowchart-part',jobId:job.id});
    await new Promise(resolve=>setTimeout(resolve,1000));continue;
   }
   if(job?.status==='failed'||job?.status==='error')throw new Error(job.error||'流程图生成失败，已有流程图已保留。');
   if(job?.status==='done'||jobId&&flowchartIdentity(latest.flowchart)===jobId)return request();
   throw new Error('未找到正在生成的流程图，请重新生成；已有流程图已保留。');
  }
  throw new Error('已切换迭代，请返回原迭代查看流程图。');
 }
 async function generateFlowchart(){
  await flush();flowchartPreviousJob=state.flowchartJob?.id||flowchartIdentity(state.flowchart)||'';flowchartJobId='';const pane=await preview();pane.reset();
  flowchartTask=(async()=>{
   const value=await request({action:'generate-flowchart',stream:true});
   receive(value,{preserveSelection:true});pane.show(state.flowchart);notice='流程图已生成并保存到本轮需求。';
  })();
  try{await flowchartTask;}finally{flowchartTask=null;}
 }
 function resumeFlowchart(job){
  flowchartJobId=job.id;
  void run(async()=>{
   const pane=await preview();pane.reset();
   for(const part of job.parts||[])await flowchartEvent({...part,type:'flowchart-part',jobId:job.id});
   flowchartTask=(async()=>{receive(await recoverFlowchart(endpoint('/api/requirements-planner'),job.id),{preserveSelection:true});pane.show(state.flowchart);notice='流程图已生成并保存到本轮需求。';})();
   try{await flowchartTask;}finally{flowchartTask=null;}
  },{backgroundFlowchart:true});
 }
 const tabScroll={};
 let readOnly=false,iterationName='';let state=null,description='',images=[],files=[],ends=[],activeEnd=0,selected=new Set(),busy=false,dirty=false,inputDirty=false,notice='',error='',showInput=false,planningStarted=false,supplement='',questionAnswers=[],supplementTarget=null;
 const statusLabels={pending:'未生成',queued:'排队中',running:'生成中',verifying:'检查中',saving:'保存中',done:'已生成',failed:'生成失败',blocked:'等待前置完成',stale:'待更新'};
 let logs=[],logScope='',logsOpen=true,currentStep='';
 let timingStarted=null,timingElapsed=0,timingTimer=null;
 const requestLabels={save:'保存需求草稿',edit:'保存功能清单',analyze:'梳理需求并更新功能清单',confirm:'确认功能清单','generate-flowchart':'生成需求流程图','parse-file':'读取文档附件','import-legacy':'导入旧需求','start-generation':'安排页面与流程的生成顺序'};
 function resetTiming(){clearInterval(timingTimer);timingTimer=null;timingStarted=null;timingElapsed=0;}
 function elapsedText(){
  const total=Math.max(0,Math.floor((busy?performance.now()-timingStarted:timingElapsed)/1000));
  const parts=[Math.floor(total/60)%60,total%60].map(n=>String(n).padStart(2,'0'));
  if(total>=3600)parts.unshift(String(Math.floor(total/3600)).padStart(2,'0'));
  return (busy?'已用时 ':'本次耗时 ')+parts.join(':');
 }
 function elapsedMarkup(){return timingStarted===null?'':`<span class="rp-elapsed" role="timer" aria-live="off">${elapsedText()}</span>`;}
 function noticeMarkup(message,extra=''){
  return `<div class="rp-notice rp-notice-bar ${extra}" role="status" aria-live="polite">${message||timingStarted!==null?`<span class="rp-notice-message">${esc(message)}</span>${elapsedMarkup()}`:''}</div>`;
 }
 function startTiming(){
  if(timingStarted!==null)return;
  timingStarted=performance.now();
  timingTimer=setInterval(()=>{for(const el of dialog.querySelectorAll('.rp-elapsed'))el.textContent=elapsedText();},1000);
 }
 function stopTiming(){
  if(timingStarted!==null)timingElapsed=performance.now()-timingStarted;
  clearInterval(timingTimer);timingTimer=null;
 }
 function loadLogs(){
  logScope=endpoint('/api/requirements-planner');logs=[];logsOpen=true;currentStep='';
  try{const saved=JSON.parse(sessionStorage.getItem('planner-logs:'+logScope)||'[]');if(Array.isArray(saved))logs=saved.filter(item=>item&&typeof item.message==='string'&&['info','success','error'].includes(item.level)&&Number.isFinite(Date.parse(item.time))).slice(-100);}catch{}
 }
 function logMarkup(){
  if(!logs.length)return '';
  const failures=logs.filter(item=>item.level==='error').length;
  return `<details class="rp-logs" ${logsOpen?'open':''}><summary>处理日志 <span>最近 ${logs.length} 条${failures?' · '+failures+' 条失败记录':''}</span></summary><ol aria-label="处理日志">${logs.map(item=>`<li class="rp-log-${item.level}"><time datetime="${esc(item.time)}" title="${esc(new Date(item.time).toLocaleString())}">${esc(new Date(item.time).toLocaleTimeString('zh-CN',{hour12:false}))}</time><span class="rp-log-level">${{info:'进行中',success:'完成',error:'失败'}[item.level]}</span><span>${esc(item.message)}</span></li>`).join('')}</ol></details>`;
 }
 function updateLogs(revealLatest=false){
  for(const host of dialog.querySelectorAll('.rp-log-host')){
   const list=host.querySelector('ol'),scroll=list?.scrollTop||0,atBottom=!list||list.scrollHeight-list.clientHeight-scroll<30;
   host.innerHTML=logMarkup();const next=host.querySelector('ol');if(next)next.scrollTop=revealLatest||atBottom?next.scrollHeight:scroll;
  }
 }
 function addLog(message,level='info',{key,time}={}){
  if(key&&logs.some(item=>item.key===key))return;
  logs.push({message:String(message).slice(0,6000),level,time:time||new Date().toISOString(),...(key?{key}:{})});logs=logs.slice(-100);
  if(level==='error')logsOpen=true;
  try{sessionStorage.setItem('planner-logs:'+logScope,JSON.stringify(logs));}catch{}
  updateLogs(level==='error');
 }
 function syncGenerationLogs(){
  for(const [id,job] of Object.entries(state?.generationRuns||{})){
   for(const batch of job.batches||[])if(['done','failed','blocked'].includes(batch.status))addLog(batch.label+'：'+(batch.status==='done'?'已生成并保存':batch.error||statusLabels[batch.status]),batch.status==='done'?'success':'error',{key:'generation:'+id+':'+batch.id+':'+batch.status,time:batch.finishedAt});
   const label=job.label||'原型生成任务';
   if(job.status==='done'||job.status==='failed')addLog(label+'：'+(job.status==='done'?'已生成并保存':('生成失败：'+(job.error||'未完成生成，请重新选择相关功能后重试'))),job.status==='done'?'success':'error',{key:'generation:'+id+':'+job.status,time:job.finishedAt});
  }
 }
 function prototypeProgressMarkup(){
  const entries=Object.entries(state?.generationRuns||{}).filter(([,job])=>job.batches?.length&&job.status!=='done').reverse();
  return '<div data-prototype-progress-host>'+entries.map(([runId,job],index)=>index?`<details class="rp-prototype-history" data-prototype-run-card="${esc(runId)}" ${job.status==='running'?'open':''}><summary>此前生成 · 已完成 ${job.batches.filter(b=>b.status==='done').length}/${job.batches.length} 批 · ${esc(job.batches[0].label)}</summary>${prototypeRunMarkup(runId,job)}</details>`:prototypeRunMarkup(runId,job)).join('')+'</div>';
 }
 function prototypeRunMarkup(runId,job){
  const batches=job.batches;
  const done=batches.filter(b=>b.status==='done').length,active=hasGeneration?.(runId),failed=batches.some(b=>['failed','blocked'].includes(b.status));
  const disabled=busy||dirty||inputDirty||hasAnswers()||readOnly;
  const summary=job.status==='done'?'本次原型已全部保存。':job.status==='running'?(hasGeneration&&!active?'此窗口没有正在执行的任务。如原窗口仍在生成，请回原窗口查看；仅在任务中断后恢复。':'按顺序逐批生成，已完成的原型可以先查看。'):'已完成的原型已保留，可重试未完成部分。';
  return `<section data-prototype-progress class="rp-prototype-progress" aria-label="原型生成进度"><div class="rp-batch-heading"><div><strong role="status">已完成 ${done}/${batches.length} 批</strong><p>${summary}</p></div><div>${failed&&job.status!=='running'?`<button type="button" data-prototype-retry="${esc(runId)}" ${disabled||active?'disabled':''}>重试未完成部分</button>`:''}${job.status==='running'&&hasGeneration&&!active?`<button type="button" data-prototype-recover="${esc(runId)}" ${disabled?'disabled':''}>恢复中断任务</button>`:''}</div></div><ol>${batches.map((batch,index)=>`<li data-prototype-batch="${esc(batch.id)}"><span class="rp-batch-number">${index+1}</span><div class="rp-batch-info"><strong>${esc(batch.label)}</strong><small>${batch.featureIds.length} 项功能${batch.error?' · '+esc(batch.error):''}</small></div><span class="rp-batch-status" data-status="${esc(batch.status)}">${batch.status==='done'?'可查看':statusLabels[batch.status]||'排队中'}</span>${batch.status==='done'&&onViewPrototype?`<button type="button" data-prototype-view="${esc(batch.id)}" data-prototype-run="${esc(runId)}">查看原型</button>`:''}</li>`).join('')}</ol>${dirty||inputDirty?'<p class="rp-batch-draft">清单有未保存修改；保存并确认后再重试。</p>':''}</section>`;
 }
 function updatePrototypeProgress(){const host=dialog.querySelector('[data-prototype-progress-host]');if(host)host.outerHTML=prototypeProgressMarkup();}
 function updateGenerationRows(){
  pruneSelection();
  for(const span of dialog.querySelectorAll('[data-generation-row]')){
   const row=ends[activeEnd]?.rows.find(r=>r.id===span.dataset.generationRow);if(!row)continue;
   const status=generationStatus(state,ends[activeEnd].name,row);span.textContent=statusLabels[status];span.className='rp-generation-status rp-status-'+status;
   const checkbox=span.closest('tr')?.querySelector('[data-select]');if(checkbox){checkbox.checked=selected.has(row.id);checkbox.disabled=busy||inputDirty||generationIsActive(status)||!!generationRestrictions(state,ends[activeEnd].name,row).length;}
  }
  const generate=dialog.querySelector('[data-rp="prototype"]');if(generate)generate.disabled=busy||dirty||inputDirty||hasAnswers()||!state.confirmed||!selected.size;
 }
 async function handoffPrototype(result){
  const url=endpoint('/api/requirements-planner');receive(result.state);
  addLog('已安排 '+(result.batches?.length||1)+' 批原型，等待原型助手处理');
  try{await onPrototype(result.request,{runId:result.runId,url,batches:result.batches});}
  catch(e){try{receive(await request({action:'finish-generation',runId:result.runId,success:false,error:e.message}));syncGenerationLogs();}catch(reportError){addLog('生成状态保存失败：'+reportError.message,'error');}throw e;}
  if(!embedded)dialog.close();notice='已按批次安排生成，每批保存后即可查看。';
 }
 dialog.addEventListener('toggle',event=>{if(event.target.matches('.rp-logs')&&event.target.isConnected)logsOpen=event.target.open;},true);
 async function request(input){
  const url=endpoint('/api/requirements-planner'),label=requestLabels[input?.action];
  if(label){currentStep=input.action==='generate-flowchart'?'正在后台生成需求流程图，可切换页签查看；关闭弹窗后仍会继续生成。':'正在'+label+'…';if(busy)startTiming();addLog(currentStep);for(const el of dialog.querySelectorAll('.rp-notice-bar'))el.innerHTML=`<span class="rp-notice-message">${esc(currentStep)}</span>${elapsedMarkup()}`;}
  try{
   let response;
   try{response=await fetch(url,input?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...input,version:state.version})}:{});}
   catch(e){if(input?.stream)return recoverFlowchart(url,flowchartJobId);throw e;}
   let value;
   if(input?.stream&&response.headers.get('content-type')?.includes('text/event-stream')){
    const {readAIEvents}=await import('./ai-stream.mjs');let failure;const updates=[];
    try{
     await readAIEvents(response,event=>{
      if(event.type==='result')value=event.result;
      else if(event.type==='error')failure=new Error(event.message||'流程图生成失败');
      else updates.push(flowchartEvent(event).catch(e=>{failure=e;}));
     },{maxBytes:Infinity});
     await Promise.all(updates);
     if(failure)throw failure;
     if(!value)value=await recoverFlowchart(url,flowchartJobId);
    }catch(e){if(failure)throw failure;value=await recoverFlowchart(url,flowchartJobId);}
   }else try{value=await response.json();}catch{throw new Error('服务响应无法读取，请检查服务连接后重试（'+response.status+'）');}
   if(!response.ok)throw new Error(value.error||'需求梳理暂时无法完成');
   if(embedded)validatePlannerScope(value,new URL(url,location.href).searchParams.get('iteration'));
   if(label&&url===logScope)addLog(label+'完成','success');return value;
  }catch(e){if(label&&url===logScope)addLog(label+'失败：'+e.message,'error');throw e;}
 }
 function receive(value,{preserveSelection=false}={}){supplementTarget=null;state=value;description=value.description;images=structuredClone(value.images);files=structuredClone(value.files||[]);ends=structuredClone(value.ends);for(const e of ends)for(const row of e.rows)row.description=cleanPlannerDescription(row.description);activeEnd=Math.min(activeEnd,Math.max(0,ends.length-1));dirty=false;inputDirty=false;if(preserveSelection)pruneSelection();else selected.clear();}
 function pruneSelection(){const allowed=new Set(ends.flatMap(end=>end.rows.filter(row=>!generationRestrictions(state,end.name,row).length&&!generationIsActive(generationStatus(state,end.name,row))).map(row=>row.id)));for(const id of selected)if(!allowed.has(id))selected.delete(id);}
 function hasAnswers(){return !!supplement.trim()||questionAnswers.some(answer=>answer?.trim());}
 function answerSupplement(){return [plannerPendingItems(state).map((question,index)=>questionAnswers[index]?.trim()?`${index+1}. ${question.warning?"提醒："+question.warning+"\n":""}问题：${question.text}\n回答：${questionAnswers[index].trim()}`:'').filter(Boolean).join('\n\n'),supplement.trim()].filter(Boolean).join('\n\n');}
 async function save(){if(inputDirty)receive(await request({action:'save',description,images,files}));}
 // Persist table edits before replacing input state, so manual changes are never lost.
 async function flush(){
  if(dirty){const draftDescription=description,draftImages=images,draftFiles=files,wasInputDirty=inputDirty;receive(await request({action:'edit',ends}),{preserveSelection:true});description=draftDescription;images=draftImages;files=draftFiles;inputDirty=wasInputDirty;}
  if(hasAnswers()){
   const updatedDescription=description.trimEnd()+'\n\n补充回答：\n'+answerSupplement();
   receive(await request({action:'save',description:updatedDescription,images,files}));
   supplement='';questionAnswers=[];
  }else await save();
 }

 async function run(fn,{backgroundFlowchart=false}={}){if(busy)return;resetTiming();busy=true;flowchartGenerating=backgroundFlowchart;if(backgroundFlowchart)flowchartPreview?.reset();currentStep='';onBusyChange?.(true,{flowchartGenerating});error='';render();try{await fn();}catch(e){error=e.message;if(logs.at(-1)?.level!=='error'||!logs.at(-1).message.includes(error))addLog('处理失败：'+error,'error');}finally{stopTiming();busy=false;flowchartGenerating=false;currentStep='';render();onBusyChange?.(false,{flowchartGenerating});}}
 function button(action,label,disabled=false,primary=false){return `<button type="button" data-rp="${action}" ${disabled||(busy&&!(flowchartGenerating&&['close','view-features','toggle-input'].includes(action)))?'disabled':''} class="${primary?'rp-primary':''}">${label}</button>`;}
 function render(){
  if(!state){dialog.innerHTML='<p role="status">'+esc(error||'正在读取当前迭代的需求…')+'</p><div class="rp-log-host">'+logMarkup()+'</div>';return;}
  pruneSelection();
  const scrollTop=dialog.querySelector('.rp-main')?.scrollTop||0;
  const logList=dialog.querySelector('.rp-logs ol'),logScroll=logList?.scrollTop||0,logAtBottom=!logList||logList.scrollHeight-logList.clientHeight-logScroll<30;
  const count=ends.reduce((n,e)=>n+e.rows.length,0),blocked=!state.analyzed||inputDirty||hasAnswers();
  const end=ends[activeEnd],moduleSpans=moduleRowSpans(end?.rows||[]),pending=plannerPendingItems(state);
  const supplementEnd=ends.find(e=>e.name===supplementTarget?.end);
  const supplementRows=(supplementEnd?.rows||[]).filter(row=>!supplementTarget.rowId||row.id===supplementTarget.rowId).filter(row=>generationRestrictions(state,supplementEnd.name,row).length);
  const targetKeys=new Set(supplementRows.flatMap(row=>generationRestrictionItems(state,supplementEnd.name,row).map(item=>item.key)));
  const targetCount=pending.filter(item=>targetKeys.has(item.key)).length;
  const supplementContext=targetCount?`<div class="rp-supplement-context" role="status"><strong>正在补充：${esc(supplementEnd.name)}${supplementTarget.rowId?' / '+esc(supplementRows[0].feature):''}</strong><p>下方已标出 ${targetCount} 项待确认，对应 ${supplementRows.length} 项功能。请逐项填写回答，再点击「提交补充并更新」。</p></div>`:'';
  const analysisOpen=dialog.querySelector('.rp-analysis')?.open??true,questionsOpen=dialog.querySelector('.rp-questions')?.open??true;
  const intro=!planningStarted&&!state.analyzed&&!ends.length&&!state.importedAt;
  dialog.classList.toggle('rp-intro',intro);
  dialog.classList.toggle('rp-focused',state.analyzed&&!showInput);
  const available=ends.flatMap(e=>e.rows.filter(r=>!generationRestrictions(state,e.name,r).length));
  const hasRestrictions=available.length<count,restrictedCount=(end?.rows||[]).filter(row=>generationRestrictions(state,end.name,row).length).length;
  const nextStep=readOnly?'当前迭代只读。请先开始或重新打开迭代，再修改需求和生成原型。':blocked?'下一步：完成需求梳理；如填写了补充，请到「提醒与待确认」提交。':dirty?'下一步：点击「保存并确认清单」，保存修改并完成确认。':!state.confirmed?'下一步：检查清单后，点击「保存并确认清单」。':!available.length?'当前功能均需补充信息：请到「提醒与待确认」补充后重新梳理。':!selected.size?'勾选要生成的功能，或点击模块名批量选择未生成项。':'下一步：点击「生成已选 '+selected.size+' 项功能」，进入原型助手。';
  dialog.innerHTML=`<header class="rp-header"><div><span class="rp-eyebrow">从想法到可操作的原型</span><h1>${embedded?'需求与功能':iterationName?esc(iterationName)+' · 需求与功能':'本轮需求与功能'}</h1></div><div>${state.analyzed?button('toggle-input',showInput?'收起需求说明':'修改需求'):''}${embedded?'':button('close','保存并关闭')}</div></header>
  ${!state.legacyBinding&&!readOnly&&state.legacyAvailable&&!state.analyzed&&!state.importedAt?`<div class="rp-legacy"><span>有一份尚未归属的旧需求，只能归入一个迭代。请确认当前迭代是它的归属。</span>${button('import-legacy','将旧需求归入「'+esc(iterationName||'本轮')+'」')}</div>`:''}<nav class="rp-steps" aria-label="需求梳理进度"><span class="active">1　描述需求</span><span class="${state.analyzed?'active':''}">2　审查与调整清单</span><span class="${state.confirmed?'active':''}">3　确认并设计原型</span></nav>
  <nav class="rp-content-tabs" role="tablist" aria-label="需求内容" ${intro?'hidden':''}>${[['reminders','提醒与待确认',state.risks.length+state.questions.length],['features','功能清单',count],['flowchart','流程图',null]].map(([id,label,total])=>`<button type="button" role="tab" id="rp-tab-${id}" data-planner-tab="${id}" aria-controls="rp-panel-${id}" aria-selected="${activeTab===id}" tabindex="${activeTab===id?0:-1}" ${busy&&!flowchartGenerating?'disabled':''}>${label}${total!==null?` <small>${total}</small>`:''}${id==='flowchart'&&state.flowchart&&(state.flowchart.stale||dirty||inputDirty||!state.analyzed)?'<small>待更新</small>':''}</button>`).join('')}</nav>
  <div class="rp-layout"><aside class="rp-input">${intro?`${noticeMarkup(error||(busy?(currentStep||'正在处理，请稍候…'):notice)||(readOnly?'当前迭代只读，请先开始或重新打开迭代。':''),'rp-input-notice')}<div class="rp-log-host">${logMarkup()}</div>`:''}<h2>描述你的产品需求</h2><textarea aria-label="需求与补充回答" id="rp-description" ${busy?'disabled':''} placeholder="例如：为社区门店做一个订货系统。顾客选商品、选择配送时间并下单，门店处理订单，司机配送。\n\n若有待确认问题，请在这里补充回答，再重新梳理。">${esc(description)}</textarea>
  <label class="rp-upload"><span>选择文件</span><input type="file" aria-label="选择文件" data-rp-images accept="image/png,image/jpeg,image/webp,.pdf,.docx,.xlsx,.pptx,.odt,.ods,.odp,.rtf,.txt,.md,.markdown,.csv,.tsv,.json,.xml,.yaml,.yml,.html,.htm,.log" multiple ${busy?'disabled':''}></label>
  <small class="rp-upload-hint">图片支持 PNG、JPEG、WebP，单张不超过 25MB，最多 10 张。超大图片发送时自动适配模型，原图保留。</small>
  <div class="rp-images">${images.map((image,i)=>`<figure><img src="${esc(image.url)}" alt="${esc(image.name)}"><figcaption>${esc(image.name)}</figcaption><button type="button" data-remove-image="${i}" ${busy?'disabled':''} aria-label="移除截图 ${esc(image.name)}">×</button></figure>`).join('')}</div>
  <div class="rp-files">${files.map((file,i)=>`<div class="rp-file"><span aria-hidden="true">▤</span><div><strong>${esc(file.name)}</strong><small>${Math.ceil(file.size/1024)} KB · 已读取</small></div><button type="button" data-remove-file="${i}" ${busy?'disabled':''} aria-label="移除附件 ${esc(file.name)}">×</button></div>`).join('')}</div>
  <div class="rp-input-actions">${button('save','保存草稿')}${button('analyze',state.analyzed?'根据补充重新梳理':'开始梳理',!description.trim()&&!images.length&&!files.length,true)}</div></aside>
  <main class="rp-main">${noticeMarkup(error||(busy?(currentStep||'正在处理，请稍候…'):notice||''))}
  <section class="rp-tab-panel" id="rp-panel-reminders" role="tabpanel" aria-labelledby="rp-tab-reminders" ${activeTab!=='reminders'?'hidden':''}>
  <div class="rp-table-heading"><div><h2>提醒与待确认</h2><p>集中处理需求中的疑问与提醒，补充后再核对功能清单。</p></div>${button('view-features','查看功能清单')}</div>
  ${state.analyzed&&!busy&&!error&&!state.risks.length&&!state.questions.length&&!hasRestrictions?'<div class="rp-clear-notice">当前没有提醒或待确认事项，可以继续查看功能清单和流程图。</div>':''}
  ${!state.analyzed?`<p class="rp-notice">${busy?'正在梳理需求，请等待分析结果。':error?'本次需求梳理未完成，请处理上方提示后重试。':'尚未完成需求梳理，完成后这里会显示提醒与待确认事项。'}</p>`:''}
  <details class="rp-analysis" ${analysisOpen?'open':''}><summary>需求概览</summary>
  ${state.summary?`<p class="rp-summary">${esc(state.summary)}</p>`:''}
  ${!state.analyzed&&count?'<p class="rp-warning">需求已调整，下面保留上次清单供参考。请重新梳理后再确认。</p>':''}
  ${state.risks.length?'<div class="rp-details"><h3>需要留意的提醒</h3>':''}
  ${state.risks.map((r,i)=>`<details class="rp-risk"><summary><span class="rp-risk-index">${i+1}</span><span>${esc(r.warning.replace(/^(?:🚨\s*)?说明与警告[：:]\s*/,''))}</span><svg class="rp-risk-chevron" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg></summary><div class="rp-risk-body"><h3>对本次需求的影响</h3><p>${esc(r.judgment.replace(/^(?:❌\s*)?问题判断[：:]\s*/,''))}</p><p>${riskBlocksGeneration(r)?'需补充的功能：':'相关功能：'}${esc(r.affected?.length?r.affected.map(a=>[a.end,a.module,a.feature].filter(Boolean).join(" / ")).join("、"):"本轮整体需求")}</p>${!riskBlocksGeneration(r)?'<p>此提醒不阻止勾选功能和设计原型。</p>':''}<div class="rp-reply"><strong>给老板和客户的回复</strong><p>${esc(r.reply)}</p><button type="button" data-copy-reply="${i}">复制回复</button></div></div></details>`).join('')}${state.risks.length?'</div>':''}
  ${state.analyzed&&state.risks.length&&!pending.length?'<p class="rp-clear-notice">当前没有需要回答的事项。以上提醒不影响勾选功能和生成原型。</p>':''}
  ${pending.length?`<details class="rp-questions" ${questionsOpen?'open':''}><summary>${'待确认事项 '+pending.length+' 项'} · ${hasRestrictions?'相关功能需补充后生成':'可后续补充'}</summary>${supplementContext}<ol>${pending.map((q,i)=>`<li class="${targetKeys.has(q.key)?'rp-question-target':''}">${targetKeys.has(q.key)?'<strong class="rp-question-target-label">本次需要补充</strong>':''}<label class="rp-question-label" for="rp-answer-${i}">${esc(q.text)}</label>${q.affected.length?`<small class="rp-question-scope">对应功能：${esc(q.affected.map(a=>[a.end,a.module,a.feature].filter(Boolean).join(' / ')).join('、'))}</small>`:''}<textarea class="rp-question-answer" id="rp-answer-${i}" data-question-answer="${i}" aria-label="第 ${i+1} 项回答" rows="3" ${busy||readOnly?'disabled':''} placeholder="填写这项的回答，暂不确定可留空">${esc(questionAnswers[i]||'')}</textarea></li>`).join('')}</ol><p>${hasRestrictions?'请根据问题或提醒填写补充内容，提交并重新梳理后，再确认清单并勾选相关功能。其他可选功能可以先生成。':'你可以继续补充，也可以先确认当前清单。普通细节不会阻止原型设计，未决事项会保留。'}</p>${!readOnly?`<div class="rp-quick-supplement"><label for="rp-supplement">其他补充（可选）</label><textarea id="rp-supplement" rows="3" ${busy?'disabled':''} placeholder="还有需要补充的说明，可以写在这里。">${esc(supplement)}</textarea><div>${button('supplement','提交补充并更新',!hasAnswers(),true)}<small>提交后更新相关功能。可以只回答已确定的事项，留空问题继续保留。</small></div></div>`:''}</details>`:''}
  </details>
  ${!intro?`<div class="rp-log-host">${logMarkup()}</div>`:''}
  </section>
  <section class="rp-tab-panel" id="rp-panel-features" role="tabpanel" aria-labelledby="rp-tab-features" ${activeTab!=='features'?'hidden':''}>
  ${prototypeProgressMarkup()}
  <div class="rp-table-heading"><div><h2>功能清单 <small>${count} 项功能</small></h2></div>${button('add-end','添加角色端')}</div>
  ${restrictedCount?`<div class="rp-restriction-notice"><div><strong>${restrictedCount} 项功能暂时无法勾选</strong><p>先到「提醒与待确认」补充规则，其他功能可继续选择。</p></div>${!readOnly?button('open-supplement','去补充',false,true):''}</div>`:''}
  ${count||ends.length?`<div class="rp-end-tabs" role="tablist" aria-label="产品端">${ends.map((e,i)=>`<button type="button" role="tab" aria-selected="${i===activeEnd}" data-end="${i}" ${busy&&!flowchartGenerating?'disabled':''}>${esc(e.name)} <small>${e.rows.length}</small></button>`).join('')}</div>
  <div class="rp-list-toolbar"><details class="rp-manage"><summary>清单管理 · 修改端名称 / 导出</summary><div class="rp-table-tools"><label>端名称 <input data-end-name value="${esc(end?.name)}" ${busy?'disabled':''} aria-label="端名称"></label>${button('export','导出当前端 CSV')}${button('remove-end','删除当前端')}</div></details>
  <div class="rp-selection-tools">${button('select-end','全选未生成功能',inputDirty)}${button('clear-selection','清空选择')}</div></div>
  <div class="rp-module-picks">${[...new Set(end?.rows.map(r=>r.module)||[])].map(module=>`<button type="button" data-module="${esc(module)}" title="选择本模块未生成功能；如需重新生成，可单独勾选已生成行" ${busy||inputDirty||!end.rows.some(r=>r.module===module&&generationStatus(state,end.name,r)!=='done'&&!generationIsActive(generationStatus(state,end.name,r))&&!generationRestrictions(state,end.name,r).length)?'disabled':''}>${end.rows.some(r=>r.module===module&&!generationRestrictions(state,end.name,r).length)?'':'需先补充：'}${esc(module)} <small>${end.rows.filter(r=>r.module===module&&generationStatus(state,end.name,r)==='done').length}/${end.rows.filter(r=>r.module===module).length} 已生成</small></button>`).join('')}</div>
  <div class="rp-table-scroll"><table><colgroup><col class="rp-check-col"><col class="rp-module-col"><col class="rp-feature-col"><col><col class="rp-status-col"><col class="rp-delete-col"></colgroup><thead><tr><th>选择</th><th>模块</th><th>功能点</th><th>功能说明</th><th>生成状态</th><th></th></tr></thead><tbody>${(end?.rows||[]).map((row,i)=>`<tr><td><input type="checkbox" data-select="${esc(row.id)}" aria-label="选择 ${esc(row.feature)}" ${selected.has(row.id)?'checked':''} ${busy||inputDirty||generationIsActive(generationStatus(state,end.name,row))||generationRestrictions(state,end.name,row).length?'disabled':''}></td>${moduleSpans[i]?`<td class="rp-module-cell" rowspan="${moduleSpans[i]}"><textarea data-row="${i}" data-field="module" data-module-span="${moduleSpans[i]}" aria-label="第 ${i+1} 行模块" title="修改名称会更新本组 ${moduleSpans[i]} 项功能" ${busy?'disabled':''}>${esc(row.module)}</textarea></td>`:''}${['feature','description'].map(field=>`<td>${field==='description'&&generationRestrictions(state,end.name,row).length?'<span class="rp-row-warning" title="'+esc(generationRestrictions(state,end.name,row).join('；'))+'">需先确认 '+generationRestrictions(state,end.name,row).length+' 项：'+esc(generationRestrictions(state,end.name,row)[0])+(!readOnly?' <button type="button" data-rp="open-supplement" data-supplement-row="'+esc(row.id)+'" aria-label="补充 '+esc(row.feature)+' 的待确认信息" '+(busy?'disabled':'')+'>去补充 →</button>':'')+'</span>':''}${field==='description'&&row.supplement?'<span class="rp-supplement">AI 补充</span>':''}<textarea data-row="${i}" data-field="${field}" aria-label="第 ${i+1} 行${({module:'模块',feature:'功能点',description:'功能说明'})[field]}" ${busy?'disabled':''}>${esc(row[field])}</textarea></td>`).join('')}<td><span data-generation-row="${esc(row.id)}" class="rp-generation-status rp-status-${generationStatus(state,end.name,row)}">${statusLabels[generationStatus(state,end.name,row)]}</span></td><td><button type="button" data-delete-row="${i}" aria-label="删除 ${esc(row.feature)}" ${busy?'disabled':''}>×</button></td></tr>`).join('')}</tbody></table></div>
  <div class="rp-row-actions">${button('add-row','＋ 添加功能')}<span>${button('undo-table','撤销未保存修改',!dirty)}</span></div>`:'<div class="rp-empty"><span>▤</span><h3>把零散想法整理成完整功能清单</h3><p>先检查需求是否成立，再按用户端、后台管理端及其他角色端，整理模块、功能点和具体说明。</p></div>'}
  </section>
  <section class="rp-tab-panel" id="rp-panel-flowchart" role="tabpanel" aria-labelledby="rp-tab-flowchart" ${activeTab!=='flowchart'?'hidden':''}>
  <div class="rp-table-heading"><div><h2>需求流程图</h2><p>看清谁来操作、先后顺序、判断条件和处理结果。</p></div><div class="rp-flowchart-actions">${state.flowchart?button('download-flowchart','下载图解'):''}${!readOnly?button('generate-flowchart',state.flowchart?'重新生成流程图':'生成流程图',!!blocked||!count,true):''}</div></div>
  <p class="rp-flowchart-status" role="status">${esc(readOnly?'当前迭代只读，可查看已保存的流程图。':blocked?'请先提交补充并重新梳理需求，再生成流程图。':state.flowchart&&(state.flowchart.stale||dirty)?'流程图待更新：需求或功能清单已有修改，请重新生成。':state.flowchart?'已保存本轮流程图。未确认规则请结合「提醒与待确认」查看。':'根据本轮需求与功能清单生成，待确认规则会在图中单独标明。')}</p>
  <div class="rp-flowchart-host">${flowchartGenerating?'<p role="status">流程图正在生成，完成一张就会先显示；可以切换页签或关闭窗口。</p>':state.flowchart?'':'<div class="rp-empty rp-flowchart-empty"><h3>用一张图理解本轮需求</h3><p>梳理主要操作和条件分支，复杂流程会拆成总览与分图。点击上方「生成流程图」开始。</p></div>'}</div>
  </section>
  </main></div><footer class="rp-footer" ${activeTab!=='features'?'hidden':''}><span>${esc(nextStep)}<small>${state.confirmed?'清单已确认 · ':''}已勾选 ${selected.size} 项 · 可生成 ${available.length} 项${count>available.length?' · 需补充 '+(count-available.length)+' 项':''}</small></span><div>${!state.confirmed||dirty?button('confirm','保存并确认清单',!!blocked||!count,true):''}${button('prototype',selected.size?'生成已选 '+selected.size+' 项功能':'先勾选要生成的功能',!state.confirmed||dirty||inputDirty||hasAnswers()||!selected.size,true)}</div></footer>${onNavigate?`<div class="rp-continue" ${activeTab!=='features'?'hidden':''}><span>功能清单和需求文档可随时来回完善；原型在编辑器中查看和修改。</span><div>${button('view-document','继续完善需求文档')}</div></div>`:''}`;
  const nextLogList=dialog.querySelector('.rp-logs ol');if(nextLogList)nextLogList.scrollTop=logAtBottom?nextLogList.scrollHeight:logScroll;
  dialog.querySelector('.rp-main').scrollTop=scrollTop;if(readOnly){for(const el of dialog.querySelectorAll('input,textarea,button'))if(!['export','toggle-input','close','view-document','view-features','download-flowchart'].includes(el.dataset.rp)&&el.dataset.end===undefined&&el.dataset.plannerTab===undefined)el.disabled=true;}
  void mountPreview();
 }
 function switchTab(next,{focus=false}={}){
  if(!['reminders','features','flowchart'].includes(next)||(busy&&!flowchartGenerating))return;
  tabScroll[activeTab]=dialog.querySelector('.rp-main')?.scrollTop||0;
  activeTab=next;render();dialog.querySelector('.rp-main').scrollTop=tabScroll[next]||0;
  if(focus)dialog.querySelector(`[data-planner-tab="${next}"]`)?.focus({preventScroll:true});
 }
 dialog.addEventListener('keydown',event=>{
  const tab=event.target.closest('[data-planner-tab]');if(!tab||(busy&&!flowchartGenerating))return;
  const tabs=['reminders','features','flowchart'],index=tabs.indexOf(tab.dataset.plannerTab);
  const next=event.key==='ArrowRight'?tabs[(index+1)%3]:event.key==='ArrowLeft'?tabs[(index+2)%3]:event.key==='Home'?tabs[0]:event.key==='End'?tabs[2]:null;
  if(next){event.preventDefault();switchTab(next,{focus:true});}
 });
 function markDirty(){dirty=true;updatePrototypeProgress();pruneSelection();const undoButton=dialog.querySelector('[data-rp="undo-table"]');if(undoButton)undoButton.disabled=false;dialog.querySelector('[data-rp="prototype"]').disabled=true;let confirmButton=dialog.querySelector('[data-rp="confirm"]');if(!confirmButton){dialog.querySelector('.rp-footer > div').insertAdjacentHTML('afterbegin',button('confirm','保存并确认清单',false,true));confirmButton=dialog.querySelector('[data-rp="confirm"]');}confirmButton.disabled=!!(!state.analyzed||inputDirty||hasAnswers()||!ends.some(end=>end.rows.length));for(const checkbox of dialog.querySelectorAll('[data-select]')){const row=ends[activeEnd].rows.find(row=>row.id===checkbox.dataset.select);checkbox.disabled=!!(inputDirty||!row||generationRestrictions(state,ends[activeEnd].name,row).length||generationIsActive(generationStatus(state,ends[activeEnd].name,row)));checkbox.checked=selected.has(checkbox.dataset.select);}dialog.querySelector('.rp-footer > span').textContent='清单有修改，点击「保存并确认清单」完成保存和确认';}
 dialog.addEventListener('input',event=>{
  const target=event.target;
  if(target.id==='rp-supplement'||target.dataset.questionAnswer!==undefined){
   if(target.dataset.questionAnswer!==undefined)questionAnswers[Number(target.dataset.questionAnswer)]=target.value;else supplement=target.value;
   dialog.querySelector('[data-rp="supplement"]').disabled=!hasAnswers();const confirm=dialog.querySelector('[data-rp="confirm"]');
   if(confirm)confirm.disabled=hasAnswers()||!state.analyzed||inputDirty||!ends.some(e=>e.rows.length);
   dialog.querySelector('[data-rp="prototype"]').disabled=hasAnswers()||!state.confirmed||dirty||inputDirty||!selected.size;
  }
  if(target.id==='rp-description'){description=target.value;inputDirty=true;selected.clear();dialog.querySelector('[data-rp="analyze"]').disabled=!description.trim()&&!images.length&&!files.length;if(dialog.querySelector('[data-rp="confirm"]'))dialog.querySelector('[data-rp="confirm"]').disabled=true;dialog.querySelector('[data-rp="prototype"]').disabled=true;dialog.querySelector('.rp-footer > span').textContent='需求有修改，请保存并重新梳理';}
  if(target.dataset.field){const start=Number(target.dataset.row),span=target.dataset.field==='module'?Number(target.dataset.moduleSpan||1):1;for(let i=start;i<start+span;i++)ends[activeEnd].rows[i][target.dataset.field]=target.value;markDirty();}
  if(target.hasAttribute('data-end-name')){ends[activeEnd].name=target.value;markDirty();}
  if(target.id==='rp-description'||target.id==='rp-supplement'||target.dataset.questionAnswer!==undefined){
   const generate=dialog.querySelector('[data-rp="generate-flowchart"]');
   if(generate)generate.disabled=busy||!state.analyzed||inputDirty||hasAnswers()||!ends.some(end=>end.rows.length);
   if(activeTab==='flowchart'&&inputDirty)dialog.querySelector('.rp-flowchart-status').textContent='需求已有修改，请先重新梳理，再更新流程图。';
  }
 });
 function addFiles(incoming){
  if(busy||readOnly||!incoming.length)return;
  const input=dialog.querySelector('#rp-description'),restoreFocus=document.activeElement===input,cursor=input?.selectionStart;
  return run(async()=>{
   const imageFiles=incoming.filter(file=>file.type.startsWith('image/')),documents=incoming.filter(file=>!file.type.startsWith('image/'));
   if(images.length+imageFiles.length>10)throw new Error('最多添加 10 张截图');
   if(files.length+documents.length>5)throw new Error('最多添加 5 个文档附件');
   const addedImages=[],addedFiles=[];
   for(const file of incoming){
    const isImage=file.type.startsWith('image/');
    if(isImage&&(!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>25*1024*1024))throw new Error('截图需为 PNG、JPEG 或 WebP，每张不超过 25MB');
    if(!isImage&&file.size>10*1024*1024)throw new Error('每个文档附件不能超过 10MB');
    const url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('文件读取失败'));reader.readAsDataURL(file);});
    if(isImage)addedImages.push({name:file.name,url});
    else addedFiles.push(await request({action:'parse-file',name:file.name,data:url.slice(url.indexOf(',')+1)}));
   }
   if([...files,...addedFiles].reduce((n,file)=>n+file.text.length,0)>160000)throw new Error('附件文字总量超过 16 万字，请拆分后添加');
   images.push(...addedImages);files.push(...addedFiles);inputDirty=true;selected.clear();notice='';
  }).then(()=>{if(restoreFocus){const input=dialog.querySelector('#rp-description');input?.focus();input?.setSelectionRange(cursor,cursor);}});
 }
 dialog.addEventListener('paste',event=>{
  if(event.target.id!=='rp-description')return;
  const data=event.clipboardData;if(!data)return;
  const files=[...data.files];
  if(!files.length)for(const item of data.items||[])if(item.kind==='file'){const file=item.getAsFile();if(file)files.push(file);}
  if(!files.length)return;
  event.preventDefault();addFiles(files);
 });
 for(const type of ['dragenter','dragover','dragleave','drop'])dialog.addEventListener(type,event=>{
  if(event.target.id!=='rp-description')return;
  const input=event.target,data=event.dataTransfer;
  if(type==='dragleave'){input.classList.remove('rp-image-dragover');return;}
  if(!data||(![...data.types].includes('Files')&&!data.files.length))return;
  event.preventDefault();
  if(type==='drop'){input.classList.remove('rp-image-dragover');addFiles([...data.files]);return;}
  data.dropEffect=busy||readOnly?'none':'copy';
  input.classList.toggle('rp-image-dragover',!busy&&!readOnly);
 });
 dialog.addEventListener('change',event=>{
  const target=event.target;
  if(target.dataset.select){target.checked?selected.add(target.dataset.select):selected.delete(target.dataset.select);render();}
  if(target.hasAttribute('data-rp-images'))addFiles([...target.files]);
 });
 dialog.addEventListener('click',event=>{
  const target=event.target.closest('button');if(!target||target.closest('.rp-flowchart-host')||(busy&&!flowchartGenerating))return;
  if(target.dataset.prototypeView){
   const job=state.generationRuns?.[target.dataset.prototypeRun],batch=job?.batches?.find(b=>b.id===target.dataset.prototypeView);
   if(batch?.status==='done')onViewPrototype?.(batch);return;
  }
  if(target.dataset.prototypeRetry||target.dataset.prototypeRecover){
   if(target.disabled)return;
   const runId=target.dataset.prototypeRetry||target.dataset.prototypeRecover;
   void run(async()=>{
    if(hasGeneration?.(runId))throw new Error('本次生成仍在处理，请等待完成后再重试。');
    if(target.dataset.prototypeRecover){
     receive(await request({action:'interrupted-generation',runId}));
     if(state.generationRuns?.[runId]?.status==='done'){notice='已确认上次保存结果，可以查看原型。';syncGenerationLogs();return;}
    }
    await handoffPrototype(await request({action:'retry-generation',runId}));
   });return;
  }
  if(target.dataset.plannerTab){switchTab(target.dataset.plannerTab,{focus:true});return;}
  if(target.dataset.rp==='view-features'){switchTab('features',{focus:true});return;}
  if(flowchartGenerating){
   if(target.dataset.rp==='close')dialog.close();
   else if(target.dataset.rp==='toggle-input'){showInput=!showInput;render();}
   else if(target.dataset.end!==undefined){activeEnd=Number(target.dataset.end);render();}
   return;
  }
  if(target.dataset.rp==='open-supplement'){
   if(readOnly)return;
   const end=ends[activeEnd];
   const rows=(end?.rows||[]).filter(row=>(!target.dataset.supplementRow||row.id===target.dataset.supplementRow)&&generationRestrictions(state,end.name,row).length);
   const issues=new Set(rows.flatMap(row=>generationRestrictionItems(state,end.name,row).map(item=>item.key)));
   const index=plannerPendingItems(state).findIndex(item=>issues.has(item.key));
   supplementTarget=end&&index>=0?{end:end.name,rowId:target.dataset.supplementRow||''}:null;
   switchTab('reminders');
   dialog.querySelector('.rp-analysis').open=true;
   const group=dialog.querySelector('.rp-questions');if(group)group.open=true;
   const input=index>=0?dialog.querySelector(`[data-question-answer="${index}"]`):null;
   input?.closest('li')?.scrollIntoView({block:'center'});input?.focus({preventScroll:true});return;
  }
  if(target.dataset.rp==='toggle-input'){showInput=!showInput;render();return;}
  if(target.dataset.end!==undefined){activeEnd=Number(target.dataset.end);render();return;}
  if(target.dataset.select!==undefined)return;
  if(target.dataset.module!==undefined){if(inputDirty)return;for(const row of ends[activeEnd].rows.filter(r=>r.module===target.dataset.module&&generationStatus(state,ends[activeEnd].name,r)!=='done'&&!generationIsActive(generationStatus(state,ends[activeEnd].name,r))&&!generationRestrictions(state,ends[activeEnd].name,r).length))selected.add(row.id);render();return;}
  if(target.dataset.deleteRow!==undefined){ends[activeEnd].rows.splice(Number(target.dataset.deleteRow),1);dirty=true;pruneSelection();render();return;}
  if(target.dataset.removeFile!==undefined){files.splice(Number(target.dataset.removeFile),1);inputDirty=true;selected.clear();render();return;}
  if(target.dataset.removeImage!==undefined){images.splice(Number(target.dataset.removeImage),1);inputDirty=true;selected.clear();render();return;}
  if(target.dataset.rp==='analyze'){planningStarted=true;showInput=true;activeTab='reminders';}
  run(async()=>{
   if(target.dataset.copyReply!==undefined){await navigator.clipboard.writeText(state.risks[Number(target.dataset.copyReply)].reply);notice='回复已复制。';return;}
   switch(target.dataset.rp){
    case 'generate-flowchart':await generateFlowchart();break;
    case 'download-flowchart':{const url=URL.createObjectURL(new Blob([state.flowchart.html],{type:'text/html;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=state.flowchart.title.replace(/[\\/:*?"<>|]/g,'-')+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);break;}
    case 'view-document':await flush();await onNavigate?.('document');break;
    case 'import-legacy':receive(await request({action:'import-legacy'}));notice='旧需求已归属当前迭代，已有功能清单和生成进度已保留，其他迭代不能再次认领。';break;
    case 'close':await flush();dialog.close();break;
    case 'settings':await flush();dialog.close();onSettings?.();break;
    case 'save':await flush();notice='草稿已保存。';break;
    case 'supplement':if(!hasAnswers())break;showInput=true;await flush();receive(await request({action:'analyze'}));showInput=false;activeTab=ends.some(e=>e.rows.length)?'features':'reminders';notice=ends.some(e=>e.rows.length)?'补充已保存，功能清单已更新，请核对后确认。':'补充已保存，请继续确认使用端等必要信息后再生成功能清单。';break;
    case 'analyze':await flush();receive(await request({action:'analyze'}));showInput=false;activeTab=ends.some(e=>e.rows.length)?'features':'reminders';notice=!ends.some(e=>e.rows.length)?'需求已分析，请先补充使用端等必要信息，再生成功能清单。':state.risks.length||state.questions.length?'清单已生成，可继续补充或按当前清单确认；仅受限制功能暂不生成。':'清单已生成，请逐项检查并调整。';break;
    case 'undo-table':ends=structuredClone(state.ends);activeEnd=Math.min(activeEnd,Math.max(0,ends.length-1));dirty=false;selected.clear();notice='已恢复上次保存的功能清单。';break;
    case 'confirm':await flush();receive(await request({action:'confirm',acceptPending:true}),{preserveSelection:true});notice=selected.size?'清单已确认，已保留勾选，可继续生成原型。':'清单已确认，未决事项保留。请选择可生成的功能继续设计原型。';break;
    case 'add-row':ends[activeEnd].rows.push({id:crypto.randomUUID(),module:'',feature:'',description:'',supplement:false});dirty=true;selected.clear();break;
    case 'add-end':ends.push({name:'新角色端',rows:[{id:crypto.randomUUID(),module:'',feature:'',description:'',supplement:false}]});activeEnd=ends.length-1;dirty=true;selected.clear();break;
    case 'remove-end':ends.splice(activeEnd,1);activeEnd=0;dirty=true;selected.clear();break;
    case 'select-end':if(!inputDirty)for(const row of ends[activeEnd].rows)if(!['done','running'].includes(generationStatus(state,ends[activeEnd].name,row))&&!generationRestrictions(state,ends[activeEnd].name,row).length)selected.add(row.id);break;
    case 'clear-selection':selected.clear();break;
    case 'export':{const end=ends[activeEnd];const url=URL.createObjectURL(new Blob([plannerCSV(end)],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download=end.name.replace(/[\\/:*?"<>|]/g,'-')+'-功能清单.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);notice='已导出当前端功能清单，可使用 Excel 打开。';break;}
    case 'prototype':await handoffPrototype(await request({action:'start-generation',ids:[...selected]}));break;
   }
  },{backgroundFlowchart:target.dataset.rp==='generate-flowchart'});
 });
 document.addEventListener('planner-generation-progress',event=>{
  if(!state||event.detail.url!==logScope||event.detail.url!==endpoint('/api/requirements-planner'))return;
  const job=state.generationRuns?.[event.detail.runId];if(!job)return;
  addLog((job.label||'原型生成任务')+'：'+event.detail.message,event.detail.level||'info');
 });
 document.addEventListener('planner-generation-updated',async event=>{
  const url=event.detail.url;if(!state||url!==logScope||url!==endpoint('/api/requirements-planner'))return;
  try{const latest=await request();if(url!==logScope||url!==endpoint('/api/requirements-planner')||latest.version<state.version)return;state.generations=latest.generations;state.generationRuns=latest.generationRuns;state.version=latest.version;syncGenerationLogs();if(dialog.open){updatePrototypeProgress();updateGenerationRows();}}
  catch(e){if(url===logScope)addLog('更新生成状态失败：'+e.message,'error');}
 });
 dialog.addEventListener('cancel',event=>{event.preventDefault();if(flowchartGenerating)dialog.close();else if(!busy)run(async()=>{await flush();dialog.close();});});
 window.addEventListener('beforeunload',event=>{if(dirty||inputDirty||hasAnswers()||busy){event.preventDefault();event.returnValue='';}});
 return {element:dialog,setReadOnly(value){readOnly=value;render();},flush:async()=>{if(busy)throw new Error('需求正在处理中，请稍候');if(!readOnly)await flush();},async open(options={}){if(flowchartGenerating){if(!embedded&&!dialog.open)dialog.showModal();render();return;}readOnly=options.readOnly===true;iterationName=options.name||'';resetTiming();loadLogs();activeTab='features';for(const key of Object.keys(tabScroll))delete tabScroll[key];state=null;flowchartPreview?.reset();dirty=false;inputDirty=false;supplement='';questionAnswers=[];if(!embedded&&!dialog.open)dialog.showModal();notice='';error='';showInput=false;planningStarted=false;render();try{receive(await request());if(state.analyzed&&!ends.some(e=>e.rows.length))activeTab='reminders';syncGenerationLogs();render();if(state.flowchartJob?.status==='running')resumeFlowchart(state.flowchartJob);}catch(e){error=e.message;addLog('读取需求失败：'+error,'error');render();throw e;}}};
}
