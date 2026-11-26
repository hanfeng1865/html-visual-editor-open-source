import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-confirm-')),project={root};
const issue={text:'由学生本人查看，还是班主任在后台管理积分？',kind:'role',affected:[{end:'后台管理端',module:'学生积分管理'}]};
const result={summary:'学生积分需求',risks:[],questions:[issue],ends:[{name:'后台管理端',rows:['学生与积分账户关联','学生积分查询','积分变动明细'].map(feature=>({module:'学生积分管理',feature,description:'复用学生资料，查询积分记录',supplement:false}))}]};
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async input=>input.task.type==='flowchart'?{title:'积分查看流程',html:'<div data-editor-component="diagram"><h2>积分查看流程</h2><svg viewBox="0 0 400 150"><rect x="30" y="30" width="300" height="80" fill="#eeeeee"/><text x="60" y="75">班主任查看积分</text></svg></div>'}:result}});
let state=await service.change(project,{version:0,action:'save',description:'班主任本人使用，只做后台，不用审批',images:[]});
await service.change(project,{version:state.version,action:'analyze'});
const server=createServer(async(req,res)=>{try{
 if(req.url.startsWith('/api/requirements-planner')){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify({...value,iterationId:'test'}));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements-flowchart-preview.mjs','/requirements-flowchart-document.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><button id="open">打开</button><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';const embedded=new URLSearchParams(location.search).has('embedded');const ui=window.ui=createRequirementsPlannerUI({embedded,endpoint:p=>embedded?p+'?iteration=test':p,onPrototype:async(r,tracking)=>{for(const batch of tracking.batches){for(const phase of ['running','verifying','saving','done']){const response=await fetch(tracking.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId:tracking.runId,batchId:batch.id,attemptId:batch.attemptId,...(phase==='done'?{action:'finish-generation',success:true}:{action:'generation-phase',phase})})});if(!response.ok)throw new Error((await response.json()).error);}}window.handoff=r;const output=document.createElement('pre');output.id='handoff-result';output.textContent=r;document.body.append(output);}});if(embedded)document.body.append(ui.element);document.querySelector('#open').onclick=()=>ui.open();</script>`);
 }catch(e){res.writeHead(e.statusCode||500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));if(process.env.PLANNER_UI_ONLY){console.log('Planner test UI: http://127.0.0.1:'+server.address().port);await new Promise(()=>{});}const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 for(const embedded of [false,true]){
  await page.goto(`http://127.0.0.1:${server.address().port}/${embedded?'?embedded':''}`);await page.click('#open');
  await page.locator('[data-select]').first().waitFor();
  assert.equal(await page.locator('[data-planner-tab]').count(),3,'three focused work areas');
  assert.equal(await page.locator('[data-planner-tab="features"]').getAttribute('aria-selected'),'true');
  assert.equal(await page.locator('.rp-analysis').isVisible(),false);
  await page.locator('[data-row="0"][data-field="description"]').fill('保留我修改的积分说明');
  await page.locator('.rp-row-warning button').first().click();
  await page.waitForFunction(()=>document.activeElement?.id==='rp-answer-0');
  assert.equal(await page.locator('.rp-table-scroll').isVisible(),false);
  assert.equal(await page.locator('.rp-footer').isVisible(),false);
  await page.getByLabel('其他补充（可选）').fill('班主任本人查看');
  await page.locator('[data-planner-tab="features"]').click();
  assert.equal(await page.locator('[data-row="0"][data-field="description"]').inputValue(),'保留我修改的积分说明');
  await page.locator('[data-planner-tab="reminders"]').click();
  assert.equal(await page.getByLabel('其他补充（可选）').inputValue(),'班主任本人查看');
  await page.locator('[data-planner-tab="flowchart"]').click();
  assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true,'unsubmitted answers cannot silently be treated as confirmed');
  await page.locator('[data-planner-tab="reminders"]').click();
  await page.getByLabel('其他补充（可选）').fill('');
  await page.locator('[data-planner-tab="flowchart"]').click();
  await page.locator('[data-rp="generate-flowchart"]').click();
  await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
  await page.locator('iframe[title="需求流程图"]').waitFor();
  assert.equal(await page.locator('iframe[title="需求流程图"]').getAttribute('sandbox'),'allow-same-origin');
  assert.match(await page.locator('iframe[title="需求流程图"]').getAttribute('srcdoc'),/班主任查看积分/);
  await page.reload();await page.click('#open');await page.locator('[data-planner-tab="flowchart"]').click();
  assert.equal(await page.locator('iframe[title="需求流程图"]').isVisible(),true,'saved chart survives reopening');
  await page.locator('[data-planner-tab="features"]').click();
  await page.locator('[data-row="0"][data-field="description"]').fill('修改后需更新图解');
  await page.locator('[data-planner-tab="flowchart"]').click();
  assert.match(await page.locator('.rp-flowchart-status').innerText(),/待更新/);
  await page.locator('[data-planner-tab="reminders"]').focus();await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('[data-planner-tab="features"]').getAttribute('aria-selected'),'true');
 }
 // A chosen scope stays selected after drawing; completed iterations remain viewable.
 result.questions=[];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');await page.locator('[data-select]').first().check();
 await page.click('[data-planner-tab="flowchart"]');await page.click('[data-rp="generate-flowchart"]');
 await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
 await page.click('[data-planner-tab="features"]');assert.equal(await page.locator('[data-select]:checked').count(),1);
 await page.click('[data-planner-tab="flowchart"]');await page.click('[data-rp="toggle-input"]');
 await page.locator('#rp-description').fill('需求已改动');
 assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true,'editing source disables generation immediately');
 await page.evaluate(()=>window.ui.setReadOnly(true));
 await page.click('[data-planner-tab="reminders"]');await page.click('[data-planner-tab="flowchart"]');
 assert.equal(await page.locator('iframe[title="需求流程图"]').isVisible(),true);
 assert.equal(await page.locator('[data-rp="generate-flowchart"]').count(),0);
 assert.equal(await page.locator('[data-rp="download-flowchart"]').isEnabled(),true);
 result.ends=[];result.questions=[issue];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');
 assert.equal(await page.locator('[data-planner-tab="reminders"]').getAttribute('aria-selected'),'true','analysis with pending roles opens the questions instead of an empty checklist');
 assert.deepEqual(errors,[]);
 console.log('PASS: tabs isolate tasks, preserve edits, focus pending answers, and generate/persist scoped flowcharts with stale indicators.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
