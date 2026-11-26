import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDiagramService} from '../diagram-service.mjs';
const deferred=()=>{let resolve;return {promise:new Promise(r=>resolve=r),resolve:()=>resolve()};};
const flow=title=>({title,nodes:[{id:'start',kind:'start',label:'提交申请'},{id:'done',kind:'end',label:'提交完成'}],edges:[{from:'start',to:'done'}],rules:['保留业务规则']});
const diagrams={flowchart:flow('申请流程'),swimlane:{...flow('交接流程'),lanes:[{id:'user',label:'申请人'},{id:'staff',label:'客服'}],nodes:flow('').nodes.map((node,index)=>({...node,lane:index?'staff':'user'}))},architecture:{title:'业务模块',groups:[{id:'g',label:'服务职责'}],nodes:[{id:'orders',label:'订单',group:'g'},{id:'support',label:'客服',group:'g'}],edges:[{from:'orders',to:'support',label:'提供订单信息'}]},sequence:{title:'业务交互',participants:[{id:'user',label:'申请人'},{id:'staff',label:'客服'}],messages:[{from:'user',to:'staff',label:'提交申请',kind:'request'},{from:'staff',to:'user',label:'告知结果',kind:'response'}]}};

test('all diagram types deliver the first safe diagram while the model is still producing later diagrams',async()=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-progressive-'));
 try{
  await writeFile(join(root,'index.html'),'<h1>申请业务</h1>');
  const project={id:'test',root,entry:'index.html',annotationsFile:join(root,'notes.json')};
  for(const [type,first]of Object.entries(diagrams)){
   const release=deferred(),ready=deferred(),events=[],calls=[];
   const value={summary:'申请后处理',title:'业务说明',diagrams:[first,{...first,title:'后续'+first.title}],questions:['处理时限待确认']};
   const prefix='{"summary":"申请后处理","title":"业务说明","diagrams":['+JSON.stringify(first)+',';
   const service=createDiagramService({requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async input=>{calls.push(input);for(let end=1;end<=prefix.length;end+=7)input.onContent?.(prefix.slice(0,end));input.onContent?.(prefix);await release.promise;input.onContent?.(JSON.stringify(value));return value;}}});
   const pending=service.generate(project,{mode:'document',type,request:'说明申请业务'},{onProgress:event=>{events.push(event);if(event.type==='diagram-part')ready.resolve();}});
   pending.catch(()=>{});let timer;
   try{await Promise.race([ready.promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error(type+' 首张图仍等待全部生成')),2500))]);assert.equal(events.filter(event=>event.type==='diagram-part').length,1);assert.match(events.find(event=>event.type==='diagram-part').html,/<svg/);}
   finally{clearTimeout(timer);release.resolve();}
   const result=await pending;assert.equal(calls.length,1);assert.equal(events.filter(event=>event.type==='diagram-part').length,2);assert.equal(result.type,type);assert.equal(result.needsLayoutReview,false);assert.match(result.html,/处理时限待确认/);assert.match(result.component,/data-flowchart-section="1"/);assert.match(calls[0].instruction,/diagrams/);assert.match(calls[0].instruction,/不输出.*HTML/);assert.equal(calls[0].task.files['index.html'],'<h1>申请业务</h1>');
   const saved=await service.save(project,{id:result.id});assert.ok(saved.entry.endsWith('.html'));
   if(type==='flowchart'){
    const scoped=await service.generate({...project,pages:['index.html']},{mode:'document',type,request:'说明申请业务',businessScope:{kind:'current',entries:['index.html'],name:'用户指定的业务名称'}});
    assert.equal(scoped.title,'用户指定的业务名称');assert.match(scoped.html,/<h1[^>]*>用户指定的业务名称/);
    const stored=await service.save(project,{id:scoped.id});assert.equal(stored.diagram.title,'用户指定的业务名称');
   }
  }
 }finally{await rm(root,{recursive:true,force:true});}
});

