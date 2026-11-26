import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright';
const moduleURL='data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../diagram-manual-editor.mjs',import.meta.url),'utf8')).toString('base64');
test('direct editor handles legacy shapes, grouped nodes, multiline labels, section deletion and isolated undo',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage();
  await page.setContent(`<div data-editor-component="diagram"><h2>账单流程</h2><section><h3>操作规则</h3><p>整月编辑</p></section><svg viewBox="0 0 700 300" style="width:700px"><g transform="translate(20 20)"><rect width="200" height="100" fill="white" stroke="black"/><text x="100" y="40" text-anchor="middle"><tspan x="100">确定月份</tspan><tspan x="100" dy="25">编辑整月</tspan></text></g><path d="M220 70H380" fill="none" stroke="black" marker-end="url(#a)"/><polygon points="380,70 470,20 560,70 470,120" fill="white" stroke="black"/><text x="420" y="75">确认保存</text><g transform="translate(20 180)"><rect width="180" height="70" fill="white" stroke="black"/><text x="20" y="40">独立说明</text></g><defs><marker id="a"><path d="M0 0L6 3L0 6Z"/></marker></defs></svg></div>`);
  await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});},moduleURL);
  await page.locator('[data-editor-component="diagram"] svg tspan').first().dblclick();
  assert.equal(await page.locator('textarea').inputValue(),'确定月份\n编辑整月');
  await page.locator('textarea').fill('选择月份\n维护账单\n确认范围');await page.locator('textarea').press('Control+Enter');
  assert.deepEqual(await page.locator('[data-editor-component="diagram"] svg text').first().locator('tspan').allTextContents(),['选择月份','维护账单','确认范围']);
  await page.locator('polygon').click({position:{x:90,y:15}});await page.keyboard.press('Delete');
  assert.equal(await page.locator('polygon').count(),0);assert.equal(await page.locator('[data-editor-component="diagram"] svg > path').count(),0);assert.equal(await page.locator('[data-editor-component="diagram"] svg text').count(),2);
  await page.keyboard.press('Control+z');assert.equal(await page.locator('polygon').count(),1);
  await page.locator('p').click();await page.evaluate(()=>window.editor.expand());await page.keyboard.press('Delete');
  assert.equal(await page.locator('section').count(),0);assert.equal(await page.locator('h2').textContent(),'账单流程');
  await page.locator('h2').dblclick();await page.locator('textarea').fill('<img src=x onerror=alert(1)>');await page.locator('textarea').press('Escape');assert.equal(await page.locator('h2').textContent(),'账单流程');
  const output=await page.evaluate(()=>window.editor.html());assert.doesNotMatch(output,/data-diagram-edit-overlay|data-diagram-text-editor|<textarea/);assert.match(output,/维护账单/);
  await page.evaluate(()=>window.editor.destroy());assert.equal(await page.locator('[data-diagram-edit-overlay]').count(),0);
 }finally{await browser.close();}
});

test('manual export excludes extension UI and styles outside the authored diagram',async()=>{
 const browser=await chromium.launch();
 try{
  const page=await browser.newPage();
  await page.setContent('<html lang="zh-CN"><head><style data-extension>body{color:red}</style></head><body><div data-editor-component="diagram"><h2>待修改</h2><p>要删除的说明</p><svg viewBox="0 0 400 100"><text x="20" y="50">业务流程</text></svg></div></body></html>');
  await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});document.body.append(document.createElement('chatgpt-sidebar'));},moduleURL);
  await page.locator('h2').dblclick();await page.locator('textarea').fill('已修改');await page.locator('textarea').press('Control+Enter');
  await page.locator('p').click();await page.keyboard.press('Delete');
  const output=await page.evaluate(()=>window.editor.html());
  assert.doesNotMatch(output,/chatgpt-sidebar|data-extension|data-diagram-edit-overlay|<html|<head|<body/);
  assert.match(output,/已修改/);assert.doesNotMatch(output,/要删除的说明/);
 }finally{await browser.close();}
});

