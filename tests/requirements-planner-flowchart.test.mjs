import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
import {createRequirementsStore} from '../requirements-store.mjs';
import {generatePlannerFlowchart} from '../requirements-planner-flowchart.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';
import {chromium} from 'playwright';
const html='<div data-editor-component="diagram"><h2>订单流程</h2><svg viewBox="0 0 400 150"><rect x="40" y="30" width="250" height="80" fill="#eee"/><text x="60" y="75">提交订单</text></svg><p>审批人待确认</p></div>';
test('flowcharts use current iteration requirements, persist, become stale on changes, and survive failures',async t=>{
 const root=await mkdtemp(join(tmpdir(),'planner-flowchart-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const project={root:join(root,'project'),entry:'index.html'},store=createRequirementsStore(root,{snapshot:async()=>({hashes:{},files:{}})});
 let captured,bad=false;
 const ai={discussRequirements:async input=>{if(input.task.type==='flowchart'){captured=input;if(bad)throw new Error('模型暂时不可用');return {title:'订单流程',html};}return {summary:'提交后审批',risks:[],questions:['审批人待确认'],ends:[{name:'用户端',rows:[{module:'订单',feature:'提交订单',description:'填写后提交'}]}]};}};
 const planner=createRequirementsPlanner(root,{ai,store});
 async function create(name){let s=await store.read(project);s=await store.mutate(project,{action:'create',version:s.version,name,scene:'new',scope:'unknown',pages:[],note:''});const id=s.iterations.at(-1).id;await store.mutate(project,{action:'start',version:s.version,id});return {...project,iterationId:id};}
 const a=await create('订单'),b=await create('另一轮');
 const action=async(p,action,extra={})=>planner.change(p,{version:(await planner.read(p)).version,action,...extra});
 await assert.rejects(action(a,'generate-flowchart'),/先.*梳理/);
 await action(a,'save',{description:'本轮订单需求',images:[]});await action(a,'analyze');
 let state=await action(a,'generate-flowchart');
 assert.equal(state.flowchart.title,'订单流程');assert.match(state.flowchart.html,/<svg/);assert.equal(state.flowchart.stale,false);
 assert.equal(captured.task.description,'本轮订单需求');assert.deepEqual(captured.task.questions,['审批人待确认']);assert.equal(captured.task.ends[0].rows[0].feature,'提交订单');
 assert.match(captured.instruction,/异常分支/);assert.equal((await planner.read(b)).flowchart,undefined);
 assert.equal((await createRequirementsPlanner(root,{ai,store}).read(a)).flowchart.html,state.flowchart.html);
 const saved=state.flowchart.html;const ends=structuredClone(state.ends);ends[0].rows[0].description='先选择商品再提交';
 state=await action(a,'edit',{ends});assert.equal(state.flowchart.stale,true);
 bad=true;await assert.rejects(action(a,'generate-flowchart'),/模型暂时不可用/);assert.equal((await planner.read(a)).flowchart.html,saved);
 bad=false;state=await action(a,'generate-flowchart');assert.equal(state.flowchart.stale,false);assert.equal(captured.task.ends[0].rows[0].description,'先选择商品再提交');
 state=await action(a,'save',{description:'订单规则变更',images:[]});assert.equal(state.flowchart.stale,true);
 await assert.rejects(action(a,'generate-flowchart'),/先.*梳理/);
 await action(a,'analyze');await action(a,'generate-flowchart');
 let s=await store.read(a);await store.mutate(a,{action:'finish',version:s.version,id:a.iterationId});
 await assert.rejects(action(a,'generate-flowchart'),/重新打开/);
});

const structuredFlow={title:'订单提交流程',summary:'顾客提交订单；库存不足时结束本次提交。',diagrams:[{
 title:'提交与检查',nodes:[
  {id:'start',kind:'start',label:'顾客提交订单'},
  {id:'stock',kind:'decision',label:'库存是否充足？'},
  {id:'done',kind:'end',label:'订单提交成功'},
  {id:'stop',kind:'end',label:'提醒库存不足，结束本次提交'},
 ],edges:[{from:'start',to:'stock'},{from:'stock',to:'done',label:'库存充足'},{from:'stock',to:'stop',label:'库存不足'}],rules:['库存不足时不能提交订单。'],
}],questions:['退款规则待确认']};
const flowState={description:'顾客提交订单',summary:'库存充足才可提交',images:[],files:[],ends:[{name:'用户端',rows:[{id:'private-row-id',module:'订单',feature:'提交订单',description:'先检查库存再提交',supplement:false}]}],questions:['审批人待确认'],risks:[]};
const flowSkills={load:async()=>({instruction:'通用完整 HTML 绘图指令',skill:{source:'default'}})};

test('structured flowcharts generate in one model call and preserve explicit branches and pending questions',async()=>{
 const inputs=[];
 const result=await generatePlannerFlowchart(flowState,{skills:flowSkills,ai:{discussRequirements:async input=>{inputs.push(input);return structuredClone(structuredFlow);}}});
 assert.equal(inputs.length,1,'layout is completed locally without another model call');
 assert.match(inputs[0].instruction,/diagrams/);
 assert.doesNotMatch(inputs[0].instruction,/通用完整 HTML 绘图指令/);
 assert.equal(inputs[0].task.ends[0].rows[0].id,undefined,'irrelevant row identifiers are omitted');
 assert.equal(inputs[0].task.ends[0].rows[0].description,'先检查库存再提交');
 assert.match(result.html,/<svg/);
 for(const text of ['库存充足','库存不足','订单提交成功','审批人待确认','退款规则待确认'])assert.ok(result.html.includes(text),text);
 const clean=await sanitizeDiagram(result.html,result.title);
 assert.deepEqual(clean.layoutIssues,[],'branches do not cross or crowd business cards');
});

test('structured flowcharts reject broken paths instead of drawing misleading business outcomes',async()=>{
 for(const change of [
  graph=>{graph.edges[0].to='missing';},
  graph=>{graph.edges[1].label='';},
  graph=>{graph.edges.push({from:'stop',to:'done'});},
  graph=>{graph.nodes.push({id:'orphan',kind:'action',label:'无关联操作'});},
 ]){
  const value=structuredClone(structuredFlow);change(value.diagrams[0]);
  await assert.rejects(generatePlannerFlowchart(flowState,{skills:flowSkills,ai:{discussRequirements:async()=>value}}),/流程图结构/);
 }
});

test('local layout handles joins, retry loops, long labels and multiple diagrams without unsafe markup',async()=>{
 const value=structuredClone(structuredFlow),graph=value.diagrams[0];
 graph.nodes.find(node=>node.id==='stop').kind='action';
 graph.nodes.find(node=>node.id==='stop').label='修改购买数量后重新检查库存';
 graph.edges.push({from:'stop',to:'stock'});
 graph.edges[1].label='所有商品的可售库存均满足购买数量';
 graph.nodes.find(node=>node.id==='start').detail='<script>alert("unsafe")</script>';
 const join=structuredClone(graph);join.title='修改后继续';
 join.nodes.push({id:'edit',kind:'action',label:'用户修改购买数量并再次提交确认'});
 join.edges.find(edge=>edge.from==='stop').to='edit';join.edges.push({from:'edit',to:'stock'});
 value.diagrams.push(join);
 const result=await generatePlannerFlowchart({...flowState,risks:[{warning:'库存结果需实时核对',judgment:'不能依据过期库存承诺订单成功'}]}, {skills:flowSkills,ai:{discussRequirements:async()=>value}});
 const clean=await sanitizeDiagram(result.html,result.title);
 assert.deepEqual(clean.layoutIssues,[]);
 assert.deepEqual(clean.warnings,[],'long labels fit inside their cards');
 assert.match(result.html,/data-flow-from="stop" data-flow-to="stock"/);
 assert.doesNotMatch(result.html,/<script>/);
 assert.match(result.html,/&lt;script&gt;/);
 assert.match(result.html,/库存结果需实时核对/);
 assert.equal((result.html.match(/<svg /g)||[]).length,2);
});

test('flowchart inputs retain visual evidence, attachments and custom drawing instructions',async()=>{
 const state={...flowState,images:[{name:'参考截图',url:'data:image/png;base64,test'}],files:[{name:'业务说明.txt',text:'库存不足必须阻止提交'}]};
 let captured;
 const result=await generatePlannerFlowchart(state,{skills:{load:async()=>({instruction:'按用户指定的业务图解样式绘制',skill:{source:'custom'}})},ai:{discussRequirements:async input=>{captured=input;return {title:'订单流程',html};}}});
 assert.deepEqual(captured.images,state.images);
 assert.deepEqual(captured.task.attachments,state.files);
 assert.match(captured.instruction,/按用户指定的业务图解样式绘制/);
 assert.match(result.html,/<svg/);
});

test('retry branches keep the starting operation above subsequent steps',async()=>{
 const value=structuredClone(structuredFlow),graph=value.diagrams[0];
 const retry=graph.nodes.find(node=>node.id==='stop');retry.kind='action';retry.label='补充内容后重新提交';
 graph.nodes=[graph.nodes[0],graph.nodes[1],retry,graph.nodes[2]];
 graph.edges=[graph.edges[0],graph.edges[2],{from:'stop',to:'stock'},graph.edges[1]];
 const result=await generatePlannerFlowchart(flowState,{skills:flowSkills,ai:{discussRequirements:async()=>value}});
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage();await page.setContent(result.html);
  const {start,others}=await page.evaluate(()=>({start:document.querySelector('[data-flow-node="start"]').getBoundingClientRect().bottom,others:[...document.querySelectorAll('[data-flow-node]:not([data-flow-node="start"])')].map(node=>node.getBoundingClientRect().top)}));
  assert.ok(others.every(top=>top>=start),'the starting operation is the first card, even when retry edges form a cycle');
 }finally{await browser.close();}
});
