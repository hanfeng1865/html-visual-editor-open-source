import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,mkdir,cp,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createServer} from 'node:http';
import {createDevServer} from '../dev-server.mjs';

const temp=await mkdtemp(join(tmpdir(),'runtime-browser-')),project=join(temp,'project'),editorDir=join(temp,'editor');await mkdir(project);
await cp(new URL('../',import.meta.url),editorDir,{recursive:true,filter:path=>!['dist','.git','node_modules','.editor-workspaces','editor-config.json'].includes(path.split(/[\\/]/).pop())});
await writeFile(join(project,'index.html'),'<!doctype html><html><body><h1 id="title">Original</h1></body></html>');
const script=join(temp,'runtime.mjs');
await writeFile(script,`let input='';for await(const c of process.stdin)input+=c;const b=JSON.parse(input);let task;try{task=JSON.parse(b.messages[1]?.content);}catch{};let content=task?(b.messages[0].content.includes('只读思考模式')?'Runtime discussion ready':JSON.stringify({summary:'更新标题',edits:[{path:'index.html',before:'Original',after:'Runtime saved'}],explanation:'标题已更新'})):'OK';console.log(JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]}));`);
const catalog=join(temp,'catalog.mjs');
await writeFile(catalog,`import {createInterface} from 'node:readline';if(process.argv.includes('mcp')){console.log('[]');}else if(process.argv.includes('app-server')){for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);if(m.method==='initialize')console.log(JSON.stringify({id:m.id,result:{}}));if(m.method==='model/list')console.log(JSON.stringify({id:m.id,result:{data:[{model:'catalog-first',displayName:'First model'},{model:'catalog-second',displayName:'Second model'}],nextCursor:null}}));}}else if(process.argv.includes('--print')){for await(const line of createInterface({input:process.stdin})){const m=JSON.parse(line);console.log(JSON.stringify({type:'control_response',response:{subtype:'success',request_id:m.request_id,response:{models:[{value:'claude-choice',displayName:'Claude choice'}]}}}));}}else{for await(const c of process.stdin){}console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:'OK'}}));console.log(JSON.stringify({type:'turn.completed'}));}`);
const model=createServer(async(req,res)=>{
 res.setHeader('content-type','application/json');
 if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'api-model'}]}));
 for await(const c of req){}res.end(JSON.stringify({choices:[{message:{content:'OK'}}]}));
});
await new Promise(r=>model.listen(0,'127.0.0.1',r));
const server=createDevServer({rootDir:temp,editorDir});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
async function post(path,body){return (await fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();}
const p=await post('/api/projects/open',{path:project});
const endpoint=`http://127.0.0.1:${model.address().port}/v1`;
try{
 const input={base,project:p.id,endpoint,command:process.execPath,args:JSON.stringify([script]),catalogArgs:JSON.stringify([catalog])};
 const scriptText=`
const task=await taskSpace('AI runtime 模型下拉与连接回归');console.log('SPACE',task.spaceId);const page=task.page('p1');const input=${JSON.stringify(input)};
async function scroll(selector){await page.evaluate(selector=>document.querySelector(selector).scrollIntoView({block:'center',inline:'nearest'}),selector);}
async function click(selector){await scroll(selector);try{await page.click(selector);}catch(error){console.log('Click failed:',selector);console.log(await page.snapshot({scope:'full_page'}));throw error;}}
async function fill(selector,value){await scroll(selector);await page.fill(selector,value);}
async function select(selector,value){await scroll(selector);await page.selectOption(selector,value);}
await page.goto(input.base+'/editor/editor.html?project='+input.project+'&entry=index.html');
await page.waitForSelector('#ai-chat-button',{state:'visible'});await click('#ai-chat-button');
console.log((await page.snapshot()).slice(-5000));
if(!await page.evaluate(()=>!!document.getElementById('ai-connection-kind')))throw Error('缺少 AI 连接方式选择');
await page.waitForFunction(()=>document.querySelector('#ai-settings').open&&document.querySelector('#ai-connection-kind').value==='runtime');
if(await page.evaluate(()=>document.querySelector('#ai-connection-kind').options[0].value)!=='runtime')throw Error('本机 runtime 未排在首位');
if(!await page.evaluate(()=>document.querySelector('#ai-api-fields').hidden&&!document.querySelector('#ai-runtime-fields').hidden))throw Error('首次配置未默认展示本机 runtime');
await page.waitForFunction(()=>!document.querySelector('#ai-runtime-detect').disabled&&!document.querySelector('#ai-runtime-models-load').disabled);
await select('#ai-runtime-select','codex');await click('#ai-runtime-launch > summary');await fill('#ai-runtime-command',input.command);await fill('#ai-runtime-args',input.catalogArgs);await click('#ai-runtime-models-load');
await page.waitForFunction(()=>[...document.querySelector('#ai-runtime-model-select').options].some(x=>x.value==='model:catalog-second'));
if(!await page.evaluate(()=>document.querySelector('#ai-runtime-model').hidden))throw Error('正常选择模型时不应展开手动输入');
await select('#ai-runtime-model-select','model:catalog-second');await click('#ai-settings-save');await page.waitForFunction(()=>document.querySelector('#ai-status').textContent.includes('已保存'));
if(JSON.parse((await page.fetch('/api/ai/settings')).body).runtime.model!=='catalog-second')throw Error('下拉模型未用于保存的连接');
await click('#ai-test');await page.waitForFunction(()=>document.querySelector('#ai-test-result').dataset.kind==='success',undefined,{timeout:15000});
await select('#ai-runtime-select','claude');await click('#ai-runtime-launch > summary');await fill('#ai-runtime-command',input.command);await fill('#ai-runtime-args',input.catalogArgs);await click('#ai-runtime-models-load');
await page.waitForFunction(()=>[...document.querySelector('#ai-runtime-model-select').options].some(x=>x.value==='model:claude-choice'));
if(await page.evaluate(()=>[...document.querySelector('#ai-runtime-model-select').options].some(x=>x.value==='model:catalog-second')))throw Error('切换工具后仍展示上一工具的模型');
await select('#ai-runtime-select','codex');await page.waitForFunction(()=>[...document.querySelector('#ai-runtime-model-select').options].some(x=>x.value==='model:catalog-first'));
if(await page.evaluate(()=>document.querySelector('#ai-runtime-model-select').value)!=='model:catalog-second')throw Error('切回工具丢失其已选模型');
await select('#ai-runtime-model-select','');if(await page.evaluate(()=>document.querySelector('#ai-runtime-model').value)!=='')throw Error('默认模型未清除指定模型');
await select('#ai-connection-kind','api');await fill('#ai-endpoint',input.endpoint);await fill('#ai-model','api-model');await fill('#ai-api-key','browser-private-key');await click('#ai-settings-save');
await page.waitForFunction(()=>document.querySelector('#ai-status').textContent.includes('已保存'));
await select('#ai-connection-kind','runtime');
await page.waitForFunction(()=>document.querySelector('#ai-runtime-select')?.options.length>=5);
await select('#ai-runtime-select','custom');
await fill('#ai-runtime-command',input.command);await fill('#ai-runtime-args',input.args);await select('#ai-runtime-protocol','openai-json');await select('#ai-runtime-model-select','manual');await fill('#ai-runtime-model','browser-runtime');
await page.evaluate(()=>document.querySelector('#ai-test').scrollIntoView({block:'center'}));await click('#ai-test');await page.waitForFunction(()=>document.querySelector('#ai-test-result').dataset.kind==='success',undefined,{timeout:15000});
await click('#ai-settings-save');await page.waitForFunction(()=>document.querySelector('#ai-status').textContent.includes('已保存'));
if(await page.evaluate(()=>document.querySelector('#ai-connection').textContent)!=='已连接')throw Error('保存后连接结果被覆盖');
for(const selector of ['#layers-toggle','#editor-help-toggle']){
 await click(selector);await click('#ai-chat-button');
 await page.waitForFunction(()=>document.querySelector('#ai-connection').textContent==='已连接');
}
await click('#ai-close');await click('#ai-chat-button');await page.waitForFunction(()=>document.querySelector('#ai-connection').textContent==='已连接');
let saved=await page.fetch('/api/ai/settings');let value=JSON.parse(saved.body);if(value.connection!=='runtime'||!value.hasAPIKey)throw Error('runtime 未保存或原接口密钥丢失');
if(saved.body.includes('browser-private-key'))throw Error('设置响应泄漏密钥');
await page.goto(input.base+'/editor/editor.html?project='+input.project+'&entry=index.html');await page.waitForSelector('#ai-chat-button',{state:'visible'});await click('#ai-chat-button');await click('#ai-settings > summary');
if(await page.evaluate(()=>document.querySelector('#ai-connection-kind').value)!=='runtime')throw Error('刷新后未恢复 runtime');
if(await page.evaluate(()=>document.querySelector('#ai-runtime-command').value)!==input.command)throw Error('刷新后未恢复启动程序');
if(await page.evaluate(()=>document.querySelector('#ai-connection').textContent)!=='已连接')throw Error('刷新后测试连接结果丢失');
await click('#ai-mode-discuss');await fill('#ai-chat-input','讨论当前页面');await click('#ai-chat-send');await page.waitForFunction(()=>document.querySelector('#ai-chat-log').textContent.includes('Runtime discussion ready'),undefined,{timeout:15000});
await page.waitForFunction(()=>!document.querySelector('#ai-discussion-stop')||document.querySelector('#ai-discussion-stop').hidden);
await click('#ai-mode-edit');await fill('#ai-chat-input','修改标题');await click('#ai-chat-send');await page.waitForFunction(()=>document.querySelector('#ai-run-state').dataset.state==='success',undefined,{timeout:30000});
await fill('#ai-runtime-command','/runtime-not-installed');
if(await page.evaluate(()=>document.querySelector('#ai-connection').textContent)!=='待保存')throw Error('更换启动程序后仍误报已连接');
await page.evaluate(()=>document.querySelector('#ai-test').scrollIntoView({block:'center'}));await click('#ai-test');await page.waitForFunction(()=>document.querySelector('#ai-test-result').dataset.kind==='error');
await click('#ai-settings-save');await page.waitForFunction(()=>document.querySelector('#ai-status').textContent.includes('未找到'));
await click('#ai-mode-discuss');await fill('#ai-chat-input','失败时保留输入');await click('#ai-chat-send');await page.waitForFunction(()=>document.querySelector('#ai-discussion-status').textContent.includes('未找到'));
if(await page.evaluate(()=>document.querySelector('#ai-chat-input').value)!=='失败时保留输入')throw Error('连接失败丢失输入');
await select('#ai-connection-kind','api');
if(await page.evaluate(()=>document.querySelector('#ai-endpoint').value)!==input.endpoint)throw Error('原接口设置丢失');
await click('#ai-settings-save');await page.waitForFunction(()=>document.querySelector('#ai-status').textContent.includes('已保存'));await page.evaluate(()=>document.querySelector('#ai-test').scrollIntoView({block:'center'}));await click('#ai-test');await page.waitForFunction(()=>document.querySelector('#ai-test-result').dataset.kind==='success');
await click('#ai-close');await click('#ai-chat-button');await page.waitForFunction(()=>document.querySelector('#ai-connection').textContent==='已连接');
if(await page.evaluate(()=>document.querySelector('#ai-connection-kind').value)!=='api')throw Error('已保存的 API 连接被默认 runtime 覆盖');
await click('#ai-settings > summary');
await select('#ai-connection-kind','runtime');await select('#ai-runtime-select','workbuddy');
if(!await page.evaluate(()=>document.querySelector('#ai-runtime-protocol-row').hidden&&!document.querySelector('#ai-runtime-launch').open))throw Error('WorkBuddy 未提供内置调用方式');
await select('#ai-runtime-select','deepseek');
if(!await page.evaluate(()=>document.querySelector('#ai-runtime-protocol-row').hidden&&!document.querySelector('#ai-runtime-launch').open))throw Error('DeepSeek Harness 未提供内置调用方式');
await select('#ai-runtime-select','custom');
if(await page.evaluate(()=>document.querySelector('#ai-runtime-command').value)!=='/runtime-not-installed')throw Error('切换 runtime 丢失各自设置');
await page.screenshot({path:'/tmp/html-editor-runtime-settings.png'});
await task.finish({keep:[]});console.log('PASS: runtime 模型自动加载、切换工具更新列表、选择保存测试、保留各自模型、默认与手动输入、已连接状态回归、讨论修改与 API 设置保留');`;
 const result=await promisify(execFile)('ego-browser',['nodejs','-e',scriptText],{maxBuffer:2*1024*1024,timeout:120000});console.log(result.stdout);if(result.stderr)console.error(result.stderr);
 assert.match(await readFile(join(project,'index.html'),'utf8'),/Runtime saved/);
 assert.equal((await(await fetch(base+'/api/ai/settings')).json()).connection,'api');
}catch(error){console.error(error.stdout||'');throw error;}
finally{await new Promise(r=>{server.close(r);server.closeAllConnections();});await new Promise(r=>{model.close(r);model.closeAllConnections();});await rm(temp,{recursive:true,force:true});}