const editableGraph=`<div data-editor-component="diagram"><svg viewBox="0 0 800 500" style="width:800px;height:500px"><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto"><path d="M0 0L8 4L0 8Z"/></marker></defs><g transform="translate(40 40)"><rect width="180" height="80" fill="white" stroke="black"/><text x="90" y="45" text-anchor="middle">提交申请</text></g><path d="M220 80H420" fill="none" stroke="black" marker-end="url(#arrow)"/><text x="320" y="72" text-anchor="middle">通过</text><rect x="420" y="40" width="180" height="80" fill="white" stroke="black"/><text x="510" y="85" text-anchor="middle">完成</text></svg></div>`;
async function openEditor(page,html=editableGraph){await page.setContent(html);await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});},moduleURL);}
async function drag(page,locator,dx,dy){const box=await locator.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.mouse.move(box.x+box.width/2+dx,box.y+box.height/2+dy,{steps:8});await page.mouse.up();}
test('moving and resizing legacy nodes keeps arrows attached and is undoable after reopening',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page);
  const before=await page.locator('[data-editor-component="diagram"] svg g').boundingBox();
  await drag(page,page.locator('[data-editor-component="diagram"] svg g'),60,100);
  const after=await page.locator('[data-editor-component="diagram"] svg g').boundingBox();assert.ok(Math.abs(after.x-before.x-60)<2);assert.ok(Math.abs(after.y-before.y-100)<2);
  const end=await page.locator('[data-editor-component="diagram"] svg > path').evaluate(n=>{const p=n.getPointAtLength(0).matrixTransform(n.getScreenCTM());return {x:p.x,y:p.y};});
  assert.ok(Math.abs(end.x-after.x-after.width)<2);assert.ok(Math.abs(end.y-after.y-after.height/2)<2);
  await page.keyboard.press('Control+z');assert.deepEqual(await page.locator('[data-editor-component="diagram"] svg g').boundingBox(),before);
  await page.keyboard.press('Control+Shift+z');
  await page.locator('[data-editor-component="diagram"] svg g').click();await drag(page,page.locator('[data-diagram-handle="resize"]'),45,20);
  assert.ok((await page.locator('[data-editor-component="diagram"] svg g').boundingBox()).width>after.width+30);
  const html=await page.evaluate(()=>editor.html());assert.doesNotMatch(html,/data-diagram-handle|data-diagram-edit-overlay/);
  await openEditor(page,html);await drag(page,page.locator('[data-editor-component="diagram"] svg g'),-20,30);
  const reopened=await page.locator('[data-editor-component="diagram"] svg g').boundingBox();
  const reattached=await page.locator('[data-editor-component="diagram"] svg > path').evaluate(n=>{const p=n.getPointAtLength(0).matrixTransform(n.getScreenCTM());return {x:p.x,y:p.y};});
  assert.ok(Math.abs(reattached.x-reopened.x-reopened.width)<2);
 }finally{await browser.close();}
});
test('shape tools, connections, styles, labels and deletion survive export',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page);
  assert.equal(await page.evaluate(()=>typeof editor.setTool),'function');
  await page.evaluate(()=>editor.setTool('decision'));await page.mouse.click(330,320);
  assert.equal(await page.locator('polygon').count(),1);
  await page.evaluate(()=>editor.setStyle('fill','#fef3c7'));assert.equal(await page.locator('polygon').evaluate(n=>n.style.fill),'rgb(254, 243, 199)');
  await page.evaluate(()=>editor.setTool('connect'));await page.locator('[data-editor-component="diagram"] svg g').first().click();await page.locator('polygon').click({position:{x:100,y:20}});
  assert.equal(await page.locator('[data-diagram-from][data-diagram-to]').count(),1);
  await page.evaluate(()=>editor.editText());await page.locator('textarea').fill('需要审批');await page.locator('textarea').press('Control+Enter');
  assert.equal(await page.getByText('需要审批',{exact:true}).count(),1);
  const edge=page.locator('[data-diagram-from][data-diagram-to]').first();const old=await edge.getAttribute('d');
  await drag(page,page.locator('[data-diagram-handle="segment-1"]'),40,30);assert.notEqual(await edge.getAttribute('d'),old);
  await drag(page,page.locator('[data-diagram-handle="end"]'),300,180);
  // A cancelled or invalid reconnect must retain a valid link.
  assert.equal(await edge.count(),1);
  const originalTarget=await edge.getAttribute('data-diagram-to');
  const handleBox=await page.locator('[data-diagram-handle="end"]').boundingBox(),targetBox=await page.locator('[data-editor-component="diagram"] svg > rect').boundingBox();
  await drag(page,page.locator('[data-diagram-handle="end"]'),targetBox.x+targetBox.width/2-handleBox.x-handleBox.width/2,targetBox.y+targetBox.height/2-handleBox.y-handleBox.height/2);
  assert.notEqual(await edge.getAttribute('data-diagram-to'),originalTarget);await page.keyboard.press('Control+z');
  await page.locator('polygon').click({position:{x:100,y:20}});await page.keyboard.press('Delete');
  assert.equal(await page.locator('polygon').count(),0);assert.equal(await page.getByText('需要审批',{exact:true}).count(),0);
  await page.keyboard.press('Control+z');assert.equal(await page.locator('polygon').count(),1);
 }finally{await browser.close();}
});

