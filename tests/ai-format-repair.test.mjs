import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createAIService} from '../ai-service.mjs';
import {ensureSourceOrigin,saveSource} from '../source-store.mjs';
import {readVisualEdits} from '../visual-edits-store.mjs';

const original='<h1 id="title">Original</h1><p>Keep this</p>';
const edits=[{path:'index.html',before:'Original',after:'Updated'}];
const valid=JSON.stringify({summary:'修改标题，保留正文',edits,explanation:'标题已更新'});
const pending={version:1,patches:{title:{selector:'#title',ai:{fields:{text:'Updated'},context:{path:'#title'}}}}};

async function setup(t,endpoint='http://localhost:8317/v1'){
 const root=await mkdtemp(join(tmpdir(),'ai-format-repair-'));
 t.after(async()=>{t.mock.restoreAll();await rm(root,{recursive:true,force:true});});
 const project={root,entry:'index.html',editsFile:join(root,'.visual-editor','edits.json')};
 await writeFile(join(root,project.entry),original);
 const baseline=await ensureSourceOrigin(project,join(root,'editor'));
 await saveSource(project,join(root,'editor'),{revision:baseline.revision,html:original,draft:pending,pending});
 const service=createAIService(join(root,'editor'));
 await service.settings({endpoint,model:'deepseek-flash',apiKey:'test-only-private-key'});
 return {root,project,service};
}

function model(t,replies){
 const requests=[];
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  const body=JSON.parse(options.body),task=JSON.parse(body.messages[1].content);
  requests.push({body,task});
  return Response.json({choices:[{finish_reason:'stop',message:{content:replies[Math.min(requests.length-1,replies.length-1)]}}]});
 });
 return requests;
}

test('DeepSeek official Flash generation requests JSON output without changing other providers',async t=>{
 const {project,service}=await setup(t,'https://api.deepseek.com/v1');
 const requests=model(t,[valid]);
 await service.generate(project,{request:'修改标题'});
 assert.deepEqual(requests[0].body.response_format,{type:'json_object'});
 for(const endpoint of ['https://compatible.example/v1','https://api.deepseek.com.example/v1']){
  await service.settings({endpoint,model:'deepseek-flash',apiKey:'test-only-private-key'});
  await service.generate(project,{request:'修改标题'});
  assert.equal(requests.at(-1).body.response_format,undefined);
 }
});

for(const bad of ['', '先修改标题，再保留正文。', '{"edits":[{"path":"index.html","before":"Original","after":"Updated"}'])test(`invalid output is regenerated from unchanged source: ${bad || 'empty reply'}`,async t=>{
 const {root,project,service}=await setup(t),progress=[];
 const requests=model(t,[bad,valid]);
 const input={request:'只修改标题',history:[{role:'user',content:'保留正文'}]};
 const result=await service.generate(project,input,{onProgress:event=>progress.push(event)});
 assert.equal(requests.length,2);
 assert.equal(requests[1].task.files[project.entry],original);
 assert.equal(requests[1].task.request,input.request);
 assert.deepEqual(requests[1].task.history,input.history);
 assert.deepEqual(requests[1].task.requirements,requests[0].task.requirements);
 assert.equal(requests[1].task.formatFailure.reason,bad?'invalid_json':'empty_content');
 assert.ok(progress.some(event=>/格式|空内容/.test(event.message||'')&&/自动重试/.test(event.message||'')));
 assert.equal(result.changes[0].after,original.replace('Original','Updated'));
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
 assert.deepEqual((await readVisualEdits(project.editsFile)).patches,pending.patches);
});

for(const bad of ['', '模型返回的非 JSON 内容 test-only-private-key'])test(`persistent format failures stop after two retries: ${bad || 'empty reply'}`,async t=>{
 const {root,project,service}=await setup(t);
 const requests=model(t,[bad]);
 await assert.rejects(service.generate(project,{request:'修改标题'}),error=>{
  assert.equal(error.statusCode,502);
  assert.match(error.message,/自动重试 2 次/);
  assert.match(error.message,bad?/格式/:/空内容/);
  assert.match(error.message,/未保存/);
  assert.doesNotMatch(error.message,/test-only-private-key/);
  return true;
 });
 assert.equal(requests.length,3);
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
 assert.deepEqual((await readVisualEdits(project.editsFile)).patches,pending.patches);
});

test('cancelling format repair prevents another model request',async t=>{
 const {root,project,service}=await setup(t),controller=new AbortController();
 const requests=model(t,['not JSON',valid]);
 await assert.rejects(service.generate(project,{request:'修改标题'},{signal:controller.signal,onProgress:event=>{if(/自动重试/.test(event.message||''))controller.abort();}}),error=>error.statusCode===499);
 assert.equal(requests.length,1);
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
});

