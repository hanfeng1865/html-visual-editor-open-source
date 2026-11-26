import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {renderStructuredDiagram} from '../diagram-structured.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';

const moduleURL='data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../diagram-manual-editor.mjs',import.meta.url),'utf8')).toString('base64');
async function openEditor(page,html){await page.setContent(html);await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});},moduleURL);}
async function drag(page,selector,dx,dy){const b=await page.locator(selector).boundingBox();await page.mouse.move(b.x+b.width/2,b.y+b.height/2);await page.mouse.down();await page.mouse.move(b.x+b.width/2+dx,b.y+b.height/2+dy,{steps:8});await page.mouse.up();}
async function sequenceGeometry(page){return page.evaluate(()=>{
 const screen=(node,p)=>{const q=p.matrixTransform(node.getScreenCTM());return {x:q.x,y:q.y};};
 return {actors:[...document.querySelectorAll('[data-flow-node]')].map(n=>{const b=n.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2};}),lifelines:[...document.querySelectorAll('[data-diagram-lifeline]')].map(n=>({tag:n.localName,start:screen(n,n.getPointAtLength(0)),end:screen(n,n.getPointAtLength(n.getTotalLength()))})),messages:[...document.querySelectorAll('[data-diagram-message-order]')].map(n=>({start:screen(n,n.getPointAtLength(0)),end:screen(n,n.getPointAtLength(n.getTotalLength())),points:n.getAttribute('d')}))};
});}
const near=(a,b,message)=>assert.ok(Math.abs(a-b)<2,message||`${a} is near ${b}`);

test('moving a sequence participant keeps lifeline, requests, replies and self calls attached through undo and saved reopening',async()=>{
 const diagram={title:'申请交互',participants:[{id:'a',label:'申请人'},{id:'b',label:'审核人'}],messages:[{from:'a',to:'b',kind:'request',label:'提交申请'},{from:'b',to:'b',kind:'request',label:'核对材料'},{from:'b',to:'a',kind:'response',label:'告知结果'}]};
 const {html}=await renderStructuredDiagram(diagram,{type:'sequence'}),browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1400,height:1200}});await openEditor(page,html);
  const before=await sequenceGeometry(page);await drag(page,'[data-flow-node="a"]',70,25);const moved=await sequenceGeometry(page);
  near(moved.actors[0].x,before.actors[0].x+70);near(moved.actors[0].y,before.actors[0].y,'participant headers stay on the same row');
  assert.equal(moved.lifelines[0].tag,'line','lifelines never become ordinary routed connectors');
  near(moved.lifelines[0].start.x,moved.actors[0].x);near(moved.lifelines[0].end.x,moved.actors[0].x);
  near(moved.messages[0].start.x,moved.actors[0].x);near(moved.messages[2].end.x,moved.actors[0].x);
  moved.messages.forEach((m,i)=>{near(m.start.y,before.messages[i].start.y);near(m.end.y,before.messages[i].end.y);});
  await page.evaluate(()=>editor.undo());assert.deepEqual(await sequenceGeometry(page),before);
  await page.evaluate(()=>editor.redo());assert.deepEqual(await sequenceGeometry(page),moved);
  const saved=await sanitizeDiagram(await page.evaluate(()=>editor.html()),diagram.title,{componentOnly:true});await page.evaluate(()=>editor.destroy());await openEditor(page,saved.html);
  const reopenedBefore=await sequenceGeometry(page);
  await drag(page,'[data-flow-node="b"]',50,-15);const reopened=await sequenceGeometry(page);
  for(const i of [0,1]){near(reopened.lifelines[i].start.x,reopened.actors[i].x);near(reopened.lifelines[i].end.x,reopened.actors[i].x);}
  near(reopened.messages[0].end.x,reopened.actors[1].x);near(reopened.messages[1].start.x,reopened.actors[1].x);near(reopened.messages[1].end.x,reopened.actors[1].x);near(reopened.messages[2].start.x,reopened.actors[1].x);
  reopened.messages.forEach((m,i)=>near(m.start.y,reopenedBefore.messages[i].start.y));
  await page.locator('[data-flow-node="a"]').click();await page.keyboard.press('Delete');
  assert.equal(await page.locator('[data-diagram-lifeline]').count(),1);
  assert.equal(await page.locator('[data-diagram-message-order]').count(),1);
  assert.equal(await page.locator('[data-diagram-self-message]').count(),1,'deleting one participant preserves unrelated self calls');
  await page.evaluate(()=>editor.undo());assert.equal(await page.locator('[data-diagram-message-order]').count(),3);
 }finally{await browser.close();}
});

for(const type of ['swimlane','architecture'])test(`${type} group headers edit independently and cannot delete relationships through their background`,async()=>{
 const diagram=type==='swimlane'?{title:'协作',lanes:[{id:'a',label:'申请人'},{id:'b',label:'审核人'}],nodes:[{id:'s',lane:'a',kind:'start',label:'提交'},{id:'e',lane:'b',kind:'end',label:'完成'}],edges:[{from:'s',to:'e',label:'交接'}]}:{title:'职责',groups:[{id:'a',label:'业务服务'}],nodes:[{id:'s',group:'a',label:'申请受理'},{id:'e',group:'a',label:'审核办理'}],edges:[{from:'s',to:'e',label:'提供申请'}]};
 const {html}=await renderStructuredDiagram(diagram,{type}),browser=await chromium.launch();
 try{
  const page=await browser.newPage({viewport:{width:1400,height:1200}});await openEditor(page,html);
  const header=page.locator(type==='swimlane'?'[data-diagram-lane="a"] > text':'[data-diagram-group="a"] > text');
  await header.dblclick();await page.locator('textarea').fill('更名后的职责');await page.locator('textarea').press('Control+Enter');
  assert.equal(await header.textContent(),'更名后的职责');
  await header.click();await page.keyboard.press('Delete');
  assert.equal(await page.locator('[data-flow-node]').count(),2);assert.equal(await page.locator('[data-flow-from]').count(),1,'removing a header does not remove any business relationships');
  await page.evaluate(()=>editor.undo());assert.equal(await header.textContent(),'更名后的职责');
 }finally{await browser.close();}
});