test('scaled SVG editing preserves positions through sanitizer and supports shapes on a second canvas',async()=>{
 const {sanitizeDiagram}=await import('../diagram-sanitize.mjs');
 const browser=await chromium.launch();try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);
  await openEditor(page,editableGraph.replace('width:800px;height:500px','width:400px;height:250px'));
  await drag(page,page.locator('[data-editor-component="diagram"] svg g'),30,50);
  const output=await page.evaluate(()=>editor.html()),saved=await sanitizeDiagram(output,'业务流程',{componentOnly:true});
  assert.doesNotMatch(saved.component,/data-diagram-handle|data-diagram-edit-overlay|radial-gradient/);
  await openEditor(page,saved.html);
  const before=await page.locator('[data-editor-component="diagram"] svg g').boundingBox();await drag(page,page.locator('[data-editor-component="diagram"] svg g'),20,30);
  const after=await page.locator('[data-editor-component="diagram"] svg g').boundingBox();assert.ok(Math.abs(after.x-before.x-20)<2);assert.ok(Math.abs(after.y-before.y-30)<2);
  await openEditor(page,editableGraph.replace('</div>','<svg viewBox="0 0 800 300" width="800" height="300"></svg></div>'));
  for(const tool of ['process','terminal','text']){await page.evaluate(t=>editor.setTool(t),tool);await page.locator('[data-editor-component="diagram"] svg').last().click({position:{x:140,y:140}});}
  assert.equal(await page.locator('[data-editor-component="diagram"] svg').last().locator('[data-diagram-node]').count(),3);
  assert.equal(await page.locator('[data-editor-component="diagram"] svg').first().locator('[data-diagram-node]').count(),0);
 }finally{await browser.close();}
});

test('editing a legacy branch reuses its label, and cancelling a new label leaves no draft content',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();page.setDefaultTimeout(5000);await openEditor(page);
  await page.mouse.click(258,88);await page.evaluate(()=>editor.editText());
  assert.equal(await page.locator('textarea').inputValue(),'通过');
  await page.locator('textarea').fill('审批通过');await page.locator('textarea').press('Control+Enter');
  assert.equal(await page.locator('[data-editor-component="diagram"] svg text').count(),3);
  await openEditor(page,editableGraph.replace('<text x="320" y="72" text-anchor="middle">通过</text>',''));
  await page.mouse.click(258,88);await page.evaluate(()=>editor.editText());await page.locator('textarea').press('Escape');
  assert.equal(await page.locator('[data-editor-component="diagram"] svg text').count(),2);
 }finally{await browser.close();}
});

