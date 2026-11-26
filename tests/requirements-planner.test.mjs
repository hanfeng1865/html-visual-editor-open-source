import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';

const result=()=>({summary:'已按业务流程整理',risks:[],questions:[],ends:[{name:'用户端',rows:[{module:'个人中心',feature:'个人资料',description:'查看和修改昵称',supplement:false},{module:'课程管理',feature:'课程选购',description:'选择课程并提交订单',supplement:false}]},{name:'后台管理端',rows:[{module:'课程管理',feature:'基本信息管理',description:'添加、编辑和上下架课程',supplement:true}]}]});
test('mobile layout guidance follows only the selected ends for mini programs, apps, mobile and H5',async t=>{
 const c=await fixture(t),names=['客服小程序端','客户APP端','销售移动端','客户手机端','客户H5端','后台管理端','APP运营后台'];
 c.output={summary:'多端业务',risks:[],questions:[],ends:names.map(name=>({name,rows:[{module:'报备',feature:'查看记录',description:'查看本人记录并进入详情'}]}))};
 let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'confirm'});
 for(const end of state.ends){
  const handoff=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[end.rows[0].id]});
  if(end.name.includes('后台'))assert.doesNotMatch(handoff.request,/本批移动端：/);
  else{assert.ok(handoff.request.includes('本批移动端：'+end.name));assert.match(handoff.request,/375[–—-]430/);assert.match(handoff.request,/首屏/);assert.match(handoff.request,/44px/);assert.match(handoff.request,/卡片/);assert.match(handoff.request,/列表.*点击.*新增.*独立页面/);assert.match(handoff.request,/取消.*不.*记录/);assert.match(handoff.request,/筛选.*滚动位置/);assert.match(handoff.request,/校验失败.*留在表单/);}
 }
 const mixed=await c.service.change(c.project,{version:state.version,action:'handoff',ids:state.ends.flatMap(end=>end.rows.map(row=>row.id))});
 assert.match(mixed.request,/其他端.*各自/);
});
test('single-feature generation keeps mobile task separation without a grouping request',async t=>{
 const c=await fixture(t);
 c.output={summary:'学生管理',risks:[],questions:[],ends:[{name:'教师手机端',rows:[{module:'学生管理',feature:'学生列表与新增',description:'查看学生列表，新增学生并查看详情'}]}]};
 let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'confirm'});
 const job=await c.service.change(c.project,{version:state.version,action:'start-generation',ids:[state.ends[0].rows[0].id]});
 assert.equal(job.batches.length,1);assert.match(job.batches[0].request,/列表.*点击.*新增.*独立页面/);
 assert.match(job.batches[0].request,/同一个 HTML 文件.*多个页面状态/);
 assert.match(job.batches[0].request,/首次进入.*新增.*取消.*保存.*详情.*返回/);
});
async function fixture(t){const root=await mkdtemp(join(tmpdir(),'planner-'));t.after(()=>rm(root,{recursive:true,force:true}));let output=result(),last;const ai={async discussRequirements(input){last=input;return structuredClone(output);}};const service=createRequirementsPlanner(root,{ai});const project={root:join(root,'project')};return {service,project,get last(){return last;},set output(value){output=value;},async start(){let state=await service.change(project,{version:0,action:'save',description:'课程选购',images:[]});return service.change(project,{version:state.version,action:'analyze'});}};}
test('groups by end, orders business first, does not inject unrelated account permissions, persists and hands off only confirmed selection',async t=>{const c=await fixture(t);let state=await c.start();assert.equal(state.ends[0].rows[0].module,'课程管理');assert.equal(state.ends[1].rows.length,1);assert.equal(state.ends[1].rows[0].module,'课程管理');assert.match(c.last.instruction,/微信手机号快捷注册\/登录/);assert.deepEqual(await c.service.read(c.project),state);const id=state.ends[0].rows[0].id;await assert.rejects(c.service.change(c.project,{version:state.version,action:'handoff',ids:[id]}),/确认/);state=await c.service.change(c.project,{version:state.version,action:'confirm'});const handoff=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[id]});assert.match(handoff.request,/课程选购/);assert.doesNotMatch(handoff.request,/查看和修改昵称/);assert.match(handoff.request,/用户端/);state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});assert.equal(state.confirmed,false);});
test('pending items require explicit acknowledgement; changed input still needs analysis',async t=>{const c=await fixture(t);c.output={...result(),risks:[{warning:'接口可能不开放',judgment:'尚无授权依据',reply:'需要平台授权后才能开展。'}],questions:['司机是否独立使用移动端？']};let state=await c.start();await assert.rejects(c.service.change(c.project,{version:state.version,action:'confirm'}),/风险|待确认/);state=await c.service.change(c.project,{version:state.version,action:'save',description:'已确认司机独立使用移动端',images:[]});assert.equal(state.analyzed,false);await assert.rejects(c.service.change(c.project,{version:state.version,action:'confirm'}),/分析/);});
test('malformed output and stale writes preserve saved checklist',async t=>{const c=await fixture(t);const state=await c.start();c.output={summary:'缺失内容'};await assert.rejects(c.service.change(c.project,{version:state.version,action:'analyze'}),/格式/);assert.deepEqual(await c.service.read(c.project),state);await assert.rejects(c.service.change(c.project,{version:0,action:'save',description:'覆盖',images:[]}),/其他窗口/);await assert.rejects(c.service.change(c.project,{version:state.version,action:'edit',ends:[]}),/功能/);});
test('separate projects keep independent drafts and duplicate end tables are merged',async t=>{const c=await fixture(t);const output=result();output.ends.push({name:'后台管理端',rows:[{module:'订单管理',feature:'订单查看',description:'筛选订单并查看详情',supplement:true}]});c.output=output;const state=await c.start();assert.equal(state.ends.length,2);assert.ok(state.ends[1].rows.some(r=>r.module==='订单管理'));assert.equal((await c.service.read({root:'another'})).version,0);});

