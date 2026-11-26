import {planPrototypeBatches,settlePrototypeRun} from './requirements-prototype-batches.mjs';
import {mobileLayoutGuidance} from './ai-source-rules.mjs';
import {legacyPlannerBinding} from './requirements-store.mjs';
import {generationRestrictions,questionText,cleanPlannerDescription,generationKey,generationIsActive} from './requirements-planner-policy.mjs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createGenerationSkills} from './generation-skills.mjs';
import {validateAIContext} from './ai-context.mjs';
import {parsePlannerFile,validatePlannerFiles} from './requirements-planner-files.mjs';
import {generatePlannerFlowchart} from './requirements-planner-flowchart.mjs';
import {editFlowchartSection} from './requirements-flowchart-edit.mjs';
import {analysisAssetsFingerprint,plannerAnalysisInput,mergePlannerSupplement} from './requirements-planner-analysis.mjs';

const fail=(message,statusCode=400)=>{throw Object.assign(new Error(message),{statusCode});};
function text(value,label,max=6000,empty=false){if(typeof value!=='string'||value.length>max||(!empty&&!value.trim()))fail(label+'格式无效');return value.trim();}
const normalizeWechat=value=>value.replace(/微信(?:手机号)?(?:一键|快捷|授权)?(?:注册[\/、或]?登录|登录[\/、或]?注册|登录|注册)/g,'微信手机号快捷注册/登录');
const emptyState=()=>({version:0,description:'',images:[],summary:'',risks:[],questions:[],ends:[],analyzed:false,confirmed:false});
function normalizeEnds(value,{allowEmpty=false,preserveIds=false}={}){
 if(!Array.isArray(value)||value.length>30||(!allowEmpty&&!value.length))fail('功能清单格式无效');
 const ends=[],ids=new Set();let total=0;
 for(const end of value){
  const name=text(end?.name,'端名称',80);if(!Array.isArray(end.rows)||end.rows.length>1000||(!allowEmpty&&!end.rows.length))fail('功能行格式无效');
  let target=ends.find(e=>e.name===name);if(!target){target={name,rows:[]};ends.push(target);}
  for(const row of end.rows){if(++total>2000)fail('功能清单最多 2000 行');const id=preserveIds&&typeof row?.id==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(row.id)&&!ids.has(row.id)?row.id:randomUUID();ids.add(id);target.rows.push({id,module:text(row?.module,'模块',100),feature:normalizeWechat(text(row?.feature,'功能点',200)),description:cleanPlannerDescription(normalizeWechat(text(row?.description,'功能说明',6000))),supplement:row.supplement===true});}
 }
 for(const end of ends){const weight=r=>end.name==='后台管理端'?(/账号管理|角色管理|权限管理/.test(r.module)?1:0):(/个人中心/.test(r.module)?1:0);const order=[...new Set(end.rows.map(r=>r.module))];end.rows.sort((a,b)=>weight(a)-weight(b)||order.indexOf(a.module)-order.indexOf(b.module));}
 return ends;
}
function affected(value){
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>200)fail('问题影响范围格式无效');
 return value.map(s=>({end:text(s?.end,'影响端',80),...(s.module?{module:text(s.module,'影响模块',100)}:{}),...(s.feature?{feature:text(s.feature,'影响功能',200)}:{})}));
}
function analysisResult(value,{preserveIds=false}={}){
 if(!value||!Array.isArray(value.risks)||value.risks.length>100||!Array.isArray(value.questions)||value.questions.length>100)fail('分析结果格式无效');
 const risks=value.risks.map(r=>{
  if(r?.blocksGeneration!==undefined&&typeof r.blocksGeneration!=='boolean')fail('提醒是否限制原型生成格式无效');
  return {warning:text(r?.warning,'风险说明'),judgment:text(r?.judgment,'问题判断'),reply:text(r?.reply,'给老板和客户的回复'),affected:affected(r.affected),...(r.blocksGeneration!==undefined?{blocksGeneration:r.blocksGeneration}:{}),...(r.question!==undefined?{question:text(r.question,'风险待补充问题',2000,true)}:{})};
 });
 const questions=value.questions.map(q=>typeof q==='string'?text(q,'待确认问题',2000):({text:text(q?.text,'待确认问题',2000),kind:q.kind==='role'?'role':'detail',affected:affected(q.affected)}));
 const ends=normalizeEnds(value.ends,{allowEmpty:!!(risks.length||questions.length),preserveIds});
 return {summary:text(value.summary,'分析摘要',6000,true),risks,questions,ends};
}
export function createRequirementsPlanner(editorDir,{ai,skills=createGenerationSkills(editorDir),store,snapshot}){
 const appliedGenerations=new Map(),queues=new Map(),flowchartJobs=new Map(),flowchartPending=new Set(),folder=join(editorDir,'.editor-workspaces','requirements-planner');
 const file=project=>join(folder,createHash('sha256').update(project.root).digest('hex')+'.json');
 const scope=project=>file(project)+(project.iterationId?'.'+project.iterationId:'');
 function trimJobs(){
  const expired=Date.now()-30*60*1000;
  for(const [key,job]of flowchartJobs)if(job.status!=='running'&&(Date.parse(job.finishedAt||job.startedAt)<expired||flowchartJobs.size>100))flowchartJobs.delete(key);
 }
 function withFlowchartJob(project,state){trimJobs();const job=flowchartJobs.get(scope(project));return job?{...state,flowchartJob:structuredClone(job)}:state;}
 async function readLegacy(project){try{return JSON.parse(await readFile(file(project),'utf8'));}catch(error){if(error.code==='ENOENT')return emptyState();throw error;}}
 async function context(project){
  if(!project.iterationId)return null;
  if(!store)fail('迭代存储不可用');
  const saved=await store.readFull(project),iteration=saved.iterations.find(i=>i.id===project.iterationId);
  if(!iteration)fail('迭代不存在，请重新选择',404);
  return {saved,iteration};
 }
 async function readStored(project){
  const ctx=await context(project);if(!ctx)return readLegacy(project);
  const legacy=await readLegacy(project),binding=legacyPlannerBinding(ctx.saved);
  return {...(ctx.iteration.planner||{...emptyState(),description:ctx.iteration.note||''}),legacyAvailable:!binding&&!ctx.iteration.planner&&!!(legacy.description||legacy.ends?.length),legacyBinding:binding,iterationId:ctx.iteration.id};
 }
 async function read(project){return withFlowchartJob(project,await readStored(project));}
 async function readFlowchart(project){
  const ctx=await context(project),state=ctx?(ctx.iteration.planner||emptyState()):await readLegacy(project);
  trimJobs();const job=flowchartJobs.get(scope(project));
  return {iterationId:project.iterationId||'',version:state.version,flowchart:state.flowchart||null,flowchartJob:job?structuredClone(job):null};
 }

 async function change(project,input,{onProgress}={}){
  const key=scope(project),generating=input?.action==='generate-flowchart';
  if(generating&&flowchartPending.has(key))fail('本轮流程图正在生成，请等待完成后再试',409);
  if(generating)flowchartPending.add(key);
  const previous=queues.get(key)||Promise.resolve();let flowchartJob;
  const emit=event=>{try{onProgress?.(event);}catch{/* A closed viewer cannot cancel generation or persistence. */}};
  const next=previous.catch(()=>{}).then(async()=>{
   if(!input||typeof input!=='object'||Array.isArray(input))fail('需求请求格式无效');
   let result,recoveryAttempts;const ctx=await context(project);if(ctx&&ctx.iteration.status!=='active')fail('请先开始或重新打开迭代',409);let state=await readStored(project);if(!['finish-generation','generation-phase','interrupted-generation','apply-generation'].includes(input.action)&&input.version!==state.version)fail('需求梳理已在其他窗口更新，请重新打开后再试；本次输入请先复制保留',409);
   switch(input.action){
    case 'import-legacy':{
     if(!ctx)fail('请先选择迭代');
     if(ctx.iteration.planner)fail('本轮已有需求内容，不能覆盖');
     const binding=legacyPlannerBinding(ctx.saved);if(binding)fail('旧需求已归属迭代「'+binding.name+'」，不能重复归属',409);
     const legacy=await readLegacy(project);if(!legacy.description&&!legacy.ends?.length)fail('没有可导入的旧内容');
     state={...legacy,version:state.version,importedAt:new Date().toISOString()};
     // A historical in-flight task cannot resume automatically in the new workspace.
     for(const item of Object.values(state.generations||{}))if(item.status==='running')item.status='failed';
     for(const run of Object.values(state.generationRuns||{}))if(!run.status||run.status==='running')run.status='failed';
     break;
    }

    case 'parse-file':return parsePlannerFile(input);
    case 'generate-flowchart':{
     if(!state.analyzed||!state.ends.some(end=>end.rows.length))fail('请先梳理需求并补全功能清单，再生成流程图');
     trimJobs();flowchartJob={id:randomUUID(),status:'running',parts:[],error:'',startedAt:new Date().toISOString()};flowchartJobs.set(key,flowchartJob);
     emit({type:'flowchart-start',jobId:flowchartJob.id,startedAt:flowchartJob.startedAt});
     const flowchart=await generatePlannerFlowchart(state,{ai,skills,onProgress:event=>{
      if(event.type==='flowchart-part'){
       const part=structuredClone(event),partIndex=Number.isSafeInteger(part.index)?part.index:flowchartJob.parts.length;
       part.index=partIndex;const existing=flowchartJob.parts.findIndex(item=>item.index===partIndex);
       if(existing<0)flowchartJob.parts.push(part);else flowchartJob.parts[existing]=part;
       flowchartJob.parts.sort((a,b)=>a.index-b.index);
      }
      emit({...event,jobId:flowchartJob.id});
     }});
     state={...state,flowchart:{...flowchart,id:flowchartJob.id}};break;
    }
    case 'edit-flowchart':{
     if(!state.flowchart)fail('还没有可修改的流程图，请先生成流程图');
     if(typeof input.flowchartId!=='string'||!input.flowchartId||input.flowchartId!==(state.flowchart.id||state.flowchart.createdAt))fail('流程图已更新，请重新打开后再修改；已有内容已保留',409);
     state={...state,flowchart:await editFlowchartSection(state.flowchart,{index:input.index,original:input.original,html:input.html})};break;
    }
    case 'save':{
     const description=text(input.description,'需求描述',80000,true),images=validateAIContext({images:input.images},{maxImageBytes:25*1024*1024,maxImages:10}).images,files=validatePlannerFiles(input.files??state.files??[]);
     if(description===state.description&&JSON.stringify(images)===JSON.stringify(state.images)&&JSON.stringify(files)===JSON.stringify(state.files||[]))return state;
     // Older saved plans have no fingerprint. Capture their known, successfully analyzed sources before editing.
     if(!state.analysisAssetsFingerprint&&state.analyzed&&state.analysisDescription===state.description)state.analysisAssetsFingerprint=analysisAssetsFingerprint(state);
     state={...state,description,images,files,analyzed:false,confirmed:false};break;
    }
    case 'analyze':{
     if(!state.description&&!state.images.length&&!state.files?.length)fail('请先填写需求或添加截图');
     const skill=await skills.load('requirements-planner');
     const {input:analysisInput,incremental}=plannerAnalysisInput(state,skill.instruction);
     const raw=await ai.discussRequirements(analysisInput);
     let result;try{result=analysisResult(incremental?mergePlannerSupplement(state,raw):raw,{preserveIds:incremental});}catch(error){fail(error.message+'；已有清单保留，请重试',502);}
     state={...state,...result,analysisDescription:state.description,analysisAssetsFingerprint:analysisAssetsFingerprint(state),analyzed:true,confirmed:false};break;
    }
    case 'edit':state={...state,ends:normalizeEnds(input.ends,{preserveIds:true}),confirmed:false};break;
    case 'confirm':
     if(!state.analyzed)fail('需求已变化，请先重新分析');
     if((state.risks.length||state.questions.length)&&input.acceptPending!==true)fail('仍有风险或待确认事项，请选择按当前清单确认，未决事项后续补充');
     if(!state.ends.length||state.ends.some(e=>!e.rows.length))fail('请先补全功能清单');
     state={...state,confirmed:true,pendingAcknowledged:!!(state.risks.length||state.questions.length)};break;
    case 'apply-generation':{
     const job=state.generationRuns?.[input.runId],batch=job?.batches?.find(b=>b.id===input.batchId);
     if(!batch||!input.attemptId||input.attemptId!==batch.attemptId)fail('生成轮次已过期，请忽略旧任务结果',409);
     if(input.verified!==true||typeof input.proposalId!=='string'||!input.proposalId)fail('请先完成页面验证');
     const cacheKey=JSON.stringify([key,input.runId,input.batchId,input.attemptId]),cached=appliedGenerations.get(cacheKey);
     if(cached&&cached.proposalId!==input.proposalId)fail('本轮已保存其他生成结果',409);
     if(batch.status==='done'){
      if(!cached||batch.appliedProposalId!==input.proposalId)fail('该批次已保存，请刷新查看',409);
      return {saved:cached.saved,state};
     }
     if(batch.status!=='saving'||job.status!=='running')fail('请完成校验并进入保存阶段',409);
     let applied=cached;
     if(!applied){
      if(appliedGenerations.size>=32){const disposable=[...appliedGenerations].find(([,v])=>v.persisted);if(disposable)appliedGenerations.delete(disposable[0]);else fail('保存结果正在恢复，请稍后重试',409);}
      const saved=await ai.apply(project,{id:input.proposalId,verified:true});
      applied={proposalId:input.proposalId,saved};appliedGenerations.set(cacheKey,applied);
     }
     batch.appliedProposalId=input.proposalId;batch.status='done';batch.error='';batch.finishedAt=new Date().toISOString();
     if(snapshot){const latest=await snapshot(project,project.pages);batch.pages=Object.keys(latest.hashes||{}).filter(p=>p.endsWith('.html')&&latest.hashes[p]!==batch.startHashes?.[p]);}
     settlePrototypeRun(job);for(const b of job.batches)for(const itemKey of b.keys)if(state.generations[itemKey]?.runId===input.runId){state.generations[itemKey].status=b.status;state.generations[itemKey].updatedAt=new Date().toISOString();}
     result={saved:applied.saved};break;
    }
    case 'generation-phase':{
     const job=state.generationRuns?.[input.runId],batch=job?.batches?.find(b=>b.id===input.batchId);
     if(!batch||job.status!=='running')fail('生成批次不存在或已结束',409);
     if(!input.attemptId||input.attemptId!==batch.attemptId)fail('生成轮次已过期，请忽略旧任务结果',409);
     if(!['running','verifying','saving'].includes(input.phase))fail('生成阶段无效');
     if(batch.status===input.phase)return state;
     if(!generationIsActive(batch.status)||batch.dependsOn.some(id=>job.batches.find(b=>b.id===id)?.status!=='done'))fail('依赖批次尚未完成，当前批次不能开始',409);
     const next={queued:'running',running:'verifying',verifying:'saving'}[batch.status];if(next!==input.phase)fail('生成阶段顺序无效',409);
     if(input.phase==='running'){
      if(job.batches.some(b=>b.id!==batch.id&&['running','verifying','saving'].includes(b.status)))fail('请等待当前批次完成',409);
      if(snapshot)batch.startHashes=(await snapshot(project,project.pages)).hashes;
     }
     batch.status=input.phase;
     for(const key of batch.keys)if(state.generations[key]?.runId===input.runId)state.generations[key].status=input.phase;
     break;
    }
    case 'retry-generation':{
     const job=state.generationRuns?.[input.runId];if(!job?.batches||job.status==='running')fail('当前任务仍在进行或无法重试',409);
     const batches=job.batches.filter(b=>['failed','blocked'].includes(b.status));if(!batches.length)fail('没有需要重试的批次');
     if(!state.confirmed||!state.analyzed)fail('功能已修改、删除或尚未重新确认，请确认清单后重新选择生成',409);
     const rows=state.ends.flatMap(e=>e.rows.map(r=>({end:e.name,...r})));
     for(const b of job.batches)for(const key of b.keys){const row=rows.find(r=>generationKey(r.end,r)===key),item=state.generations[key];if(!row||!b.featureIds.includes(row.id)||item?.runId!==input.runId||item.description!==cleanPlannerDescription(row.description)||generationRestrictions(state,row.end,row).length)fail('功能已修改、删除或另有生成任务，请重新选择生成',409);}
     for(const b of batches){b.status='queued';b.attemptId=randomUUID();delete b.error;delete b.pages;delete b.startHashes;for(const key of b.keys)state.generations[key].status='queued';}
     job.status='running';delete job.finishedAt;delete job.error;result={runId:input.runId,request:batches[0].request,count:batches.reduce((n,b)=>n+b.keys.length,0),batches};break;
    }
    case 'interrupted-generation':{
     const job=state.generationRuns?.[input.runId];if(!job)fail('生成任务不存在');
     if(job.batches){
      recoveryAttempts=new Map(job.batches.map(b=>[b.id,b.attemptId]));
      for(const b of job.batches)if(generationIsActive(b.status)){
       const applied=appliedGenerations.get(JSON.stringify([key,input.runId,b.id,b.attemptId]));
       if(applied){
        b.status='done';b.error='';b.appliedProposalId=applied.proposalId;b.finishedAt=new Date().toISOString();
        if(snapshot){const latest=await snapshot(project,project.pages);b.pages=Object.keys(latest.hashes||{}).filter(p=>p.endsWith('.html')&&latest.hashes[p]!==b.startHashes?.[p]);}
       }else{b.status='failed';b.attemptId=randomUUID();b.error='生成已中断，请重试';}
      }
      settlePrototypeRun(job);for(const b of job.batches)for(const itemKey of b.keys)if(state.generations[itemKey]?.runId===input.runId)state.generations[itemKey].status=b.status;
     }
     else{job.status='failed';for(const key of job.keys)if(state.generations[key]?.runId===input.runId)state.generations[key].status='failed';}break;
    }
    case 'finish-generation':{
     const job=state.generationRuns?.[input.runId];if(!job)fail('生成任务不存在');
     if(input.batchId&&job.batches){const b=job.batches.find(b=>b.id===input.batchId);if(!b)fail('生成批次不存在');if(!input.attemptId||input.attemptId!==b.attemptId)fail('生成轮次已过期，请忽略旧任务结果',409);}
     if(job.status&&job.status!=='running'){if(job.batches&&!input.batchId&&input.success&&!job.batches.every(b=>b.status==='done'))fail('请逐批完成校验和保存，不能直接完成整个批次任务',409);return state;}
     if(typeof input.success!=='boolean')fail('生成结果无效');
     if(input.batchId){
      const batch=job.batches?.find(b=>b.id===input.batchId);if(!batch)fail('生成批次不存在');
      if(!input.attemptId||input.attemptId!==batch.attemptId)fail('生成轮次已过期，请忽略旧任务结果',409);
      if(!generationIsActive(batch.status))return state;
      if(!input.success&&appliedGenerations.has(JSON.stringify([key,input.runId,batch.id,batch.attemptId])))fail('页面已保存，请重试保存状态确认',409);
      if(input.success&&batch.status!=='saving')fail('请完成校验和保存后再标记完成',409);
      if(input.success&&batch.dependsOn.some(id=>job.batches.find(b=>b.id===id)?.status!=='done'))fail('依赖批次尚未完成',409);
      batch.status=input.success?'done':'failed';batch.error=input.success?'':String(input.error||'任务未完成或已取消，请重试').slice(0,6000);batch.finishedAt=new Date().toISOString();
      if(input.success&&snapshot){const latest=await snapshot(project,project.pages);batch.pages=Object.keys(latest.hashes||{}).filter(p=>p.endsWith('.html')&&latest.hashes[p]!==batch.startHashes?.[p]);}
      settlePrototypeRun(job);for(const b of job.batches)for(const key of b.keys)if(state.generations[key]?.runId===input.runId){state.generations[key].status=b.status;state.generations[key].updatedAt=new Date().toISOString();}break;
     }
     if(job.batches){
      if(input.success){if(job.batches.every(b=>b.status==='done'))return state;fail('请逐批完成校验和保存，不能直接完成整个批次任务',409);}
      const error=String(input.error||'任务未完成或已取消，请重试').slice(0,6000);
      if(job.batches.some(b=>generationIsActive(b.status)&&appliedGenerations.has(JSON.stringify([key,input.runId,b.id,b.attemptId]))))fail('页面已保存，请重试保存状态确认',409);
      for(const b of job.batches)if(generationIsActive(b.status)){b.status='failed';b.error=error;b.attemptId=randomUUID();b.finishedAt=new Date().toISOString();}
      settlePrototypeRun(job);job.error=error;for(const b of job.batches)for(const key of b.keys)if(state.generations[key]?.runId===input.runId){state.generations[key].status=b.status;state.generations[key].updatedAt=new Date().toISOString();}break;
     }
     for(const key of job.keys){const item=state.generations[key];if(item?.runId===input.runId){item.status=input.success?'done':'failed';item.updatedAt=new Date().toISOString();}}
     job.status=input.success?'done':'failed';job.finishedAt=new Date().toISOString();job.error=input.success?'':String(input.error||'任务未完成或已取消，请重新生成').slice(0,6000);
     if(ctx&&input.success&&snapshot){const latest=await snapshot(project,project.pages);job.pages=Object.keys(latest.hashes||{}).filter(p=>p.endsWith('.html')&&latest.hashes[p]!==job.startHashes?.[p]);}
     break;
    }
    case 'start-generation':
    case 'handoff':{
     if(!state.confirmed||!state.analyzed)fail('请先确认功能清单');
     if(!Array.isArray(input.ids)||!input.ids.length||new Set(input.ids).size!==input.ids.length)fail('请选择要设计的功能');
     const selected=state.ends.flatMap(end=>end.rows.filter(r=>input.ids.includes(r.id)).map(row=>({end:end.name,...row})));
     if(selected.length!==input.ids.length)fail('所选功能已变化，请重新选择');
     const restricted=selected.filter(r=>generationRestrictions(state,r.end,r).length);
     if(restricted.length)fail('以下功能暂不生成，请先取消选择或澄清相关事项：'+restricted.map(r=>r.end+' / '+r.feature).join('、'));
     const makeRequest=selected=>mobileLayoutGuidance(selected)+'请为下列已选功能设计可直接操作的高保真产品界面，供用户体验页面布局和业务流程。沿用现有项目的视觉风格与导航，保留其他页面和功能；新增页面必须能从现有导航进入。\n设计要求：以实际使用者的任务组织页面，将功能描述转换为恰当的列表、查询、详情、表单或弹窗，控件有明确反馈，页面间能进入和返回。使用自然、合理、相互一致的虚构业务数据，让默认页面呈现正常使用状态。空列表、查询无结果、操作失败等状态通过对应交互呈现，不在业务页面放置场景切换器。权限范围通过可见数据和可用操作体现。\n需求中的“待确认”是设计背景，不是页面文案。基础展示字段可按常见产品惯例安排；未确定的关键业务规则不擅自扩展为正式规则。页面只显示用户完成任务所需的名称、信息和操作，不展示需求清单、分析警告、待确认问题、实现说明或逐项免责声明。示例数据的性质最多用统一的轻量标识说明。不要把功能说明逐段复制成界面。\n本次功能范围：\n'+selected.map(r=>`【${r.end} / ${r.module}】${r.feature}\n${cleanPlannerDescription(r.description)}`).join('\n\n')+'\n完成后检查所选功能的入口、操作反馈和返回路径，并在交付回复中说明完成情况。';
     const request=makeRequest(selected);
     if(input.action==='handoff'&&request.length>12000)fail('所选功能内容较多，请按模块分批生成原型');
     if(input.action==='handoff')return {request,count:selected.length};
     if(selected.some(row=>generationIsActive(state.generations?.[generationKey(row.end,row)]?.status)))fail('所选功能正在生成，请等待完成',409);
     const batches=await planPrototypeBatches(selected,{ai,pages:(project.pages||[]).map(p=>typeof p==='string'?p:p.path).filter(Boolean),makeRequest});
     const runId=randomUUID();state.generations||={};state.generationRuns||={};
     const keys=selected.map(row=>{const key=generationKey(row.end,row);state.generations[key]={description:cleanPlannerDescription(row.description),status:'queued',runId,updatedAt:new Date().toISOString()};return key;});
     state.generationRuns[runId]={keys,batches,status:'running',startedAt:new Date().toISOString(),label:selected.map(row=>row.end+' / '+row.feature).join('、'),...(snapshot?{startHashes:(await snapshot(project,project.pages)).hashes}: {})};result={request:batches[0].request,count:selected.length,runId,batches};break;
    }
    default:fail('不支持此需求操作');
   }
   if(state.flowchart&&['save','edit','analyze'].includes(input.action))state={...state,flowchart:{...state.flowchart,stale:true}};
   state.version++;state.updatedAt=new Date().toISOString();delete state.legacyAvailable;delete state.legacyBinding;delete state.flowchartJob;
   if(ctx){
    state.iterationId=project.iterationId;
    if(input.action==='apply-generation'||recoveryAttempts){
     const completed=state.generationRuns[input.runId];let persisted=false;
     for(let attempt=0;attempt<5;attempt++){
      const fresh=await context(project),current=fresh.iteration.planner||state;
      const target=current.generationRuns?.[input.runId]?.batches?.find(b=>b.id===input.batchId);
      if(recoveryAttempts){for(const [id,token]of recoveryAttempts)if(current.generationRuns?.[input.runId]?.batches?.find(b=>b.id===id)?.attemptId!==token)fail('生成轮次已更新，请刷新查看',409);}
      else if(!target||target.attemptId!==input.attemptId)fail('生成轮次已过期，请刷新查看已保存页面',409);
      state={...current,version:current.version+1,updatedAt:new Date().toISOString(),generationRuns:{...current.generationRuns,[input.runId]:completed},generations:{...current.generations}};
      for(const b of completed.batches)for(const itemKey of b.keys)if(state.generations[itemKey]?.runId===input.runId)state.generations[itemKey]={...state.generations[itemKey],status:b.status,updatedAt:state.updatedAt};
      try{const saved=await store.mutate(project,{action:'planner',id:project.iterationId,version:fresh.saved.version,planner:state});state={...state,legacyAvailable:false,legacyBinding:legacyPlannerBinding(saved)};persisted=true;break;}
      catch(error){if(error.statusCode!==409||attempt===4)throw error;}
     }
     if(!persisted)fail('保存状态更新失败，请重试',409);
    }else{const saved=await store.mutate(project,{action:'planner',id:project.iterationId,version:ctx.saved.version,planner:state,claimLegacy:input.action==='import-legacy'});state={...state,legacyAvailable:false,legacyBinding:legacyPlannerBinding(saved)};}
   }
   else{await mkdir(folder,{recursive:true});const temp=key+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(state),{mode:0o600});await rename(temp,key);}
   if(input.action==='apply-generation'){const cached=appliedGenerations.get(JSON.stringify([key,input.runId,input.batchId,input.attemptId]));if(cached)cached.persisted=true;}
   if(recoveryAttempts)for(const b of state.generationRuns[input.runId].batches)if(b.status==='done'){const cached=appliedGenerations.get(JSON.stringify([key,input.runId,b.id,b.attemptId]));if(cached)cached.persisted=true;}
   if(flowchartJob){flowchartJob.status='done';flowchartJob.finishedAt=new Date().toISOString();}
   return result?{...result,state}:state;
  });queues.set(key,next);
  try{const output=await next;return output?.state?{...output,state:withFlowchartJob(project,output.state)}:Array.isArray(output?.ends)?withFlowchartJob(project,output):output;}
  catch(error){if(flowchartJob){flowchartJob.status='failed';flowchartJob.finishedAt=new Date().toISOString();flowchartJob.error=String(error.message||'流程图生成失败，请重试').slice(0,6000);}throw error;}
  finally{if(generating)flowchartPending.delete(key);if(queues.get(key)===next)queues.delete(key);}
 }
 return {read,readFlowchart,change};
}