test('dropping a library shape into a scrolled and scaled canvas adds it at the drop point and supports undo',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage({viewport:{width:1000,height:700}});page.setDefaultTimeout(5000);
  await openEditor(page,editableGraph.replace('width:800px;height:500px','width:400px;height:250px').replace('<svg','<div style="height:800px"></div><svg'));
  const svg=page.locator('[data-editor-component="diagram"] svg');await svg.scrollIntoViewIfNeeded();const box=await svg.boundingBox(),drop={x:box.x+280,y:box.y+170};
  const data=await page.evaluateHandle(()=>{const data=new DataTransfer();data.setData('application/x-html-editor-diagram-shape','decision');return data;});
  await svg.dispatchEvent('dragover',{dataTransfer:data,clientX:drop.x,clientY:drop.y});
  await svg.dispatchEvent('drop',{dataTransfer:data,clientX:drop.x,clientY:drop.y});
  assert.equal(await svg.locator('polygon').count(),1,'a shape is created by dropping, without an extra click');
  const added=await svg.locator('polygon').boundingBox();assert.ok(Math.abs(added.x+added.width/2-drop.x)<2);assert.ok(Math.abs(added.y+added.height/2-drop.y)<2);
  assert.equal(await page.evaluate(()=>editor.state.tool),'select');
  await page.evaluate(()=>editor.undo());assert.equal(await page.locator('polygon').count(),0);
  await page.evaluate(()=>editor.redo());assert.equal(await page.locator('polygon').count(),1);
  const output=await page.evaluate(()=>editor.html());assert.doesNotMatch(output,/diagram-drop|diagram-drag/);
  // Unrelated dragged text cannot change the diagram or create a shape.
  const foreign=await page.evaluateHandle(()=>{const data=new DataTransfer();data.setData('text/plain','decision');return data;});
  await page.locator('[data-editor-component="diagram"] svg').dispatchEvent('drop',{dataTransfer:foreign,clientX:drop.x,clientY:drop.y});assert.equal(await page.locator('polygon').count(),1);
 }finally{await browser.close();}
});

test('one shape-tool selection allows repeated placement until Escape',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page);
  await page.evaluate(()=>editor.setTool('process'));
  await page.mouse.click(150,260);await page.mouse.click(410,260);await page.mouse.click(650,400);
  assert.equal(await page.locator('[data-diagram-node]').count(),3);
  await page.keyboard.press('Escape');assert.equal(await page.evaluate(()=>editor.state.tool),'select');
 }finally{await browser.close();}
});
test('thin return connectors are selectable nearby, editable by segment, and deletable with undo',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page,editableGraph.replace('</svg>','<path id="return" d="M600 120V420H20V80H40" fill="none" stroke="black"/></svg>'));
  await page.mouse.click(305,434); // six pixels below the thin horizontal return line
  assert.equal(await page.evaluate(()=>editor.state.edge),true);
  assert.equal(await page.locator('[data-diagram-selection-outline]').isVisible(),false,'selected connectors have no rectangular highlight');
  assert.equal(await page.locator('[data-diagram-selected-edge] path').getAttribute('fill'),'none','only the connector stroke is highlighted');
  assert.equal(await page.locator('[data-diagram-selected-edge] path').getAttribute('stroke'),'#2563eb');
  const edge=page.locator('#return'),before=await edge.getAttribute('d');
  const segment=page.locator('[data-diagram-handle="segment-1"]');
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  await drag(page,segment,0,-50);
  assert.notEqual(await edge.getAttribute('d'),before);
  const ends=await edge.evaluate(n=>[n.getPointAtLength(0),n.getPointAtLength(n.getTotalLength())].map(p=>[p.x,p.y]));
  assert.deepEqual(ends,[[600,120],[40,80]]);
  await page.keyboard.press('Delete');assert.equal(await edge.count(),0);
  await page.keyboard.press('Control+z');assert.equal(await edge.count(),1);
 }finally{await browser.close();}
});

