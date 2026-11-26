import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {chromium} from 'playwright';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
import {createRequirementsStore} from '../requirements-store.mjs';
import {flowchartDocument} from '../requirements-flowchart-document.mjs';
import {createDevServer} from '../dev-server.mjs';

const deferred=()=>{let resolve;return {promise:new Promise(r=>{resolve=r;}),resolve:value=>resolve(value)};};
const diagram={title:'提交流程',nodes:[{id:'start',kind:'start',label:'提交申请'},{id:'done',kind:'end',label:'申请完成'}],edges:[{from:'start',to:'done'}]};
const value={title:'申请流程',diagrams:[diagram],questions:[]};
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'flowchart-jobs-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const project={root:join(root,'project'),entry:'index.html'},store=createRequirementsStore(root,{snapshot:async()=>({hashes:{},files:{}})});
 let saved=await store.mutate(project,{action:'create',version:0,name:'申请需求',scene:'new',scope:'unknown',pages:[],note:'申请业务'});
 project.iterationId=saved.iterations[0].id;await store.mutate(project,{action:'start',version:saved.version,id:project.iterationId});
 const calls={generate:async()=>structuredClone(value),persist:async()=>{}};
 const service=createRequirementsPlanner(root,{store:{readFull:project=>store.readFull(project),mutate:async(project,input)=>{if(input.planner?.flowchart)await calls.persist(input);return store.mutate(project,input);}},skills:{load:async()=>({instruction:'',skill:{source:'default'}})},ai:{discussRequirements:input=>input.task.type==='flowchart'?calls.generate(input):Promise.resolve({summary:'申请需求',risks:[],questions:[],ends:[{name:'用户端',rows:[{module:'申请',feature:'提交',description:'提交申请后完成'}]}]})}});
 const state=await service.change(project,{action:'analyze',version:0});
 return {project,store,service,calls,state};
}

test('running generation can be reopened and duplicate generation is rejected immediately',async t=>{
 const c=await fixture(t),started=deferred(),release=deferred();c.calls.generate=async()=>{started.resolve();await release.promise;return value;};
 const pending=c.service.change(c.project,{action:'generate-flowchart',version:c.state.version});await started.promise;
 try{
  const reopened=await c.service.read(c.project);assert.equal(reopened.flowchartJob?.status,'running');assert.ok(reopened.flowchartJob.id);assert.ok(reopened.flowchartJob.startedAt);assert.equal(reopened.version,c.state.version);
  const light=await c.service.readFlowchart(c.project);assert.equal(light.flowchartJob.id,reopened.flowchartJob.id);assert.equal(light.iterationId,c.project.iterationId);assert.equal(light.description,undefined);assert.equal(light.ends,undefined);
  await assert.rejects(c.service.change(c.project,{action:'generate-flowchart',version:c.state.version}),error=>error.statusCode===409&&/生成/.test(error.message));
 }finally{release.resolve();await pending;}
});

test('progress is retained for refresh and job completes only after persistence',async t=>{
 const c=await fixture(t),writing=deferred(),persist=deferred(),events=[];
 c.calls.generate=async input=>{input.onContent?.(JSON.stringify(value));return value;};
 c.calls.persist=async()=>{writing.resolve();await persist.promise;};
 const pending=c.service.change(c.project,{action:'generate-flowchart',version:c.state.version},{onProgress:event=>events.push(event)});await writing.promise;
 let running;
 try{
  running=await c.service.readFlowchart(c.project);assert.equal(running.flowchartJob.status,'running');assert.equal(running.flowchartJob.parts.length,1);assert.match(running.flowchartJob.parts[0].html,/提交流程/);assert.ok(events.some(event=>event.type==='flowchart-part'));
  const snapshot=await c.store.readFull(c.project);assert.equal(snapshot.iterations[0].planner.flowchart,undefined);assert.equal(snapshot.iterations[0].planner.flowchartJob,undefined);
 }finally{persist.resolve();}
 const result=await pending;assert.equal(result.flowchartJob.status,'done');assert.equal(result.flowchart.id,running.flowchartJob.id);assert.equal((await c.service.readFlowchart(c.project)).flowchartJob.status,'done');
 const saved=(await c.store.readFull(c.project)).iterations[0].planner;assert.equal(saved.flowchart.id,result.flowchart.id);assert.equal(saved.flowchartJob,undefined);
});

test('generation or storage failure keeps the previous chart and exposes a failed runtime job',async t=>{
 const c=await fixture(t);const original=await c.service.change(c.project,{action:'generate-flowchart',version:c.state.version});
 c.calls.generate=async()=>{throw new Error('模型暂不可用');};
 await assert.rejects(c.service.change(c.project,{action:'generate-flowchart',version:original.version}),/模型暂不可用/);
 let state=await c.service.read(c.project);assert.deepEqual(state.flowchart,original.flowchart);assert.equal(state.flowchartJob.status,'failed');assert.match(state.flowchartJob.error,/模型暂不可用/);assert.equal(state.version,original.version);
 c.calls.generate=async()=>value;c.calls.persist=async()=>{throw new Error('保存失败');};
 await assert.rejects(c.service.change(c.project,{action:'generate-flowchart',version:state.version}),/保存失败/);
 state=await c.service.read(c.project);assert.deepEqual(state.flowchart,original.flowchart);assert.equal(state.flowchartJob.status,'failed');
});

