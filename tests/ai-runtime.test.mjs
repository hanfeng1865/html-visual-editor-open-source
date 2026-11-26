import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,access,rm,chmod} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAIRuntimeManager,normalizeAIRuntime} from '../ai-runtime.mjs';
import {readAIModelResponse} from '../ai-stream.mjs';

async function fixture(t,source){
 const root=await mkdtemp(join(tmpdir(),'ve-runtime-test-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const script=join(root,'fake.mjs');await writeFile(script,source);
 const manager=createAIRuntimeManager({home:root,env:{...process.env,PATH:''},extraBinDirs:[],appPaths:[]});
 t.after(()=>manager.close());
 return {root,manager,config:{id:'custom',command:process.execPath,args:[script],protocol:'openai-json',model:'test-runtime',images:true}};
}
const echo=`let input='';for await(const chunk of process.stdin)input+=chunk;const body=JSON.parse(input);console.log(JSON.stringify({choices:[{message:{content:JSON.stringify({messages:body.messages,cwd:process.cwd()})}}],usage:{prompt_tokens:4,completion_tokens:3}}));`;
const body={model:'test-runtime',messages:[{role:'system',content:'编辑器规则'},{role:'user',content:'修改页面'}]};

test('Codex model discovery uses paginated native metadata without sending a model task',async t=>{
 const f=await fixture(t,`import {createInterface} from 'node:readline';for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);if(m.method==='initialize')console.log(JSON.stringify({id:m.id,result:{}}));else if(m.method==='model/list')console.log(JSON.stringify({id:m.id,result:m.params.cursor?{data:[{model:'second',displayName:'Second'},{model:'hidden',hidden:true}],nextCursor:null}:{data:[{model:'first',displayName:'First'}],nextCursor:'next'}}));else if(m.method!=='initialized')process.exit(2);}`);
 const out=await f.manager.models({...f.config,id:'codex'});
 assert.equal(out.source,'runtime');assert.deepEqual(out.models,[{id:'first',name:'First'},{id:'second',name:'Second'}]);
});
test('Claude and WorkBuddy expose only model names from their native initialization response',async t=>{
 for(const id of ['claude','workbuddy']){
  const f=await fixture(t,`import {createInterface} from 'node:readline';for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);if(m.type!=='control_request'||m.request.subtype!=='initialize')process.exit(2);console.log(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{models:[{value:'alpha',displayName:'Alpha'},{id:'beta',name:'Beta'},{id:'beta',name:'Duplicate'}],account:{token:'private-account-token'}}}}));}`);
  const out=await f.manager.models({...f.config,id});
  assert.deepEqual(out.models,[{id:'alpha',name:'Alpha'},{id:'beta',name:'Beta'}]);assert.doesNotMatch(JSON.stringify(out),/private-account-token|account/);
 }
});
test('DeepSeek returns its configured model without exposing provider credentials or claiming a full catalog',async t=>{
 const f=await fixture(t,`if(!process.argv.includes('--dump-config'))process.exit(2);console.log(JSON.stringify([{id:'agent-default-model',config:{provider:'existing-provider',model:'chosen'}},{id:'account',config:{apiKey:'private-account-token'}}]));`);
 const out=await f.manager.models({...f.config,id:'deepseek'});
 assert.equal(out.source,'configured');assert.deepEqual(out.models,[{id:'existing-provider/chosen',name:'existing-provider/chosen'}]);assert.doesNotMatch(JSON.stringify(out),/private-account-token|apiKey/);
});
test('custom runtimes without a model-list protocol stay usable without being launched for discovery',async t=>{
 const f=await fixture(t,`process.exit(2);`),out=await f.manager.models(f.config);
 assert.equal(out.source,'unsupported');assert.deepEqual(out.models,[]);
});
test('model discovery ignores malformed and private protocol output in its error message',async t=>{
 const f=await fixture(t,`console.log(JSON.stringify({type:'control_response',response:{subtype:'error',request_id:'models',error:'private-account-token'}}));`);
 await assert.rejects(f.manager.models({...f.config,id:'claude'}),error=>/模型列表/.test(error.message)&&!error.message.includes('private-account-token'));
});
test('closing the manager stops a model-list process and removes its temporary workspace',async t=>{
 if(process.platform==='win32')return t.skip('POSIX signal fixture');
 const f=await fixture(t,''),record=join(f.root,'model-process.json');let pid;
 await writeFile(f.config.args[0],`import {writeFile} from 'node:fs/promises';process.on('SIGTERM',()=>{});await writeFile(${JSON.stringify(record)},JSON.stringify({pid:process.pid,cwd:process.cwd()}));setInterval(()=>{},1000);`);
 t.after(()=>{if(pid)try{process.kill(-pid,'SIGKILL');}catch{}});
 const pending=f.manager.models({...f.config,id:'codex'}),rejected=assert.rejects(pending,/abort|停止|关闭/i);
 let data;const until=Date.now()+3000;while(!data&&Date.now()<until){try{data=JSON.parse(await readFile(record,'utf8'));}catch{}if(!data)await new Promise(r=>setTimeout(r,10));}
 assert.ok(data);pid=data.pid;await f.manager.close();await rejected;
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});await assert.rejects(access(data.cwd));
});

