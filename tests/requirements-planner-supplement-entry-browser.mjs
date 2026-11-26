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
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async({task})=>task.mode==='supplement'?{summary:result.summary,changes:[],resolvedQuestionIndexes:[],resolvedRiskIndexes:task.previousRisks.map((_,i)=>i),questions:[],risks:[]}:result}});
let state=await service.change(project,{version:0,action:'save',description:'班主任本人使用，只做后台，不用审批',images:[]});
await service.change(project,{version:state.version,action:'analyze'});
const server=createServer(async(req,res)=>{try{
 if(req.url.startsWith('/api/requirements-planner')){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify({...value,iterationId:'test'}));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><button id="open">打开</button><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';const embedded=new URLSearchParams(location.search).has('embedded');const ui=createRequirementsPlannerUI({embedded,endpoint:p=>embedded?p+'?iteration=test':p,onPrototype:async(r,tracking)=>{for(const batch of tracking.batches){for(const phase of ['running','verifying','saving','done']){const response=await fetch(tracking.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId:tracking.runId,batchId:batch.id,attemptId:batch.attemptId,...(phase==='done'?{action:'finish-generation',success:true}:{action:'generation-phase',phase})})});if(!response.ok)throw new Error((await response.json()).error);}}window.handoff=r;const output=document.createElement('pre');output.id='handoff-result';output.textContent=r;document.body.append(output);}});if(embedded)document.body.append(ui.element);document.querySelector('#open').onclick=()=>ui.open();</script>`);
 }catch(e){res.writeHead(e.statusCode||500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));if(process.env.PLANNER_UI_ONLY){console.log('Planner test UI: http://127.0.0.1:'+server.address().port);await new Promise(()=>{});}const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}});
 for(const embedded of [false,true]){
  await page.goto(`http://127.0.0.1:${server.address().port}/${embedded?'?embedded':''}`);await page.click('#open');
  await page.locator('[data-select]').first().waitFor();
  assert.equal(await page.locator('.rp-restriction-notice').count(),1,'restricted functions have a visible explanation and action above the checklist');
  assert.match(await page.locator('.rp-restriction-notice').innerText(),/3 项功能暂时无法勾选/);
  assert.equal(await page.locator('.rp-row-warning button').count(),3,'every blocked row has a direct answer action');
  assert.equal(await page.locator('.rp-analysis').isVisible(),false);
  await page.locator('.rp-row-warning button').nth(1).click();
  await page.waitForFunction(()=>document.activeElement?.id==='rp-answer-0');
  assert.match(await page.locator('.rp-supplement-context').innerText(),/正在补充：后台管理端 \/ 学生积分查询/,'the destination names the feature that opened it');
  assert.equal(await page.locator('.rp-question-target').count(),1,'related questions remain visibly marked after focus moves away');
  assert.equal(await page.locator('.rp-analysis').evaluate(el=>el.open),true);
  assert.equal(await page.locator('.rp-questions').evaluate(el=>el.open),true);
  await page.getByLabel('其他补充（可选）').fill('只做班主任后台，不新建学生端。');
  await page.click('[data-planner-tab="features"]');
  await page.locator('[data-row="0"][data-field="description"]').fill('保留我修改的积分说明');

  await page.locator('.rp-restriction-notice button').click();
  assert.match(await page.locator('.rp-supplement-context').innerText(),/后台管理端.*1 项待确认.*3 项功能/s,'the checklist entry covers every restricted function in the current end');
  assert.equal(await page.getByLabel('其他补充（可选）').inputValue(),'只做班主任后台，不新建学生端。');
  assert.equal(await page.locator('[data-row="0"][data-field="description"]').inputValue(),'保留我修改的积分说明');
  assert.equal(await page.locator('[data-select]').first().isDisabled(),true,'opening answers does not bypass generation restrictions');
 }
 result.questions=['积分名称用什么文案？',{...issue,text:'谁能查看积分变动明细？',affected:[{end:'后台管理端',module:'学生积分管理',feature:'积分变动明细'}]}];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');
 await page.locator('.rp-row-warning button').first().click();
 await page.waitForFunction(()=>document.activeElement?.id==='rp-answer-1');
 assert.match(await page.locator('label[for="rp-answer-1"]').innerText(),/谁能查看积分变动明细/);
 await page.locator('#rp-answer-1').fill('由班主任查看。');
 await page.click('[data-planner-tab="features"]');await page.locator('.rp-restriction-notice button').click();
 assert.equal(await page.locator('#rp-answer-1').inputValue(),'由班主任查看。');
 assert.equal(await page.locator('#rp-answer-1').evaluate(el=>el===document.activeElement),true,'the banner also targets the affected feature instead of the first unrelated question');

 result.questions=[...result.questions,{...issue,text:'由谁确认学生与积分账户的关联？',affected:[{end:'后台管理端',module:'学生积分管理',feature:'学生与积分账户关联'}]}];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');await page.locator('.rp-restriction-notice button').click();
 assert.equal(await page.locator('.rp-question-target').count(),2,'the banner marks all related questions, excluding unrelated details');
 assert.match(await page.locator('.rp-supplement-context').innerText(),/2 项待确认.*2 项功能/s);
 await page.click('[data-planner-tab="features"]');
 await page.getByRole('button',{name:'补充 积分变动明细 的待确认信息',exact:true}).click();
 assert.equal(await page.locator('.rp-question-target').count(),1,'a row entry marks only the selected feature’s questions');
 assert.match(await page.locator('.rp-question-target').innerText(),/谁能查看积分变动明细/);

 result.questions=[];result.risks=[{warning:'需说明积分数据来源',judgment:'来源待确认',reply:'补充数据来源',question:'积分数据来自哪个已有系统，是否已有访问权限？',blocksGeneration:true,affected:issue.affected}];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');
 await page.locator('.rp-row-warning button').first().click();
 await page.waitForFunction(()=>document.activeElement?.id==='rp-answer-0');
 assert.match(await page.locator('label[for="rp-answer-0"]').innerText(),/积分数据来自哪个已有系统/);
 await page.locator('#rp-answer-0').fill('复用现有学生积分数据。');
 await page.click('[data-planner-tab="features"]');await page.locator('.rp-row-warning button').first().click();
 assert.equal(await page.locator('#rp-answer-0').inputValue(),'复用现有学生积分数据。');
 result.risks=[];
 await page.getByRole('button',{name:'提交补充并更新',exact:true}).click();
 await page.waitForFunction(()=>document.querySelector('[data-rp="confirm"]')?.disabled===false);
 assert.equal(await page.locator('.rp-restriction-notice').count(),0,'resolved restrictions remove the notice');
 assert.equal(await page.locator('.rp-row-warning').count(),0);
 await page.click('[data-planner-tab="reminders"]');
 assert.equal(await page.locator('.rp-supplement-context').count(),0,'resolved answers clear the navigation context');
 await page.click('[data-planner-tab="features"]');
 await page.click('[data-rp="confirm"]');
 await page.waitForFunction(()=>document.querySelector('[data-select]')?.disabled===false);
 await page.locator('[data-select]').first().check();
 assert.equal(await page.locator('[data-rp="prototype"]').isEnabled(),true);
 assert.match((await service.read(project)).description,/复用现有学生积分数据/);
 assert.match((await service.read(project)).description,/积分数据来自哪个已有系统/);
 result.risks=[{warning:'不能承诺当日上线',judgment:'仍需核实工期和发布条件',reply:'可以先按清单设计原型',blocksGeneration:false,affected:issue.affected}];
 state=await service.read(project);await service.change(project,{version:state.version,action:'analyze'});
 await page.reload();await page.click('#open');await page.locator('[data-select]').first().waitFor();
 assert.equal(await page.locator('.rp-restriction-notice').count(),0);assert.equal(await page.locator('.rp-row-warning').count(),0);
 assert.equal(await page.locator('[data-select]:disabled').count(),0);
 await page.click('[data-planner-tab="reminders"]');
 assert.equal(await page.locator('.rp-questions').count(),0,'an advisory does not create an empty required-answer form');
 assert.equal(await page.locator('.rp-risk').count(),1,'the advisory remains visible');
 await page.locator('.rp-risk summary').click();assert.match(await page.locator('.rp-risk').innerText(),/不阻止.*原型/);
 console.log('PASS: blocked rows and checklist banner open and focus answers; drafts survive navigation; role and risk restrictions resolve through the existing submission flow.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
