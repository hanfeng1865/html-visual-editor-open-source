import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAIService} from '../ai-service.mjs';
import {createAIResourceContext} from '../ai-resource-context.mjs';
import {createDevServer} from '../dev-server.mjs';
import {readAIEvents} from '../ai-stream.mjs';

test('resource extraction leaves executable data URLs, business data, short icons and ordinary source intact',()=>{
 const source=`const script="data:application/javascript;base64,${'A'.repeat(8192)}";\nconst data="data:application/json;base64,${'B'.repeat(8192)}";\nconst longText="${'x'.repeat(8192)}";\nconst icon="data:image/png;base64,AAAA";`;
 const context=createAIResourceContext({'app.js':source});
 assert.equal(context.files['app.js'],source);
 assert.deepEqual(context.resources,[]);
});

test('inline HTML images, CSS fonts and JSON escaped URLs retain keys, references and exact resource bytes',()=>{
 const image='data:image/png;base64,'+'AB+/'.repeat(2048);
 const font='data:font/woff2;charset=utf-8;base64,'+'BA+/'.repeat(2048);
 const sources={
  'index.html':`<img id="cover" alt="Original" src="${image}"><img id="copy" src="${image}">`,
  'style.css':`@font-face{font-family:demo;src:url('${font}')}h1{color:red}`,
  'assets.js':`window.assets={"cover.png":"${image.replaceAll('/','\\/')}"};window.title="Original";`,
 };
 const context=createAIResourceContext(sources);
 assert.equal(context.resources.length,4);
 assert.equal(new Set(context.resources.map(item=>item.token)).size,4);
 for(const [path,source] of Object.entries(sources)){
  assert.ok(context.files[path].length<400);
  assert.equal(context.restore(path,context.files[path]),source);
 }
 assert.equal(context.restore('index.html',context.files['index.html'].replace('Original','Updated')),sources['index.html'].replace('Original','Updated'));
 assert.equal(context.resources.at(-1).mediaType,'image/png');
});

test('missing, duplicate, altered and cross-file resource tokens cannot be written',()=>{
 const context=createAIResourceContext({'a.js':`const asset="data:image/png;base64,${'A'.repeat(8192)}";`,'b.js':'const title="Original";'});
 const token=context.resources[0].token,source=context.files['a.js'];
 for(const changed of [source.replace(token,''),source+`;const copy="${token}";`,source.replace(token,token.slice(0,-2)+'999__')])assert.throws(()=>context.restore('a.js',changed),/资源/);
 assert.throws(()=>context.restore('b.js',`const moved="${token}";`),/资源/);
});

async function setup(t,{payloadBytes=8192}={}){
 const root=await mkdtemp(join(tmpdir(),'ai-resource-context-'));
 t.after(async()=>{t.mock.restoreAll();await rm(root,{recursive:true,force:true});});
 const project={root,entry:'index.html',editsFile:join(root,'.visual-editor','edits.json')};
 const html='<h1>Original</h1><script src="offline-assets.js"></script>';
 const uri='data:image/png;base64,'+'A'.repeat(payloadBytes);
 const assets=`window.assets={"cover.png":"${uri}"};\nwindow.caption="Original";`;
 await writeFile(join(root,'index.html'),html);
 await writeFile(join(root,'offline-assets.js'),assets);
 const service=createAIService(join(root,'editor'));
 await service.settings({endpoint:'http://localhost:8317/v1',model:'test',apiKey:'test'});
 return {root,project,html,uri,assets,service};
}

function model(t,reply){
 const tasks=[];
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  const body=JSON.parse(options.body),task=JSON.parse(body.messages[1].content);
  tasks.push(task);
  return Response.json({choices:[{message:{content:JSON.stringify(reply(task,tasks.length,body.messages[0].content))}}]});
 });
 return tasks;
}

test('a 24MB referenced resource pack no longer blocks title edits and remains intact in preview and on disk',async t=>{
 const {root,project,html,assets,service}=await setup(t,{payloadBytes:24*1024*1024});
 const tasks=model(t,task=>{
  assert.ok(Buffer.byteLength(JSON.stringify(task))<16000);
  assert.match(task.files['offline-assets.js'],/cover\.png/);
  assert.match(task.files['offline-assets.js'],/window\.caption="Original"/);
  assert.ok(task.resources.some(resource=>resource.path==='offline-assets.js'&&resource.mediaType==='image/png'));
  return {edits:[{path:'index.html',before:'Original',after:'Updated'}]};
 });
 const result=await service.generate(project,{request:'修改标题'});
 assert.equal(tasks.length,1);
 assert.equal(service.proposal(result.id).allFiles['offline-assets.js'],assets);
 assert.equal(await readFile(join(root,'index.html'),'utf8'),html);
 await service.apply(project,{id:result.id,verified:true});
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets);
 assert.equal(await readFile(join(root,'index.html'),'utf8'),html.replace('Original','Updated'));
});

