import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const graph='<div data-editor-component="diagram" style="padding:20px"><h2>申请流程</h2><svg viewBox="0 0 800 350" style="display:block;width:100%"><rect x="40" y="40" width="180" height="80" fill="white" stroke="black"/><text x="130" y="85" text-anchor="middle">提交申请</text></svg><ul><li style="font-size:12px">主管通过后进入下一步，未通过时终止流程。</li><li>规则说明保持清晰可读。</li></ul></div>';
const allowed=new Set(['diagram-ui.mjs','ai-stream.mjs','diagram-presentation.mjs','diagram-manual-editor.mjs','diagram.css','requirements-flowchart-preview.mjs','requirements-flowchart-document.mjs']);
const server=createServer(async(req,res)=>{
 const file=req.url.slice(1);
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/diagram.css"><button id="outside">原页面</button>');return;}
 if(!allowed.has(file)){res.writeHead(404);res.end();return;}
 res.setHeader('content-type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('../'+file,import.meta.url)));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1400,height:950}});page.setDefaultTimeout(5000);
 const errors=[],apiRequests=[];page.on('pageerror',error=>errors.push(error.message));page.on('request',req=>{if(req.url().includes('/api/'))apiRequests.push(req.url());});
 await page.goto(`http://127.0.0.1:${server.address().port}/`);
 await page.evaluate(async html=>{
  const {installDiagramUI}=await import('/diagram-ui.mjs');window.graph=html;window.notices=[];window.saved=[];
  window.ui=installDiagramUI({endpoint:path=>path,getContext:()=>({}),insert:()=>{},notify:message=>notices.push(message)});
 },graph);
 assert.equal(await page.evaluate(()=>typeof ui.view),'function','shared diagram workspace exposes an external viewer');
 await page.evaluate(()=>ui.view({title:'单条需求流程',html:graph,onSave:async({html})=>{saved.push(html);return await new Promise((resolve,reject)=>{window.resolveSave=resolve;window.rejectSave=reject;});}}));
 const frame=page.frameLocator('#diagram-preview'),dialog=page.locator('#diagram-dialog');
 await frame.locator('h2').waitFor();
 assert.equal(await dialog.evaluate(el=>el.matches(':modal')&&el.getBoundingClientRect().width>innerWidth*.95),true);
 assert.equal(await page.locator('#diagram-heading').textContent(),'单条需求流程');
 for(const selector of ['.diagram-controls','#diagram-expand','#diagram-view-fullscreen','[data-action="new"]','[data-action="apply"]'])assert.equal(await dialog.locator(selector).isVisible(),false,selector+' stays out of the requirement viewer');
 await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='40%');
 const readableSize=()=>page.locator('#diagram-preview').evaluate(el=>parseFloat(el.contentWindow.getComputedStyle(el.contentDocument.querySelector('li')).fontSize)*el.getBoundingClientRect().width/el.offsetWidth);
 assert.ok(Math.abs(await readableSize()-18)<.1,'notes remain 18 screen pixels at default 40%');
 await page.locator('#diagram-zoom-in').click();await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='60%');
 assert.ok(Math.abs(await readableSize()-18)<.1,'notes stay the same size when zooming in');
 await page.locator('#diagram-zoom-out').click();await page.locator('#diagram-zoom-out').click();await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='20%');
 assert.ok(Math.abs(await readableSize()-18)<.1,'notes remain readable when zooming out');
 await page.setViewportSize({width:1200,height:800});assert.ok(Math.abs(await readableSize()-18)<.1);
 await page.locator('#diagram-fit-page').click();await page.waitForFunction(()=>document.querySelector('#diagram-fit-page').getAttribute('aria-pressed')==='true');assert.ok(Math.abs(await readableSize()-18)<.1);
 await page.locator('#diagram-fit-width').click();
 await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='100%');assert.ok(Math.abs(await readableSize()-18)<.1);
 for(let i=0;i<3;i++)await page.locator('#diagram-zoom-out').click();
 await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='40%');
 await page.locator('#diagram-edit-manually').click();assert.equal(await page.locator('#diagram-shape-library').isVisible(),true);
 await frame.locator('h2').dblclick();await frame.locator('textarea').fill('修改后的申请流程');await frame.locator('textarea').press('Control+Enter');
 await page.locator('#diagram-edit-undo').click();assert.equal(await frame.locator('h2').textContent(),'申请流程');
 await page.locator('#diagram-edit-redo').click();assert.equal(await frame.locator('h2').textContent(),'修改后的申请流程');
 await page.evaluate(()=>ui.view({title:'不能覆盖草稿',html:graph}));assert.equal(await page.locator('#diagram-heading').textContent(),'单条需求流程');
 await page.locator('#diagram-edit-save').click();
 await page.waitForFunction(()=>saved.length===1);assert.match(await page.locator('#diagram-edit-help').textContent(),/保存/);
 assert.equal(await page.locator('#diagram-edit-save').isDisabled(),true);assert.equal(await page.locator('#diagram-preview').evaluate(el=>el.inert),true);
 assert.match(await page.evaluate(()=>saved[0]),/修改后的申请流程/);assert.doesNotMatch(await page.evaluate(()=>saved[0]),/data-diagram-edit-overlay|diagram-readable-notes|<html|<textarea/);assert.match(await page.evaluate(()=>saved[0]),/font-size:\s*12px/);
 await page.evaluate(()=>rejectSave(new Error('写入失败')));await page.waitForFunction(()=>!ui.busy);
 assert.equal(await page.locator('#diagram-edit-toolbar').isVisible(),true);assert.equal(await frame.locator('h2').textContent(),'修改后的申请流程');assert.match(await page.locator('#diagram-edit-help').textContent(),/写入失败/);
 await page.locator('#diagram-edit-save').click();await page.waitForFunction(()=>saved.length===2);
 await page.evaluate(()=>resolveSave({title:'已保存的流程',html:saved[1]}));await page.waitForFunction(()=>!ui.busy);
 assert.equal(await page.locator('#diagram-edit-toolbar').isVisible(),false);assert.equal(await page.locator('#diagram-heading').textContent(),'已保存的流程');await frame.locator('h2').waitFor();assert.equal(await frame.locator('h2').textContent(),'修改后的申请流程');
 await page.locator('[data-action="close"]').click();
 await page.evaluate(()=>ui.view({title:'只读流程',html:graph,readOnly:true}));await frame.locator('h2').waitFor();assert.equal(await page.locator('#diagram-edit-manually').isVisible(),false);
 await page.waitForFunction(()=>{const el=document.querySelector('#diagram-preview'),note=el.contentDocument?.querySelector('li');return note&&document.querySelector('#diagram-zoom-label').textContent==='40%'&&Math.abs(parseFloat(el.contentWindow.getComputedStyle(note).fontSize)*el.getBoundingClientRect().width/el.offsetWidth-18)<.1;});
 assert.deepEqual(apiRequests,[],'external viewer never sends diagram edit/save/generation requests');
 await page.locator('[data-action="close"]').click();await page.evaluate(()=>ui.open());
 assert.equal(await page.locator('.diagram-controls').isVisible(),true);assert.equal(await page.locator('[data-action="new"]').isVisible(),true);assert.equal(await page.locator('#diagram-expand').evaluate(el=>el.hidden),false);
 await page.route('**/api/diagrams/generate',async route=>{await new Promise(resolve=>{globalThis.releaseGeneration=resolve;});await route.fulfill({json:{id:'normal',title:'常规图解',html:graph}});});
 await page.locator('#diagram-request').fill('生成流程');await page.locator('[data-action="generate"]').click();await page.waitForFunction(()=>ui.busy);
 await page.evaluate(()=>ui.view({title:'不能覆盖生成任务',html:graph}));assert.notEqual(await page.locator('#diagram-heading').textContent(),'不能覆盖生成任务');
 while(!globalThis.releaseGeneration)await new Promise(resolve=>setTimeout(resolve,10));globalThis.releaseGeneration();await page.waitForFunction(()=>!ui.busy);await page.locator('#diagram-cards-stage .rp-flowchart-card').waitFor();
 await page.locator('#diagram-show-whole').click();await frame.locator('h2').waitFor();
 for(let i=0;i<3;i++)await page.locator('#diagram-zoom-out').click();
 await page.waitForFunction(()=>document.querySelector('#diagram-zoom-label').textContent==='40%');
 assert.ok(Math.abs(await readableSize()-18)<.1,'regular diagram notes also remain readable while zoomed out');
 const noteSpacing=await page.locator('#diagram-preview').evaluate(el=>{const note=el.contentDocument.querySelector('li'),s=el.contentWindow.getComputedStyle(note);return parseFloat(s.marginBottom)*el.getBoundingClientRect().width/el.offsetWidth;});
 assert.ok(noteSpacing>=9.9,'separate rules have visible spacing');
 assert.equal(await page.evaluate(()=>ui.view({title:'不能覆盖尚未采用的图解',html:graph})),false);assert.notEqual(await page.locator('#diagram-heading').textContent(),'不能覆盖尚未采用的图解');
 assert.deepEqual(errors,[]);console.log('PASS external diagram viewer: fullscreen, zoom, manual editing, undo/redo, async save, failure recovery, read-only and workspace guards');
}finally{globalThis.releaseGeneration?.();await browser.close();await new Promise(resolve=>server.close(resolve));}
