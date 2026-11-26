import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {renderFlowchart} from '../requirements-flowchart-renderer.mjs';
import {normalizeDiagramDocument} from '../diagram-presentation.mjs';
import {sanitizeDiagram} from '../diagram-sanitize.mjs';

const editorURL='data:text/javascript;base64,'+Buffer.from(await readFile(new URL('../diagram-manual-editor.mjs',import.meta.url),'utf8')).toString('base64');
let browser;
before(async()=>{browser=await chromium.launch();});after(async()=>{await browser.close();});
const legacy='<div data-editor-component="diagram"><section data-flowchart-section="0"><h2>编辑：保存还是取消</h2><svg viewBox="0 0 700 900" style="width:700px;height:auto"><g data-flow-node="keep"><rect x="40" y="40" width="200" height="80" fill="white" stroke="black"/><text x="70" y="85">保存成功</text></g><g data-flow-node="remove" transform="translate(0 650)"><rect x="40" y="40" width="200" height="80" fill="white" stroke="black"/><text x="70" y="85">放弃修改</text></g></svg><ul><li>放弃修改：恢复修改前的内容。</li><li>保存成功：退出编辑并更新列表。</li></ul><ul><li>保存失败：保留草稿，修正后重试。</li></ul></section></div>';
async function edit(page,html){await page.setContent(html);await page.evaluate(async url=>{const {createDiagramManualEditor}=await import(url);window.editor=createDiagramManualEditor({doc:document});},editorURL);}

test('deleting the bottom node lifts the notes, keeps the remaining node in place, and undo restores both',async()=>{
 const page=await browser.newPage({viewport:{width:1000,height:1400}});try{
  await edit(page,legacy);const original=await page.evaluate(()=>editor.html()),before=await page.locator('[data-flow-node="keep"]').boundingBox();
  await page.locator('[data-flow-node="remove"] text').click();await page.keyboard.press('Delete');
  const after=await page.locator('[data-flow-node="keep"]').boundingBox(),notes=await page.locator('ul').first().boundingBox();
  assert.deepEqual(after,before,'remaining shapes keep their size and position');
  assert.ok(notes.y-(after.y+after.height)<60,'the rules move up into the deleted whitespace');
  assert.equal(await page.getByText('放弃修改：恢复修改前的内容。',{exact:true}).count(),0,'the deleted step no longer has a stale explanation');
  assert.equal(await page.getByText('保存失败：保留草稿，修正后重试。',{exact:true}).count(),1,'independent failure rules remain');
  const saved=await sanitizeDiagram(await page.evaluate(()=>editor.html()),'编辑规则',{componentOnly:true});
  const reopened=await browser.newPage();try{await reopened.setContent(saved.html);assert.ok(await reopened.locator('svg').evaluate(n=>n.viewBox.baseVal.height)<200);}finally{await reopened.close();}
  await page.keyboard.press('Control+z');assert.equal(await page.evaluate(()=>editor.html()),original);
  await page.keyboard.press('Control+Shift+z');assert.equal(await page.locator('[data-flow-node="remove"]').count(),0);
 }finally{await page.close();}
});

test('compacting after deletion retains low connector routes and leaves an empty canvas usable',async()=>{
 const page=await browser.newPage({viewport:{width:1000,height:1400}});try{
  await edit(page,legacy.replace('</svg>','<path d="M400 200V820H600" fill="none" stroke="black"/></svg>'));
  await page.locator('[data-flow-node="remove"] text').click();await page.keyboard.press('Delete');
  assert.ok(await page.locator('[data-editor-component] svg').evaluate(n=>n.viewBox.baseVal.height)>=840,'remaining connector bends must not be clipped');
  await page.mouse.click(508,828);await page.keyboard.press('Delete');
  await page.locator('[data-flow-node="keep"] text').click();await page.keyboard.press('Delete');
  assert.ok(await page.locator('[data-editor-component] svg').evaluate(n=>n.viewBox.baseVal.height)>=120);
  await page.evaluate(()=>editor.setTool('process'));await page.locator('[data-editor-component] svg').click({position:{x:200,y:60}});assert.equal(await page.locator('[data-diagram-node]').count(),1);
 }finally{await page.close();}
});

test('opening a previously edited flow trims old bottom whitespace and makes legacy note labels scannable',async()=>{
 const page=await browser.newPage();try{
  await page.setContent(legacy);await page.locator('[data-flow-node="remove"]').evaluate(n=>n.remove());
  await page.evaluate(normalizeDiagramDocument);
  assert.ok(await page.locator('[data-editor-component] svg').evaluate(n=>n.viewBox.baseVal.height)<200);
  assert.equal(await page.locator('li strong').filter({hasText:'保存失败'}).count(),1);
  assert.equal(await page.locator('li').filter({hasText:'保存失败'}).textContent(),'保存失败：保留草稿，修正后重试。');
  const once=await page.locator('[data-editor-component]').innerHTML();await page.evaluate(normalizeDiagramDocument);assert.equal(await page.locator('[data-editor-component]').innerHTML(),once,'reopening does not repeat headings or formatting');
 }finally{await page.close();}
});

test('generated notes separate key rules from step supplements, remove exact repeats, and retain blockers',async()=>{
 const html=await renderFlowchart({title:'编辑资产',diagrams:[{title:'保存或取消修改',nodes:[{id:'start',kind:'start',label:'编辑资产',detail:'编辑资产'},{id:'check',kind:'decision',label:'保存还是取消？'},{id:'save',kind:'end',label:'保存成功',detail:'保存范围：文字与照片一并保存。'},{id:'cancel',kind:'end',label:'放弃修改',detail:'恢复本次修改前的已保存内容。'}],edges:[{from:'start',to:'check'},{from:'check',to:'save',label:'保存'},{from:'check',to:'cancel',label:'取消'}],rules:['保存失败：保留全部草稿，修正后重试。','保存范围：文字与照片一并保存。','保存失败：保留全部草稿，修正后重试。']}]});
 const page=await browser.newPage({viewport:{width:1000,height:1800}});try{
  await page.setContent(html);
  assert.equal(await page.getByRole('heading',{name:'关键规则',exact:true}).count(),1);
  assert.equal(await page.getByRole('heading',{name:'操作补充',exact:true}).count(),1);
  assert.equal(await page.locator('li').filter({hasText:'保存范围：文字与照片一并保存。'}).count(),1);
  assert.equal(await page.locator('li').filter({hasText:'保存失败：保留全部草稿，修正后重试。'}).count(),1);
  assert.equal(await page.locator('[data-flow-note-for="start"]').count(),0,'a node label alone adds no explanatory value');
  assert.equal(await page.locator('[data-flow-note-for="cancel"]').count(),1);
  assert.ok(await page.locator('li').first().evaluate(n=>parseFloat(getComputedStyle(n).fontSize))>=16);
  const clean=await sanitizeDiagram(html,'编辑资产');assert.deepEqual(clean.layoutIssues,[]);
  await mkdir(new URL('../output/diagrams/',import.meta.url),{recursive:true});await page.screenshot({path:fileURLToPath(new URL('../output/diagrams/readable-rules.png',import.meta.url)),fullPage:true});
 }finally{await page.close();}
});
