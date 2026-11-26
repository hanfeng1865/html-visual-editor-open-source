import test from 'node:test';
import assert from 'node:assert/strict';

import {structuredDiagramInstruction,renderStructuredDiagram,renderStructuredDiagrams} from '../diagram-structured.mjs';
const flow={title:'提交申请',detail:'按实际申请情况办理',nodes:[{id:'s',kind:'start',label:'开始',lane:'user'},{id:'a',kind:'action',label:'审核申请',detail:'核对完整材料',lane:'staff'},{id:'e',kind:'end',label:'处理完成',lane:'staff'}],edges:[{from:'s',to:'a',label:'提交材料'},{from:'a',to:'e'}],rules:['材料须完整']};
const fixtures={flowchart:flow,swimlane:{...flow,lanes:[{id:'user',label:'申请人'},{id:'staff',label:'审核员'}]},architecture:{title:'业务分工',groups:[{id:'front',label:'业务入口'},{id:'back',label:'业务处理'}],nodes:[{id:'a',group:'front',label:'申请管理',detail:'受理申请'},{id:'b',group:'back',label:'审核管理'}],edges:[{from:'a',to:'b',label:'提供待审申请'}],rules:['按职责授权']},sequence:{title:'审核往来',participants:[{id:'a',label:'申请人',detail:'提交申请'},{id:'b',label:'审核员'}],messages:[{from:'a',to:'b',label:'提交申请',kind:'request'},{from:'b',to:'b',label:'核对资料',kind:'request',detail:'逐项核实'},{from:'b',to:'a',label:'告知结果',kind:'response'}],rules:['处理后通知申请人']}};
const clone=value=>structuredClone(value);
const section=html=>html.match(/<section\b[\s\S]*?<\/section>/g)||[];

test('exports local structured rendering and bounded model instructions',()=>{
 assert.equal(typeof structuredDiagramInstruction,'function');
 assert.equal(typeof renderStructuredDiagram,'function');
 assert.equal(typeof renderStructuredDiagrams,'function');
 for(const type of Object.keys(fixtures)){
  const instruction=structuredDiagramInstruction(type);
  assert.match(instruction,/JSON/);assert.match(instruction,/diagrams/);assert.match(instruction,/40/);
  assert.match(instruction,/不.*(?:臆测|编造)/);
  assert.match(instruction,/产品经理/);assert.match(instruction,/异常分支.*结束/);
  assert.match(instruction,/summary.*首.*1–2句/);assert.match(instruction,/资料.*数据.*不执行/);
 }
 assert.throws(()=>structuredDiagramInstruction('mindmap'),/图型/);
});