test('custom diagram skills stream individually sanitized charts and reject unsafe later content',async()=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-custom-parts-'));
 try{
  await writeFile(join(root,'index.html'),'<h1>申请</h1>');const project={id:'test',root,entry:'index.html',annotationsFile:join(root,'notes.json')};
  const first={title:'申请',html:'<div data-editor-component="diagram"><h2>申请</h2><svg viewBox="0 0 400 160"><rect x="30" y="30" width="180" height="80" fill="white"/><text x="50" y="75">提交申请</text></svg></div>'};
  const gate=deferred(),ready=deferred(),events=[];let input,unsafe=false;
  const service=createDiagramService({skills:{load:async()=>({instruction:'用户自定义图解风格',skill:{source:'custom'}})},requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async value=>{input=value;const second={...first,title:'后续',html:unsafe?first.html.replace('<h2>','<script>attack()</script><h2>'):first.html};const result={title:'申请说明',summary:'业务概览',diagrams:[first,second],questions:['时限待确认']};value.onContent('{"title":"申请说明","diagrams":['+JSON.stringify(first)+',');await gate.promise;value.onContent(JSON.stringify(result));return result;}}});
  const pending=service.generate(project,{mode:'document',type:'sequence',request:'画申请业务'},{onProgress:event=>{events.push(event);if(event.type==='diagram-part')ready.resolve();}});pending.catch(()=>{});
  let timer;try{await Promise.race([ready.promise,new Promise((_,reject)=>timer=setTimeout(()=>reject(new Error('自定义首图未及时交付')),2500))]);}finally{clearTimeout(timer);gate.resolve();}
  const result=await pending;assert.match(input.instruction,/用户自定义/);assert.match(input.instruction,/diagrams/);assert.match(result.component,/业务概览/);assert.match(result.component,/时限待确认/);assert.equal((result.component.match(/data-editor-component="diagram"/g)||[]).length,1);assert.equal(events.filter(event=>event.type==='diagram-part').length,2);
  unsafe=true;const failures=[];await assert.rejects(service.generate(project,{mode:'document',type:'sequence',request:'修改申请'},{onProgress:event=>failures.push(event)}),/危险标签/);
  assert.equal(failures.filter(event=>event.type==='diagram-part').length,1,'unsafe diagram is never published');
  assert.deepEqual(await service.library(project),[]);assert.equal(await (await import('node:fs/promises')).readFile(join(root,'index.html'),'utf8'),'<h1>申请</h1>');
  assert.ok((await service.save(project,{id:result.id})).entry,'previous complete candidate remains usable after a failed generation');
 }finally{await rm(root,{recursive:true,force:true});}
});

test('business flowcharts normalize repeated connectors and repair broken relationships with the same source context',async()=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-repair-'));
 try{
  await writeFile(join(root,'index.html'),'<h1>资产业务</h1>');
  const project={id:'test',root,entry:'index.html',annotationsFile:join(root,'notes.json'),pages:['index.html']};
  const good={title:'新增资产',diagrams:[flow('新增资产')]};
  const broken=structuredClone(good);broken.diagrams[0].edges[0].to='missing';
  const calls=[],events=[];
  const service=createDiagramService({requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async input=>{
   calls.push(input);const value=structuredClone(calls.length===1?broken:good);
   if(calls.length===2)value.diagrams[0].edges.push({...value.diagrams[0].edges[0]});
   input.onContent(JSON.stringify(value));return value;
  }}});
  const result=await service.generate(project,{mode:'document',type:'flowchart',request:'说明资产业务',businessScope:{kind:'current',entries:['index.html'],name:'资产业务'}},{onProgress:event=>events.push(event)});
  assert.equal(calls.length,2);assert.deepEqual(calls[1].task.current,broken);
  assert.match(calls[1].task.structureFeedback.join(' '),/不存在/);
  assert.equal(calls[1].instruction,calls[0].instruction,'repairs must retain local automatic layout, not fall back to model-drawn HTML');
  assert.deepEqual(calls[1].task.files,calls[0].task.files);assert.deepEqual(calls[1].task.businessScope,calls[0].task.businessScope);
  assert.equal(events.filter(event=>event.type==='diagram-reset').length,1);
  assert.equal(events.filter(event=>event.type==='diagram-part').length,1);
  assert.equal((result.html.match(/data-flow-from="start" data-flow-to="done"/g)||[]).length,1);
  assert.equal(result.title,'资产业务');assert.equal(result.needsLayoutReview,false);
 }finally{await rm(root,{recursive:true,force:true});}
});

test('business flowchart repairs stop after one retry and preserve the previous saved diagram',async()=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-repair-limit-'));
 try{
  await writeFile(join(root,'index.html'),'<h1>资产业务</h1>');
  const project={id:'test',root,entry:'index.html',annotationsFile:join(root,'notes.json'),pages:['index.html']};
  let bad=false,calls=0;
  const service=createDiagramService({requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async()=>{
   calls++;const diagram=flow('新增资产');if(bad)diagram.edges[0].to='missing';return {title:'资产业务',diagrams:[diagram]};
  }}});
  const input={mode:'document',type:'flowchart',request:'说明资产业务',businessScope:{kind:'current',entries:['index.html'],name:'资产业务'}};
  const previous=await service.generate(project,input);await service.save(project,{id:previous.id});
  const saved=await service.library(project);bad=true;calls=0;
  await assert.rejects(service.generate(project,input),/不存在/);
  assert.equal(calls,2);assert.deepEqual(await service.library(project),saved);
 }finally{await rm(root,{recursive:true,force:true});}
});