test('screenshots are validated and supplied to analysis without dropping originals',async t=>{const c=await fixture(t);const image={name:'页面.png',url:'data:image/png;base64,iVBORw0KGgo='};let state=await c.service.change(c.project,{version:0,action:'save',description:'',images:[image]});state=await c.service.change(c.project,{version:state.version,action:'analyze'});assert.deepEqual(c.last.images,[image]);assert.deepEqual(state.images,[image]);await assert.rejects(c.service.change(c.project,{version:state.version,action:'save',description:'',images:[{name:'错误',url:'https://example.com/a.png'}]}),/图片/);assert.deepEqual(await c.service.read(c.project),state);});
test('oversized handoffs fail visibly without truncating functional requirements',async t=>{const c=await fixture(t);let state=await c.start();state.ends[0].rows=Array.from({length:3},(_,i)=>({module:'订单管理',feature:'订单'+i,description:'规则'.repeat(2500)}));state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});state=await c.service.change(c.project,{version:state.version,action:'confirm'});await assert.rejects(c.service.change(c.project,{version:state.version,action:'handoff',ids:state.ends[0].rows.map(r=>r.id)}),/分批/);const result=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]});assert.ok(result.request.includes('规则'.repeat(2500)));});
test('CSV preserves multiline Chinese descriptions and escapes spreadsheet formulas',async()=>{const {plannerCSV}=await import('../requirements-planner-ui.mjs');const result=plannerCSV({rows:[{module:'=1+1',feature:'导出"订单"',description:'第一行\n第二行',supplement:true}]});assert.ok(result.startsWith('\ufeff'));assert.match(result,/"'=1\+1"/);assert.match(result,/导出""订单""/);assert.match(result,/【闭环补充】第一行\n第二行/);});