test('sandbox preview remains clickable after dragging a node',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await page.setContent('<iframe sandbox="allow-same-origin" style="width:900px;height:600px;border:0"></iframe>');
  await page.locator('iframe').evaluate((f,html)=>f.srcdoc=html,editableGraph);
  const frame=page.frameLocator('iframe');await frame.locator('[data-editor-component="diagram"] svg').waitFor();
  await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document.querySelector('iframe').contentDocument});},moduleURL);
  await drag(page,frame.locator('[data-editor-component="diagram"] svg g'),20,30);
  await page.evaluate(()=>editor.setTool('process'));await frame.locator('[data-editor-component="diagram"] svg').click({position:{x:300,y:330}});
  assert.equal(await frame.locator('[data-diagram-node]').count(),1,'dragging must not permanently suppress subsequent clicks in sandbox');
  await page.evaluate(()=>editor.setTool('select'));await frame.getByText('完成',{exact:true}).click();
  assert.equal(await page.evaluate(()=>editor.state.canEdit),true);
  await page.evaluate(()=>editor.remove());await page.evaluate(()=>editor.undo());await frame.getByText('完成',{exact:true}).click();assert.equal(await page.evaluate(()=>editor.state.canEdit),true);
 }finally{await browser.close();}
});

 test('thin line selection works inside a zoomed sandbox iframe',async()=>{
 const browser=await chromium.launch();try{const page=await browser.newPage();await page.setContent('<iframe sandbox="allow-same-origin" style="width:900px;height:600px;border:0;transform:scale(.4);transform-origin:top left"></iframe>');await page.locator('iframe').evaluate((f,html)=>f.srcdoc=html,editableGraph);const frame=page.frameLocator('iframe');await frame.locator('[data-editor-component="diagram"] svg').waitFor();await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document.querySelector('iframe').contentDocument});},moduleURL);const box=await frame.locator('[data-editor-component="diagram"] svg > path').boundingBox();await page.mouse.click(box.x+box.width/2,box.y+1);assert.equal(await page.evaluate(()=>editor.state.edge),true); }finally{await browser.close();}
 });

