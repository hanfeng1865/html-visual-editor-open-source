import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDevServer} from '../dev-server.mjs';

test('large business diagrams retain all selected pages, sources and manual changes',async t=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-capacity-')),project=join(root,'project');
 await mkdir(project);
 const entries=Array.from({length:24},(_,i)=>`page-${i}.html`);
 const dependencies=Array.from({length:160},(_,i)=>`rules-${i}.js`);
 const largeSource='/*'+'x'.repeat(2200000)+'*/\nconst rule = "approval required";';
 await Promise.all(entries.map((entry,i)=>writeFile(join(project,entry),`<title>业务 ${i}</title>`+(i===0?dependencies.map(path=>`<script src="${path}"></script>`).join(''):''))));
 await Promise.all(dependencies.map((entry,i)=>writeFile(join(project,entry),i===0?largeSource:`const rule${i} = ${i};`)));
 const graph='<div data-editor-component="diagram"><h2>审批流程</h2><svg viewBox="0 0 400 150"><desc>'+'x'.repeat(400000)+'</desc><rect x="20" y="20" width="160" height="60"/><text x="40" y="55">提交申请</text></svg></div>';
 const calls=[];
 const model=createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;
  calls.push(JSON.parse(JSON.parse(body).messages[1].content));
  res.setHeader('content-type','application/json');
  res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({title:'审批流程',html:graph})}}]}));
 });
 await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const app=createDevServer({rootDir:root,stateDir:join(root,'state')});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${app.address().port}`;
 const post=async(path,body)=>{
  const response=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const result=await response.json();assert.equal(response.status,200,JSON.stringify(result));return result;
 };
 try{
  const config=await post('/api/projects/open',{path:project});
  await post('/api/ai/settings',{endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'test',apiKey:'test'});
  const query='?'+new URLSearchParams({project:config.id,entry:entries[0]});
  const candidate=await post('/api/diagrams/generate'+query,{mode:'document',type:'flowchart',request:'梳理业务'.repeat(4000),businessScope:{kind:'multiple',entries,name:'完整审批流程'}});
  assert.deepEqual(calls[0].pages,entries);
  assert.equal(Object.keys(calls[0].files).length,entries.length+dependencies.length);
  assert.equal(calls[0].files[dependencies[0]],largeSource);
  assert.ok(Buffer.byteLength(candidate.component)>350000);
  const saved=(await post('/api/diagrams/save'+query,{id:candidate.id})).diagram;
  const changed=saved.html.replace('提交申请','确认申请').replace('</desc>','x'.repeat(2200000)+'</desc>');
  const edited=await post('/api/diagrams/edit'+query,{diagramId:saved.id,revision:saved.revision,html:changed});
  const updated=(await post('/api/diagrams/save'+query,{id:edited.id})).diagram;
  assert.equal(updated.id,saved.id);assert.match(updated.html,/确认申请/);
  const reopened=await(await fetch(base+'/api/diagrams/library'+query+'&id='+updated.id)).json();
  assert.equal(reopened.html,updated.html);
  await post('/api/diagrams/generate'+query,{mode:'component',type:'flowchart',request:'继续调整',current:updated.html,context:'业务说明'.repeat(6000)});
  assert.equal(calls.at(-1).current,updated.html);
  await t.test('unsafe content still cannot replace a large saved diagram',async()=>{
   const response=await fetch(base+'/api/diagrams/edit'+query,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({diagramId:updated.id,revision:updated.revision,html:updated.html.replace('<h2','<script>alert(1)</script><h2')})});
   assert.equal(response.status,502);assert.match((await response.json()).error,/危险/);
  });
 }finally{
  await Promise.all([new Promise(resolve=>app.close(resolve)),new Promise(resolve=>model.close(resolve))]);
  await rm(root,{recursive:true,force:true});
 }
});