test('WeChat registration names are consistent in both feature and explanation',async t=>{const c=await fixture(t);const output=result();output.ends[0].rows.push({module:'账号入口',feature:'微信登录',description:'使用微信注册',supplement:false});c.output=output;const state=await c.start();const row=state.ends[0].rows.find(r=>r.module==='账号入口');assert.equal(row.feature,'微信手机号快捷注册/登录');assert.match(row.description,/微信手机号快捷注册\/登录/);});

 test('pending details stay in planning and do not become prototype content',async t=>{const c=await fixture(t);c.output={...result(),questions:['备份周期是多少？']};let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'confirm',acceptPending:true});assert.equal(state.confirmed,true);assert.deepEqual(state.questions,['备份周期是多少？']);const out=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]});assert.doesNotMatch(out.request,/备份周期/);assert.match(out.request,/产品界面/);assert.deepEqual((await c.service.read(c.project)).questions,['备份周期是多少？']);});
 test('scoped risks and role questions block only related functions, even after edits',async t=>{const c=await fixture(t);c.output={...result(),risks:[{warning:'不可下单',judgment:'接口未授权',reply:'需要授权',affected:[{end:'用户端',module:'课程管理'}]}],questions:[{text:'哪个角色编辑课程？',kind:'role',affected:[{end:'后台管理端',module:'课程管理'}]}]};let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});state=await c.service.change(c.project,{version:state.version,action:'confirm',acceptPending:true});await assert.rejects(c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]}),/暂不生成/);const profile=state.ends[0].rows.find(r=>r.module==='个人中心');const out=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[profile.id]});assert.match(out.request,/个人中心/);});
 test('legacy warnings stay in planning without blocking prototype design',async t=>{const c=await fixture(t);c.output={...result(),risks:[{warning:'风险',judgment:'原因',reply:'解释'}]};let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'confirm',acceptPending:true});const out=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]});assert.doesNotMatch(out.request,/原因|后续确认事项/);assert.equal((await c.service.read(c.project)).risks[0].judgment,'原因');});

test('legacy descriptions remove internal supplement markers without removing explanation',async()=>{const {cleanPlannerDescription}=await import('../requirements-planner-policy.mjs');assert.equal(cleanPlannerDescription('提供班级入口。supplement=true：学生必须有归属。'),'提供班级入口。学生必须有归属。');});

test('generation status follows saved results, survives reopen and invalidates changed requirements',async t=>{
 const c=await fixture(t);let s=await c.start();s=await c.service.change(c.project,{version:s.version,action:'confirm'});
 const row=s.ends[0].rows[0];const job=await c.service.change(c.project,{version:s.version,action:'start-generation',ids:[row.id]});
 assert.ok(job.runId);const {generationStatus}=await import('../requirements-planner-policy.mjs');
 s=await c.service.read(c.project);assert.equal(generationStatus(s,s.ends[0].name,row),'queued');
 for(const phase of ['running','verifying','saving'])await c.service.change(c.project,{action:'generation-phase',runId:job.runId,batchId:job.batches[0].id,attemptId:job.batches[0].attemptId,phase});
 s=await c.service.change(c.project,{action:'finish-generation',runId:job.runId,batchId:job.batches[0].id,attemptId:job.batches[0].attemptId,success:true});
 assert.equal(generationStatus(await c.service.read(c.project),s.ends[0].name,row),'done');
 s.ends[0].rows[0].description+=' 新规则';s=await c.service.change(c.project,{version:s.version,action:'edit',ends:s.ends});
 assert.equal(generationStatus(s,s.ends[0].name,s.ends[0].rows[0]),'stale');
});
test('failed and overlapping generations never mark unselected functions done',async t=>{
 const c=await fixture(t);let s=await c.start();s=await c.service.change(c.project,{version:s.version,action:'confirm'});
 const row=s.ends[0].rows[0];const a=await c.service.change(c.project,{version:s.version,action:'start-generation',ids:[row.id]});s=await c.service.read(c.project);
 await assert.rejects(c.service.change(c.project,{version:s.version,action:'start-generation',ids:[row.id]}),/正在生成/);
 s=await c.service.change(c.project,{action:'finish-generation',runId:a.runId,success:false});
 const {generationStatus}=await import('../requirements-planner-policy.mjs');assert.equal(generationStatus(s,s.ends[0].name,row),'failed');assert.equal(generationStatus(s,s.ends[0].name,s.ends[0].rows[1]),'pending');
 await assert.rejects(c.service.change(c.project,{action:'finish-generation',runId:'missing',success:true}),/任务/);
});

