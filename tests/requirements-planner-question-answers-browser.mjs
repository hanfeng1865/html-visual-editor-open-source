import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-confirm-')),project={root};
const issue={text:'由学生本人查看，还是班主任在后台管理积分？',kind:'role',affected:[{end:'后台管理端',module:'学生积分管理'}]};
const result={summary:'学生积分需求',risks:[],questions:[issue,'审批不通过后如何处理？','提醒每天发送几次？'],ends:[{name:'后台管理端',rows:['学生与积分账户关联','学生积分查询','积分变动明细'].map(feature=>({module:'学生积分管理',feature,description:'复用学生资料，查询积分记录',supplement:false}))}]};
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async({task})=>task.mode==='supplement'?{summary:result.summary,changes:[],resolvedQuestionIndexes:[0,2],resolvedRiskIndexes:[],questions:[],risks:[]}:result}});
let state=await service.change(project,{version:0,action:'save',description:'班主任本人使用，只做后台，不用审批',images:[]});
await service.change(project,{version:state.version,action:'analyze'});
const server=createServer(async(req,res)=>{try{
 if(req.url.startsWith('/api/requirements-planner')){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify({...value,iterationId:'test'}));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><button id="open">打开</button><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';const embedded=new URLSearchParams(location.search).has('embedded');const ui=createRequirementsPlannerUI({embedded,endpoint:p=>embedded?p+'?iteration=test':p,onPrototype:async(r,tracking)=>{for(const batch of tracking.batches){for(const phase of ['running','verifying','saving','done']){const response=await fetch(tracking.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId:tracking.runId,batchId:batch.id,attemptId:batch.attemptId,...(phase==='done'?{action:'finish-generation',success:true}:{action:'generation-phase',phase})})});if(!response.ok)throw new Error((await response.json()).error);}}window.handoff=r;const output=document.createElement('pre');output.id='handoff-result';output.textContent=r;document.body.append(output);}});if(embedded)document.body.append(ui.element);document.querySelector('#open').onclick=()=>ui.open();</script>`);
 }catch(e){res.writeHead(e.statusCode||500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));if(process.env.PLANNER_UI_ONLY){console.log('Planner test UI: http://127.0.0.1:'+server.address().port);await new Promise(()=>{});}const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 for(const embedded of [false,true]){
  if(embedded){state=await service.read(project);state=await service.change(project,{version:state.version,action:'save',description:'班主任本人使用，只做后台，不用审批',images:[]});await service.change(project,{version:state.version,action:'analyze'});}
  await page.goto(`http://127.0.0.1:${server.address().port}/${embedded?'?embedded':''}`);await page.click('#open');
  await page.locator('[data-select]').first().waitFor();
  await page.click('[data-planner-tab="reminders"]');
  const answers=page.locator('[data-question-answer]');
  assert.equal(await answers.count(),3,'each question has its own answer field');
  assert.equal(await page.locator('.rp-questions li').nth(1).locator('textarea').count(),1);
  await answers.nth(0).fill('只做班主任后台。');await answers.nth(2).fill('每天只发送一次。');
  assert.equal(await page.locator('[data-rp="supplement"]').isEnabled(),true);
  await page.click('[data-planner-tab="features"]');
  assert.equal(await page.locator('[data-rp="confirm"]').isDisabled(),true,'pending per-question answers cannot be bypassed by confirmation');
  await page.locator('[data-row="0"][data-field="description"]').fill('保留手动修改的积分说明');
  await page.click('[data-planner-tab="flowchart"]');assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true);
  await page.click('[data-planner-tab="reminders"]');
  assert.equal(await answers.nth(0).inputValue(),'只做班主任后台。');assert.equal(await answers.nth(2).inputValue(),'每天只发送一次。');
  assert.equal(await answers.nth(1).inputValue(),'');
  await page.getByLabel('其他补充（可选）',{exact:true}).fill('沿用现有账号。');
  let failSave=true,failAnalyze=true;
  await page.route('**/api/requirements-planner*',async route=>{
   const action=route.request().postDataJSON()?.action;
   if((action==='save'&&failSave)||(action==='analyze'&&failAnalyze)){await route.fulfill({status:500,json:{error:action==='save'?'测试保存失败':'测试分析失败'}});return;}
   await route.continue();
  });
  await page.click('[data-rp="supplement"]');await page.getByText('测试保存失败',{exact:true}).first().waitFor();
  assert.equal(await answers.nth(0).inputValue(),'只做班主任后台。','failed saves retain individual answers');
  failSave=false;await page.click('[data-rp="supplement"]');await page.getByText('测试分析失败',{exact:true}).first().waitFor();
  let saved=await service.read(project);
  assert.match(saved.description,/由学生本人查看.*[\s\S]*回答：只做班主任后台。/);
  assert.match(saved.description,/提醒每天发送几次？[\s\S]*回答：每天只发送一次。/);
  assert.doesNotMatch(saved.description,/问题：审批不通过后如何处理/,'unanswered questions are not submitted as answers');
  assert.match(saved.description,/沿用现有账号/);
  assert.equal(saved.ends[0].rows[0].description,'保留手动修改的积分说明');
  const before=saved.description;
  failAnalyze=false;await page.click('[data-rp="analyze"]');
  await page.waitForFunction(()=>!document.querySelector('[data-rp="analyze"]').disabled);
  saved=await service.read(project);assert.equal(saved.description,before,'retry never duplicates saved answers');
  assert.equal(saved.analyzed,true);assert.equal(saved.ends[0].rows[0].description,'保留手动修改的积分说明');assert.deepEqual(saved.questions,['审批不通过后如何处理？']);
  await page.unroute('**/api/requirements-planner*');
  await page.click('[data-planner-tab="reminders"]');assert.equal(await answers.nth(0).inputValue(),'');
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: individual answers, partial submission, tab preservation, generation guards, failed-save recovery and retry without duplication.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
