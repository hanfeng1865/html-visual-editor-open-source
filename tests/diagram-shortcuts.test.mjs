import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
import {renderFlowchart} from '../requirements-flowchart-renderer.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';

const moduleURL='data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../diagram-manual-editor.mjs',import.meta.url),'utf8')).toString('base64');
const graph='<div data-editor-component="diagram"><svg width="800" height="500" viewBox="0 0 800 500"><g transform="translate(40 40)"><rect width="180" height="80" fill="#dbeafe" stroke="black"/><text x="90" y="45" text-anchor="middle">提交申请</text></g><path d="M220 80H420" fill="none" stroke="black"/><rect x="420" y="40" width="180" height="80" fill="white" stroke="black"/><text x="510" y="85" text-anchor="middle">完成</text></svg></div>';
let browser;
before(async()=>{browser=await chromium.launch();});
after(async()=>{await browser?.close();});
async function open(html=graph){
 const page=await browser.newPage({viewport:{width:1100,height:900}});page.setDefaultTimeout(5000);
 await page.setContent('<button id="outside">外部操作</button><iframe sandbox="allow-same-origin" style="display:block;width:1000px;height:800px;border:0"></iframe>');
 await page.locator('iframe').evaluate((f,html)=>f.srcdoc=html,html);
 const frame=page.frameLocator('iframe');await frame.locator('[data-editor-component="diagram"]').waitFor();
 await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document.querySelector('iframe').contentDocument});},moduleURL);
 return {page,frame};
}

test('clicking a shape focuses the sandbox so Delete and Backspace delete it and undo restores it',async()=>{
 const {page,frame}=await open();try{
  for(const key of ['Delete','Backspace']){
   await page.locator('#outside').focus();await frame.getByText('提交申请',{exact:true}).click();await page.keyboard.press(key);
   assert.equal(await frame.locator('svg > g').count(),0,key+' removes the selected node');
   assert.equal(await frame.locator('svg > path').count(),0,'connected lines are removed with the node');
   await page.keyboard.press('Control+z');assert.equal(await frame.locator('svg > g').count(),1);
  }
 }finally{await page.close();}
});

for(const modifier of ['Control','Meta'])test(modifier+' copies and repeatedly pastes an independently editable node with undo and redo',async()=>{
 const {page,frame}=await open();try{
  await frame.getByText('提交申请',{exact:true}).click();const before=await frame.locator('svg > g').evaluate(n=>n.getBoundingClientRect().toJSON());
  await page.keyboard.press(modifier+'+c');await page.keyboard.press(modifier+'+v');
  assert.equal(await frame.locator('svg > g').count(),2,'paste creates a second node');
  let boxes=await frame.locator('svg > g').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));
  assert.ok(boxes[1].x>before.x&&boxes[1].y>before.y,'the copy is offset so both nodes remain visible');
  assert.equal(await frame.locator('svg > g').last().locator('rect').getAttribute('fill'),'#dbeafe','the copy retains its fill');
  assert.equal(await frame.locator('svg > path').count(),1,'copying a node does not duplicate its outgoing line');
  await page.keyboard.press(modifier+'+v');assert.equal(await frame.locator('svg > g').count(),3);
  boxes=await frame.locator('svg > g').evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().toJSON()));assert.ok(boxes[2].x>boxes[1].x);
  await page.keyboard.press(modifier+'+z');assert.equal(await frame.locator('svg > g').count(),2);
  await page.keyboard.press(modifier+'+Shift+z');assert.equal(await frame.locator('svg > g').count(),3);
  await page.keyboard.press('Backspace');assert.equal(await frame.locator('svg > g').count(),3,'undo/redo clears the selection');
  await frame.getByText('提交申请',{exact:true}).last().click();await page.keyboard.press('Backspace');
  assert.equal(await frame.locator('svg > g').count(),2);assert.equal(await frame.locator('svg > path').count(),1,'deleting the copy preserves the original connections');
 }finally{await page.close();}
});

test('ungrouped shapes copy their text and preserve transformed parent coordinates',async()=>{
 const html=graph.replace('<rect x="420"','<g transform="translate(10 150) scale(.8)"><rect x="420"').replace('</svg>','</g></svg>');
 const {page,frame}=await open(html);try{
  await frame.getByText('完成',{exact:true}).click();const original=await frame.getByText('完成',{exact:true}).boundingBox();
  await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
  assert.equal(await frame.getByText('完成',{exact:true}).count(),2);
  const copy=await frame.getByText('完成',{exact:true}).last().boundingBox();assert.ok(Math.abs(copy.width-original.width)<1);assert.ok(Math.abs(copy.x-original.x-24)<1);
  await page.keyboard.press('Delete');assert.equal(await frame.getByText('完成',{exact:true}).count(),1);
 }finally{await page.close();}
});