test('custom runtime receives complete messages on stdin and runs outside the project',async t=>{
 const f=await fixture(t,echo),events=[];
 const response=await f.manager.request(f.config,body);
 const result=await readAIModelResponse(response,event=>events.push(event));
 const output=JSON.parse(result.choices[0].message.content);
 assert.deepEqual(output.messages,body.messages);assert.notEqual(output.cwd,f.root);
 assert.equal(result.usage.prompt_tokens,4);assert.equal(result.choices[0].finish_reason,'stop');
 await assert.rejects(access(output.cwd),'temporary workspace is removed before success is delivered');
});
test('text adapter uses stdin and does not interpret command arguments as shell code',async t=>{
 const f=await fixture(t,`let input='';for await(const chunk of process.stdin)input+=chunk;console.log(JSON.stringify({input,args:process.argv.slice(2)}));`);
 const marker=join(f.root,'injected');
 const config={...f.config,protocol:'text',args:[...f.config.args,'; touch '+marker]};
 const result=await readAIModelResponse(await f.manager.request(config,body));
 const output=JSON.parse(result.choices[0].message.content);
 assert.match(output.input,/编辑器规则/);assert.match(output.input,/修改页面/);
 assert.equal(output.args[0],'; touch '+marker);await assert.rejects(access(marker));
});
test('discovery finds executables without launching them and distinguishes desktop-only tools',async t=>{
 const f=await fixture(t,echo),bin=join(f.root,'bin'),app=join(f.root,'WorkBuddy.app');await mkdir(bin);await mkdir(app);
 const path=join(bin,'codex');await writeFile(path,'#!/bin/sh\ntouch "'+join(f.root,'launched')+'"\n');await chmod(path,0o755);
 const manager=createAIRuntimeManager({home:f.root,env:{PATH:bin},extraBinDirs:[],appPaths:[{id:'workbuddy',path:app}]});t.after(()=>manager.close());
 const {runtimes}=await manager.discover();
 assert.equal(runtimes.find(item=>item.id==='codex').available,true);
 const workbuddy=runtimes.find(item=>item.id==='workbuddy');assert.equal(workbuddy.installed,true);assert.equal(workbuddy.available,false);
 await assert.rejects(access(join(f.root,'launched')));
});
test('images are retained in JSON input and rejected before launch when unsupported',async t=>{
 const f=await fixture(t,echo),image={type:'image_url',image_url:{url:'data:image/png;base64,aGVsbG8='}};
 const input={...body,messages:[body.messages[0],{role:'user',content:[{type:'text',text:'看图'},image]}]};
 const output=await readAIModelResponse(await f.manager.request(f.config,input));
 assert.deepEqual(JSON.parse(output.choices[0].message.content).messages,input.messages);
 await assert.rejects(f.manager.request({...f.config,protocol:'text',images:false},input),/图片/);
});
test('Codex adapter reads only the final assistant message and requires turn completion',async t=>{
 const f=await fixture(t,`let input='';for await(const c of process.stdin)input+=c;for(const event of [{type:'item.completed',item:{type:'agent_message',text:'准备处理'}},{type:'item.completed',item:{type:'agent_message',text:'最终回复'}},{type:'turn.completed',usage:{input_tokens:5,output_tokens:2}}])console.log(JSON.stringify(event));`);
 const output=await readAIModelResponse(await f.manager.request({...f.config,protocol:'codex'},body));
 assert.equal(output.choices[0].message.content,'最终回复');assert.equal(output.usage.input_tokens,5);
 const g=await fixture(t,`console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'不完整'}}));`);
 await assert.rejects(readAIModelResponse(await g.manager.request({...g.config,protocol:'codex'},body)),/未完成|中断/);
});
test('Claude adapter streams text once and accepts the final result',async t=>{
 const f=await fixture(t,`let input='';for await(const c of process.stdin)input+=c;const msg=JSON.parse(input);if(msg.type!=='user')process.exit(2);for(const event of [{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'完整'}}},{type:'stream_event',event:{type:'content_block_delta',delta:{type:'text_delta',text:'回复'}}},{type:'result',subtype:'success',is_error:false,result:'完整回复',usage:{input_tokens:3,output_tokens:2}}])console.log(JSON.stringify(event));`);
 const events=[],output=await readAIModelResponse(await f.manager.request({...f.config,protocol:'claude'},body),e=>events.push(e),{text:true});
 assert.equal(output.choices[0].message.content,'完整回复');assert.ok(events.some(e=>e.type==='text'&&e.text==='完整'));
});
test('runtime failure never returns partial output or raw stderr credentials',async t=>{
 const f=await fixture(t,`console.log('partial');console.error('private-secret-value');process.exitCode=2;`);
 await assert.rejects(readAIModelResponse(await f.manager.request({...f.config,protocol:'text'},body)),error=>{
  assert.match(error.message,/runtime|运行|退出/i);assert.doesNotMatch(error.message,/private-secret-value/);return true;
 });
 const g=await fixture(t,`console.log(JSON.stringify({type:'result',subtype:'error_during_execution',is_error:true,result:'private-secret-value'}));`);
 await assert.rejects(readAIModelResponse(await g.manager.request({...g.config,protocol:'claude'},body)),error=>!error.message.includes('private-secret-value'));
});
test('abort stops the runtime, removes its temporary directory and prevents late side effects',async t=>{
 const f=await fixture(t,`console.log(process.cwd());setTimeout(()=>process.exit(0),60000);`);
 // Use an observed first text event to abort after the child has actually started.
 const controller=new AbortController();let cwd;
 const response=await f.manager.request({...f.config,protocol:'text'},body,{signal:controller.signal});
 await assert.rejects(readAIModelResponse(response,e=>{if(e.type==='text'){cwd=e.text.trim();controller.abort();}},{text:true}),/停止|abort/i);
 assert.ok(cwd);await new Promise(r=>setTimeout(r,100));await assert.rejects(access(cwd));
});
test('runtime timeout is reported separately from a user stop',async t=>{
 const f=await fixture(t,`setTimeout(()=>process.exit(0),60000);`);
 await assert.rejects(readAIModelResponse(await f.manager.request({...f.config,protocol:'text'},body,{signal:AbortSignal.timeout(50)})),error=>error.statusCode===504&&/超时/.test(error.message));
});
test('closing the manager waits for requests that are still preparing and prevents later launch',async t=>{
 const f=await fixture(t,`console.log('ran-after-close');`);
 const pending=f.manager.request({...f.config,protocol:'text'},body);
 const failed=assert.rejects(pending.then(response=>readAIModelResponse(response)),/abort|停止|关闭/i);
 await f.manager.close();await failed;
});
test('built-in Codex disables configured MCP servers and side-effecting features without replacing provider settings',async t=>{
 const f=await fixture(t,`if(process.argv.includes('list')){console.log(JSON.stringify([{name:'external_server',enabled:true},{name:'another-server',enabled:false}]));}else{for await(const c of process.stdin){}console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:JSON.stringify(process.argv.slice(2))}}));console.log(JSON.stringify({type:'turn.completed'}));}`);
 const output=await readAIModelResponse(await f.manager.request({...f.config,id:'codex'},body));
 const args=JSON.parse(output.choices[0].message.content);
 for(const required of ['mcp_servers.external_server.enabled=false','mcp_servers.another-server.enabled=false','features.hooks=false','features.plugins=false','features.shell_tool=false','notify=[]','web_search="disabled"'])assert.ok(args.includes(required),required);
 assert.equal(args.includes('--ignore-user-config'),false,'keep the selected provider and authentication in the runtime');
});
test('Codex refuses to start a task when configured MCP servers cannot be safely disabled',async t=>{
 const f=await fixture(t,`if(process.argv.includes('list'))console.log(JSON.stringify([{name:'unsafe.server'}]));else console.log('unexpected-task');`);
 await assert.rejects(f.manager.request({...f.config,id:'codex'},body),/隔离|MCP/);
});
test('built-in Claude disables hooks, built-in tools, Chrome and configured MCP servers',async t=>{
 const f=await fixture(t,`for await(const c of process.stdin){}console.log(JSON.stringify({type:'result',subtype:'success',is_error:false,result:JSON.stringify(process.argv.slice(2))}));`);
 const output=await readAIModelResponse(await f.manager.request({...f.config,id:'claude'},body)),args=JSON.parse(output.choices[0].message.content);
 assert.ok(args.includes('--no-chrome'));assert.ok(args.includes('--strict-mcp-config'));assert.ok(args.includes('--safe-mode'));
 assert.equal(args[args.indexOf('--tools')+1],'');
});
test('shutdown also awaits a Codex metadata subprocess that ignores the first stop signal',async t=>{
 if(process.platform==='win32')return t.skip('POSIX signal fixture');
 const f=await fixture(t,''),pidFile=join(f.root,'preflight-pid');let pid;
 await writeFile(f.config.args[0],`import {writeFile} from 'node:fs/promises';process.on('SIGTERM',()=>{});await writeFile(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000);`);
 t.after(()=>{if(pid){try{process.kill(-pid,'SIGKILL');}catch{}try{process.kill(pid,'SIGKILL');}catch{}}});
 const pending=f.manager.request({...f.config,id:'codex'},body);
 const rejected=assert.rejects(pending.then(response=>readAIModelResponse(response)),/abort|停止|关闭/i);
 const until=Date.now()+3000;while(!pid&&Date.now()<until){try{pid=Number(await readFile(pidFile,'utf8'));}catch{}if(!pid)await new Promise(r=>setTimeout(r,10));}
 assert.ok(pid);await f.manager.close();await rejected;
 assert.throws(()=>process.kill(pid,0),{code:'ESRCH'});
});