test('single-chart saves validate the generated chart identity and preserve unrelated planner content',async t=>{
 const c=await fixture(t),state=await c.service.change(c.project,{action:'generate-flowchart',version:c.state.version}),browser=await chromium.launch({headless:true});
 let original;try{const page=await browser.newPage({javaScriptEnabled:false});await page.setContent(state.flowchart.html);original=(await page.evaluate(flowchartDocument))[0].html;}finally{await browser.close();}
 const input={action:'edit-flowchart',version:state.version,flowchartId:state.flowchart.id,index:0,original,html:original.replaceAll('提交申请','重新提交申请')};
 await assert.rejects(c.service.change(c.project,{...input,flowchartId:'old-chart'}),error=>error.statusCode===409);
 const result=await c.service.change(c.project,input);assert.match(result.flowchart.html,/重新提交申请/);assert.equal(result.flowchart.id,state.flowchart.id);assert.deepEqual(result.ends,state.ends);assert.equal(result.confirmed,state.confirmed);assert.equal(result.flowchart.stale,state.flowchart.stale);
 await assert.rejects(c.service.change(c.project,{...input,version:result.version}),error=>error.statusCode===409);assert.deepEqual((await c.service.read(c.project)).flowchart,result.flowchart);
});

test('HTTP streaming survives a disconnected viewer and exposes lightweight recovery plus result events',{timeout:15000},async()=>{
 const temp=await mkdtemp(join(tmpdir(),'flowchart-http-')),projectRoot=join(temp,'project');await mkdir(projectRoot);await writeFile(join(projectRoot,'index.html'),'<h1>申请</h1>');
 let gate=deferred(),flowCalls=0;
 const model=createServer(async(req,res)=>{
  if(req.method==='GET'){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'test'}]}));return;}
  let raw='';for await(const chunk of req)raw+=chunk;const body=JSON.parse(raw),task=JSON.parse(body.messages[1].content);
  if(task.type!=='flowchart'){res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify({summary:'申请需求',risks:[],questions:[],ends:[{name:'用户端',rows:[{module:'申请',feature:'提交',description:'提交后完成'}]}]})}}]}));return;}
  flowCalls++;res.setHeader('content-type','text/event-stream');
  const prefix='{"title":"申请流程","diagrams":['+JSON.stringify(diagram)+',';
  const chunk=content=>res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
  chunk(prefix);await gate.promise;chunk(JSON.stringify({...diagram,title:'确认结果'})+'],"questions":[]}');res.write('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\n');res.end('data: [DONE]\n\n');
 });
 await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
 const server=createDevServer({rootDir:projectRoot,editorDir:process.cwd(),stateDir:temp});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const api=async(path,body)=>{const response=await fetch(base+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;};
 try{
  await api('/api/ai/settings',{endpoint:'http://127.0.0.1:'+model.address().port+'/v1',model:'test',apiKey:'test-key'});
  const project=await api('/api/projects/open',{path:projectRoot}),requirementsPath='/api/requirements?project='+project.id;
  let state=await api(requirementsPath,{action:'create',version:0,name:'申请迭代',scene:'new',scope:'unknown'});const id=state.iterations[0].id;
  await api(requirementsPath,{action:'start',version:state.version,id});const path='/api/requirements-planner?project='+project.id+'&iteration='+id;
  state=await api(path,{action:'save',version:0,description:'提交申请',images:[]});state=await api(path,{action:'analyze',version:state.version});
  const controller=new AbortController(),response=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'generate-flowchart',version:state.version,stream:true}),signal:controller.signal});assert.match(response.headers.get('content-type'),/text\/event-stream/);
  async function until(predicate){const expires=Date.now()+5000;while(Date.now()<expires){const current=await api(path+'&view=flowchart');if(predicate(current))return current;await new Promise(resolve=>setTimeout(resolve,20));}throw new Error('等待流程图状态超时');}
  const running=await until(current=>current.flowchartJob?.parts.length===1);assert.equal(running.description,undefined);assert.equal(running.flowchartJob.status,'running');controller.abort();
  const duplicate=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'generate-flowchart',version:state.version})});assert.equal(duplicate.status,409);assert.equal(flowCalls,1);
  gate.resolve();const done=await until(current=>current.flowchartJob?.status==='done');assert.equal(done.flowchart.id,running.flowchartJob.id);assert.match(done.flowchart.html,/确认结果/);
  const complete=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({action:'generate-flowchart',version:done.version,stream:true})});
  const events=(await complete.text()).split('\n').filter(line=>line.startsWith('data: ')).map(line=>JSON.parse(line.slice(6)));assert.ok(events.some(event=>event.type==='flowchart-part'));assert.equal(events.at(-1).type,'result');assert.equal(events.at(-1).result.flowchartJob.status,'done');
 }finally{gate.resolve();server.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>model.close(resolve))]);await rm(temp,{recursive:true,force:true});}
});