test('copying a rendered branch includes its label and background with independent identities after saving',async()=>{
 const html=await renderFlowchart({title:'审核',summary:'',diagrams:[{title:'审核流程',nodes:[{id:'a',kind:'start',label:'申请'},{id:'b',kind:'end',label:'完成'}],edges:[{from:'a',to:'b',label:'通过'}]}]});
 const {page,frame}=await open(html);try{
  const line=frame.locator('path[data-flow-from="a"]');const p=await line.evaluate(n=>{const p=n.getPointAtLength(n.getTotalLength()*.15).matrixTransform(n.getScreenCTM()),b=n.ownerDocument.defaultView.frameElement.getBoundingClientRect();return {x:p.x+b.x,y:p.y+b.y};});
  await page.mouse.click(p.x,p.y);assert.equal(await page.evaluate(()=>editor.state.edge),true);
  await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
  assert.equal(await frame.locator('path[data-flow-from="a"]').count(),2);assert.equal(await frame.getByText('通过',{exact:true}).count(),2);
  const keys=await frame.locator('path[data-flow-from="a"]').evaluateAll(nodes=>nodes.map(n=>n.dataset.diagramKey));assert.equal(new Set(keys).size,2);
  assert.equal(await frame.getByText('通过',{exact:true}).last().evaluate(n=>{const text=n.closest('text'),bg=[...text.closest('svg').querySelectorAll('[data-diagram-edge-label-background]')].find(b=>b.dataset.diagramEdgeLabelBackground===text.dataset.diagramEdgeLabel);return Boolean(bg&&(bg.compareDocumentPosition(text)&4));}),true,'the copied label is drawn above its background');
  const saved=await sanitizeDiagram(await page.evaluate(()=>editor.html()),'审核',{componentOnly:true});assert.equal((saved.component.match(/>通过</g)||[]).length,2);
  await page.keyboard.press('Delete');assert.equal(await frame.locator('path[data-flow-from="a"]').count(),1);assert.equal(await frame.getByText('通过',{exact:true}).count(),1);
  await page.keyboard.press('Control+z');assert.equal(await frame.getByText('通过',{exact:true}).count(),2);
 }finally{await page.close();}
});

test('a copied node remains available after deleting its source and its text can be changed independently',async()=>{
 const {page,frame}=await open();try{
  await page.keyboard.press('Control+v');assert.equal(await frame.locator('svg > g').count(),1,'pasting before copying does nothing');
  await frame.getByText('提交申请',{exact:true}).click();await page.keyboard.press('Control+c');await page.keyboard.press('Delete');
  assert.equal(await frame.locator('svg > g').count(),0);await page.keyboard.press('Control+v');assert.equal(await frame.getByText('提交申请',{exact:true}).count(),1);
  await page.keyboard.press('Control+v');await frame.getByText('提交申请',{exact:true}).last().dblclick();await frame.locator('textarea').fill('复核申请');await frame.locator('textarea').press('Control+Enter');
  assert.equal(await frame.getByText('提交申请',{exact:true}).count(),1);assert.equal(await frame.getByText('复核申请',{exact:true}).count(),1);
 }finally{await page.close();}
});

test('text editing keeps native deletion and clipboard shortcuts without duplicating or deleting nodes',async()=>{
 const {page,frame}=await open();try{
  await frame.getByText('提交申请',{exact:true}).click();await page.keyboard.press('Control+c');
  await frame.getByText('提交申请',{exact:true}).dblclick();await frame.locator('textarea').fill('编辑文字');
  await frame.locator('textarea').press('End');await page.keyboard.press('Backspace');assert.equal(await frame.locator('textarea').inputValue(),'编辑文');
  await page.keyboard.press('Control+a');await page.keyboard.press('Control+c');await page.keyboard.press('Control+v');
  assert.equal(await frame.locator('textarea').inputValue(),'编辑文');assert.equal(await frame.locator('svg > g').count(),1);
  await page.keyboard.press('Escape');assert.equal(await frame.getByText('提交申请',{exact:true}).count(),1);
 }finally{await page.close();}
});
