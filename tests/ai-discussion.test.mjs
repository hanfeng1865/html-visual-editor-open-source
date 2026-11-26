import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,readdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAIService} from '../ai-service.mjs';
async function fixture(t){
 const root=await mkdtemp(join(tmpdir(),'ai-discuss-')),editor=join(root,'editor');
 const project={root,entry:'index.html',editsFile:join(root,'.visual-editor/edits.json')};
 await writeFile(join(root,'index.html'),'<h1>保存页面</h1><script src="app.js"></script>');await writeFile(join(root,'app.js'),'const saved=true;');
 await mkdir(join(root,'.visual-editor'));await writeFile(project.editsFile,'{"version":1,"patches":{}}');
 const service=createAIService(editor);await service.settings({endpoint:'http://127.0.0.1:8317/v1',model:'test',apiKey:'private-test-key'});
 t.after(async()=>{t.mock.restoreAll();await rm(root,{recursive:true,force:true});});return {root,project,service};
}
async function snapshot(root){const values={};async function walk(path=''){for(const item of await readdir(join(root,path),{withFileTypes:true})){const key=path?`${path}/${item.name}`:item.name;values[key]=item.isDirectory()?'directory':await readFile(join(root,key),'base64');if(item.isDirectory())await walk(key);}}await walk();return values;}
const modelReply=(content,finish_reason='stop')=>Response.json({choices:[{finish_reason,message:{content}}]});
test('discussion and task preserve page and settings files while recording usage',async t=>{
 const {root,project,service}=await fixture(t),before=await snapshot(root);let sent;
 t.mock.method(globalThis,'fetch',async(_url,options)=>{sent=JSON.parse(options.body);return modelReply('## 建议\n先确认业务条件');});
 const history=[{role:'user',content:'确认添加按钮',mode:'discuss'},{role:'assistant',content:'可增加弹窗',mode:'edit'}];
 const selection={kind:'region',rect:{x:0,y:0,width:20,height:20},elements:[]};
 const images=[{name:'参考.png',url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aZ9kAAAAASUVORK5CYII='}];
 const progress=[];assert.deepEqual(await service.discuss(project,{request:'讨论按钮',history,selection,images,hasUnsavedDraft:true},{onProgress:e=>progress.push(e)}),{reply:'## 建议\n先确认业务条件'});
 assert.equal(sent.messages[1].content[1].image_url.url,images[0].url);
 const task=JSON.parse(sent.messages[1].content[0].text);assert.deepEqual(task.selection,selection);assert.equal(task.files['app.js'],'const saved=true;');assert.equal(task.hasUnsavedDraft,true);assert.deepEqual(task.history,history);assert.ok(progress.some(e=>e.type==='text'&&e.text==='## 建议\n先确认业务条件'));
 await service.discuss(project,{request:'整理任务',purpose:'task',history});assert.match(sent.messages[0].content,/已确认/);assert.match(sent.messages[0].content,/否定/);assert.match(sent.messages[0].content,/不执行/);const after=await snapshot(root);const usagePath='editor/.editor-workspaces/ai-usage.jsonl';assert.ok(after[usagePath]);delete after[usagePath];assert.deepEqual(after,before);
});
test('streaming discussion emits accumulated text and rejects empty, truncated and interrupted replies',async t=>{
 const {project,service}=await fixture(t);let response;
 t.mock.method(globalThis,'fetch',async()=>response);
 const events=[{choices:[{delta:{content:'你'}}]},{choices:[{delta:{content:'好'},finish_reason:'stop'}]}];
 response=new Response(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});
 const progress=[];assert.deepEqual(await service.discuss(project,{request:'你好'},{onProgress:e=>progress.push(e)}),{reply:'你好'});assert.deepEqual(progress.filter(e=>e.type==='text').map(e=>e.text),['你','你好']);
 for(const result of [modelReply(''),modelReply('部分','length'),modelReply('不允许','content_filter'),new Response('data: {"choices":[{"delta":{"content":"部分"}}]}\n\n',{headers:{'content-type':'text/event-stream'}})]){response=result;await assert.rejects(service.discuss(project,{request:'你好'}));}
});
test('discussion validates inputs before model access and supports cancellation and provider errors',async t=>{
 const {project,service}=await fixture(t);let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;return modelReply('ok');});
 for(const input of [null,[],{}, {request:1},{request:'x'.repeat(12001)},{request:'x',purpose:'execute'},{request:'x',history:[{role:'system',content:'x'}]},{request:'x',history:[{role:'user',content:'x',mode:'bad'}]},{request:'x',history:Array(13).fill({role:'user',content:'x'})},{request:'x',hasUnsavedDraft:'yes'},{request:'x',images:[{name:'a',url:'https://invalid'}]},{request:'x',selection:{}}])await assert.rejects(service.discuss(project,input));
 assert.equal(calls,0);const controller=new AbortController();controller.abort();await assert.rejects(service.discuss(project,{request:'x'},{signal:controller.signal}));assert.equal(calls,0);
 t.mock.restoreAll();t.mock.method(globalThis,'fetch',async(_url,{signal})=>new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true})));
 const active=new AbortController(),pending=service.discuss(project,{request:'x'},{signal:active.signal});setTimeout(()=>active.abort(),20);await assert.rejects(pending,/停止/);
 t.mock.restoreAll();t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message:'private-test-key rejected'}},{status:401}));await assert.rejects(service.discuss(project,{request:'x'}),e=>e.statusCode===502&&!e.message.includes('private-test-key'));
});
test('discussion endpoint returns reply at top level for JSON and SSE and streams errors',async t=>{
 const {root}=await fixture(t),{createDevServer}=await import('../dev-server.mjs');
 await writeFile(join(root,'prototype.html'),'<h1>页面</h1>');
 const server=createDevServer({rootDir:root,editorDir:join(root,'editor'),stateDir:join(root,'editor')});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const nativeFetch=globalThis.fetch,url=`http://127.0.0.1:${server.address().port}/api/ai/discuss`;
 t.mock.method(globalThis,'fetch',async()=>modelReply('讨论结果'));
 const post=body=>nativeFetch(url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 assert.deepEqual(await (await post({request:'讨论'})).json(),{reply:'讨论结果'});
 const result=await (await post({request:'讨论',stream:true})).text();assert.match(result,/"type":"text","text":"讨论结果"/);assert.match(result,/"type":"result","reply":"讨论结果"/);assert.doesNotMatch(result,/"proposal"/);
 const error=await (await post({request:'',stream:true})).text();assert.match(error,/"type":"error"/);assert.doesNotMatch(error,/"type":"result"/);
});
test('discussion accepts 100000 characters but rejects oversized JSON and stream replies without forwarding excess',async t=>{
 const {project,service}=await fixture(t);let response;
 t.mock.method(globalThis,'fetch',async()=>response);
 const limit='文'.repeat(100000);response=modelReply(limit);assert.equal((await service.discuss(project,{request:'讨论'})).reply,limit);
 response=modelReply(limit+'超');await assert.rejects(service.discuss(project,{request:'讨论'}),/100000.*缩小|缩小.*100000/);
 const events=[{choices:[{delta:{content:'已收到'}}]},{choices:[{delta:{content:limit},finish_reason:'stop'}]}];
 response=new Response(events.map(e=>`data: ${JSON.stringify(e)}\n\n`).join(''),{headers:{'content-type':'text/event-stream'}});
 const progress=[];await assert.rejects(service.discuss(project,{request:'讨论'},{onProgress:e=>progress.push(e)}),/100000.*缩小|缩小.*100000/);
 assert.deepEqual(progress.filter(e=>e.type==='text').map(e=>e.text),['已收到']);
});
test('discussion hides configured credentials in arbitrary stream and network errors',async t=>{
 const {project,service}=await fixture(t);
 t.mock.method(globalThis,'fetch',async()=>{throw new Error('network private-test-key private-test-key');});
 await assert.rejects(service.discuss(project,{request:'讨论'}),e=>e.statusCode===502&&!e.message.includes('private-test-key')&&e.message.includes('[已隐藏]'));
 t.mock.restoreAll();t.mock.method(globalThis,'fetch',async()=>new Response('data: '+JSON.stringify({error:{message:'upstream private-test-key failed'}})+'\n\n',{headers:{'content-type':'text/event-stream'}}));
 await assert.rejects(service.discuss(project,{request:'讨论'},{onProgress:()=>{}}),e=>e.statusCode===502&&!e.message.includes('private-test-key')&&e.message.includes('[已隐藏]'));
});
