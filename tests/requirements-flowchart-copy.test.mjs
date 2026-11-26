import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createDevServer} from '../dev-server.mjs';

test('each chart copies a complete PNG, including below the preview, and clipboard failure can be retried',async()=>{
 const root=await mkdtemp(join(tmpdir(),'flowchart-copy-')),server=createDevServer({rootDir:root,stateDir:root,editorDir:process.cwd()});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch();
 try{
  const context=await browser.newContext({permissions:['clipboard-read','clipboard-write']}),page=await context.newPage();
  await page.route('**/copy-test',route=>route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'}));
  await page.goto(base+'/copy-test');
  await page.evaluate(async()=>{
   const {createFlowchartPreview}=await import('/editor/requirements-flowchart-preview.mjs');
   window.preview=createFlowchartPreview();document.querySelector('main').append(preview.element);
   preview.show({html:'<div data-editor-component="diagram" style="font-family:sans-serif"><section data-flowchart-section="0"><h2>第一张图</h2><svg viewBox="0 0 1000 1200" style="width:100%"><rect width="1000" height="1100" fill="#ff0000"/><rect y="1100" width="1000" height="100" fill="#0000ff"/></svg><p>完整保留底部说明</p></section><section data-flowchart-section="1"><h2>第二张图</h2><svg viewBox="0 0 1000 200"><rect width="1000" height="200" fill="#00ff00"/></svg></section></div>'});
  });
  assert.equal(await page.getByRole('button',{name:'复制为图片',exact:true}).count(),2);
  const copy=page.getByRole('button',{name:'复制为图片',exact:true}).first();await copy.click();
  await page.getByText('已复制图片，可在微信中粘贴发送。',{exact:true}).waitFor();
  const inspect=()=>page.evaluate(async()=>{
   const items=await navigator.clipboard.read(),blob=await items[0].getType('image/png'),bitmap=await createImageBitmap(blob),canvas=document.createElement('canvas');canvas.width=bitmap.width;canvas.height=bitmap.height;const ctx=canvas.getContext('2d');ctx.drawImage(bitmap,0,0);
   const pixels=ctx.getImageData(0,0,canvas.width,canvas.height).data;let red=0,blue=0,green=0;
   for(let i=0;i<pixels.length;i+=4){if(pixels[i]>250&&pixels[i+1]<5&&pixels[i+2]<5)red++;if(pixels[i]<5&&pixels[i+1]<5&&pixels[i+2]>250)blue++;if(pixels[i]<5&&pixels[i+1]>250&&pixels[i+2]<5)green++;}
   return {types:items[0].types,width:bitmap.width,height:bitmap.height,red,blue,green};
  });
  const first=await inspect();assert.deepEqual(first.types,['image/png']);assert.ok(first.height>1200);assert.ok(first.red>10000&&first.blue>10000,JSON.stringify(first));assert.equal(first.green,0,'copy includes only the selected chart');
  await page.getByRole('button',{name:'复制为图片',exact:true}).nth(1).click();
  await page.waitForFunction(()=>document.querySelectorAll('[role="status"]').length&&[...document.querySelectorAll('[role="status"]')].filter(el=>el.textContent.includes('已复制图片')).length===2);
  const second=await inspect();assert.ok(second.green>10000);assert.equal(second.red,0);
  await page.evaluate(()=>preview.part({index:1,title:'修改后的图',html:'<div data-editor-component="diagram"><section data-flowchart-section="1"><h2>修改后的图</h2><svg viewBox="0 0 1000 200"><rect width="1000" height="200" fill="#0000ff"/></svg></section></div>'}));
  await page.getByRole('button',{name:'复制为图片',exact:true}).nth(1).click();
  await page.waitForFunction(()=>[...document.querySelectorAll('[role="status"]')].filter(el=>el.textContent.includes('已复制图片')).length===2);
  const edited=await inspect();assert.ok(edited.blue>10000);assert.equal(edited.green,0,'copy uses the latest edited chart');
  await page.evaluate(()=>{window.originalWrite=navigator.clipboard.write.bind(navigator.clipboard);navigator.clipboard.write=()=>Promise.reject(new DOMException('Denied','NotAllowedError'));});
  await copy.click();await page.getByText(/未能复制图片/).waitFor();assert.equal(await copy.isEnabled(),true);
  await page.evaluate(()=>navigator.clipboard.write=window.originalWrite);await copy.click();await page.getByText('已复制图片，可在微信中粘贴发送。',{exact:true}).first().waitFor();
  const response=await fetch(base+'/api/requirements-planner/flowchart-image',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({html:'<p>invalid</p>'})});assert.equal(response.status,400);
 }finally{await browser.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await rm(root,{recursive:true,force:true});}
});
