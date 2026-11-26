import {chromium} from 'playwright';
import assert from 'node:assert/strict';
import {createDevServer} from '../dev-server.mjs';
const server=createDevServer({rootDir:process.cwd(),editorDir:process.cwd()});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch({headless:true});
const base=`http://127.0.0.1:${server.address().port}`;
let release,started,requests=0,fail=false;
let state={version:1,iterations:[{id:'test',name:'后台生成测试',status:'active',scene:'new',scope:'all',pages:[],note:'本轮业务目标',document:'',questions:[],suggestions:[],materials:[],messages:[],interviews:[],conflicts:[]}]};
try{
 const page=await browser.newPage();
 await page.route('**/navigation-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/editor/requirements.css"><body></body>'}));
 await page.route('**/api/requirements',route=>{assert.equal(route.request().method(),'GET','reading during generation must not mutate the iteration');return route.fulfill({json:state});});
 await page.route('**/api/requirements-planner*',route=>{assert.equal(route.request().method(),'GET');return route.fulfill({json:{iterationId:'test',version:1,description:'本轮需求',images:[],files:[],ends:[{name:'后台管理端',rows:[{id:'feature',module:'业务',feature:'查询',description:'查询记录'}]}],analyzed:true,confirmed:true,risks:[],questions:[]}});});
 await page.route('**/api/requirements/chat',async route=>{
  requests++;assert.equal(route.request().postDataJSON().id,'test');started();await new Promise(resolve=>{release=resolve;});
  if(!fail){state={...state,version:state.version+1,iterations:[{...state.iterations[0],documentReviews:[{id:'review',status:'pending',baseDocument:'',document:'# 新初稿',summary:'已生成',context:{}}]}]};}
  await route.fulfill(fail?{status:503,json:{error:'生成失败，请重试'}}:{json:state});
 });
 await page.goto(base+'/navigation-test');
 await page.evaluate(async()=>{const {createRequirementsWorkspace}=await import('/editor/requirements-ui.mjs');window.workspace=createRequirementsWorkspace({endpoint:p=>p,getProject:()=>({id:'test'}),hasDraft:()=>false});await window.workspace.open();});
 for(const failure of [true,false]){
  fail=failure;await page.click('[data-workflow="document"]');
  const requested=new Promise(resolve=>{started=resolve;});await page.click('[data-action="analyze"]');await requested;
  try{
   await page.click('[data-workflow="overview"]');
   assert.equal(await page.locator('[data-workflow="overview"]').getAttribute('aria-pressed'),'true','overview is reachable during generation');
   assert.equal(await page.locator('[name="overview-name"]').isDisabled(),true,'generation inputs remain stable');
   await page.click('[data-workflow="planner"]');await page.locator('[data-field="feature"]').waitFor();
   assert.equal(await page.locator('[data-field="feature"]').inputValue(),'查询');
   assert.equal(await page.locator('[data-field="feature"]').isDisabled(),true,'checklist can be read without concurrent edits');
   await page.click('[data-workflow="document"]');
   assert.equal(await page.locator('[data-action="analyze"]').isDisabled(),true,'no second generation starts');
   await page.click('[data-workflow="planner"]');await page.locator('[data-field="feature"]').waitFor();
  }finally{release();}
  await page.waitForFunction(()=>!document.querySelector('[data-action="close"]').disabled);
  assert.equal(await page.locator('[data-workflow="planner"]').getAttribute('aria-pressed'),'true','completion does not move the user away from the checklist');
  assert.equal(await page.locator('[data-field="feature"]').isEnabled(),true,'editing resumes after success or failure');
  assert.match(await page.locator('.req-banner').innerText(),failure?/生成失败/:/待确认修改/);
 }
 await page.click('[data-workflow="document"]');await page.click('[data-tab="reviews"]');
 assert.equal(await page.locator('[data-review-kind="accept"]').count(),1,'completed draft remains available for confirmation');
 assert.equal(requests,2);
 console.log('PASS: generation allows read-only workflow navigation, preserves location on success/failure, restores editing and retains the result.');
}finally{release?.();await browser.close();await new Promise(resolve=>server.close(resolve));}
