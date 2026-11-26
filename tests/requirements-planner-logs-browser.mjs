import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-logs-')),project={root};
let release,fail=true;
const service=createRequirementsPlanner(root,{ai:{discussRequirements:async()=>{
 if(process.env.PLANNER_LOGS_UI_ONLY)await new Promise(resolve=>setTimeout(resolve,700));else await new Promise(resolve=>{release=resolve;});
 if(fail)throw new Error('模型连接超时 <请重试>');
 return {summary:'订单管理',risks:[],questions:[],ends:[{name:'后台管理端',rows:[{module:'订单',feature:'订单查询',description:'查询订单',supplement:false}]}]};
}}});
await service.change(project,{version:0,action:'save',description:'后台查看订单',images:[]});
const server=createServer(async(req,res)=>{try{
 if(req.url.startsWith('/api/requirements-planner')){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify(value));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><button id="open">打开</button><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';window.scope='one';window.ui=createRequirementsPlannerUI({endpoint:p=>p+'?project='+window.scope,onPrototype:async(_,tracking)=>{window.tracking=tracking;}});document.querySelector('#open').onclick=()=>ui.open();</script>`);
 }catch(e){res.writeHead(e.statusCode||500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
if(process.env.PLANNER_LOGS_UI_ONLY){console.log('Planner logs preview: http://127.0.0.1:'+server.address().port);await new Promise(()=>{});}
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}});
 await page.clock.install();
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.click('#open');await page.click('[data-rp="analyze"]');
 const logs=page.locator('.rp-logs:visible');await logs.waitFor({timeout:3000});
 const elapsed=page.locator('.rp-main .rp-elapsed');
 assert.equal(await elapsed.textContent(),'已用时 00:00','timing begins with the request');
 await page.clock.fastForward(2500);
 assert.equal(await elapsed.textContent(),'已用时 00:02');
 assert.match(await logs.innerText(),/梳理需求/);assert.equal(await logs.getAttribute('open'),'');
 await logs.locator('summary').click();assert.equal(await logs.getAttribute('open'),null);
 await page.clock.fastForward(2000);
 assert.equal(await elapsed.textContent(),'已用时 00:04');
 assert.equal(await logs.getAttribute('open'),null,'timer ticks do not redraw the form or reopen logs');
 await page.waitForFunction(()=>document.querySelector('[data-rp="analyze"]').disabled);release();
 await page.waitForFunction(()=>!document.querySelector('[data-rp="analyze"]').disabled);
 assert.equal(await page.locator('.rp-clear-notice').count(),0,'failed analysis cannot claim there are no pending items');
 assert.equal(await logs.getAttribute('open'),'');assert.match(await logs.innerText(),/失败.*模型连接超时 <请重试>/s);
 assert.equal(await logs.locator('请重试').count(),0);
 const failedDuration=await elapsed.textContent();assert.match(failedDuration,/^本次耗时 00:04$/);
 await page.clock.fastForward(3000);assert.equal(await elapsed.textContent(),failedDuration,'failed requests stop timing');
 fail=false;await page.click('[data-rp="analyze"]');
 assert.equal(await elapsed.textContent(),'已用时 00:00','retry starts a fresh timer');
 await page.clock.fastForward(1250);
 await page.waitForTimeout(100);release();
 await page.waitForFunction(()=>document.querySelector('.rp-status-pending'));
 await page.click('[data-planner-tab="reminders"]');
 assert.match(await elapsed.textContent(),/^本次耗时 00:01$/);
 const finishedDuration=await elapsed.textContent();await page.clock.fastForward(2000);assert.equal(await elapsed.textContent(),finishedDuration,'successful requests stop timing');
 assert.match(await logs.innerText(),/模型连接超时/);assert.match(await logs.innerText(),/功能清单.*完成/s);
 await page.click('[data-planner-tab="features"]');
 await page.click('[data-rp="confirm"]');await page.waitForFunction(()=>document.querySelector('.rp-footer').textContent.includes('清单已确认'));
 await page.click('[data-rp="select-end"]');await page.click('[data-rp="prototype"]');await page.waitForFunction(()=>window.tracking);
 await page.click('#open');await page.locator('.rp-status-queued').waitFor();assert.equal(await page.locator('.rp-elapsed').count(),0,'opening another session clears the old timer');await page.click('[data-planner-tab="reminders"]');
 await page.evaluate(()=>document.dispatchEvent(new CustomEvent('planner-generation-progress',{detail:{...window.tracking,message:'正在检查页面效果'}})));
 assert.match(await logs.innerText(),/正在检查页面效果/);
 await page.evaluate(()=>{for(let i=0;i<16;i++)document.dispatchEvent(new CustomEvent('planner-generation-progress',{detail:{...window.tracking,message:'正在检查页面 '+i}}));});
 const tracking=await page.evaluate(()=>window.tracking);
 await service.change(project,{action:'finish-generation',runId:tracking.runId,success:false,error:'页面检查失败：订单入口不可用'});
 await page.evaluate(()=>document.dispatchEvent(new CustomEvent('planner-generation-updated',{detail:window.tracking})));
 await page.waitForFunction(()=>document.querySelector('.rp-logs').textContent.includes('订单入口不可用'));
 assert.match(await logs.innerText(),/订单查询/);
 assert.equal(await logs.locator('ol').evaluate(el=>el.scrollHeight-el.clientHeight-el.scrollTop<2),true,'latest failure remains visible after the checklist refreshes');
 await page.click('[data-rp="close"]');await page.reload();await page.click('#open');await page.click('[data-planner-tab="reminders"]');
 assert.match(await logs.innerText(),/模型连接超时/);assert.match(await logs.innerText(),/订单入口不可用/);
 await page.click('[data-rp="close"]');await page.evaluate(()=>{window.scope='two';return ui.open();});
 assert.doesNotMatch(await page.locator('.rp-workspace').innerText(),/模型连接超时/);
 console.log('PASS: live logs, failure details, retry history, generation events, reopen and project isolation.');
}finally{release?.();await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
