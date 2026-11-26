import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,cp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDevServer} from '../dev-server.mjs';

const temp=await mkdtemp(join(tmpdir(),'ai-mobile-context-')),project=join(temp,'project'),editorDir=join(temp,'editor');
await mkdir(project);
await cp(new URL('../',import.meta.url),editorDir,{recursive:true,filter:path=>!['.git','node_modules','.editor-workspaces','editor-config.json','output','dist','release'].includes(path.split(/[\\/]/).pop())});
await writeFile(join(project,'index.html'),'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><h1 id="title">Original</h1>');
const tasks=[];let release;
const gate=new Promise(resolve=>{release=resolve;});
const model=createServer(async(req,res)=>{
 res.setHeader('content-type','application/json');
 if(req.url==='/v1/models')return res.end(JSON.stringify({data:[{id:'test'}]}));
 let body='';for await(const chunk of req)body+=chunk;
 const task=JSON.parse(JSON.parse(body).messages[1].content);tasks.push(task);
 const number=tasks.length;if(number===1)await gate;
 res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({edits:[{path:'index.html',before:task.files['index.html'],after:`<!doctype html><h1 id="title">Version ${number}</h1>`}]})}}]}));
});
await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const server=createDevServer({rootDir:temp,editorDir});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const post=(path,data)=>fetch(base+path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
const opened=await(await post('/api/projects/open',{path:project})).json();
await post('/api/ai/settings',{endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'test',apiKey:'test-only'});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1550,height:1050}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));page.setDefaultTimeout(15000);
 await page.goto(`${base}/editor/editor.html?project=${opened.id}&entry=index.html`);
 await page.frameLocator('#prototype-frame').locator('body[data-ve-editor-ready=true]').waitFor();
 await page.locator('[data-viewport="mobile"]').click();
 await page.locator('#ai-chat-button').click();await page.locator('#ai-mode-edit').click();
 await page.locator('#ai-chat-input').fill('新增学生列表');await page.locator('#ai-chat-send').click();
 // Capture the actual request at the editor boundary, not a synthetic viewport helper.
 await page.waitForFunction(()=>document.getElementById('ai-run-state').dataset.phase==='generate');
 await page.locator('[data-viewport="desktop"]').click();
 await page.locator('#ai-chat-input').fill('调整桌面展示');await page.locator('#ai-chat-send').click();
 assert.equal(await page.locator('#ai-task-list li').count(),1);
 await page.locator('[data-viewport="mobile"]').click();release();
 await page.frameLocator('#prototype-frame').locator('#title').filter({hasText:'Version 2'}).waitFor({timeout:30000});
 assert.equal(tasks.length,2);
 assert.equal(tasks[0].previewViewport?.device,'mobile');assert.equal(tasks[0].previewViewport?.width,430);
 assert.equal(tasks[1].previewViewport?.device,'desktop');assert.equal(tasks[1].previewViewport?.width,1440);
 assert.ok(tasks.every(task=>task.previewViewport.height>0));
 assert.deepEqual(errors,[]);
 console.log('PASS: mobile canvas reaches the model; queued requests retain the device selected at submission');
}finally{
 release();await browser.close();await new Promise(resolve=>server.close(resolve));await new Promise(resolve=>model.close(resolve));await rm(temp,{recursive:true,force:true});
}
