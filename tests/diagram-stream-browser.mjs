import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createDevServer} from '../dev-server.mjs';

const flow={title:'提交流程',nodes:[{id:'s',kind:'start',label:'提交申请'},{id:'e',kind:'end',label:'提交完成'}],edges:[{from:'s',to:'e'}],rules:['提交后由客服处理']};
const fixtures={flowchart:flow,swimlane:{...flow,title:'角色交接',lanes:[{id:'u',label:'申请人'},{id:'c',label:'客服'}],nodes:flow.nodes.map((n,i)=>({...n,lane:i?'c':'u'}))},architecture:{title:'业务模块',groups:[{id:'g',label:'业务服务'}],nodes:[{id:'a',group:'g',label:'申请管理'},{id:'b',group:'g',label:'客服处理'}],edges:[{from:'a',to:'b',label:'提供申请信息'}]},sequence:{title:'业务交互',participants:[{id:'u',label:'申请人'},{id:'c',label:'客服'}],messages:[{from:'u',to:'c',label:'提交申请',kind:'request'},{from:'c',to:'u',label:'告知处理结果',kind:'response'}]}};
const root=await mkdtemp(join(tmpdir(),'diagram-real-stream-'));await writeFile(join(root,'prototype.html'),'<h1>申请业务</h1>');
let release,calls=0;
const model=createServer(async(req,res)=>{
 let raw='';for await(const chunk of req)raw+=chunk;const task=JSON.parse(JSON.parse(raw).messages[1].content),first=fixtures[task.type];calls++;
 const result={summary:'按当前规则办理申请',title:'本轮业务图解',diagrams:[first,{...first,title:'后续'+first.title}],questions:['具体处理时限']};
 const full=JSON.stringify(result),prefix=full.slice(0,full.indexOf(JSON.stringify(result.diagrams[1]))),send=content=>res.write('data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\n');
 res.writeHead(200,{'content-type':'text/event-stream'});for(let i=0;i<prefix.length;i+=9)send(prefix.slice(i,i+9));
 await new Promise(resolve=>release=resolve);send(full.slice(prefix.length));res.end('data: '+JSON.stringify({choices:[{delta:{},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n');
});await new Promise(resolve=>model.listen(0,'127.0.0.1',resolve));
const server=createDevServer({rootDir:root,stateDir:root,editorDir:process.cwd()});await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch();
try{
 await fetch(base+'/api/ai/settings',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'test',apiKey:'test-only-key'})});
 const page=await browser.newPage({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']}),errors=[];page.on('pageerror',error=>errors.push(error.message));
 await page.route('**/diagram-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><link rel="stylesheet" href="/editor/diagram.css">'}));
 await page.goto(base+'/diagram-test');await page.evaluate(async()=>{const {installDiagramUI}=await import('/editor/diagram-ui.mjs');window.ui=installDiagramUI({endpoint:path=>path,getContext:options=>({...options}),insert:()=>{}});});
 for(const type of Object.keys(fixtures)){
  await page.evaluate(type=>ui.open({mode:'document',type}),type);await page.locator('#diagram-request').fill('说明申请业务');await page.locator('[data-action="generate"]').click();
  const cards=page.locator('#diagram-cards-stage .rp-flowchart-card');await cards.first().waitFor();assert.equal(await cards.count(),1);assert.equal(await page.evaluate(()=>ui.busy),true);
  await cards.first().getByRole('button',{name:'复制为图片',exact:true}).click();await cards.first().getByRole('status').filter({hasText:'已复制图片'}).waitFor();
  assert.equal(await page.evaluate(async()=>{const [item]=await navigator.clipboard.read();const blob=await item.getType('image/png');const bitmap=await createImageBitmap(blob);return blob.size>1000&&bitmap.width>400&&bitmap.height>200;}),true,type+' copies an actual rendered PNG before completion');
  if(process.env.DIAGRAM_QA_SCREENSHOTS)await page.screenshot({path:join(process.env.DIAGRAM_QA_SCREENSHOTS,'diagram-'+type+'.png')});
  await page.locator('[data-action="close"]').click();release();await page.waitForFunction(()=>!ui.busy);assert.equal(await page.locator('#diagram-dialog').isVisible(),false);
  await page.evaluate(()=>ui.resume());await cards.nth(1).waitFor();assert.equal(await cards.count(),2);assert.match(await page.locator('#diagram-cards-stage').innerText(),/具体处理时限/);
  await page.locator('[data-action="apply"]').click();await page.locator('#diagram-open').waitFor();
  await page.locator('#diagram-show-whole').click();await page.frameLocator('#diagram-preview').locator('svg').first().waitFor();assert.equal(await page.frameLocator('#diagram-preview').locator('svg').count(),2);
  await page.locator('#diagram-edit-manually').click();const frame=page.frameLocator('#diagram-preview');await frame.locator('h2').first().dblclick();await frame.locator('textarea').fill('手动修改后的分图');await frame.locator('textarea').press('Control+Enter');await page.locator('#diagram-edit-save').click();await page.waitForFunction(()=>!ui.busy&&document.querySelector('#diagram-edit-toolbar').hidden);
  assert.match(await cards.first().innerText(),/手动修改后的分图/);await page.locator('[data-action="close"]').click();
 }
 await page.evaluate(()=>ui.open({mode:'document',type:'flowchart',businessScope:{kind:'current',entries:['prototype.html'],name:'申请业务总图'}}));
 await page.locator('#diagram-request').fill('梳理申请业务');await page.locator('[data-action="generate"]').click();
 await page.locator('#diagram-cards-stage .rp-flowchart-card').first().waitFor();
 await page.locator('[data-action="close"]').click();release();await page.waitForFunction(()=>!ui.busy);
 assert.equal(await page.locator('#diagram-dialog').isVisible(),false,'business auto-save must not reopen a closed workspace');
 await page.evaluate(()=>ui.resume());assert.equal(await page.locator('#diagram-cards-stage .rp-flowchart-card').count(),2);
 assert.equal(await page.locator('#diagram-heading').innerText(),'申请业务总图');
 assert.match(await page.locator('#diagram-status').innerText(),/业务图解已保存/);
 assert.equal(calls,5);assert.deepEqual(errors,[]);console.log('PASS all four diagram types: real streamed model output, early single-chart PNG clipboard, background completion, automatic final display, saving and manual editing; business auto-save preserves closed state and selected name.');
}finally{release?.();await browser.close();server.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(resolve=>server.close(resolve)),new Promise(resolve=>model.close(resolve))]);await rm(root,{recursive:true,force:true});}
