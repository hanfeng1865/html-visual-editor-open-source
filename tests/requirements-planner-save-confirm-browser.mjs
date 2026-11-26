import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-confirm-')),project={root};
const result={summary:'只做班主任后台',risks:[{warning:'旧版提醒',judgment:'上线前确认',reply:'先设计原型'}],questions:['备份周期？','登录方式？'],ends:[{name:'后台管理端',rows:[{module:'学生管理',feature:'学生档案',description:'维护学生档案',supplement:false},{module:'学生管理',feature:'学生查询',description:'查询学生信息',supplement:false},{module:'账号管理',feature:'后台账号权限设置',description:'复用现有账号角色',supplement:true}]}]};
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async({task})=>task.mode==='supplement'?{summary:result.summary,changes:[],resolvedQuestionIndexes:task.previousQuestions.map((_,i)=>i),resolvedRiskIndexes:[],questions:[],risks:[]}:result}});
let state=await service.change(project,{version:0,action:'save',description:'班主任本人使用，只做后台，不用审批',images:[]});
await service.change(project,{version:state.version,action:'analyze'});
const server=createServer(async(req,res)=>{try{
 if(req.url==='/api/requirements-planner'){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><button id="open">打开</button><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';const ui=createRequirementsPlannerUI({endpoint:p=>p,onPrototype:async(r,tracking)=>{for(const batch of tracking.batches){for(const phase of ['running','verifying','saving','done']){const response=await fetch(tracking.url,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({runId:tracking.runId,batchId:batch.id,attemptId:batch.attemptId,...(phase==='done'?{action:'finish-generation',success:true}:{action:'generation-phase',phase})})});if(!response.ok)throw new Error((await response.json()).error);}}window.handoff=r;const output=document.createElement('pre');output.id='handoff-result';output.textContent=r;document.body.append(output);}});document.querySelector('#open').onclick=()=>ui.open();</script>`);
 }catch(e){res.writeHead(e.statusCode||500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));if(process.env.PLANNER_UI_ONLY){console.log('Planner test UI: http://127.0.0.1:'+server.address().port);await new Promise(()=>{});}const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}});
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.click('#open');

 await page.locator('[data-field="module"]').first().waitFor();
 assert.equal(await page.locator('td.rp-module-cell[rowspan="2"]').count(),1,'same-module rows share one editable cell');
 await page.getByRole('button',{name:'删除 后台账号权限设置',exact:true}).click();
 assert.equal(await page.getByRole('checkbox',{name:'选择 学生档案',exact:true}).isEnabled(),true,'deleting an unrelated module does not lock remaining choices');
 await page.getByRole('checkbox',{name:'选择 学生档案',exact:true}).check();
 await page.getByRole('button',{name:'全选未生成功能',exact:true}).click();
 assert.equal(await page.locator('[data-select]:checked').count(),2);
 const confirm=page.getByRole('button',{name:'保存并确认清单',exact:true});
 await page.locator('[data-rp="confirm"]').waitFor();
 assert.equal(await confirm.count(),1);
 assert.equal(await page.locator('[data-rp="save-table"]').count(),0);
 await confirm.click();await page.waitForFunction(()=>document.querySelector('.rp-footer').textContent.includes('清单已确认'));
 assert.equal(await page.locator('[data-select]:checked').count(),2,'confirmation preserves choices made on the edited checklist');
 assert.equal(await page.getByRole('button',{name:'删除 后台账号权限设置',exact:true}).count(),0,'saving does not restore the deleted account module');
 const feature=page.locator('[data-row="0"][data-field="feature"]');
 await feature.fill('学生档案维护');
 assert.equal(await confirm.isEnabled(),true);
 assert.equal(await page.locator('[data-rp="undo-table"]').isEnabled(),true);
 let failSave=true,confirmCalls=0;
 await page.route('**/api/requirements-planner',async route=>{
  const body=route.request().postDataJSON();
  if(body?.action==='confirm')confirmCalls++;
  if(body?.action==='edit'&&failSave){await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'保存失败，请重试'})});return;}
  await route.continue();
 });
 await confirm.click();await page.getByText('保存失败，请重试',{exact:true}).waitFor();
 assert.equal(confirmCalls,0);
 assert.equal(await feature.inputValue(),'学生档案维护');
 assert.equal(await page.locator('[data-select]:checked').count(),2,'failed saves preserve selections');
 assert.equal((await service.read(project)).ends[0].rows[0].feature,'学生档案');
 failSave=false;await confirm.click();
 await page.locator('[data-rp="confirm"]').waitFor({state:'detached'});
 state=await service.read(project);
 assert.equal(state.ends[0].rows[0].feature,'学生档案维护');
 assert.equal(state.confirmed,true);
 assert.equal(confirmCalls,1);
 const module=page.locator('[data-field="module"]').first();await module.fill('学员管理');
 await page.click('[data-rp="confirm"]');await page.waitForFunction(()=>!document.querySelector('[data-rp="confirm"]'));
 state=await service.read(project);assert.deepEqual(state.ends[0].rows.slice(0,2).map(r=>r.module),['学员管理','学员管理']);
 await page.click('[data-delete-row="0"]');assert.equal(await page.locator('td.rp-module-cell').first().getAttribute('rowspan'),'1');
 assert.equal(await page.locator('[data-field="feature"]').first().inputValue(),'学生查询');
 // Quick answers save alongside manual edits and survive a failed re-analysis.
 assert.equal(await page.locator('.rp-progress').count(),0);
 await page.click('[data-planner-tab="reminders"]');
 const supplement=page.getByLabel('其他补充（可选）');
 await supplement.fill('备份每天一次，使用账号密码登录。');
 let failAnalyze=true;
 await page.route('**/api/requirements-planner',async route=>{
  if(route.request().postDataJSON()?.action==='analyze'&&failAnalyze){await route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:'梳理失败，请重试'})});return;}
  await route.fallback();
 });
 await page.getByRole('button',{name:'提交补充并更新',exact:true}).click();
 await page.getByText('梳理失败，请重试',{exact:true}).waitFor();
 state=await service.read(project);
 assert.ok(state.description.includes('班主任本人使用'));
 assert.ok(state.description.includes('备份每天一次，使用账号密码登录。'));
 assert.equal(state.ends[0].rows.some(row=>row.feature==='学生档案维护'),false,'manual deletion is saved before re-analysis');
 failAnalyze=false;
 await page.locator('[data-rp="analyze"]').click();
 await page.waitForFunction(()=>!document.querySelector('[data-rp="analyze"]').disabled);
 state=await service.read(project);
 assert.equal(state.description.split('备份每天一次，使用账号密码登录。').length,2,'retry does not duplicate answers');
 assert.equal(state.analyzed,true);
 console.log('PASS: one action saves and confirms; editing a confirmed list restores the action; failed saves preserve edits and skip confirmation.');

}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
