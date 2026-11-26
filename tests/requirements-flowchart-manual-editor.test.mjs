import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {renderFlowchart} from '../requirements-flowchart-renderer.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';
const moduleURL='data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../diagram-manual-editor.mjs',import.meta.url),'utf8')).toString('base64');
const flow={title:'审核业务',summary:'按审核结果继续处理',diagrams:[{title:'审核分支',nodes:[{id:'start',kind:'start',label:'提交申请'},{id:'check',kind:'decision',label:'是否通过审核'},{id:'approved',kind:'end',label:'完成审批'},{id:'rejected',kind:'end',label:'退回申请'}],edges:[{from:'start',to:'check'},{from:'check',to:'approved',label:'通过'},{from:'check',to:'rejected',label:'退回'}]}]};
let browser,rendered;
before(async()=>{browser=await chromium.launch();rendered=await renderFlowchart(flow);});after(async()=>{await browser?.close();});
async function open(html=rendered){const page=await browser.newPage({viewport:{width:1400,height:1300}});page.setDefaultTimeout(5000);await page.setContent(html);await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});},moduleURL);return page;}
const edge=page=>page.locator('path[data-flow-to="approved"]');
const label=page=>page.locator('svg text').filter({hasText:/^通过$/});
const background=page=>page.locator('svg > rect').first();
async function selectEdge(page){const p=await edge(page).evaluate(n=>{const p=n.getPointAtLength(n.getTotalLength()*.12).matrixTransform(n.getScreenCTM());return {x:p.x,y:p.y};});await page.mouse.click(p.x,p.y);assert.equal(await page.evaluate(()=>editor.state.edge),true);}
async function drag(page,locator,dx,dy){const box=await locator.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:8});await page.mouse.up();}
test('deleting an actual rendered branch also removes its condition text and background, and undo restores all three',async()=>{
 const page=await open();try{
  await selectEdge(page);await page.keyboard.press('Delete');assert.equal(await edge(page).count(),0);
  assert.equal(await label(page).count(),0,'branch condition must be deleted with its connector');assert.equal(await page.locator('svg > rect').count(),1,'condition background must be deleted with its connector');
  assert.equal(await page.locator('[data-flow-node]').count(),4,'business steps are preserved');
  await page.keyboard.press('Control+z');assert.equal(await edge(page).count(),1);assert.equal(await label(page).count(),1);assert.equal(await page.locator('svg > rect').count(),2);
 }finally{await page.close();}
});
test('actual rendered condition labels and their backgrounds follow line edits and are not business nodes',async()=>{
 const page=await open();try{
  const beforeLabel=await label(page).boundingBox(),beforeBackground=await background(page).boundingBox();
  await selectEdge(page);await drag(page,page.locator('[data-diagram-handle^="segment-"]').first(),50,40);
  const afterLabel=await label(page).boundingBox(),afterBackground=await background(page).boundingBox();
  assert.ok(Math.hypot(afterLabel.x-beforeLabel.x,afterLabel.y-beforeLabel.y)>5,'condition follows the edited connector');
  assert.ok(Math.abs((afterLabel.x-beforeLabel.x)-(afterBackground.x-beforeBackground.x))<1&&Math.abs((afterLabel.y-beforeLabel.y)-(afterBackground.y-beforeBackground.y))<1,'text and its background move together');
  await background(page).click({position:{x:2,y:2}});assert.equal(await page.evaluate(()=>editor.state.canFill),false);assert.equal(await page.locator('[data-diagram-handle^="connect-"]').count(),0,'label backgrounds cannot acquire business-step connections');
  await background(page).dblclick({position:{x:2,y:2}});assert.equal(await page.locator('textarea').inputValue(),'通过');await page.locator('textarea').press('Escape');
  const before=await background(page).boundingBox();await drag(page,label(page),0,60);const after=await background(page).boundingBox();assert.ok(Math.hypot(after.x-before.x,after.y-before.y)>5,'dragging the condition also moves its background');
 }finally{await page.close();}
});
test('condition associations survive the real save sanitizer and reopening',async()=>{
 const page=await open();try{
  await selectEdge(page);await page.evaluate(()=>editor.setRoute('straight'));
  const exported=await page.evaluate(()=>editor.html()),saved=await sanitizeDiagram(exported,'审核业务',{componentOnly:true});
  const reopened=await open(saved.html);try{await selectEdge(reopened);await reopened.keyboard.press('Delete');assert.equal(await label(reopened).count(),0);assert.equal(await reopened.locator('svg > rect').count(),1);}finally{await reopened.close();}
 }finally{await page.close();}
});
