import test from 'node:test';
import assert from 'node:assert/strict';
import {validateFlowchart,renderFlowchart} from '../requirements-flowchart-renderer.mjs';
import {generatePlannerFlowchart} from '../requirements-planner-flowchart.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';

const flow=()=>({title:'资产删除业务',diagrams:[{title:'确认后删除资产',nodes:[
 {id:'start',kind:'start',label:'选择资产'},
 {id:'check',kind:'decision',label:'是否确认删除？'},
 {id:'done',kind:'end',label:'移除资产并刷新列表'},
 {id:'cancel',kind:'end',label:'保留资产，结束操作'},
],edges:[{from:'start',to:'check'},{from:'check',to:'done',label:'确认删除'},{from:'check',to:'cancel',label:'取消删除'}]}]});
const state={description:'资产业务',ends:[],images:[],questions:[],risks:[],files:[]};
const skills={load:async()=>({skill:{source:'default'}})};

test('identical generated connectors are normalized before limits without changing the input or requesting another generation',async()=>{
 const value=flow(),original=structuredClone(value);
 value.diagrams[0].edges.push(...Array.from({length:14},()=>({from:'check',to:'done',label:' 确认删除 '})));
 const input=structuredClone(value);let calls=0;
 const result=await generatePlannerFlowchart(state,{skills,ai:{discussRequirements:async()=>{calls++;return value;}}});
 assert.equal(calls,1);
 assert.deepEqual(validateFlowchart(value).diagrams[0].edges,original.diagrams[0].edges.map(edge=>({label:"",...edge})));
 assert.deepEqual(value,input,'normalization must not mutate the model response used by streaming or logging');
 assert.equal((result.html.match(/data-flow-from="check" data-flow-to="done"/g)||[]).length,1);
});

test('different conditions reaching the same result remain separate named branches',async()=>{
 const value=flow();value.diagrams[0].nodes.pop();
 value.diagrams[0].edges[2]={from:'check',to:'done',label:'无需确认，按已有规则删除'};
 const normalized=validateFlowchart(value);
 assert.equal(normalized.diagrams[0].edges.length,3);
 const html=await renderFlowchart(value);
 assert.match(html,/无需确认/);assert.match(html,/确认删除/);
 assert.equal((html.match(/data-flow-from="check" data-flow-to="done"/g)||[]).length,2);
 const clean=await sanitizeDiagram(html,value.title);
 assert.deepEqual(clean.layoutIssues,[]);assert.deepEqual(clean.warnings,[]);
});

test('invalid relationships receive one targeted repair using the original requirements and validation feedback',async()=>{
 const broken=flow();broken.diagrams[0].edges[1].to='missing';const inputs=[];
 const result=await generatePlannerFlowchart(state,{skills,ai:{discussRequirements:async input=>{inputs.push(input);return inputs.length===1?broken:flow();}}});
 assert.equal(inputs.length,2);
 assert.deepEqual(inputs[1].task.current,broken);
 assert.match(inputs[1].task.structureFeedback.join(' '),/不存在/);
 assert.equal(inputs[1].task.description,state.description);
 assert.match(result.html,/移除资产/);
});

test('repair is bounded and never invents missing business branches locally',async()=>{
 const broken=flow();broken.diagrams[0].edges[2].label='';let calls=0;
 await assert.rejects(generatePlannerFlowchart(state,{skills,ai:{discussRequirements:async()=>{calls++;return broken;}}}),/条件分支/);
 assert.equal(calls,2);
});