test('document-only requirements persist and supply extracted content to analysis',async t=>{const c=await fixture(t);const file=await c.service.change(c.project,{version:0,action:'parse-file',name:'需求.txt',data:Buffer.from('学生可查看课程，老师维护课程').toString('base64')});assert.equal(file.name,'需求.txt');assert.match(file.text,/老师维护课程/);let state=await c.service.change(c.project,{version:0,action:'save',description:'',images:[],files:[file]});assert.deepEqual((await c.service.read(c.project)).files,[file]);state=await c.service.change(c.project,{version:state.version,action:'analyze'});assert.match(JSON.stringify(c.last.task),/老师维护课程/);assert.match(c.last.instruction,/附件/);assert.equal(state.analyzed,true);});
test('unsupported or empty documents fail without changing the saved draft',async t=>{const c=await fixture(t);await assert.rejects(c.service.change(c.project,{version:0,action:'parse-file',name:'工具.exe',data:Buffer.from('abc').toString('base64')}),/不支持/);await assert.rejects(c.service.change(c.project,{version:0,action:'parse-file',name:'空.txt',data:''}),/空|读取/);assert.equal((await c.service.read(c.project)).version,0);});

 test('deleting an account module stays deleted and surviving selections remain valid after save',async t=>{
 const c=await fixture(t),output=result();output.ends[1].rows.push({module:'账号管理',feature:'后台账号权限设置',description:'复用已有角色',supplement:true});c.output=output;
 let state=await c.start();assert.equal(state.ends[1].rows.at(-1).description,'复用已有角色');
 const kept=state.ends[1].rows[0].id;state.ends[1].rows.pop();
 state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});
 assert.equal(state.ends[1].rows.length,1);assert.equal(state.ends[1].rows[0].id,kept);
 state=await c.service.change(c.project,{version:state.version,action:'confirm'});
 const handoff=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[kept]});assert.doesNotMatch(handoff.request,/账号管理/);
 assert.equal((await c.service.read(c.project)).ends[1].rows.length,1);
 });
 test('a focused iteration can omit the backend and explicitly remove it',async t=>{
 const c=await fixture(t);c.output={...result(),ends:[result().ends[0]]};let state=await c.start();assert.equal(state.ends.length,1);
 state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});assert.equal(state.ends.length,1);
 });

test('generation history preserves selected feature names, timestamps and failure reasons after reopening',async t=>{
 const c=await fixture(t);let state=await c.start();state=await c.service.change(c.project,{version:state.version,action:'confirm'});
 const row=state.ends[0].rows[0],run=await c.service.change(c.project,{version:state.version,action:'start-generation',ids:[row.id]});
 assert.ok(run.state.generationRuns[run.runId].startedAt);
 assert.match(run.state.generationRuns[run.runId].label,new RegExp(row.feature));
 await c.service.change(c.project,{action:'finish-generation',runId:run.runId,success:false,error:'页面检查失败：订单入口不可用'});
 const job=(await c.service.read(c.project)).generationRuns[run.runId];
 assert.equal(job.error,'页面检查失败：订单入口不可用');assert.ok(job.finishedAt);
 await assert.rejects(c.service.change(c.project,{action:'finish-generation',runId:run.runId,success:true}),/逐批/);
 assert.deepEqual((await c.service.read(c.project)).generationRuns[run.runId],job);
});

test('screenshots above 20MB persist and reach analysis; images above 25MB are rejected',async t=>{
 const c=await fixture(t);
 const bytes=Buffer.alloc(21*1024*1024);Buffer.from([137,80,78,71,13,10,26,10]).copy(bytes);
 const image={name:'大截图.png',url:'data:image/png;base64,'+bytes.toString('base64')};
 let state=await c.service.change(c.project,{version:0,action:'save',description:'大图需求',images:[image]});
 assert.deepEqual((await c.service.read(c.project)).images,[image]);
 state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.deepEqual(c.last.images,[image]);
 const oversized={name:'过大.png',url:'data:image/png;base64,'+Buffer.alloc(25*1024*1024+1).toString('base64')};
 await assert.rejects(c.service.change(c.project,{version:state.version,action:'save',description:'大图需求',images:[oversized]}),/25MB/);
 assert.equal((await c.service.read(c.project)).version,state.version);
});

test('ten screenshots persist and reach analysis while an eleventh preserves the saved draft',async t=>{
 const c=await fixture(t),images=Array.from({length:10},(_,i)=>({name:`页面${i+1}.png`,url:'data:image/png;base64,iVBORw0KGgo='}));
 let state=await c.service.change(c.project,{version:0,action:'save',description:'十张参考图',images});
 state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.deepEqual(c.last.images,images);assert.deepEqual((await c.service.read(c.project)).images,images);
 await assert.rejects(c.service.change(c.project,{version:state.version,action:'save',description:'超量',images:[...images,images[0]]}),/10 张/);
 assert.equal((await c.service.read(c.project)).version,state.version);
});

