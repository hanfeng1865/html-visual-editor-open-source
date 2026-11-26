import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequirementsStore} from '../requirements-store.mjs';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
async function setup(t){
 const root=await mkdtemp(join(tmpdir(),'iterations-'));t.after(()=>rm(root,{recursive:true,force:true}));
 let hashes={'index.html':'old'};const snapshot=async()=>({hashes,files:{'index.html':'html'}});
 const project={root:join(root,'project'),pages:['index.html'],entry:'index.html'};
 const store=createRequirementsStore(root,{snapshot});
 const ai={discussRequirements:async()=>({summary:'购物',risks:[],questions:['配送时间？'],ends:[{name:'后台管理端',rows:[{module:'订单',feature:'订单查询',description:'按日期查订单'}]}]})};
 const planner=createRequirementsPlanner(root,{ai,store,snapshot});
 async function create(name){const s=await store.read(project);const next=await store.mutate(project,{version:s.version,action:'create',name,scene:'new',scope:'unknown',pages:[],note:''});const id=next.iterations.at(-1).id;await store.mutate(project,{version:next.version,action:'start',id});return {...project,iterationId:id};}
 async function action(p,action,extra={}){const s=await planner.read(p);return planner.change(p,{version:s.version,action,...extra});}
 return {project,store,planner,ai,create,action,setHashes(v){hashes=v;}};
}
test('iteration checklists remain separate and survive reload',async t=>{
 const f=await setup(t),a=await f.create('A'),b=await f.create('B');
 await f.action(a,'save',{description:'A 的目标',images:[]});
 assert.equal((await f.planner.read(b)).description,'');
 assert.equal((await f.planner.read(a)).description,'A 的目标');
 assert.equal((await f.store.read(a)).iterations.find(i=>i.id===a.iterationId).planner.description,'A 的目标');
});
test('completed iteration rejects checklist writes',async t=>{
 const f=await setup(t),a=await f.create('A');let s=await f.store.read(a);
 await f.store.mutate(a,{version:s.version,action:'finish',id:a.iterationId});
 await assert.rejects(f.action(a,'save',{description:'不能写',images:[]}),/重新打开|已完成/);
});
test('generation records changed pages and blocks finish while running',async t=>{
 const f=await setup(t),a=await f.create('A');await f.action(a,'save',{description:'订单',images:[]});
 await f.action(a,'analyze');let s=await f.action(a,'confirm',{acceptPending:true});
 const job=await f.action(a,'start-generation',{ids:[s.ends[0].rows[0].id]});
 s=await f.store.read(a);await assert.rejects(f.store.mutate(a,{version:s.version,action:'finish',id:a.iterationId}),/生成/);
 for(const phase of ['running','verifying','saving'])await f.action(a,'generation-phase',{runId:job.runId,batchId:job.batches[0].id,attemptId:job.batches[0].attemptId,phase});
 f.setHashes({'index.html':'new'});await f.action(a,'finish-generation',{runId:job.runId,batchId:job.batches[0].id,attemptId:job.batches[0].attemptId,success:true});
 const it=(await f.store.read(a)).iterations.find(i=>i.id===a.iterationId);
 assert.deepEqual(it.generatedPages,['index.html']);assert.equal(it.planner.generations[Object.keys(it.planner.generations)[0]].status,'done');
});
test('legacy import is explicit and cannot overwrite a checklist',async t=>{
 const f=await setup(t);await f.action(f.project,'save',{description:'旧内容',images:[]});const a=await f.create('A');
 assert.equal((await f.planner.read(a)).description,'');await f.action(a,'import-legacy');
 assert.equal((await f.planner.read(a)).description,'旧内容');
 await assert.rejects(f.action(a,'import-legacy'),/已有|已经/);
 assert.equal((await f.planner.read(f.project)).description,'旧内容');
});
test('generation cannot mix the changed pages of two iterations',async t=>{
 const f=await setup(t),a=await f.create('A'),b=await f.create('B');
 for(const p of [a,b]){await f.action(p,'save',{description:'订单',images:[]});await f.action(p,'analyze');await f.action(p,'confirm',{acceptPending:true});}
 let s=await f.planner.read(a);await f.action(a,'start-generation',{ids:[s.ends[0].rows[0].id]});
 s=await f.planner.read(b);await assert.rejects(f.action(b,'start-generation',{ids:[s.ends[0].rows[0].id]}),/其他迭代/);
});
test('finished iteration archives the exact checklist and retains it after reopening',async t=>{
 const f=await setup(t),a=await f.create('A');await f.action(a,'save',{description:'完成前的需求',images:[]});
 let s=await f.store.read(a);s=await f.store.mutate(a,{version:s.version,action:'finish',id:a.iterationId});
 assert.equal(s.iterations[0].completions[0].planner.description,'完成前的需求');
 s=await f.store.mutate(a,{version:s.version,action:'reopen',id:a.iterationId});await f.action(a,'save',{description:'重新打开后的需求',images:[]});
 assert.equal((await f.store.read(a)).iterations[0].completions[0].planner.description,'完成前的需求');
});

