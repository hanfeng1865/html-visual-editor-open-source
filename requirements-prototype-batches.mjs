import {randomUUID} from 'node:crypto';
import {generationKey,cleanPlannerDescription} from './requirements-planner-policy.mjs';
const fail=message=>{throw Object.assign(new Error(message),{statusCode:502});};
export function validatePrototypePlan(raw,selected,pages=[]){
 if(!raw||!Array.isArray(raw.batches)||!raw.batches.length)fail('原型分批方案无效：缺少批次');
 const ids=new Set(),covered=new Set(),allowed=new Set(selected.map(r=>r.id));
 for(const b of raw.batches){
  if(typeof b.id!=='string'||!b.id.trim()||b.id.length>100||ids.has(b.id)||typeof b.label!=='string'||!b.label.trim()||b.label.length>200||!Array.isArray(b.featureIds)||!b.featureIds.length||!Array.isArray(b.dependsOn)||new Set(b.dependsOn).size!==b.dependsOn.length)fail('原型分批方案无效：批次信息不完整');
  if(b.dependsOn.some(id=>!ids.has(id)))fail('原型分批方案无效：依赖必须指向前面的批次');
  if(b.entry!==undefined&&b.entry!==null&&(typeof b.entry!=='string'||!pages.includes(b.entry)))fail('原型分批方案无效：目标页面不存在');
  for(const id of b.featureIds){if(!allowed.has(id)||covered.has(id))fail('原型分批方案无效：功能重复或不在选择范围');covered.add(id);}
  ids.add(b.id);
 }
 if(covered.size!==allowed.size)fail('原型分批方案无效：遗漏所选功能');
 return raw.batches;
}
export async function planPrototypeBatches(selected,{ai,pages=[],makeRequest}){
 const raw=selected.length===1?{batches:[{id:'batch-1',label:selected[0].feature,featureIds:[selected[0].id],dependsOn:[]}]}:await ai.discussRequirements({instruction:'你负责原型生成的语义分批。只返回 JSON {batches:[{id,label,featureIds,dependsOn,entry?}]}。每个所选功能恰好出现一次，将相关列表入口、表单、提交和反馈按完整操作闭环合为一批；同一批不等于同一屏，列表、新增、详情和编辑仍按任务分成独立页面状态，不能为合批而同时展开。按业务依赖排序，dependsOn只能引用之前的批次。entry可省略，若指定必须是现有页面路径；它表示承载文件，不限制该文件内合理的页面切换。每批完整需求生成请求不得超过12000字符，不能删减需求。',task:{type:'prototype-batches',features:selected,pages}});
 const plan=validatePrototypePlan(raw,selected,pages);
 const roadmap=plan.map(b=>b.label).join(' → ');
 return plan.map(b=>{
  const rows=selected.filter(r=>b.featureIds.includes(r.id));
  const request=(b.entry?`本批目标承载文件：${b.entry}。复用该现有文件，按用户操作阶段组织多个页面状态和进入、返回路径，保留其余内容；不能将承载文件理解为所有功能必须同时展示在一屏。\n`:'')+`本批：${b.label}。整体路线：${roadmap}。仅实现本批范围，保留之前已完成批次、共享导航和业务数据；后续尚未实现的功能不能放置可点击但无结果的入口。\n`+makeRequest(rows);
  if(request.length>12000)fail('原型分批方案中单批内容超过12000字符，请缩小所选功能范围后重试');
  return {id:b.id,attemptId:randomUUID(),label:b.label,keys:rows.map(r=>generationKey(r.end,r)),featureIds:[...b.featureIds],request,dependsOn:[...b.dependsOn],entry:b.entry||null,status:'queued'};
 });
}
export function settlePrototypeRun(job){
 let changed=true;while(changed){changed=false;for(const b of job.batches)if(b.status==='queued'&&b.dependsOn.some(id=>['failed','blocked'].includes(job.batches.find(x=>x.id===id)?.status))){b.status='blocked';b.error='依赖批次未完成';changed=true;}}
 const terminal=job.batches.every(b=>['done','failed','blocked'].includes(b.status));
 job.status=terminal?(job.batches.every(b=>b.status==='done')?'done':job.batches.some(b=>b.status==='done')?'partial':'failed'):'running';
 job.error=job.batches.filter(b=>b.status==='failed'&&b.error).map(b=>b.error).join('；').slice(0,6000);
 job.pages=[...new Set(job.batches.flatMap(b=>b.pages||[]))];
 if(terminal)job.finishedAt=new Date().toISOString();
}
