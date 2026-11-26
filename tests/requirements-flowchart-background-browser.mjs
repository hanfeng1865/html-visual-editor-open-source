import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDevServer} from '../dev-server.mjs';
import {createRequirementsStore} from '../requirements-store.mjs';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';

const root=await mkdtemp(join(tmpdir(),'flowchart-background-'));
const project={root:join(root,'project'),entry:'index.html'};
const store=createRequirementsStore(root,{snapshot:async()=>({hashes:{},files:{}})});
let started,release,fail=false,requests=0;
const planner=createRequirementsPlanner(root,{store,ai:{discussRequirements:async input=>{
 if(input.task.type!=='flowchart')return {summary:'订单需求',risks:[],questions:['异常订单如何处理？'],ends:[
  {name:'用户端',rows:[{module:'订单',feature:'提交订单',description:'填写订单并提交'}]},
  {name:'后台管理端',rows:[{module:'订单',feature:'处理订单',description:'核对订单并处理'}]},
 ]};
 const number=++requests;started();await new Promise(resolve=>{release=resolve;});
 if(fail)throw new Error('流程图生成失败，请重试');
 return {title:'订单流程 '+number,diagrams:[{title:'提交订单',nodes:[{id:'start',kind:'start',label:'用户提交订单'},{id:'done',kind:'end',label:'订单已提交'}],edges:[{from:'start',to:'done'}]}]};
}}});
let state=await store.mutate(project,{action:'create',version:0,name:'订单迭代',scene:'new',scope:'all',pages:[],note:'提交和处理订单'});
project.iterationId=state.iterations[0].id;
await store.mutate(project,{action:'start',version:state.version,id:project.iterationId});
await planner.change(project,{action:'analyze',version:0});
const server=createDevServer({rootDir:process.cwd(),editorDir:process.cwd()});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/flowchart-background-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/editor/requirements.css"><body></body>'}));
 await page.route('**/api/requirements',async route=>{
  assert.equal(route.request().method(),'GET','browsing and closing must not change iteration data');
  await route.fulfill({json:await store.read(project)});
 });
 await page.route('**/api/requirements-planner*',async route=>{
  try{
   assert.equal(new URL(route.request().url()).searchParams.get('iteration'),project.iterationId);
   const value=route.request().method()==='POST'?await planner.change(project,route.request().postDataJSON()):await planner.read(project);
   await route.fulfill({json:value});
  }catch(error){await route.fulfill({status:error.statusCode||500,json:{error:error.message}});}
 });
 for(const embedded of [false,true]){
  await page.goto(`http://127.0.0.1:${server.address().port}/flowchart-background-test`);
  await page.evaluate(async({embedded,id})=>{
   if(embedded){
    const {createRequirementsWorkspace}=await import('/editor/requirements-ui.mjs');
    window.ui=createRequirementsWorkspace({endpoint:p=>p,getProject:()=>({id:'test'}),hasDraft:()=>false});
   }else{
    const {createRequirementsPlannerUI}=await import('/editor/requirements-planner-ui.mjs');
    window.ui=createRequirementsPlannerUI({endpoint:p=>p+'?iteration='+id});
   }
   await window.ui.open();
  },{embedded,id:project.iterationId});
  if(embedded)await page.click('[data-workflow="planner"]');
  const dialog=page.locator(embedded?'.req-workspace':'dialog.rp-workspace');
  for(const closing of embedded?[null,'dismiss','close','escape']:[null,'close','escape']){
   fail=closing==='escape';
   const previous=(await planner.read(project)).flowchart?.html;
   await page.click('[data-planner-tab="features"]');await page.click('[data-end="0"]');
   await page.click('[data-planner-tab="flowchart"]');
   const requested=new Promise(resolve=>{started=resolve;});
   await page.click('[data-rp="generate-flowchart"]');await requested;
   assert.equal(await page.locator('[data-planner-tab="reminders"]').isEnabled(),true,'reminders stay reachable during flowchart generation');
   assert.equal(await page.locator('[data-planner-tab="features"]').isEnabled(),true,'checklist stays reachable during flowchart generation');
   await page.click('[data-planner-tab="reminders"]');
   assert.match(await page.locator('.rp-questions').innerText(),/异常订单/);
   assert.equal(await page.locator('[data-question-answer]').isDisabled(),true,'generation source stays stable');
   await page.click('[data-rp="view-features"]');
   assert.equal(await page.locator('[data-field="feature"]').inputValue(),'提交订单');
   assert.equal(await page.locator('[data-field="feature"]').isDisabled(),true);
   await page.click('[data-end="1"]');
   assert.equal(await page.locator('[data-field="feature"]').inputValue(),'处理订单','all role lists remain viewable');
   await page.locator('[data-planner-tab="features"]').focus();await page.keyboard.press('ArrowRight');
   assert.equal(await page.locator('[data-planner-tab="flowchart"]').getAttribute('aria-selected'),'true');
   assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true,'duplicate generation stays blocked');
   await page.click('[data-planner-tab="features"]');
   const close=async()=>{
    if(closing==='escape')await page.keyboard.press('Escape');
    else await page.click(embedded?`[data-action="${closing}"]`:'[data-rp="close"]');
    assert.equal(await dialog.isVisible(),false,'generation allows closing');
   };
   if(closing){
    await close();
    await page.evaluate(()=>window.ui.open());
    assert.equal(await dialog.isVisible(),true);
    assert.equal(await page.locator('[data-planner-tab="features"]').getAttribute('aria-selected'),'true','reopening preserves the in-flight workspace');
    assert.equal(await page.locator('[data-field="feature"]').inputValue(),'处理订单');
    assert.equal(await page.locator('[data-rp="generate-flowchart"]').isDisabled(),true);
    await close();
   }
   release();
   await page.waitForFunction(()=>!document.querySelector('[data-rp="generate-flowchart"]').disabled);
   assert.equal(await dialog.isVisible(),!closing,'background completion never reopens the dialog');
   assert.equal(await page.locator('[data-planner-tab="features"]').getAttribute('aria-selected'),'true','completion preserves the tab being viewed');
   if(fail){
    assert.equal((await planner.read(project)).flowchart.html,previous,'failure retains the last saved diagram');
    assert.match(await page.locator('.rp-notice-message').last().textContent(),/生成失败/);
   }else assert.match((await planner.read(project)).flowchart.title,new RegExp(' '+requests+'$'),'background result is saved');
   if(closing){await page.evaluate(()=>window.ui.open());if(embedded)await page.click('[data-workflow="planner"]');}
   assert.equal(await page.locator('[data-field="feature"]').isEnabled(),true,'editing resumes after success or failure');
   await page.click('[data-planner-tab="flowchart"]');
   assert.equal(await page.locator('iframe[title="需求流程图"]').isVisible(),true,'saved result can be viewed after reopening');
  }
 }
 assert.equal(requests,7,'reopening never starts another generation');
 assert.deepEqual(errors,[]);
 console.log('PASS: flowchart generation permits tab/role navigation and close/reopen, preserves location, saves in the background and recovers from failure.');
}finally{release?.();await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}
