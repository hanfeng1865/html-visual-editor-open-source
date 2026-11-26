import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-confirm-')),project={root};
const result={summary:'只做班主任后台',risks:[{warning:'旧版提醒',judgment:'上线前确认',reply:'先设计原型'}],questions:['备份周期？','登录方式？'],ends:[{name:'后台管理端',rows:[{module:'学生管理',feature:'学生档案',description:'维护学生档案',supplement:false},{module:'班级管理',feature:'班级查询',description:'查看负责班级',supplement:false}]}]};
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async()=>result}});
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
 const confirm=page.locator('[data-rp="confirm"]');await confirm.waitFor();assert.equal(await confirm.isEnabled(),true);assert.match(await confirm.innerText(),/保存并确认清单/);
 await confirm.click();await page.waitForFunction(()=>document.querySelector('.rp-footer').textContent.includes('清单已确认'));
 await page.click('[data-module="学生管理"]');await page.click('[data-rp="prototype"]');await page.waitForFunction(()=>!!window.handoff);
 assert.doesNotMatch(await page.evaluate(()=>window.handoff),/备份周期/);
 assert.equal((await service.read(project)).questions.length,2);
 await page.click('#open');await page.locator('.rp-status-done').waitFor();assert.equal(await page.locator('.rp-status-done').count(),1);await page.click('[data-rp="close"]');
 state=await service.read(project);result.risks=[{warning:'学生导入暂不可用',judgment:'尚未授权',reply:'先使用其他功能',affected:[{end:'后台管理端',module:'学生管理'}]}];await service.change(project,{version:state.version,action:'analyze'});
 await page.click('#open');await confirm.click();await page.waitForFunction(()=>document.querySelector('.rp-footer').textContent.includes('清单已确认'));
 assert.equal(await page.locator('[aria-label="选择 学生档案"]').isDisabled(),true);
 await page.click('[data-rp="select-end"]');assert.equal(await page.locator('[data-select]:checked').count(),1);
 assert.equal(await page.locator('[data-rp="prototype"]').isEnabled(),true);
 console.log('PASS: pending details can be confirmed; handoff retains unknowns; scoped risk blocks only affected rows.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