const supplementPatch=(changes=[],extra={})=>({summary:'本轮完善课程选购与课程管理：用户选课下单，管理人员维护课程内容，沿用已有账号体系。',changes,resolvedQuestionIndexes:[],resolvedRiskIndexes:[],questions:[],risks:[],...extra});
async function appendAnswer(c,state,answer='允许购买多门课程'){
 return c.service.change(c.project,{version:state.version,action:'save',description:state.description+'\n\n补充回答：\n'+answer,images:state.images,files:state.files||[]});
}
test('supplements update only affected rows and carry the whole iteration into the overview',async t=>{
 const c=await fixture(t);c.output={...result(),summary:'本轮完善课程选购和后台课程管理。',questions:['一次可购买几门课程？','课程何时下架？']};
 let state=await c.start();const before=structuredClone(state),row=state.ends[0].rows[0];
 state=await appendAnswer(c,state);c.output=supplementPatch([{op:'update',id:row.id,description:'一次可选多门课程并提交订单'}],{resolvedQuestionIndexes:[0]});
 state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(c.last.task.mode,'supplement');assert.equal(c.last.task.previousSummary,before.summary);
 assert.match(c.last.task.description,/课程选购/);assert.match(c.last.task.supplement,/允许购买多门课程/);
 assert.equal(c.last.task.previousDescription,undefined,'do not send the full history twice');
 assert.equal(state.ends[0].rows[0].id,row.id);assert.equal(state.ends[0].rows[0].description,'一次可选多门课程并提交订单');
 assert.deepEqual(state.ends[0].rows[1],before.ends[0].rows[1]);assert.deepEqual(state.ends[1],before.ends[1]);
 assert.deepEqual(state.questions,['课程何时下架？']);assert.match(state.summary,/选购与课程管理/);
 assert.match(c.last.instruction,/整体.*概览|概览.*整体/);assert.match(c.last.instruction,/不.*处理记录/);
});
test('invalid supplement patches keep the saved draft and can retry without a full rewrite',async t=>{
 const c=await fixture(t);let state=await appendAnswer(c,await c.start());const before=structuredClone(state);
 for(const output of [supplementPatch([{op:'update',id:'missing',description:'覆盖'}]),supplementPatch([],{resolvedQuestionIndexes:[8]}),supplementPatch([],{summary:''}),{...result(),changes:[]}]){
  c.output=output;await assert.rejects(c.service.change(c.project,{version:state.version,action:'analyze'}),/保留/);
  assert.deepEqual(await c.service.read(c.project),before);
 }
 c.output=supplementPatch();state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(c.last.task.mode,'supplement');assert.deepEqual(state.ends,before.ends);assert.equal(state.analyzed,true);
});
test('supplements preserve manual deletions, retain unanswered issues and merge explicit additions/removals',async t=>{
 const c=await fixture(t);c.output={...result(),questions:['一次可购买几门课程？','课程何时下架？'],risks:[{warning:'支付未授权',judgment:'需确认支付接口',reply:'先确认接口'}]};
 let state=await c.start();state.ends[1].rows=[];state.ends=state.ends.slice(0,1);
 state=await c.service.change(c.project,{version:state.version,action:'edit',ends:state.ends});
 const removedId=state.ends[0].rows[1].id;state=await appendAnswer(c,state);
 c.output=supplementPatch([{op:'remove',id:removedId},{op:'add',end:'用户端',module:'课程管理',feature:'购买结果',description:'显示订单提交结果',supplement:true}],{resolvedQuestionIndexes:[0],questions:['课程何时下架？']});
 state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(state.ends.length,1);assert.equal(state.ends[0].rows.length,2);assert.ok(!state.ends[0].rows.some(r=>r.id===removedId));
 assert.deepEqual(state.questions,['课程何时下架？']);assert.equal(state.risks[0].warning,'支付未授权');
 assert.equal(state.ends[0].rows[1].feature,'购买结果');assert.ok(state.ends[0].rows[1].id);
});
test('replacing source text or attachments uses full analysis, even after later supplemental saves',async t=>{
 for(const kind of ['description','images','files']){
  const c=await fixture(t);let state=await c.start();
  const changed={description:state.description,images:[],files:[]};
  if(kind==='description')changed.description='改做库存管理';
  if(kind==='images')changed.images=[{name:'新图.png',url:'data:image/png;base64,iVBORw0KGgo='}];
  if(kind==='files')changed.files=[await c.service.change(c.project,{version:state.version,action:'parse-file',name:'新需求.txt',data:Buffer.from('新增库存管理').toString('base64')})];
  state=await c.service.change(c.project,{version:state.version,action:'save',...changed});state=await appendAnswer(c,state);
  c.output=result();state=await c.service.change(c.project,{version:state.version,action:'analyze'});
  assert.equal(c.last.task.mode,'full');assert.deepEqual(c.last.images,changed.images);assert.equal(state.analyzed,true);
 }
});
test('supplemental analysis keeps original visual evidence and supports an initially image-only request',async t=>{
 const c=await fixture(t),image={name:'原始需求.png',url:'data:image/png;base64,iVBORw0KGgo='};
 let state=await c.service.change(c.project,{version:0,action:'save',description:'',images:[image]});
 state=await c.service.change(c.project,{version:state.version,action:'analyze'});state=await appendAnswer(c,state);
 c.output=supplementPatch();state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(c.last.task.mode,'supplement');assert.deepEqual(c.last.images,[image]);assert.deepEqual(state.images,[image]);
});
test('previously saved plans gain supplemental updates without requiring a full regeneration',async t=>{
 const c=await fixture(t);let state=await c.start();delete state.analysisAssetsFingerprint;
 const path=join(c.project.root,'..','.editor-workspaces','requirements-planner',createHash('sha256').update(c.project.root).digest('hex')+'.json');
 await writeFile(path,JSON.stringify(state));state=await appendAnswer(c,state);
 c.output=supplementPatch();state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(c.last.task.mode,'supplement');assert.ok(state.analysisAssetsFingerprint);
});
test('a role clarification with no existing checklist still builds the initial full list',async t=>{
 const c=await fixture(t);c.output={summary:'课程业务角色待明确',ends:[],risks:[],questions:['由哪些角色使用？']};
 let state=await c.start();state=await appendAnswer(c,state,'学生选课，老师维护课程。');
 c.output=result();state=await c.service.change(c.project,{version:state.version,action:'analyze'});
 assert.equal(c.last.task.mode,'full');assert.equal(state.ends.length,2);
});

