import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAIService} from '../ai-service.mjs';
import {createAIRuntimeManager} from '../ai-runtime.mjs';

async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ve-runtime-service-')),editor=join(root,'editor');await mkdir(editor);
 const script=join(root,'runtime.mjs');
 await writeFile(script,`let input='';for await(const c of process.stdin)input+=c;const b=JSON.parse(input);let task;try{task=JSON.parse(b.messages[1]?.content);}catch{};const instruction=b.messages[0]?.content||'';let content='OK';if(task?.files){content=instruction.includes('只读思考模式')?'runtime discussion':JSON.stringify({summary:'修改标题',edits:[{path:'index.html',before:'Original',after:'Runtime title'}],explanation:'标题已修改'});}else if(task)content=JSON.stringify({reply:'runtime requirements'});console.log(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}],usage:{input_tokens:8,output_tokens:4}}));`);
 const runtime={id:'custom',command:process.execPath,args:[script],protocol:'openai-json',model:'test-runtime',images:true};
 const manager=createAIRuntimeManager({home:root,env:{...process.env,PATH:''},extraBinDirs:[],appPaths:[]});
 const service=createAIService(editor,{runtimeManager:manager});
 const project={root,entry:'index.html',editsFile:join(root,'.visual-editor','edits.json')};await writeFile(join(root,'index.html'),'<h1 id="title">Original</h1>');
 t.after(async()=>{await service.close?.();await manager.close();await rm(root,{recursive:true,force:true});});
 return {root,editor,service,manager,runtime,project};
}
test('switching to runtime preserves the old API settings and does not expose its key',async t=>{
 const f=await fixture(t),api={endpoint:'https://example.com/v1',model:'api-model',apiKey:'private-api-key'};
 await f.service.settings(api);const selected=await f.service.settings({connection:'runtime',runtime:f.runtime});
 assert.equal(selected.connection,'runtime');assert.equal(selected.ready,true);assert.equal(selected.endpoint,api.endpoint);assert.equal(selected.hasAPIKey,true);
 assert.doesNotMatch(JSON.stringify(selected),/private-api-key/);
 const restarted=createAIService(f.editor,{runtimeManager:f.manager});assert.equal((await restarted.settings()).runtime.command,process.execPath);
 const switched=await f.service.settings({connection:'api',endpoint:api.endpoint,model:api.model,apiKey:''});
 assert.equal(switched.connection,'api');assert.equal(switched.ready,true);assert.equal(switched.runtimeProfiles.custom.command,process.execPath);
 assert.equal(JSON.parse(await readFile(join(f.editor,'.editor-workspaces','ai-config.json'))).apiKey,api.apiKey);
});
test('runtime can be configured without an API key and connection testing actually invokes it',async t=>{
 const f=await fixture(t);await f.service.settings({connection:'runtime',runtime:f.runtime});
 const result=await f.service.testConnection();assert.equal(result.connected,true);assert.equal(result.connection,'runtime');assert.equal(result.model,'test-runtime');
 const models=await f.service.listModels({connection:'runtime',runtime:f.runtime});assert.equal(models.source,'unsupported');assert.deepEqual(models.models,[]);
});
test('successful runtime tests survive settings reads and saves only for the tested configuration',async t=>{
 const f=await fixture(t),input={connection:'runtime',runtime:f.runtime};
 assert.equal((await f.service.settings(input)).connectionTest,undefined);
 const result=await f.service.testConnection(input);
 assert.deepEqual((await f.service.settings()).connectionTest,result);
 assert.deepEqual((await f.service.settings(input)).connectionTest,result);
 const changed=await f.service.settings({connection:'runtime',runtime:{...f.runtime,model:'another-model'}});
 assert.equal(changed.connectionTest,undefined);
 assert.deepEqual((await f.service.settings(input)).connectionTest,result);
 const restarted=createAIService(f.editor,{runtimeManager:f.manager});
 assert.equal((await restarted.settings()).connectionTest,undefined,'a fresh service must not claim a live connection from an old session');
});
test('a failed runtime retest clears the previous connected result',async t=>{
 const f=await fixture(t);await f.service.settings({connection:'runtime',runtime:f.runtime});
 await f.service.testConnection();
 assert.equal((await f.service.settings()).connectionTest?.connected,true);
 await writeFile(f.runtime.args[0],'process.exit(1);');
 await assert.rejects(f.service.testConnection(),/runtime/);
 assert.equal((await f.service.settings()).connectionTest,undefined);
});
test('API connection proof follows the effective key without exposing it or making extra model calls',async t=>{
 const f=await fixture(t);let calls=0;
 const model=createServer(async(req,res)=>{calls++;for await(const chunk of req){}res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));});
 await new Promise(r=>model.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{model.close(r);model.closeAllConnections();}));
 const input={connection:'api',endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'api-model',apiKey:'private-proof-key'};
 const result=await f.service.testConnection(input);
 assert.equal((await f.service.settings()).connectionTest,undefined,'testing a draft must not save or connect a different configuration');
 const saved=await f.service.settings(input);assert.deepEqual(saved.connectionTest,result);
 assert.doesNotMatch(JSON.stringify(saved),/private-proof-key/);
 assert.deepEqual((await f.service.settings()).connectionTest,result);assert.equal(calls,1);
 assert.equal((await f.service.settings({...input,apiKey:'replacement-key'})).connectionTest,undefined);
});
test('changing API endpoint or credential mode does not retain a previous direct key',async t=>{
 const f=await fixture(t);
 await f.service.settings({endpoint:'https://first.example/v1',model:'api',apiKey:'first-private-key'});
 await f.service.settings({connection:'runtime',runtime:f.runtime});
 const changed=await f.service.settings({connection:'api',endpoint:'https://second.example/v1',model:'api',apiKey:''});
 assert.equal(changed.hasAPIKey,false);assert.equal(changed.ready,false);
 assert.doesNotMatch(await readFile(join(f.editor,'.editor-workspaces','ai-config.json'),'utf8'),/first-private-key/);
 assert.equal(changed.runtimeProfiles.custom.command,process.execPath);
});
test('discussion, requirements and source editing use runtime and retain the existing save gate',async t=>{
 const f=await fixture(t);await f.service.settings({connection:'runtime',runtime:f.runtime});
 assert.equal((await f.service.discuss(f.project,{request:'讨论页面'})).reply,'runtime discussion');
 assert.deepEqual(await f.service.discussRequirements({instruction:'只返回 JSON',task:{request:'梳理需求'}}),{reply:'runtime requirements'});
 const generated=await f.service.generate(f.project,{request:'修改标题'});
 assert.match(generated.changes[0].after,/Runtime title/);
 assert.match(await readFile(join(f.root,'index.html'),'utf8'),/Original/);
 await assert.rejects(f.service.apply(f.project,{id:generated.id,verified:false}),/验证/);
 await f.service.apply(f.project,{id:generated.id,verified:true});assert.match(await readFile(join(f.root,'index.html'),'utf8'),/Runtime title/);
});
test('unavailable runtime stays selected, reports unavailable and never falls back to the API',async t=>{
 const f=await fixture(t);let calls=0;
 const model=createServer((req,res)=>{calls++;res.end('{}');});await new Promise(r=>model.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>model.close(r)));
 await f.service.settings({endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'api',apiKey:'secret'});
 const settings=await f.service.settings({connection:'runtime',runtime:{id:'codex'}});assert.equal(settings.ready,false);assert.equal(settings.connection,'runtime');
 await assert.rejects(f.service.discuss(f.project,{request:'讨论'}),/未找到/);assert.equal(calls,0);
});
test('runtime image limitations are explicit and transcription still uses the preserved API',async t=>{
 const f=await fixture(t);let transcription=false;
 const model=createServer(async(req,res)=>{transcription=req.url==='/v1/audio/transcriptions';for await(const chunk of req){}res.setHeader('content-type','application/json');res.end(JSON.stringify({text:'录音文本'}));});
 await new Promise(r=>model.listen(0,'127.0.0.1',r));t.after(()=>new Promise(r=>{model.close(r);model.closeAllConnections();}));
 await f.service.settings({endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'api',apiKey:'secret'});
 await f.service.settings({connection:'runtime',runtime:{...f.runtime,images:false}});
 await assert.rejects(f.service.discuss(f.project,{request:'看图',images:[{name:'图.png',url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jN1QAAAAASUVORK5CYII='}]}),/图片/);
 assert.equal(await f.service.transcribeRequirements({name:'record.webm',url:'data:audio/webm;base64,aGVsbG8='}),'录音文本');assert.equal(transcription,true);
});
test('transcription explains that an API connection is required when only runtime is configured',async t=>{
 const f=await fixture(t);await f.service.settings({connection:'runtime',runtime:f.runtime});
 await assert.rejects(f.service.transcribeRequirements({name:'record.webm',url:'data:audio/webm;base64,aGVsbG8='}),/录音转写.*模型接口/);
});
