import test from 'node:test';
import assert from 'node:assert/strict';
import {validatePrototypePlan} from '../requirements-prototype-batches.mjs';
const rows=[{id:'a'},{id:'b'}];
test('plan covers selected features exactly and only backward dependencies',()=>{
 assert.throws(()=>validatePrototypePlan({batches:[{id:'x',label:'X',featureIds:['a'],dependsOn:[]}]},rows));
 assert.throws(()=>validatePrototypePlan({batches:[{id:'x',label:'X',featureIds:['a','b'],dependsOn:['x']}]},rows));
 assert.equal(validatePrototypePlan({batches:[{id:'x',label:'X',featureIds:['a'],dependsOn:[]},{id:'y',label:'Y',featureIds:['b'],dependsOn:['x']}]},rows).length,2);
});
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
async function fixture(t,options={}){
 const root=await mkdtemp(join(tmpdir(),'batches-'));t.after(()=>rm(root,{recursive:true,force:true}));let hashes={'index.html':'0'};
 const ai={apply:options.apply|| (async()=>({revision:'saved'})),async discussRequirements(input){if(input.task.type==='prototype-batches')return {batches:input.task.features.map((r,i)=>({id:'b'+i,label:r.feature,featureIds:[r.id],dependsOn:i===2?['b1']:[]}))};return {summary:'概述',risks:[],questions:[],ends:[{name:'用户端',rows:[0,1,2].map(i=>({module:'业务',feature:'功能'+i,description:'完整规则'+i}))}]};}};
 const service=createRequirementsPlanner(root,{ai,snapshot:async()=>({hashes:{...hashes}})}),project={root,pages:['index.html']};let state=await service.change(project,{action:'save',version:0,description:'需求',images:[]});state=await service.change(project,{action:'analyze',version:state.version});state=await service.change(project,{action:'confirm',version:state.version});const start=await service.change(project,{action:'start-generation',version:state.version,ids:state.ends[0].rows.map(r=>r.id)});
 return {service,project,start,change:async input=>{const current=await service.read(project);return service.change(project,{runId:start.runId,attemptId:current.generationRuns[start.runId].batches?.find(b=>b.id===input.batchId)?.attemptId,...input});},hash(value){hashes['index.html']=value;}};
}
test('phases persist independent of checklist version; partial pages and blocked descendants retry only unfinished batches',async t=>{
 const c=await fixture(t);assert.equal(c.start.batches.length,3);
 await assert.rejects(c.change({action:'generation-phase',batchId:'b2',phase:'running'}),/依赖/);
 let s=await c.change({action:'generation-phase',batchId:'b0',phase:'running',version:-1});
 await assert.rejects(c.change({action:'generation-phase',batchId:'b1',phase:'running'}),/等待/);
 s=await c.change({action:'generation-phase',batchId:'b0',phase:'verifying'});assert.equal(s.generationRuns[c.start.runId].batches[0].status,'verifying');
 await c.change({action:'generation-phase',batchId:'b0',phase:'saving'});c.hash('1');s=await c.change({action:'finish-generation',batchId:'b0',success:true});assert.equal(s.generationRuns[c.start.runId].status,'running');
 await c.change({action:'generation-phase',batchId:'b1',phase:'running'});s=await c.change({action:'finish-generation',batchId:'b1',success:false});let job=s.generationRuns[c.start.runId];assert.equal(job.status,'partial');assert.deepEqual(job.pages,['index.html']);assert.equal(job.batches[2].status,'blocked');
 await assert.rejects(c.change({action:'retry-generation',version:0}),/其他窗口/);
 const retry=await c.change({action:'retry-generation',version:s.version});assert.deepEqual(retry.batches.map(b=>b.id),['b1','b2']);assert.equal(retry.state.generationRuns[c.start.runId].batches[0].status,'done');
 await assert.rejects(c.change({action:'retry-generation',version:retry.state.version}),/仍在进行/);
 s=await c.change({action:'interrupted-generation'});assert.equal(s.generationRuns[c.start.runId].status,'partial');assert.equal(s.generationRuns[c.start.runId].batches[0].status,'done');
});
test('retry refuses changed or deleted requirements',async t=>{const c=await fixture(t);let s=await c.change({action:'interrupted-generation'});s.ends[0].rows[0].description='修改规则';s=await c.change({action:'edit',version:s.version,ends:s.ends});await assert.rejects(c.change({action:'retry-generation',version:s.version}),/修改、删除/);});
test('invalid plans reject duplicate, foreign IDs and nonexistent entry',()=>{
 for(const b of [{id:'x',label:'X',featureIds:['a','a','b'],dependsOn:[]},{id:'x',label:'X',featureIds:['a','z'],dependsOn:[]},{id:'x',label:'X',featureIds:['a','b'],dependsOn:[],entry:'missing.html'}])assert.throws(()=>validatePrototypePlan({batches:[b]},rows,['index.html']));
});
import {planPrototypeBatches} from '../requirements-prototype-batches.mjs';
test('a generation batch and target file do not collapse list and create into one screen',async()=>{
 let instruction;
 const selected=[{id:'a',feature:'学生列表'},{id:'b',feature:'新增学生'}];
 const batches=await planPrototypeBatches(selected,{pages:['index.html'],ai:{async discussRequirements(input){instruction=input.instruction;return {batches:[{id:'students',label:'学生管理',featureIds:['a','b'],dependsOn:[],entry:'index.html'}]};}},makeRequest:rows=>rows.map(row=>row.feature).join('、')});
 assert.match(instruction,/同一批.*不.*同一屏/);
 assert.match(batches[0].request,/目标承载文件：index.html/);
 assert.match(batches[0].request,/多个页面状态/);
 assert.doesNotMatch(batches[0].request,/请在该现有页面实现本批功能/);
 assert.deepEqual(batches[0].featureIds,['a','b']);
});
test('single feature bypasses grouping and full descriptions never truncate to fit',async()=>{
 const selected=[{id:'a',end:'用户端',module:'业务',feature:'表单',description:'规则'.repeat(3000)}];let called=false;
 const batches=await planPrototypeBatches(selected,{ai:{discussRequirements(){called=true;}},makeRequest:rows=>rows[0].description});assert.equal(called,false);assert.ok(batches[0].request.includes(selected[0].description));
 await assert.rejects(planPrototypeBatches([{...selected[0],description:'规'.repeat(12000)}],{ai:{},makeRequest:rows=>rows[0].description}),/超过12000/);
});
test('saving is required before a batch can succeed',async t=>{const c=await fixture(t);await assert.rejects(c.change({action:'finish-generation',batchId:'b0',success:true}),/校验和保存/);assert.equal((await c.service.read(c.project)).generationRuns[c.start.runId].batches[0].status,'queued');});
test('retry refuses changed completed prerequisites even after reconfirmation',async t=>{
 const c=await fixture(t);for(const phase of ['running','verifying','saving'])await c.change({action:'generation-phase',batchId:'b0',phase});await c.change({action:'finish-generation',batchId:'b0',success:true});let s=await c.change({action:'interrupted-generation'});s.ends[0].rows[0].description+='新规则';s=await c.change({action:'edit',version:s.version,ends:s.ends});s=await c.change({action:'confirm',version:s.version});await assert.rejects(c.change({action:'retry-generation',version:s.version}),/修改、删除/);
});
test('whole-run cancellation retains completed rows and pages, and cannot bypass saving',async t=>{
 const c=await fixture(t);await assert.rejects(c.change({action:'finish-generation',success:true}),/逐批|批次/);
 for(const phase of ['running','verifying','saving'])await c.change({action:'generation-phase',batchId:'b0',phase});c.hash('saved');let s=await c.change({action:'finish-generation',batchId:'b0',success:true});
 s=await c.change({action:'finish-generation',success:false,error:'用户停止'});const job=s.generationRuns[c.start.runId];assert.equal(job.status,'partial');assert.deepEqual(job.pages,['index.html']);assert.equal(job.batches[0].status,'done');assert.equal(s.generations[job.batches[0].keys[0]].status,'done');assert.equal(job.batches[1].error,'用户停止');
});
test('attempt tokens invalidate all delayed callbacks from an interrupted and retried attempt',async t=>{
 const c=await fixture(t),old=c.start.batches[0].attemptId;assert.ok(old);await c.change({action:'interrupted-generation'});let s=await c.service.read(c.project);const retry=await c.change({action:'retry-generation',version:s.version});assert.notEqual(retry.batches[0].attemptId,old);
 s=await c.service.read(c.project);for(const input of [{action:'generation-phase',phase:'running'},{action:'finish-generation',success:false},{action:'finish-generation',success:true}]){await assert.rejects(c.change({...input,batchId:'b0',attemptId:old}),/过期|轮次/);assert.deepEqual(await c.service.read(c.project),s);}
});
test('target entry is present in the actual model request',async()=>{
 const batches=await planPrototypeBatches([{id:'a',end:'端',module:'模块',feature:'功能',description:'完整规则'},{id:'b',end:'端',module:'模块',feature:'另一个功能',description:'另一个完整规则'}],{ai:{async discussRequirements(){return {batches:[{id:'x',label:'现有页面',featureIds:['a','b'],dependsOn:[],entry:'index.html'}]};}},pages:['index.html'],makeRequest:rows=>rows.map(r=>r.description).join('\n')});assert.match(batches[0].request,/本批目标承载文件：index.html/);
});
import {writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
test('true legacy runs with no batches retain no-batch finish compatibility',async t=>{
 const c=await fixture(t),state=await c.service.read(c.project);delete state.generationRuns[c.start.runId].batches;
 const file=join(c.project.root,'.editor-workspaces','requirements-planner',createHash('sha256').update(c.project.root).digest('hex')+'.json');await writeFile(file,JSON.stringify(state));
 const s=await c.change({action:'finish-generation',success:true});assert.equal(s.generationRuns[c.start.runId].status,'done');assert.ok(Object.values(s.generations).every(r=>r.status==='done'));
});
test('recovery immediately invalidates tokens and omitting a token cannot change phases',async t=>{
 const c=await fixture(t),old=c.start.batches[0].attemptId;await assert.rejects(c.change({action:'generation-phase',batchId:'b0',phase:'running',attemptId:undefined}),/轮次/);
 await c.change({action:'interrupted-generation'});const state=await c.service.read(c.project);for(const success of [true,false])await assert.rejects(c.change({action:'finish-generation',batchId:'b0',attemptId:old,success}),/轮次/);assert.deepEqual(await c.service.read(c.project),state);
});
test('serialized apply refuses old attempts and replays a saved result without a second write',async t=>{
 let writes=0;const c=await fixture(t,{apply:async()=>{writes++;return {revision:'new'};}}),old=c.start.batches[0].attemptId;
 await c.change({action:'interrupted-generation'});let s=await c.service.read(c.project);await c.change({action:'retry-generation',version:s.version});
 await assert.rejects(c.change({action:'apply-generation',batchId:'b0',attemptId:old,proposalId:'p',verified:true}),/轮次/);assert.equal(writes,0);
 for(const phase of ['running','verifying','saving'])await c.change({action:'generation-phase',batchId:'b0',phase});
 const first=await c.change({action:'apply-generation',batchId:'b0',proposalId:'p',verified:true});assert.equal(first.saved.revision,'new');assert.equal(first.state.generationRuns[c.start.runId].batches[0].status,'done');
 const replay=await c.change({action:'apply-generation',batchId:'b0',proposalId:'p',verified:true});assert.deepEqual(replay.saved,first.saved);assert.equal(writes,1);
});
test('apply keeps recovery serialized and failed writes never mark a batch done',async t=>{
 let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);const c=await fixture(t,{apply:async()=>{entered();await gate;return {revision:'new'};}});
 for(const phase of ['running','verifying','saving'])await c.change({action:'generation-phase',batchId:'b0',phase});const applying=c.change({action:'apply-generation',batchId:'b0',proposalId:'p',verified:true});await started;const recovery=c.change({action:'interrupted-generation'});release();await applying;const recovered=await recovery;assert.equal(recovered.generationRuns[c.start.runId].batches[0].status,'done');
 const d=await fixture(t,{apply:async()=>{throw new Error('写入失败');}});for(const phase of ['running','verifying','saving'])await d.change({action:'generation-phase',batchId:'b0',phase});await assert.rejects(d.change({action:'apply-generation',batchId:'b0',proposalId:'p',verified:true}),/写入失败/);assert.equal((await d.service.read(d.project)).generationRuns[d.start.runId].batches[0].status,'saving');
});
