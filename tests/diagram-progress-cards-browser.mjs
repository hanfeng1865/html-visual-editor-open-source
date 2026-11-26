import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';

const section=(title,index)=>`<section data-flowchart-section="${index}"><h2>${title}</h2><svg viewBox="0 0 800 320" style="width:100%;display:block"><rect x="30" y="30" width="200" height="80" fill="white" stroke="black"/><text x="50" y="80">${title}</text></svg><p>${title}的业务规则。</p></section>`;
const component=body=>`<div data-editor-component="diagram" style="padding:20px;background:white">${body}</div>`;
const first=component(section('提交申请',0)),second=component(section('主管审批',1));
const complete=component('<h1>审批业务说明</h1><p>完成一张即可查看。</p>'+section('提交申请',0)+section('主管审批',1)+'<h2>待确认</h2><p>审批时限。</p>');
const legacy=component('<h2>旧版流程</h2><svg viewBox="0 0 200 100"><text x="10" y="50">旧流程</text></svg><p>旧版规则</p><h2>旧版时序</h2><svg viewBox="0 0 200 100"><text x="10" y="50">旧时序</text></svg>');
const allowed=new Set(['diagram-ui.mjs','ai-stream.mjs','diagram-presentation.mjs','diagram-manual-editor.mjs','diagram.css','requirements-flowchart-preview.mjs','requirements-flowchart-document.mjs']);
let response,behavior='stream',requests=0;const copied=[];
let png;
const server=createServer(async(req,res)=>{
 if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><link rel="stylesheet" href="/diagram.css"><button id="outside">原页面</button>');return;}
 if(req.url==='/api/diagrams/generate'){
  requests++;for await(const chunk of req){};
  if(behavior==='json'){res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'legacy',title:'旧版说明',html:legacy}));return;}
  res.writeHead(200,{'content-type':'text/event-stream'});response=res;res.write(`data: ${JSON.stringify({type:'phase',message:'正在生成第一张图'})}\n\n`);return;
 }
 if(req.url==='/api/diagrams/edit'){
  let body='';for await(const chunk of req)body+=chunk;const {html}=JSON.parse(body);res.setHeader('content-type','application/json');res.end(JSON.stringify({id:'edited',title:'已修改的说明',html}));return;
 }
 if(req.url==='/api/requirements-planner/flowchart-image'){
  let body='';for await(const chunk of req)body+=chunk;copied.push(JSON.parse(body).html);res.writeHead(200,{'content-type':'image/png'});res.end(png);return;
 }
 const file=req.url.slice(1);if(!allowed.has(file)){res.writeHead(404);res.end();return;}
 res.setHeader('content-type',file.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('../'+file,import.meta.url)));
});
const emit=value=>response.write(`data: ${JSON.stringify(value)}\n\n`);
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const browser=await chromium.launch();
try{
 const context=await browser.newContext({viewport:{width:1440,height:1000},permissions:['clipboard-read','clipboard-write']}),page=await context.newPage();page.setDefaultTimeout(6000);
 png=await page.screenshot();
 const errors=[];page.on('pageerror',error=>errors.push(error.message));await page.goto(`http://127.0.0.1:${server.address().port}`);
 await page.evaluate(async()=>{const {installDiagramUI}=await import('/diagram-ui.mjs');window.ui=installDiagramUI({endpoint:path=>path,getContext:options=>({savedDiagram:options.savedDiagram}),insert:()=>{}});ui.open({mode:'document'});});
 const cards=page.locator('#diagram-cards-stage .rp-flowchart-card'),generate=page.locator('[data-action="generate"]');
 await page.locator('#diagram-request').fill('梳理审批业务');await generate.click();await page.waitForFunction(()=>ui.busy);
 while(!response)await new Promise(resolve=>setTimeout(resolve,5));
 emit({type:'diagram-part',index:0,title:'提交申请',html:first});await cards.first().waitFor();
 assert.equal(await cards.count(),1);assert.equal(await page.evaluate(()=>ui.busy),true,'first diagram is visible before final result');
 assert.equal(await page.locator('[data-action="apply"]').isDisabled(),true);assert.equal(await generate.isDisabled(),true);
 await page.evaluate(()=>{window.firstFrame=document.querySelector('#diagram-cards-stage iframe');});
 await cards.first().getByRole('button',{name:'复制为图片',exact:true}).click();await page.waitForFunction(()=>document.querySelector('#diagram-cards-stage').textContent.includes('已复制图片'));
 assert.match(copied[0],/提交申请/);assert.doesNotMatch(copied[0],/主管审批/);
 assert.equal(await page.evaluate(async()=>{const items=await navigator.clipboard.read();return items[0].types.includes('image/png');}),true);
 await page.locator('[data-action="close"]').click();await page.evaluate(()=>ui.resume());assert.equal(await cards.count(),1);assert.equal(await generate.isDisabled(),true);
 await page.locator('#diagram-cards-stage').evaluate(el=>{el.scrollTop=40;window.appendScroll=el.scrollTop;});
 emit({type:'diagram-part',index:1,title:'主管审批',html:second});await cards.nth(1).waitFor();
 assert.equal(await page.locator('#diagram-cards-stage').evaluate(el=>el.scrollTop),await page.evaluate(()=>appendScroll),'append preserves reading position');
 assert.equal(await page.evaluate(()=>firstFrame===document.querySelector('#diagram-cards-stage iframe')),true,'append retains the first frame');
 await page.locator('#diagram-cards-stage').evaluate(el=>{el.scrollTop=120;window.savedScroll=el.scrollTop;});
 emit({type:'output',characters:2300});await page.waitForFunction(()=>document.querySelector('#diagram-output-count').textContent.includes('2,300'));
 assert.equal(await page.locator('#diagram-cards-stage').evaluate(el=>el.scrollTop),await page.evaluate(()=>savedScroll),'progress does not change reading position');
 await cards.nth(1).getByRole('button',{name:'复制为图片',exact:true}).click();await cards.nth(1).getByRole('status').filter({hasText:'已复制图片'}).waitFor();assert.match(copied[1],/主管审批/);assert.doesNotMatch(copied[1],/提交申请/);
 emit({type:'result',result:{id:'complete',title:'审批业务说明',html:complete}});response.end();await page.waitForFunction(()=>!ui.busy);
 assert.equal(await cards.count(),2);assert.equal(await page.locator('#diagram-cards-stage').isVisible(),true);assert.match(await page.locator('#diagram-cards-stage').textContent(),/审批时限/);
 await page.locator('#diagram-edit-manually').click();await page.locator('#diagram-edit-toolbar').waitFor();assert.equal(await page.locator('#diagram-cards-stage').isVisible(),false);
 const frame=page.frameLocator('#diagram-preview');await frame.locator('h1').dblclick();await frame.locator('textarea').fill('临时修改');await frame.locator('textarea').press('Control+Enter');
 await page.locator('#diagram-edit-cancel').click();await frame.locator('h1').filter({hasText:'审批业务说明'}).waitFor();await page.locator('#diagram-show-cards').click();assert.equal(await cards.count(),2);
 await page.locator('#diagram-edit-manually').click();await frame.locator('h1').dblclick();await frame.locator('textarea').fill('已修改的说明');await frame.locator('textarea').press('Control+Enter');
 await page.locator('#diagram-edit-save').click();await page.waitForFunction(()=>!ui.busy&&document.querySelector('#diagram-edit-toolbar').hidden);
 assert.equal(await page.locator('#diagram-cards-stage').isVisible(),true);assert.match(await page.locator('#diagram-cards-stage').textContent(),/已修改的说明/);
 // A failed replacement restores the complete previous candidate, including its cards.
 response=null;await page.locator('#diagram-request').fill('本次生成失败');await generate.click();while(!response)await new Promise(resolve=>setTimeout(resolve,5));
 emit({type:'diagram-part',index:0,title:'临时方案',html:component(section('临时方案',0))});await cards.first().getByRole('heading',{name:'临时方案'}).waitFor();
 emit({type:'diagram-reset'});await page.waitForFunction(()=>document.querySelectorAll('#diagram-cards-stage .rp-flowchart-card').length===0);
 emit({type:'diagram-part',index:0,title:'重试方案',html:component(section('重试方案',0))});await cards.first().getByRole('heading',{name:'重试方案'}).waitFor();
 emit({type:'error',message:'生成失败'});response.end();await page.waitForFunction(()=>!ui.busy);
 assert.equal(await cards.count(),2);assert.match(await cards.first().textContent(),/提交申请/);assert.doesNotMatch(await page.locator('#diagram-cards-stage').textContent(),/临时方案|重试方案/);assert.match(await page.locator('#diagram-status').textContent(),/上次预览仍保留/);
 // Saved legacy documents and non-streaming results get one copy action per SVG.
 await page.evaluate(html=>ui.open({savedDiagram:{title:'旧版说明',html,type:'sequence'}}),legacy);assert.equal(await cards.count(),2);assert.equal(await page.locator('#diagram-type').inputValue(),'sequence');
 await page.locator('#diagram-expand').click();behavior='json';
 for(const type of ['flowchart','swimlane','architecture','sequence']){
  await page.evaluate(type=>ui.open({type,request:'生成'+type}),type);await generate.click();await page.waitForFunction(()=>!ui.busy&&document.querySelectorAll('#diagram-cards-stage .rp-flowchart-card').length===2);assert.equal(await cards.count(),2);
 }
 behavior='stream';response=null;await page.evaluate(()=>ui.open({request:'首次生成失败'}));await generate.click();while(!response)await new Promise(resolve=>setTimeout(resolve,5));
 emit({type:'diagram-part',index:0,title:'未完成的临时图',html:first});await cards.first().waitFor();emit({type:'error',message:'生成失败'});response.end();await page.waitForFunction(()=>!ui.busy);
 assert.equal(await cards.count(),0);assert.equal(await page.locator('[data-action="apply"]').isDisabled(),true);assert.equal(await page.locator('#diagram-progress').isVisible(),true);assert.match(await page.locator('#diagram-result-hint').textContent(),/未完成/);
 assert.equal(requests,7);assert.deepEqual(errors,[]);console.log('PASS diagram progress cards: early display, append, PNG copy per diagram, resume, complete/manual mode, reset/failure recovery, legacy saves and all diagram types');
}finally{response?.end();await browser.close();await new Promise(resolve=>server.close(resolve));}