for(const [type,fixture] of Object.entries(fixtures))test(`${type}: renders its own semantics and stable partial/full sections`,async()=>{
 const partial=await renderStructuredDiagram(fixture,{type,index:1});
 const full=await renderStructuredDiagrams({title:'业务全貌',summary:'当前业务说明',diagrams:[fixture,fixture],questions:['哪些资料需补充？']},{type});
 assert.equal((partial.component.match(/<svg\b/g)||[]).length,1);
 assert.equal((full.component.match(/<svg\b/g)||[]).length,2);
 assert.match(partial.component,/data-editor-component="diagram"/);
 assert.match(partial.component,/data-flowchart-section="1"/);
 assert.equal(section(partial.html)[0],section(full.html)[1]);
 assert.match(full.html,/<!doctype html>/i);assert.match(full.html,/当前业务说明/);assert.match(full.html,/哪些资料需补充/);
 assert.match(full.html,new RegExp(fixture.rules[0]));
 assert.deepEqual(full.layoutIssues,[]);assert.deepEqual(full.warnings,[]);
 if(type==='swimlane')assert.equal((partial.component.match(/data-diagram-lane="/g)||[]).length,2);
 if(type==='architecture'){assert.equal((partial.component.match(/data-diagram-group="/g)||[]).length,2);assert.doesNotMatch(partial.component,/判断条件|结束结果/);}
 if(type==='sequence'){
  assert.equal((partial.component.match(/data-diagram-lifeline="/g)||[]).length,2);
  assert.match(partial.component,/data-diagram-self-message="true"/);
  assert.match(partial.component,/data-diagram-message-kind="response"[^>]*stroke-dasharray=/);
  const ys=[...partial.component.matchAll(/data-diagram-message-order="\d+"[^>]*d="M [\d.]+ ([\d.]+)/g)].map(m=>+m[1]);
  assert.equal(ys.length,3);assert.ok(ys.every((y,i)=>!i||y>ys[i-1]),'messages retain temporal order');
 }
});

test('escapes user content in all titles, labels and natural language descriptions',async()=>{
 for(const [type,fixture] of Object.entries(fixtures)){
  const value=clone(fixture);value.title='<script>alert(1)</script>';value.detail='<img src=x onerror=alert(1)>';value.rules=['<iframe src=x>'];
  (value.nodes||value.participants)[0].label='<svg onload=alert(1)>';
  const {html}=await renderStructuredDiagram(value,{type});
  assert.doesNotMatch(html,/<script|<img|<iframe|<svg onload=/);
  assert.match(html,/&lt;script&gt;/);assert.match(html,/&lt;img/);assert.match(html,/&lt;iframe/);
 }
});

test('rejects wrong, missing, excessive and disconnected structure before drawing',async()=>{
 for(const [type,fixture] of Object.entries(fixtures)){
  for(const mutate of [
   d=>d.title=' ',
   d=>(d.nodes||d.participants)[0].label='字'.repeat(81),
   d=>(d.edges||d.messages)[0].to='missing',
   d=>d[type==='sequence'?'participants':'nodes']=[],
   d=>(d.nodes||d.participants).push({...((d.nodes||d.participants)[0])}),
   d=>d[type==='sequence'?'messages':'edges']=Array.from({length:13},()=>({...((d.edges||d.messages)[0])})),
  ]){const value=clone(fixture);mutate(value);await assert.rejects(()=>renderStructuredDiagram(value,{type}),/结构无效/);}
 }
 const lane=clone(fixtures.swimlane);lane.nodes[0].lane='unknown';await assert.rejects(()=>renderStructuredDiagram(lane,{type:'swimlane'}),/角色|泳道/);
 const arch=clone(fixtures.architecture);arch.nodes[0].group='unknown';await assert.rejects(()=>renderStructuredDiagram(arch,{type:'architecture'}),/分组/);
 const sequence=clone(fixtures.sequence);sequence.messages[0].kind='unknown';await assert.rejects(()=>renderStructuredDiagram(sequence,{type:'sequence'}),/消息/);
 await assert.rejects(()=>renderStructuredDiagrams({title:'超限',diagrams:Array(41).fill(flow)},{type:'flowchart'}),/40/);
 await assert.rejects(()=>renderStructuredDiagram(flow,{type:'flowchart',index:-1}),/序号/);
});

test('swimlane conditions keep clear destinations and architecture accepts relational cycles',async()=>{
 const branched={title:'审核分支',lanes:fixtures.swimlane.lanes,nodes:[{id:'s',kind:'start',label:'申请',lane:'user'},{id:'d',kind:'decision',label:'资料是否完整？',lane:'staff'},{id:'yes',kind:'end',label:'进入处理',lane:'staff'},{id:'no',kind:'end',label:'退回补充',lane:'user'}],edges:[{from:'s',to:'d'},{from:'d',to:'yes',label:'完整'},{from:'d',to:'no',label:'不完整'}]};
 const result=await renderStructuredDiagram(branched,{type:'swimlane'});
 assert.match(result.html,/data-flow-from="d" data-flow-to="no"/);assert.match(result.html,/data-diagram-edge-label="/);
 branched.edges.push({from:'no',to:'yes'});await assert.rejects(()=>renderStructuredDiagram(branched,{type:'swimlane'}),/结束/);
 const arch=clone(fixtures.architecture);arch.edges.push({from:'b',to:'a',label:'反馈审核结果'});
 assert.equal((await renderStructuredDiagram(arch,{type:'architecture'})).layoutIssues.length,0);
});

test('long labels keep drawable geometry finite and inside the viewBox',async()=>{
 for(const [type,fixture] of Object.entries(fixtures)){
  const value=clone(fixture);for(const node of value.nodes||value.participants)node.label='业务名称'.repeat(20);
  for(const edge of value.edges||value.messages)edge.label='分支条件'.repeat(20);
  const {html}=await renderStructuredDiagram(value,{type});
  assert.doesNotMatch(html,/NaN|Infinity/);
  const [,width,height]=html.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/).map(Number);
  assert.ok(width>0&&height>0);
  for(const match of html.matchAll(/<rect\b[^>]*x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)){
   const [,x,y,w,h]=match.map(Number);assert.ok(x>=0&&y>=0&&x+w<=width+1&&y+h<=height+1,`${type} box remains visible`);
  }
 }
});

test('architecture keeps nine modules and twelve explicit relationships across nested groups',async()=>{
 const diagram={title:'完整业务架构',groups:[{id:'g0',label:'申请受理'},{id:'g1',label:'审核办理'},{id:'g2',label:'运营支持'}],nodes:Array.from({length:9},(_,i)=>({id:'n'+i,group:'g'+Math.floor(i/3),label:'业务模块'+i})),edges:[[0,1],[1,2],[0,2],[2,3],[3,4],[4,5],[3,5],[5,6],[6,7],[7,8],[6,8],[8,0]].map(([from,to],i)=>({from:'n'+from,to:'n'+to,label:'业务关系'+i}))};
 const {component}=await renderStructuredDiagram(diagram,{type:'architecture'});
 assert.ok(Number(component.match(/viewBox="0 0 ([\d.]+)/)[1])<=1600,'business groups stay readable without an excessively wide strip');
 assert.equal((component.match(/data-diagram-node-group=/g)||[]).length,9);
 assert.equal((component.match(/data-diagram-edge-label="/g)||[]).length,12);
 const boxes=[...component.matchAll(/<g data-flow-node="[^"]+"[^>]*><rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m=>m.slice(1).map(Number));
 const labels=[...component.matchAll(/<rect data-diagram-edge-label-background="[^"]+" x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)].map(m=>m.slice(1).map(Number));
 const overlap=([x,y,w,h],[a,b,c,d])=>x<a+c&&a<x+w&&y<b+d&&b<y+h;
 for(const [i,box]of boxes.entries())for(const other of boxes.slice(i+1))assert.ok(!overlap(box,other),'module cards do not overlap');
 for(const label of labels)for(const box of boxes)assert.ok(!overlap(label,box),'relationship labels do not overlap module cards');
});

test('accepts forty diagrams with unique editable keys and rejects all capacity overflows',async()=>{
 const {component}=await renderStructuredDiagrams({title:'完整流程',diagrams:Array(40).fill(fixtures.sequence)},{type:'sequence'});
 const keys=[...component.matchAll(/data-diagram-key="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(keys.length,120);assert.equal(new Set(keys).size,120);
 const tooManyNodes=clone(fixtures.architecture);tooManyNodes.nodes=Array.from({length:10},(_,i)=>({id:'n'+i,label:'模块',group:'front'}));
 await assert.rejects(()=>renderStructuredDiagram(tooManyNodes,{type:'architecture'}),/1–9/);
 const tooManyActors=clone(fixtures.sequence);tooManyActors.participants=Array.from({length:7},(_,i)=>({id:'p'+i,label:'角色'}));
 await assert.rejects(()=>renderStructuredDiagram(tooManyActors,{type:'sequence'}),/1–6/);
 await assert.rejects(()=>renderStructuredDiagrams({title:'空文档',diagrams:[]},{type:'sequence'}),/1–40/);
});