test('format repair and patch matching share a bounded retry budget',async t=>{
 const {root,project,service}=await setup(t);
 const missing=JSON.stringify({edits:[{path:'index.html',before:'Missing snippet',after:'Updated'}]});
 const requests=model(t,['not JSON',missing,'not JSON',valid]);
 await assert.rejects(service.generate(project,{request:'修改标题'}),/自动重试 2 次/);
 assert.equal(requests.length,3);
 assert.equal(requests[2].task.patchFailure.reason,'not_found');
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
});

test('length-limited output is rejected without retrying or attempting to complete source',async t=>{
 const {root,project,service}=await setup(t);let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return Response.json({choices:[{finish_reason:'length',message:{content:valid}}]});});
 await assert.rejects(service.generate(project,{request:'修改标题'}),error=>{
  assert.match(error.message,/截断/);
  assert.match(error.message,/AI 连接.*页面修改回复上限/);
  assert.match(error.message,/未保存/);
  return true;
 });
 assert.equal(calls,1);
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
});

test('a configured page reply budget is persisted and sent to the gateway without limiting other generation',async t=>{
 const endpoint='http://localhost:8317/v1';
 const {root,project,service}=await setup(t,endpoint);
 const requests=model(t,[valid]);
 await service.generate(project,{request:'修改标题'});
 assert.equal(requests[0].body.max_tokens,undefined,'blank settings use the service default');
 const settings=await service.settings({endpoint,model:'deepseek-v4-flash-0817',maxOutputTokens:'32768'});
 assert.equal(settings.maxOutputTokens,32768);
 const restarted=createAIService(join(root,'editor'));
 assert.equal((await restarted.settings()).maxOutputTokens,32768);
 await restarted.generate(project,{request:'修改标题'});
 assert.equal(requests[1].body.max_tokens,32768);
 assert.equal(requests[1].body.model,'deepseek-v4-flash-0817');
 assert.equal(requests[1].body.response_format,undefined);
 await restarted.discussRequirements({instruction:'只返回 JSON',task:{}});
 assert.equal(requests[2].body.max_tokens,undefined,'the page setting does not cap requirements or diagrams');
 await restarted.settings({endpoint,model:'deepseek-v4-flash-0817',maxOutputTokens:''});
 await restarted.generate(project,{request:'修改标题'});
 assert.equal(requests[3].body.max_tokens,undefined,'clearing the setting restores the service default');
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
});

test('invalid reply budgets are rejected before they can replace valid saved settings',async t=>{
 const endpoint='http://localhost:8317/v1';
 const {service}=await setup(t,endpoint);
 for(const value of ['abc','1e5','0x100',0,-1,1.5,true,{},[],Number.MAX_SAFE_INTEGER+1]){
  await assert.rejects(service.settings({endpoint,model:'deepseek-flash',maxOutputTokens:value}),/回复上限.*正整数/);
  assert.equal((await service.settings()).maxOutputTokens,undefined);
 }
});

test('a gateway Flash stream with empty content is regenerated with its images and selection intact',async t=>{
 const requests=[];
 const server=createServer(async(req,res)=>{
  let raw='';for await(const chunk of req)raw+=chunk;
  const body=JSON.parse(raw);requests.push(body);
  res.setHeader('content-type','text/event-stream');
  const content=requests.length===1?'':valid;
  res.write('data: '+JSON.stringify({choices:[{delta:{reasoning_content:'private model reasoning'}}]})+'\n\n');
  for(let i=0;i<content.length;i+=5)res.write('data: '+JSON.stringify({choices:[{delta:{content:content.slice(i,i+5)}}]})+'\n\n');
  res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);}));
 const endpoint=`http://127.0.0.1:${server.address().port}/v1`;
 const {root,project,service}=await setup(t,endpoint),progress=[];
 await service.settings({endpoint,model:'deepseek-v4-flash-0817',apiKey:'test-only-private-key'});
 const images=[{name:'参考.png',url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN1sAAAAASUVORK5CYII='}];
 const selection={kind:'elements',elements:[{selector:'#title',label:'原标题',html:'<h1 id="title">Original</h1>',rect:{x:0,y:0,width:100,height:40}}]};
 const input={request:'根据截图修改标题，保留正文',images,selection};
 const result=await service.generate(project,input,{onProgress:event=>progress.push(event)});
 assert.equal(requests.length,2);
 for(const body of requests){
  assert.equal(body.model,'deepseek-v4-flash-0817');
  assert.equal(body.stream,true);
  assert.equal(body.response_format,undefined);
  assert.deepEqual(body.messages[1].content[1],{type:'image_url',image_url:{url:images[0].url,detail:'high'}});
  const task=JSON.parse(body.messages[1].content[0].text);
  assert.deepEqual(task.selection,selection);
  assert.equal(task.request,input.request);
  assert.equal(task.files[project.entry],original);
 }
 assert.doesNotMatch(JSON.stringify(progress),/private model reasoning/);
 assert.equal(await readFile(join(root,project.entry),'utf8'),original);
 await service.apply(project,{id:result.id,verified:true});
 assert.equal(await readFile(join(root,project.entry),'utf8'),original.replace('Original','Updated'));
 assert.deepEqual((await readVisualEdits(project.editsFile)).patches,{});
});
