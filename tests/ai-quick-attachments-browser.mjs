import {chromium} from 'playwright';
import {createDevServer} from '../dev-server.mjs';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
const root=await mkdtemp(join(tmpdir(),'ai-quick-attachments-'));
await writeFile(join(root,'index.html'),'<!doctype html><html><head><style>body{margin:0;height:1800px}#target{display:block;margin:30px;width:260px;height:120px;background:rgb(30,120,210);color:white}#lower{margin-top:500px;width:260px;height:120px;background:rgb(210,90,30)}</style></head><body><button id="target" onclick="this.textContent=\'clicked\'">待引用按钮</button><div id="lower">下方区域</div><div id="scroller" style="height:150px;width:250px;overflow:auto"><div style="height:350px"></div><div id="nested" style="height:180px;background:rgb(60,180,80)">滚动区域</div></div></body></html>');
const server=createDevServer({rootDir:root,stateDir:root,editorDir:fileURLToPath(new URL('../',import.meta.url))});await new Promise(r=>server.listen(0,'127.0.0.1',r));
const base=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch();
try{
 const project=await fetch(base+'/api/projects/open',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:root})}).then(r=>r.json());
 const page=await browser.newPage({viewport:{width:1500,height:1000}}),f=page.frameLocator('#prototype-frame'),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(5000);
 await page.goto(`${base}/editor/editor.html?project=${project.id}&entry=index.html`);await f.locator('body[data-ve-editor-ready=true]').waitFor();await page.locator('#ai-chat-button').click();
 assert.equal(await page.locator('[data-mode=preview]').getAttribute('class'),'active');
 await page.locator('#ai-attach-selection').click();
 await f.locator('#target').click();
 await page.waitForFunction(()=>!document.getElementById('ai-selection-context').hidden,{},{timeout:1200});
 assert.match(await page.locator('#ai-selection-summary').textContent(),/待引用按钮/);assert.equal(await f.locator('#target').textContent(),'待引用按钮','picking never activates the original button');
 await page.locator('#ai-selection-clear').click();await page.locator('#ai-attach-selection').click();await page.keyboard.press('Escape');assert.equal(await page.locator('#ai-attach-selection').getAttribute('aria-pressed'),'false');
 await page.locator('#ai-screenshot').click();await page.keyboard.press('Escape');assert.equal(await page.locator('#ai-images img').count(),0,'cancel does not add an image');
 async function capture(selector){await page.locator('#ai-screenshot').click();const r=await f.locator(selector).boundingBox();await page.mouse.move(r.x+10,r.y+10);await page.mouse.down();await page.mouse.move(r.x+110,r.y+70,{steps:5});await page.mouse.up();}
 await capture('#target');await page.waitForFunction(()=>document.querySelectorAll('#ai-images img').length===1,{},{timeout:15000});
 const image=page.locator('#ai-images img').first();assert.match(await image.getAttribute('src'),/^data:image\/(png|jpeg)/);
 assert.ok(await image.evaluate(async img=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const p=ctx.getImageData(5,5,1,1).data;return img.naturalWidth>40&&img.naturalWidth<250&&p[2]>150&&p[0]<70;}),'cropped screenshot contains the visible button');
 await f.locator('#lower').evaluate(el=>el.scrollIntoView({block:'center'}));await capture('#lower');await page.waitForFunction(()=>document.querySelectorAll('#ai-images img').length===2,{},{timeout:15000});
 assert.ok(await page.locator('#ai-images img').last().evaluate(async img=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const p=ctx.getImageData(5,5,1,1).data;return p[0]>150&&p[2]<80;}),'scrolled screenshot captures the current viewport');
 await f.locator('#nested').evaluate(el=>el.scrollIntoView({block:'center'}));await capture('#nested');await page.waitForFunction(()=>document.querySelectorAll('#ai-images img').length===3,{},{timeout:15000});assert.ok(await page.locator('#ai-images img').last().evaluate(async img=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const ctx=c.getContext('2d');ctx.drawImage(img,0,0);const p=ctx.getImageData(5,40,1,1).data;return p[1]>130&&p[0]<100;}),'nested scrolling is preserved');await page.locator('#ai-screenshot').click();assert.match(await page.locator('#ai-status').textContent(),/最多.*3/);assert.equal(await f.locator('#editor-box-selection').count(),0);
 await page.locator('#ai-images button').first().click();assert.equal(await page.locator('#ai-images img').count(),2);
 assert.deepEqual(errors,[]);console.log('PASS: direct element reference in preview, no accidental action, cancellation, cropped screenshot, scrolled viewport, attachment limit and removal');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
