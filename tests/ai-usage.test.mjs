import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createAIService} from '../ai-service.mjs';
import {readAIModelResponse} from '../ai-stream.mjs';

test('streaming retains usage-only final frames and exposes usage even when completion is interrupted',async()=>{
 const usage={prompt_tokens:120,completion_tokens:30,total_tokens:150};
 const frame=data=>'data: '+JSON.stringify(data)+'\n\n';
 const stream=finished=>new Response(frame({model:'actual-model',choices:[{delta:{content:'ok'},...(finished?{finish_reason:'stop'}:{})}]})+frame({choices:[],usage}),{headers:{'content-type':'text/event-stream'}});
 let observed;
 const result=await readAIModelResponse(stream(true),undefined,{onUsage:value=>{observed=value;}});
 assert.deepEqual(result.usage,usage);assert.deepEqual(observed,usage);assert.equal(result.model,'actual-model');
 observed=null;await assert.rejects(readAIModelResponse(stream(false),undefined,{onUsage:value=>{observed=value;}}),/中断/);assert.deepEqual(observed,usage);
});

test('usage survives restart, separates models, includes boundaries and fills idle dates',async t=>{
 const {createAIUsageStore}=await import('../ai-usage-store.mjs');
 const root=await mkdtemp(join(tmpdir(),'token-usage-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const store=createAIUsageStore(root);
 await Promise.all([
  store.record({model:'alpha',at:'2026-10-01T15:59:59Z',usage:{prompt_tokens:10,completion_tokens:5,total_tokens:15}}),
  store.record({model:'alpha',at:'2026-10-01T16:00:00Z',usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}}),
  store.record({model:'beta',at:'2026-10-04T15:59:59Z',usage:{input_tokens:8,output_tokens:2}}),
  store.record({model:'beta',at:'2026-10-04T12:00:00Z'}),
  store.record({model:'beta',at:'2026-10-04T16:00:00Z',usage:{total_tokens:900}})
 ]);
 const report=await createAIUsageStore(root).report({start:'2026-10-02',end:'2026-10-04',timeZone:'Asia/Shanghai'});
 assert.deepEqual(report.dates,['2026-10-02','2026-10-03','2026-10-04']);
 assert.equal(report.totalTokens,40);assert.equal(report.requests,3);assert.equal(report.unreportedRequests,1);
 assert.deepEqual(report.series.map(s=>[s.model,s.values,s.totalTokens]),[['alpha',[30,0,0],30],['beta',[0,0,10],10]]);
 assert.equal(report.series[1].unreportedRequests,1);
 const saved=await readFile(join(root,'.editor-workspaces','ai-usage.jsonl'),'utf8');assert.equal(saved.trim().split('\n').length,5);
 for(const query of [{start:'2026-02-30',end:'2026-03-01'},{start:'2026-10-05',end:'2026-10-01'},{start:'2020-01-01',end:'2026-10-01'},{start:'2026-10-01',end:'2026-10-01',timeZone:'bad'}])await assert.rejects(store.report(query),e=>e.statusCode===400);
});

test('real model calls record usage once, request stream usage and count missing usage separately',async t=>{
 const root=await mkdtemp(join(tmpdir(),'usage-service-'));t.after(()=>rm(root,{recursive:true,force:true}));
 const service=createAIService(root);await service.settings({endpoint:'http://127.0.0.1:8317/v1',model:'selected-model',apiKey:'secret'});
 let sent;
 t.mock.method(globalThis,'fetch',async(url,options)=>{sent=JSON.parse(options.body);return new Response('data: '+JSON.stringify({choices:[{delta:{content:'{}'},finish_reason:'stop'}]})+'\n\ndata: '+JSON.stringify({choices:[],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}})+'\n\n',{headers:{'content-type':'text/event-stream'}});});
 await service.discussRequirements({instruction:'test',task:{}});
 assert.deepEqual(sent.stream_options,{include_usage:true});
 t.mock.restoreAll();t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{message:{content:'ok'}}]}));
 await service.testConnection();
 const day=new Date().toISOString().slice(0,10);
 const report=await service.usage({start:day,end:day,timeZone:'UTC'});
 assert.equal(report.totalTokens,30);assert.equal(report.requests,2);assert.equal(report.unreportedRequests,1);assert.equal(report.series[0].model,'selected-model');
 assert.ok(!(await readFile(join(root,'.editor-workspaces','ai-usage.jsonl'),'utf8')).includes('secret'));
});

test('empty dates and unreported-only dates remain distinct from measured zero',async t=>{
 const {createAIUsageStore}=await import('../ai-usage-store.mjs');
 const root=await mkdtemp(join(tmpdir(),'usage-empty-'));t.after(()=>rm(root,{recursive:true,force:true}));const store=createAIUsageStore(root);
 const range={start:'2026-10-01',end:'2026-10-03',timeZone:'UTC'};
 assert.equal((await store.report(range)).requests,0);
 await store.record({model:'no-usage',at:'2026-10-02T00:00:00Z',usage:{total_tokens:-2}});
 const report=await store.report(range);assert.deepEqual(report.series[0].values,[0,null,0]);assert.equal(report.totalTokens,0);assert.equal(report.unreportedRequests,1);
});

test('usage endpoint exposes persisted totals and validates date ranges',async t=>{
 const {createAIUsageStore}=await import('../ai-usage-store.mjs'),{createDevServer}=await import('../dev-server.mjs');
 const root=await mkdtemp(join(tmpdir(),'usage-api-'));t.after(()=>rm(root,{recursive:true,force:true}));
 await createAIUsageStore(root).record({model:'api-model',at:'2026-10-02T12:00:00Z',usage:{total_tokens:234}});
 const server=createDevServer({rootDir:root,stateDir:root});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url=`http://127.0.0.1:${server.address().port}/api/ai/usage`;
 const response=await fetch(url+'?start=2026-10-02&end=2026-10-02&timeZone=UTC');assert.equal(response.status,200);assert.equal((await response.json()).totalTokens,234);
 assert.equal((await fetch(url+'?start=2026-10-03&end=2026-10-02')).status,400);
});
