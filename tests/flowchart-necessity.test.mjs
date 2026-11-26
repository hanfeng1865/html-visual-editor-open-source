import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {generatePlannerFlowchart} from '../requirements-planner-flowchart.mjs';
import {createDiagramService} from '../diagram-service.mjs';
import {renderFlowchart} from '../requirements-flowchart-renderer.mjs';
import {renderStructuredDiagrams} from '../diagram-structured.mjs';

const explanation={title:'固定资产操作规则',summary:'本轮规则用文字即可说明，无需单独绘制流程图。',diagrams:[],rules:['整表编辑期间，需先完成当前编辑，才能新增、移动或删除记录。'],questions:['编辑是否支持取消，待确认。']};
const state={description:'固定资产整表编辑期间禁止新增、移动、删除',ends:[],images:[],files:[],questions:[],risks:[]};
function checkPolicy(instruction){
 assert.match(instruction,/先判断.*必要性/);
 assert.match(instruction,/一句话或.*规则表/);
 assert.match(instruction,/不按模块.*逐个配图/);
 assert.match(instruction,/通用异常.*不.*重复/);
 assert.doesNotMatch(instruction,/优先\s*4[–-]7/);
}
for(const source of ['default','custom']){
 test(`requirements ${source} generation accepts a useful explanation without manufacturing a chart`,async()=>{
  const calls=[],events=[];
  const result=await generatePlannerFlowchart(state,{skills:{load:async()=>({skill:{source},instruction:'自定义图解样式'})},ai:{discussRequirements:async input=>{calls.push(input);input.onContent?.(JSON.stringify(explanation));return explanation;}},onProgress:event=>events.push(event)});
  assert.equal(calls.length,1);checkPolicy(calls[0].instruction);
  assert.match(result.html,/整表编辑期间/);assert.match(result.html,/是否支持取消/);
  assert.doesNotMatch(result.html,/<svg|data-flowchart-section/);assert.equal(events.length,0);
 });
 test(`business ${source} generation can preview and save a text-only flow explanation`,async()=>{
  const root=await mkdtemp(join(tmpdir(),'flow-necessity-'));
  try{
   await writeFile(join(root,'index.html'),'<h1>固定资产</h1>');
   const project={id:'necessity',root,entry:'index.html',pages:['index.html'],annotationsFile:join(root,'notes.json')},calls=[],events=[];
   const service=createDiagramService({skills:{load:async()=>({skill:{source},instruction:'自定义图解样式'})},requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async input=>{calls.push(input);input.onContent?.(JSON.stringify(explanation));return explanation;}}});
   const result=await service.generate(project,{mode:'document',type:'flowchart',request:'说明固定资产操作规则',businessScope:{kind:'current',name:'固定资产操作规则',entries:['index.html']}},{onProgress:event=>events.push(event)});
   assert.equal(calls.length,1);checkPolicy(calls[0].instruction);
   assert.doesNotMatch(result.html,/<svg/);assert.match(result.component,/整表编辑期间/);
   assert.equal(result.needsLayoutReview,false);assert.equal(events.filter(e=>e.type==='diagram-part').length,0);
   const saved=await service.save(project,{id:result.id});
   assert.match((await service.library(project,saved.diagram.id)).html,/整表编辑期间/);
   assert.equal((await service.library(project)).length,1);
  }finally{await rm(root,{recursive:true,force:true});}
 });
}
test('no-chart results must explain the decision and preserve escaped rules alongside necessary diagrams',async()=>{
 for(const render of [value=>renderFlowchart(value),value=>renderStructuredDiagrams(value,{type:'flowchart'})]){
  await assert.rejects(render({title:'空结果',diagrams:[]}),/说明|概览/);
  await assert.rejects(render({...explanation,rules:'错误格式'}),/规则/);
  const result=await render({...explanation,rules:['<script>禁止执行</script>'],diagrams:[{title:'必要的业务衔接',nodes:[{id:'s',kind:'start',label:'交接资产'},{id:'e',kind:'end',label:'接收人确认'}],edges:[{from:'s',to:'e'}]}]});
  const html=typeof result==='string'?result:result.html;
  assert.match(html,/<svg/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);
 }
});