for(const fullFile of [false,true])test(`editing logic in a 24MB resource file restores all original data (${fullFile?'full file':'patch'})`,async t=>{
 const {root,project,assets,service}=await setup(t,{payloadBytes:24*1024*1024});
 model(t,(task,_count,instruction)=>{
  assert.ok(Buffer.byteLength(task.files['offline-assets.js'])<1000);
  assert.match(instruction,/resources/);
  return fullFile?{files:{'offline-assets.js':task.files['offline-assets.js'].replace('Original','Updated')}}:{edits:[{path:'offline-assets.js',before:'window.caption="Original"',after:'window.caption="Updated"'}]};
 });
 const result=await service.generate(project,{request:'修改图片说明'});
 assert.ok(Buffer.byteLength(JSON.stringify(result))<16000,'public proposals must fit the event stream without sending entire resource bodies');
 assert.equal(result.changes[0].resourcesOmitted,true);
 assert.match(result.changes[0].before,/本地资源/);
 assert.match(result.changes[0].after,/window\.caption="Updated"/);
 assert.equal(result.changes[0].before.replace('Original','Updated'),result.changes[0].after,'unchanged resources should not appear changed in the diff');
 assert.equal(service.proposal(result.id).allFiles['offline-assets.js'],assets.replace('Original','Updated'));
 await service.apply(project,{id:result.id,verified:true});
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets.replace('Original','Updated'));
});

test('validation repair uses the complete resource data and retains the first edit',async t=>{
 const {root,project,assets,service}=await setup(t);
 const tasks=model(t,(_task,count)=>({edits:[{path:count===1?'offline-assets.js':'index.html',before:count===1?'window.caption="Original"':'Original',after:count===1?'window.caption="Updated"':'Updated'}]}));
 const first=await service.generate(project,{request:'修改标题和图片说明'});
 const repaired=await service.generate(project,{repair:{id:first.id,failures:['标题仍未更新']}});
 assert.ok(Buffer.byteLength(tasks[1].files['offline-assets.js'])<1000);
 assert.match(tasks[1].files['offline-assets.js'],/caption="Updated"/);
 await service.apply(project,{id:repaired.id,verified:true});
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets.replace('Original','Updated'));
});

test('discarding a hidden resource in a model full-file reply stops before a proposal or save',async t=>{
 const {root,project,assets,service}=await setup(t);
 model(t,()=>({files:{'offline-assets.js':'window.assets={};window.caption="Updated";'}}));
 await assert.rejects(service.generate(project,{request:'修改图片说明'}),/资源/);
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets);
});

test('read-only discussion also omits large resource bodies without changing the files',async t=>{
 const {root,project,assets,service}=await setup(t,{payloadBytes:24*1024*1024});
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  const body=JSON.parse(options.body),task=JSON.parse(body.messages[1].content);
  assert.ok(Buffer.byteLength(JSON.stringify(task))<16000);
  assert.match(task.files['offline-assets.js'],/cover\.png/);
  assert.match(body.messages[0].content,/resources/);
  return Response.json({choices:[{message:{content:'建议调整标题。'}}]});
 });
 assert.deepEqual(await service.discuss(project,{request:'标题如何调整？'}),{reply:'建议调整标题。'});
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets);
});

test('streamed generation sends a compact diff while HTTP preview and apply retain complete 24MB resources',async t=>{
 const {root,assets}=await setup(t,{payloadBytes:24*1024*1024}),actualFetch=globalThis.fetch;
 const server=createDevServer({rootDir:root,editorDir:join(root,'editor')});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(async()=>{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
 const base=`http://127.0.0.1:${server.address().port}`;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  if(String(url).startsWith('http://localhost:8317/')){
   const task=JSON.parse(JSON.parse(options.body).messages[1].content);
   assert.ok(Buffer.byteLength(JSON.stringify(task))<16000);
   return Response.json({choices:[{message:{content:JSON.stringify({edits:[{path:'offline-assets.js',before:'window.caption="Original"',after:'window.caption="Updated"'}]})}}]});
  }
  return actualFetch(url,options);
 });
 async function post(path,body){const response=await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(response.status,200);return response;}
 const project=await(await post('/api/projects/open',{path:root})).json();
 const response=await post(`/api/ai/generate?project=${project.id}&entry=index.html`,{request:'修改图片说明',stream:true});
 const events=[];await readAIEvents(response,event=>events.push(event));
 assert.equal(events.some(event=>event.type==='error'),false);
 const proposal=events.find(event=>event.type==='result').proposal;
 assert.ok(Buffer.byteLength(JSON.stringify(proposal))<16000);
 const preview=await fetch(base+proposal.previewUrl.replace('index.html','offline-assets.js'));
 assert.equal(await preview.text(),assets.replace('Original','Updated'));
 const baseline=await fetch(base+proposal.baselineUrl.replace('index.html','offline-assets.js'));
 assert.equal(await baseline.text(),assets);
 await(await post(`/api/ai/apply?project=${project.id}&entry=index.html`,{id:proposal.id,verified:true})).json();
 assert.equal(await readFile(join(root,'offline-assets.js'),'utf8'),assets.replace('Original','Updated'));
});