test('advisory risks retain affected features without preventing their generation',async t=>{
 const c=await fixture(t);c.output={...result(),risks:[{warning:'不能承诺当日上线',judgment:'需要核实发布条件',reply:'规则明确，可以先设计原型',blocksGeneration:false,affected:[{end:'用户端',module:'课程管理'}]}]};
 let state=await c.start();assert.equal(state.risks[0].blocksGeneration,false);
 const {generationRestrictions}=await import('../requirements-planner-policy.mjs');
 assert.deepEqual(generationRestrictions(state,'用户端',state.ends[0].rows[0]),[]);
 state=await c.service.change(c.project,{version:state.version,action:'confirm',acceptPending:true});
 const out=await c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]});assert.match(out.request,/课程选购/);
 assert.equal((await c.service.read(c.project)).risks[0].warning,'不能承诺当日上线');
});
test('blocking risks retain an actionable question through analysis and still prevent generation',async t=>{
 const c=await fixture(t);c.output={...result(),risks:[{warning:'支付能力待核实',judgment:'不清楚是否有授权支付渠道',reply:'请提供渠道或替代方案',blocksGeneration:true,question:'本轮使用哪种已授权的支付渠道，还是先做线下付款？',affected:[{end:'用户端',module:'课程管理'}]}]};
 let state=await c.start();assert.equal(state.risks[0].question,'本轮使用哪种已授权的支付渠道，还是先做线下付款？');
 state=await c.service.change(c.project,{version:state.version,action:'confirm',acceptPending:true});
 await assert.rejects(c.service.change(c.project,{version:state.version,action:'handoff',ids:[state.ends[0].rows[0].id]}),/暂不生成/);
});
