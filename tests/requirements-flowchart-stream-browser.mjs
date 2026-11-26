import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createDevServer} from '../dev-server.mjs';

const root=await mkdtemp(join(tmpdir(),'flowchart-live-'));
await writeFile(join(root,'prototype.html'),'<!doctype html><title>Test</title><p>Test</p>');
const diagram=title=>({title,nodes:[{id:'start',kind:'start',label:'填写申请'},{id:'done',kind:'end',label:'提交完成'}],edges:[{from:'start',to:'done'}],rules:['必填内容完整后提交']});
const first=diagram('申请流程'),second=diagram('处理流程');
const result={title:'本轮流程',summary:'先提交再处理',diagrams:[first,second],questions:['异常由谁处理？']};
let release,mode='complete',calls=0;
const model=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;
 const task=JSON.parse(JSON.parse(raw).messages[1].content);
 const send=content=>res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
 res.writeHead(200,{'content-type':'text/event-stream'});
 if(task.type==='flowchart'){
  calls++;
  const full=JSON.stringify(result),prefix=full.slice(0,full.indexOf(JSON.stringify(second)));
  for(let i=0;i<prefix.length;i+=7)send(prefix.slice(i,i+7));
  await new Promise(resolve=>{release=resolve;});
  if(mode==='fail'){res.end();return;}
  send(full.slice(prefix.length));
 }else send(JSON.stringify({summary:'申请需求',risks:[],questions:['异常由谁处理？'],ends:[{name:'用户端',rows:[{module:'申请',feature:'提交申请',description:'填写后提交申请'}]}]}));
 res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
});
await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const server=createDevServer({rootDir:root,stateDir:root,editorDir:process.cwd()});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
async function api(path,input){const response=await fetch(base+path,input?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(input)}:{});const value=await response.json();assert.equal(response.ok,true,JSON.stringify(value));return value;}
const browser=await chromium.launch({headless:true});
try{
 await api('/api/ai/settings',{endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'test',apiKey:'test-only-key'});
 let state=await api('/api/requirements',{action:'create',version:0,name:'申请业务',scene:'new',scope:'all',pages:[],note:'填写申请后提交'});
 const id=state.iterations[0].id;
 await api('/api/requirements',{action:'start',version:state.version,id});
 const url='/api/requirements-planner?iteration='+id;
 await api(url,{action:'analyze',version:0});
 const page=await browser.newPage({viewport:{width:1440,height:1000}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));page.on('dialog',dialog=>dialog.accept());
 await page.route('**/flowchart-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/editor/requirements.css"><link rel="stylesheet" href="/editor/diagram.css"><body></body>'}));
 const open=async(readOnly=false)=>{
  await page.evaluate(async({id,readOnly})=>{
   const {createRequirementsPlannerUI}=await import('/editor/requirements-planner-ui.mjs');
   window.ui=createRequirementsPlannerUI({endpoint:path=>path+'?iteration='+id});await ui.open({readOnly});
  },{id,readOnly});
  await page.click('[data-planner-tab="flowchart"]');
 };
 await page.goto(base+'/flowchart-test');await open();
 await page.click('[data-rp="generate-flowchart"]');
 await page.locator('.rp-flowchart-card').waitFor();
 assert.equal(await page.locator('.rp-flowchart-card').count(),1,'first chart displays before model is released');
 assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true);
 if(process.env.FLOWCHART_QA_SCREENSHOTS)await page.screenshot({path:join(process.env.FLOWCHART_QA_SCREENSHOTS,'flowchart-progress.png')});
 assert.equal((await api(url+'&view=flowchart')).flowchart,null,'partial chart not prematurely persisted');
 await page.click('[data-planner-tab="reminders"]');assert.match(await page.locator('.rp-questions').innerText(),/异常/);
 await page.click('[data-planner-tab="flowchart"]');await page.getByRole('button',{name:'放大查看',exact:true}).click();
 await page.locator('#diagram-dialog:visible').waitFor();
 const frame=page.frameLocator('#diagram-preview');
 await frame.locator('h2').waitFor();assert.equal(await frame.locator('svg').count(),1);
 if(process.env.FLOWCHART_QA_SCREENSHOTS)await page.screenshot({path:join(process.env.FLOWCHART_QA_SCREENSHOTS,'flowchart-enlarged.png')});
 await page.click('#diagram-edit-manually');
 await frame.locator('h2').dblclick();await frame.locator('textarea').fill('手工修改申请流程');await frame.locator('textarea').press('Control+Enter');
 await page.click('#diagram-edit-save');assert.equal(await page.locator('#diagram-edit-save').isDisabled(),true);
 release();
 await page.waitForFunction(()=>!document.querySelector('#diagram-edit-toolbar')||document.querySelector('#diagram-edit-toolbar').hidden||getComputedStyle(document.querySelector('#diagram-edit-toolbar')).display==='none');
 await frame.locator('h2').filter({hasText:'手工修改申请流程'}).waitFor();
 await page.locator('#diagram-dialog [data-action="close"]').click();
 await page.waitForFunction(()=>document.querySelectorAll('.rp-flowchart-card').length===2&&!document.querySelector('[data-rp="generate-flowchart"]').disabled);
 const saved=await api(url);assert.match(saved.flowchart.html,/手工修改申请流程/);assert.match(saved.flowchart.html,/处理流程/);
 assert.match(await page.locator('.rp-workspace .rp-flowchart-cards').innerText(),/先提交再处理/);assert.match(await page.locator('.rp-workspace .rp-flowchart-cards').innerText(),/异常由谁处理/);
 await page.getByRole('button',{name:'放大查看',exact:true}).first().click();await frame.locator('h2').filter({hasText:'手工修改申请流程'}).waitFor();await page.locator('#diagram-dialog [data-action="close"]').click();

 // Actual page reload severs the generation stream. Reopening resumes from the runtime job.
 await page.click('[data-rp="generate-flowchart"]');await page.waitForFunction(()=>document.querySelectorAll('.rp-flowchart-card').length===1);
 await page.reload();await open();await page.locator('.rp-flowchart-card').waitFor();
 assert.equal(calls,2,'reload does not submit another model request');assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true);
 await page.click('[data-rp="close"]');release();
 await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
 assert.equal(await page.locator('.rp-workspace').isVisible(),false,'completion does not reopen a closed dialog');
 await page.evaluate(()=>ui.open());await page.click('[data-planner-tab="flowchart"]');
 await page.waitForFunction(()=>document.querySelectorAll('.rp-flowchart-card').length===2);
 assert.match(await page.locator('.rp-flowchart-card').first().innerText(),/申请流程/);

 // A POST that never reached the server must not adopt a previous successful job.
 const beforeFailure=calls;
 await page.route('**/api/requirements-planner?iteration=*',route=>route.request().method()==='POST'?route.abort():route.continue());
 await page.click('[data-rp="generate-flowchart"]');
 await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
 assert.match(await page.locator('.rp-notice-message').last().textContent(),/未启动/);assert.equal(calls,beforeFailure);
 await page.unroute('**/api/requirements-planner?iteration=*');

 // A stream failure restores the saved result and keeps editing available.
 const previous=(await api(url)).flowchart.html;mode='fail';
 await page.click('[data-rp="generate-flowchart"]');await page.waitForFunction(()=>document.querySelectorAll('.rp-flowchart-card').length===1);release();
 await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
 assert.equal((await api(url)).flowchart.html,previous);await page.waitForFunction(()=>document.querySelectorAll('.rp-flowchart-card').length===2);
 await page.reload();await open(true);await page.getByRole('button',{name:'放大查看',exact:true}).first().click();await frame.locator('h2').waitFor();
 assert.equal(await page.locator('#diagram-edit-manually').isVisible(),false,'read-only iteration can zoom but cannot edit');
 assert.deepEqual(errors,[]);
 console.log('PASS real streaming: first chart early, shared manual save waits, final auto refresh, reload recovery, closed-window completion, failure retention and read-only zoom');
}finally{release?.();await browser.close();server.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>model.close(resolve))]);await rm(root,{recursive:true,force:true});}