test('old requirements can be assigned to only one iteration, including after deleting its owner',async t=>{
 const f=await setup(t);await f.action(f.project,'save',{description:'原有需求',images:[]});const a=await f.create('迭代1'),b=await f.create('迭代2');
 await f.action(a,'import-legacy');
 const other=await f.planner.read(b);assert.equal(other.legacyAvailable,false);assert.equal(other.legacyBinding.iterationId,a.iterationId);assert.equal(other.legacyBinding.name,'迭代1');assert.equal(other.ends.length,0);
 await assert.rejects(f.action(b,'import-legacy'),/已归属/);
 const saved=await f.store.read(a);await f.store.mutate(a,{action:'delete',id:a.iterationId,version:saved.version,confirmed:true});
 await assert.rejects(f.action(b,'import-legacy'),/已归属/);
});
test('concurrent old requirement assignments cannot create duplicate owners',async t=>{
 const f=await setup(t);await f.action(f.project,'save',{description:'唯一旧需求',images:[]});const a=await f.create('A'),b=await f.create('B');
 const results=await Promise.allSettled([f.action(a,'import-legacy'),f.action(b,'import-legacy')]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal((await f.store.read(a)).iterations.filter(i=>i.planner?.importedAt).length,1);
});
test('binding preserves completed legacy generation progress and returns the selected iteration identity',async t=>{
 const f=await setup(t);await f.action(f.project,'save',{description:'旧订单',images:[]});await f.action(f.project,'analyze');let s=await f.action(f.project,'confirm',{acceptPending:true});
 const run=await f.action(f.project,'start-generation',{ids:[s.ends[0].rows[0].id]});for(const phase of ['running','verifying','saving'])await f.action(f.project,'generation-phase',{runId:run.runId,batchId:run.batches[0].id,attemptId:run.batches[0].attemptId,phase});await f.action(f.project,'finish-generation',{runId:run.runId,batchId:run.batches[0].id,attemptId:run.batches[0].attemptId,success:true});const a=await f.create('A');
 s=await f.action(a,'import-legacy');assert.equal(s.iterationId,a.iterationId);assert.equal(Object.values(s.generations).filter(g=>g.status==='done').length,1);
});

test('overview changes share the requirement description while preserving checklist and document',async t=>{
 const f=await setup(t),a=await f.create('A');await f.action(a,'save',{description:'旧目标',images:[]});await f.action(a,'analyze');await f.action(a,'confirm',{acceptPending:true});
 let s=await f.store.read(a);s=await f.store.mutate(a,{action:'document',id:a.iterationId,version:s.version,document:'# 已确认正文'});
 const old=s.iterations[0].planner;
 s=await f.store.mutate(a,{action:'metadata',id:a.iterationId,version:s.version,name:'本轮新名称',note:'新的目标与需求'});
 const it=s.iterations[0];assert.equal(it.planner.description,'新的目标与需求');assert.equal(it.note,it.planner.description);assert.equal(it.planner.confirmed,false);assert.equal(it.planner.analyzed,false);assert.ok(it.planner.version>old.version);assert.deepEqual(it.planner.ends,old.ends);assert.equal(it.document,'# 已确认正文');assert.equal(it.documentNeedsUpdate,true);
 await assert.rejects(f.planner.change(a,{action:'confirm',version:old.version,acceptPending:true}),/更新/);
});
test('editing the planner also updates the overview, while renaming alone keeps confirmation',async t=>{
 const f=await setup(t),a=await f.create('A');await f.action(a,'save',{description:'同一份需求',images:[]});await f.action(a,'analyze');await f.action(a,'confirm',{acceptPending:true});
 let s=await f.store.read(a);assert.equal(s.iterations[0].note,'同一份需求');
 s=await f.store.mutate(a,{action:'metadata',id:a.iterationId,version:s.version,name:'只改名称'});assert.equal(s.iterations[0].planner.confirmed,true);
});
test('changed requirements invalidate old AI document proposals without overwriting accepted text',async t=>{
 const f=await setup(t),a=await f.create('A');await f.action(a,'save',{description:'旧目标',images:[]});let s=await f.store.read(a);
 s=await f.store.mutate(a,{action:'aiResult',id:a.iterationId,version:s.version,reviewBeforeApply:true,result:{reply:'草稿',document:'# 旧目标对应文档'}});const id=s.iterations[0].documentReviews[0].id;
 s=await f.store.mutate(a,{action:'metadata',id:a.iterationId,version:s.version,note:'目标已变化'});
 assert.equal(s.iterations[0].documentReviews[0].status,'outdated');
 await assert.rejects(f.store.mutate(a,{action:'acceptReview',id:a.iterationId,version:s.version,reviewId:id}),/失效/);
});
test('apply-generation keeps concurrent document writes and retries state persistence without applying twice',async t=>{
 const f=await setup(t),p=await f.create('保存冲突');await f.action(p,'save',{description:'订单',images:[]});await f.action(p,'analyze');let s=await f.action(p,'confirm',{acceptPending:true});const run=await f.action(p,'start-generation',{ids:[s.ends[0].rows[0].id]}),batch=run.batches[0],tracking={runId:run.runId,batchId:batch.id,attemptId:batch.attemptId};
 for(const phase of ['running','verifying','saving'])await f.action(p,'generation-phase',{...tracking,phase});let writes=0;
 f.ai.apply=async()=>{writes++;const current=await f.store.read(p);await f.store.mutate(p,{action:'document',id:p.iterationId,version:current.version,document:'并行保存的文档'});f.setHashes({'index.html':'saved'});return {revision:'saved'};};
 const mutate=f.store.mutate;let conflicts=2;f.store.mutate=async(project,input)=>{if(input.action==='planner'&&conflicts-->0)throw Object.assign(new Error('版本冲突'),{statusCode:409});return mutate(project,input);};
 const result=await f.action(p,'apply-generation',{...tracking,proposalId:'proposal',verified:true});assert.equal(result.saved.revision,'saved');assert.equal(writes,1);assert.equal((await f.store.read(p)).iterations.find(i=>i.id===p.iterationId).document,'并行保存的文档');assert.equal(result.state.generationRuns[run.runId].status,'done');
 const replay=await f.action(p,'apply-generation',{...tracking,proposalId:'proposal',verified:true});assert.equal(replay.saved.revision,'saved');assert.equal(writes,1);
});
test('failed completion persistence can be retried after source save without reapplying or being marked failed',async t=>{
 const f=await setup(t),p=await f.create('恢复保存');await f.action(p,'save',{description:'订单',images:[]});await f.action(p,'analyze');let s=await f.action(p,'confirm',{acceptPending:true});const run=await f.action(p,'start-generation',{ids:[s.ends[0].rows[0].id]}),batch=run.batches[0],tracking={runId:run.runId,batchId:batch.id,attemptId:batch.attemptId};for(const phase of ['running','verifying','saving'])await f.action(p,'generation-phase',{...tracking,phase});let writes=0;f.ai.apply=async()=>{writes++;return {revision:'saved'};};const mutate=f.store.mutate;f.store.mutate=async(project,input)=>{if(input.action==='planner')throw Object.assign(new Error('状态保存冲突'),{statusCode:409});return mutate(project,input);};
 await assert.rejects(f.action(p,'apply-generation',{...tracking,proposalId:'p',verified:true}),/冲突/);assert.equal(writes,1);await assert.rejects(f.action(p,'finish-generation',{...tracking,success:false}),/已保存/);
 f.store.mutate=mutate;const recovered=await f.action(p,'interrupted-generation',{runId:run.runId});assert.equal(writes,1);assert.equal(recovered.generationRuns[run.runId].status,'done');const result=await f.action(p,'apply-generation',{...tracking,proposalId:'p',verified:true});assert.equal(result.saved.revision,'saved');assert.equal(writes,1);
});
test('interrupted recovery retains cached applied batch and retries only remaining failed batches',async t=>{
 const f=await setup(t),p=await f.create('部分恢复');await f.action(p,'save',{description:'订单',images:[]});await f.action(p,'analyze');let s=await f.planner.read(p);s.ends[0].rows.push({module:'订单',feature:'订单提交',description:'提交完整订单'},{module:'订单',feature:'订单反馈',description:'显示提交结果'});s=await f.action(p,'edit',{ends:s.ends});s=await f.action(p,'confirm',{acceptPending:true});f.ai.discussRequirements=async input=>({batches:input.task.features.map((r,i)=>({id:'b'+i,label:r.feature,featureIds:[r.id],dependsOn:i===2?['b1']:[]}))});const run=await f.action(p,'start-generation',{ids:s.ends[0].rows.map(r=>r.id)}),batch=run.batches[0],tracking={runId:run.runId,batchId:batch.id,attemptId:batch.attemptId};for(const phase of ['running','verifying','saving'])await f.action(p,'generation-phase',{...tracking,phase});let writes=0;f.ai.apply=async()=>{writes++;f.setHashes({'index.html':'saved'});return {revision:'saved'};};const mutate=f.store.mutate;f.store.mutate=async(project,input)=>{if(input.action==='planner')throw Object.assign(new Error('冲突'),{statusCode:409});return mutate(project,input);};await assert.rejects(f.action(p,'apply-generation',{...tracking,proposalId:'p',verified:true}),/冲突/);f.store.mutate=mutate;
 const recovered=await f.action(p,'interrupted-generation',{runId:run.runId}),job=recovered.generationRuns[run.runId];assert.equal(writes,1);assert.equal(job.status,'partial');assert.equal(job.batches[0].status,'done');assert.equal(job.batches[0].appliedProposalId,'p');assert.deepEqual(job.pages,['index.html']);assert.ok(job.batches.slice(1).every(b=>b.status==='failed'));const retried=await f.action(p,'retry-generation',{runId:run.runId});assert.deepEqual(retried.batches.map(b=>b.id),['b1','b2']);assert.equal(writes,1);
});