test('WorkBuddy and DeepSeek have native defaults without requiring a custom command',()=>{
 for(const id of ['workbuddy','deepseek']){
  const runtime=normalizeAIRuntime({id});assert.equal(runtime.protocol,id);assert.equal(runtime.command,'');
 }
});
test('discovery locates the bundled runtime in both desktop applications without launching it',async t=>{
 const f=await fixture(t,echo),apps=[{id:'workbuddy',path:join(f.root,'WorkBuddy.app')},{id:'deepseek',path:join(f.root,'DeepSeek Harness.app')}];
 const paths=[join(apps[0].path,'Contents/Resources/app.asar.unpacked/cli/bin/codebuddy'),join(apps[1].path,'Contents/Resources/runtime/cli/bin/dsh')];
 for(const path of paths){await mkdir(join(path,'..'),{recursive:true});await writeFile(path,'#!/bin/sh\nexit 9\n');await chmod(path,0o755);}
 const manager=createAIRuntimeManager({home:f.root,env:{PATH:''},extraBinDirs:[],appPaths:apps});t.after(()=>manager.close());
 const {runtimes}=await manager.discover();
 for(const [index,{id}] of apps.entries()){
  const found=runtimes.find(item=>item.id===id);assert.equal(found.available,true);assert.equal(found.command,paths[index]);
  assert.equal((await manager.status({id})).ready,true);
 }
});
test('WorkBuddy passes a tool-free prompt, accepts its result and reports missing backend login even on exit zero',async t=>{
 const f=await fixture(t,`let input='';for await(const c of process.stdin)input+=c;const msg=JSON.parse(input);console.log(JSON.stringify({type:'result',subtype:'success',result:JSON.stringify({args:process.argv.slice(2),msg}),is_error:false}));`);
 const output=await readAIModelResponse(await f.manager.request({...f.config,id:'workbuddy'},body)),received=JSON.parse(output.choices[0].message.content);
 assert.match(received.msg.message.content[0].text,/修改页面/);const args=received.args;
 assert.equal(args[args.indexOf('--tools')+1],'');assert.ok(args.includes('--strict-mcp-config'));assert.ok(args.includes('--no-plugin-management'));
 assert.equal(args[args.indexOf('--setting-sources')+1],'none');assert.equal(JSON.parse(args[args.indexOf('--settings')+1]).disableAllHooks,true);
 const g=await fixture(t,`console.error('Authentication required. Please use /login command to sign in to your account');`);
 await assert.rejects(readAIModelResponse(await g.manager.request({...g.config,id:'workbuddy'},body)),/后台.*登录|登录.*后台/);
 const h=await fixture(t,`console.log(JSON.stringify({type:'result',subtype:'error_during_execution',is_error:true,errors:['Authentication required. Please use /login command to sign in to your account']}));`);
 await assert.rejects(readAIModelResponse(await h.manager.request({...h.config,id:'workbuddy'},body)),/后台.*登录|登录.*后台/);
});
const dshTree=[['timer','cordis-plugin-timer'],['llm','dsh-llm'],['session','dsh-session'],['agent','dsh-agent'],['tools','dsh-tools'],['session-projection','dsh-session-projection'],['agent-loop','dsh-agent-loop'],['agent-default-model','dsh-agent-default-model'],['headless-startup','dsh-headless/startup'],['headless-runner','dsh-headless'],['tool-bash','dsh-tool-bash'],['custom-mcp','dsh-mcp-client'],['credentials','dsh-credentials-local']].map(([id,name])=>({id,name:'@deepseek-ai/'+name,...(id==='agent-default-model'?{config:{provider:'deepseek-official',model:'deepseek-flash'}}:{})}));
test('DeepSeek uses headless JSON with an isolated overlay and reads the lossless final answer',async t=>{
 const f=await fixture(t,`import {readFile} from 'node:fs/promises';if(process.argv.includes('--dump-config')){console.log(${JSON.stringify(JSON.stringify(dshTree))});}else{let input='';for await(const c of process.stdin)input+=c;const args=process.argv.slice(2),patch=JSON.parse(await readFile(args[args.indexOf('--patch')+1],'utf8'));console.log(JSON.stringify({type:'text',text:'preview',truncated:true}));console.log(JSON.stringify({type:'final',text:JSON.stringify({input,args,patch})}));}`);
 const result=await readAIModelResponse(await f.manager.request({...f.config,id:'deepseek',images:false},body)),output=JSON.parse(result.choices[0].message.content);
 assert.ok(output.args.includes('--json'));assert.ok(output.args.includes('headless'));assert.match(output.input,/修改页面/);
 for(const id of ['tool-bash','custom-mcp'])assert.equal(output.patch.find(row=>row.id===id).disabled,true);
 assert.equal(output.patch.find(row=>row.id==='credentials').disabled,false);
 assert.equal(output.patch.find(row=>row.id==='agent-loop').disabled,undefined,'keep the native activation setting');
 assert.equal(output.patch.find(row=>row.id==='session-projection').disabled,undefined);
});
test('DeepSeek rejects incomplete and failed runs without returning a partial answer or private diagnostics',async t=>{
 for(const events of [[{type:'text',text:'partial'}],[{type:'error',message:'private-secret-value'}]]){
  const f=await fixture(t,`if(process.argv.includes('--dump-config'))console.log(${JSON.stringify(JSON.stringify(dshTree))});else for(const e of ${JSON.stringify(events)})console.log(JSON.stringify(e));`);
  await assert.rejects(readAIModelResponse(await f.manager.request({...f.config,id:'deepseek',images:false},body)),error=>/未完成|中断|DeepSeek/.test(error.message)&&!error.message.includes('private-secret-value'));
 }
});
test('DeepSeek refuses grouped trees whose nested entries can override isolation targets',async t=>{
 const tree=[...dshTree,{id:'custom-group',group:true,config:[{id:'tools',name:'@deepseek-ai/dsh-mcp-client'}]}];
 const f=await fixture(t,`if(process.argv.includes('--dump-config'))console.log(${JSON.stringify(JSON.stringify(tree))});else console.log(JSON.stringify({type:'final',text:'should not run'}));`);
 await assert.rejects(f.manager.request({...f.config,id:'deepseek'},body),/隔离/);
});
test('changing only a DeepSeek model retains its configured provider and account route',async t=>{
 const tree=dshTree.map(row=>row.id==='agent-default-model'?{...row,config:{provider:'my-existing-provider',model:'previous-model'}}:row);
 const f=await fixture(t,`import {readFile} from 'node:fs/promises';if(process.argv.includes('--dump-config'))console.log(${JSON.stringify(JSON.stringify(tree))});else{for await(const c of process.stdin){}const args=process.argv.slice(2),patch=JSON.parse(await readFile(args[args.indexOf('--patch')+1],'utf8'));console.log(JSON.stringify({type:'final',text:JSON.stringify(patch.find(row=>row.id==='agent-default-model').config)}));}`);
 const out=await readAIModelResponse(await f.manager.request({...f.config,id:'deepseek',model:'another-model'},body));
 assert.deepEqual(JSON.parse(out.choices[0].message.content),{provider:'my-existing-provider',model:'another-model'});
 const explicit=await readAIModelResponse(await f.manager.request({...f.config,id:'deepseek',model:'chosen-provider/chosen-model'},body));
 assert.deepEqual(JSON.parse(explicit.choices[0].message.content),{provider:'chosen-provider',model:'chosen-model'});
});
test('DeepSeek preserves account-platform settings and does not start a disabled account plugin',async t=>{
 const tree=[...dshTree,{id:'deepseek-account',name:'@deepseek-ai/dsh-deepseek-account-platform',disabled:true,config:{platformOrigin:'https://account.example.test',requestHeaders:{'X-Tenant':'existing'}}}];
 const f=await fixture(t,`import {readFile} from 'node:fs/promises';if(process.argv.includes('--dump-config'))console.log(${JSON.stringify(JSON.stringify(tree))});else{for await(const c of process.stdin){}const args=process.argv.slice(2),patch=JSON.parse(await readFile(args[args.indexOf('--patch')+1],'utf8'));console.log(JSON.stringify({type:'final',text:JSON.stringify(patch.find(row=>row.id==='deepseek-account'))}));}`);
 const out=await readAIModelResponse(await f.manager.request({...f.config,id:'deepseek'},body));
 assert.deepEqual(JSON.parse(out.choices[0].message.content),{id:'deepseek-account'});
});
test('DeepSeek retains reported token usage and leaves incomplete usage unknown',async t=>{
 for(const missing of [false,true]){
  const events=[{type:'status',phase:'step_end',usage:{inputTokens:3,outputTokens:2}},{type:'status',phase:'step_end',...(missing?{}:{usage:{inputTokens:5,outputTokens:4}})},{type:'final',text:'OK'}];
  const f=await fixture(t,`if(process.argv.includes('--dump-config'))console.log(${JSON.stringify(JSON.stringify(dshTree))});else{for await(const c of process.stdin){}for(const event of ${JSON.stringify(events)})console.log(JSON.stringify(event));}`);
  const out=await readAIModelResponse(await f.manager.request({...f.config,id:'deepseek'},body));
  if(missing)assert.equal(out.usage,undefined);else assert.deepEqual(out.usage,{input_tokens:8,output_tokens:6});
 }
});