async function beginHandleDrag(page,name,x,y){const handle=page.locator(`[data-diagram-handle="${name}"]`);await handle.hover();await page.mouse.down();await page.mouse.move(x,y,{steps:8});}
test('connector endpoint follows pointer before release and invalid drops restore the original',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();page.setDefaultTimeout(3000);await openEditor(page);await page.mouse.click(270,88);
  const edge=page.locator('[data-editor-component="diagram"] svg > path'),before=await edge.getAttribute('d');
  await beginHandleDrag(page,'end',650,320);
  assert.notEqual(await edge.getAttribute('d'),before,'the actual line must move while the pointer is held');
  const end=await edge.evaluate(n=>{const p=n.getPointAtLength(n.getTotalLength()).matrixTransform(n.getScreenCTM());return [p.x,p.y];});assert.ok(Math.abs(end[0]-650)<2&&Math.abs(end[1]-320)<2);
  await page.mouse.up();assert.equal(await edge.getAttribute('d'),before,'dropping into empty space does not break an existing connection');
  await page.mouse.click(270,88);await beginHandleDrag(page,'end',650,320);await page.keyboard.press('Escape');await page.mouse.up();assert.equal(await edge.getAttribute('d'),before);
 }finally{await browser.close();}
});
test('selected shapes expose four ports; dragging a port previews and creates a connection in one gesture',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();page.setDefaultTimeout(3000);await openEditor(page);await page.getByText('提交申请',{exact:true}).click();
  assert.equal(await page.locator('[data-diagram-handle^="connect-"]').count(),4);
  await beginHandleDrag(page,'connect-bottom',500,100);
  assert.equal(await page.locator('[data-diagram-connection-preview] path').count()>0,true);
  assert.equal(await page.locator('[data-diagram-snap-target]').isVisible(),true);
  await page.mouse.up();assert.equal(await page.locator('[data-editor-component="diagram"] svg > path').count(),2);
  await page.keyboard.press('Control+z');assert.equal(await page.locator('[data-editor-component="diagram"] svg > path').count(),1);
  const html=await page.evaluate(()=>editor.html());assert.doesNotMatch(html,/connection-preview|snap-target|diagram-handle/);
 }finally{await browser.close();}
});
test('dragging any connector segment directly changes its path live without detaching endpoints',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page);const edge=page.locator('[data-editor-component="diagram"] svg > path'),before=await edge.getAttribute('d');
  await page.mouse.move(270,90);await page.mouse.down();await page.mouse.move(270,190,{steps:8});
  assert.notEqual(await edge.getAttribute('d'),before);
  assert.deepEqual(await edge.evaluate(n=>[n.getPointAtLength(0),n.getPointAtLength(n.getTotalLength())].map(p=>[p.x,p.y])),[[220,80],[420,80]]);
  await page.mouse.up();assert.ok(await page.locator('[data-diagram-handle^="segment-"]').count()>=3,'all line segments have usable controls');
  await page.keyboard.press('Control+z');assert.equal(await page.locator('[data-editor-component="diagram"] svg > path').getAttribute('d'),before);
 }finally{await browser.close();}
});
test('same-side connections bend outside nodes and match the live preview on release',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page);await page.getByText('提交申请',{exact:true}).click();
  await beginHandleDrag(page,'connect-top',500,48);
  const preview=await page.locator('[data-diagram-connection-preview] > path').evaluate(n=>{const m=n.getScreenCTM();return Array.from({length:11},(_,i)=>{const p=n.getPointAtLength(n.getTotalLength()*i/10).matrixTransform(m);return [p.x,p.y];});});
  assert.ok(await page.locator('[data-diagram-connection-preview] marker').count(),'new connection preview includes an arrow');
  const previewEnds=await page.locator('[data-diagram-connection-preview] > path').evaluate(n=>({start:n.getPointAtLength(0).y,middle:n.getPointAtLength(n.getTotalLength()/2).y}));
  assert.ok(previewEnds.middle<previewEnds.start,'top-to-top line travels outside the shapes');
  await page.mouse.up();
  const created=page.locator('[data-editor-component="diagram"] svg > path').first();
  const actual=await created.evaluate(n=>{const m=n.getScreenCTM();return Array.from({length:11},(_,i)=>{const p=n.getPointAtLength(n.getTotalLength()*i/10).matrixTransform(m);return [p.x,p.y];});});
  assert.ok(actual[5][1]<actual[0][1]);
  actual.forEach((p,i)=>assert.ok(Math.hypot(p[0]-preview[i][0],p[1]-preview[i][1])<1,'preview and saved route match'));
 }finally{await browser.close();}
});
test('double-click near a thin connector creates text at the clicked position and dragging text persists along the line',async()=>{
 const browser=await chromium.launch();try{
  const page=await browser.newPage();await openEditor(page,editableGraph.replace('<text x="320" y="72" text-anchor="middle">通过</text>',''));
  await page.mouse.dblclick(270,93); // close to the stroke, rather than exactly on its pixel
  assert.equal(await page.locator('textarea').count(),1);
  await page.locator('textarea').fill('审批通过');await page.locator('textarea').press('Control+Enter');
  const label=page.locator('[data-diagram-edge-label]');assert.equal(await label.textContent(),'审批通过');
  const initial=await label.boundingBox();assert.ok(Math.abs(initial.x+initial.width/2-270)<10);
  await drag(page,label,90,0);
  const moved=await label.boundingBox();assert.ok(moved.x>initial.x+60);
  const ratio=Number(await label.getAttribute('data-diagram-label-position'));assert.ok(ratio>.5&&ratio<1);
  await page.mouse.move(270,88);await page.mouse.down();await page.mouse.move(270,168,{steps:5});await page.mouse.up();
  const distance=await page.locator('[data-editor-component="diagram"] svg > path').evaluate((edge,ratio)=>{const label=document.querySelector('[data-diagram-edge-label]'),b=label.getBoundingClientRect(),p=edge.getPointAtLength(edge.getTotalLength()*ratio).matrixTransform(edge.getScreenCTM());return Math.hypot(b.x+b.width/2-p.x,b.y+b.height/2-p.y);},ratio);assert.ok(distance<2,'line changes keep the label at its chosen relative position');
  const html=await page.evaluate(()=>editor.html());await page.evaluate(()=>editor.destroy());await openEditor(page,html);
  assert.equal(Number(await page.locator('[data-diagram-edge-label]').getAttribute('data-diagram-label-position')),ratio);
  await page.getByText('审批通过',{exact:true}).dblclick();assert.equal(await page.locator('textarea').inputValue(),'审批通过');
  await page.locator('textarea').press('Escape');
 }finally{await browser.close();}
});
