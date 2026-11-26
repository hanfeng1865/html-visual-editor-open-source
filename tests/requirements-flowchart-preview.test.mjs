import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {chromium} from 'playwright';
let browser,server,base;
const chart=(title,index)=>`<section data-flowchart-section="${index}"><h2>${title}</h2><svg viewBox="0 0 400 200"><rect width="300" height="100"/><text x="20" y="50">${title}步骤</text></svg><p>${title}规则</p></section>`;
const documentHTML=`<div data-editor-component="diagram"><h1>申请业务</h1><p>整体概览</p>${chart('提交',0)}${chart('审核',1)}<h2>业务提醒</h2><ul><li>不得跳过审核</li></ul><h2>待确认</h2><p>审批时限</p></div>`;
before(async()=>{
 server=createServer(async(req,res)=>{
  if(req.url==='/'){res.setHeader('content-type','text/html');res.end('<!doctype html><main style="height:500px;overflow:auto"></main>');return;}
  if(!['/requirements-flowchart-preview.mjs','/requirements-flowchart-document.mjs'].includes(req.url)){res.writeHead(404);res.end();return;}
  res.setHeader('content-type','text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url),'utf8').catch(error=>{if(error.code==='ENOENT')return '';throw error;}));
 });await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));base=`http://127.0.0.1:${server.address().port}`;browser=await chromium.launch();
});
after(async()=>{await browser?.close();await new Promise(resolve=>server.close(resolve));});
async function setup(){const page=await browser.newPage();await page.goto(base);const type=await page.evaluate(async()=>{window.previewModule=await import('/requirements-flowchart-preview.mjs');return typeof previewModule.createFlowchartPreview;});assert.equal(type,'function','preview helper must expose createFlowchartPreview');await page.evaluate(()=>{window.opened=[];window.preview=previewModule.createFlowchartPreview({onView:value=>opened.push(value)});document.querySelector('main').append(preview.element);});return page;}
test('shows individual safe cards, preserves overview and notes, and opens only the selected original section',async()=>{
 const page=await setup();try{
  await page.evaluate(html=>preview.show({html,title:'申请业务'}),documentHTML);
  assert.equal(await page.locator('iframe').count(),2);assert.equal(await page.locator('iframe').first().getAttribute('title'),'需求流程图');assert.equal(await page.locator('iframe').first().getAttribute('sandbox'),'allow-same-origin');
  const outside=await page.locator('main').innerText();for(const text of ['申请业务','整体概览','业务提醒','不得跳过审核','待确认','审批时限'])assert.ok(outside.includes(text),text);
  await page.getByRole('button',{name:'放大查看'}).nth(1).click();
  const opened=await page.evaluate(()=>opened[0]);assert.equal(opened.index,1);assert.equal(opened.title,'审核');assert.match(opened.html,/审核规则/);assert.doesNotMatch(opened.html,/提交步骤|整体概览|审批时限/);
  assert.equal(await page.evaluate(async html=>{const {flowchartSections}=await import('/requirements-flowchart-document.mjs');return opened[0].html===flowchartSections(new DOMParser().parseFromString(html,'text/html'))[1].html;},documentHTML),true);
 }finally{await page.close();}
});
test('incremental cards and repeated renders preserve iframe identity and reading position',async()=>{
 const page=await setup();try{
  await page.evaluate(html=>preview.show({html}),documentHTML);await page.frameLocator('iframe').first().locator('svg').waitFor();
  await page.evaluate(()=>{window.first=document.querySelector('iframe');window.firstDocument=first.contentDocument;document.querySelector('main').scrollTop=100;window.position=document.querySelector('main').scrollTop;});
  await page.evaluate(html=>preview.part({index:2,title:'完成',html}),`<div data-editor-component="diagram">${chart('完成',2)}</div>`);
  assert.equal(await page.locator('iframe').count(),3);assert.equal(await page.evaluate(()=>document.querySelector('iframe')===first&&first.contentDocument===firstDocument&&document.querySelector('main').scrollTop===position),true);
  await page.evaluate(html=>preview.show({html}),documentHTML);assert.equal(await page.locator('iframe').count(),3,'same saved snapshot does not erase newly streamed charts');
  const updated=documentHTML.replaceAll('审核','复核').replace('</div>',chart('完成',2)+'</div>');await page.evaluate(html=>preview.show({html}),updated);
  assert.equal(await page.evaluate(()=>document.querySelector('iframe')===first&&first.contentDocument===firstDocument),true);
  await page.getByRole('button',{name:'放大查看'}).nth(1).click();assert.match(await page.evaluate(()=>opened.at(-1).html),/复核规则/);
  await page.evaluate(()=>{preview.element.remove();document.querySelector('main').append(preview.element);});assert.equal(await page.locator('iframe').count(),3);
  await page.evaluate(()=>preview.reset());assert.equal(await page.locator('iframe').count(),0);assert.equal(await page.evaluate(()=>preview.count),0);
 }finally{await page.close();}
});
test('detaching and reattaching the reusable preview restores each chart reading position',async()=>{
 const page=await setup();try{
  await page.evaluate(html=>preview.show({html}),documentHTML.replaceAll('<svg viewBox=','<svg style="height:1400px" viewBox='));
  await page.frameLocator('iframe').first().locator('svg').waitFor();
  await page.locator('iframe').first().evaluate(frame=>frame.contentWindow.scrollTo(0,120));
  await page.waitForFunction(()=>document.querySelector('iframe').contentWindow.scrollY===120);
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.evaluate(()=>{preview.element.remove();document.querySelector('main').append(preview.element);});
  await page.waitForFunction(()=>document.querySelector('iframe')?.contentDocument?.readyState==='complete');
  assert.equal(await page.locator('iframe').first().evaluate(frame=>frame.contentWindow.scrollY),120);
 }finally{await page.close();}
});
test('summary content cannot inject scripts, active elements or HTML into the host',async()=>{
 const page=await setup();try{
  const html=documentHTML.replace('整体概览','&lt;img src=x onerror=alert(1)&gt;').replace('<h1>','<script>window.attacked=true</script><img src=x onerror="window.attacked=true"><h1 onclick="window.attacked=true">');
  await page.evaluate(html=>preview.show({html}),html);
  assert.equal(await page.locator('main script,main img,main [onclick],main [onerror]').count(),0);assert.ok((await page.locator('main').innerText()).includes('<img src=x onerror=alert(1)>'));assert.equal(await page.evaluate(()=>window.attacked),undefined);
  assert.equal(await page.locator('iframe').count(),2);
 }finally{await page.close();}
});
test('a text-only result replaces previous charts with readable rules and no chart action buttons',async()=>{
 const page=await setup();try{
  await page.evaluate(html=>preview.show({html}),documentHTML);
  assert.equal(await page.locator('iframe').count(),2);
  await page.evaluate(()=>preview.show({html:'<div data-editor-component="diagram"><h1>固定资产操作规则</h1><p>本轮规则用文字即可说明，无需单独绘图。</p><h2>业务规则</h2><ul><li>整表编辑期间，需先完成编辑才能新增、移动或删除。</li></ul><h2>待确认事项</h2><p>是否支持取消编辑</p></div>'}));
  const visible=await page.locator('main').innerText();
  for(const text of ['无需单独绘图','整表编辑期间','是否支持取消编辑'])assert.ok(visible.includes(text),text);
  assert.equal(await page.locator('iframe').count(),0);assert.equal(await page.locator('button').count(),0);
  assert.equal(await page.evaluate(()=>preview.count),0);
 }finally{await page.close();}
});
