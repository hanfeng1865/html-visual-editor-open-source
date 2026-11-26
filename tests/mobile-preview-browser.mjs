import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {mkdtemp,cp,mkdir,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDevServer} from '../dev-server.mjs';

const temp=await mkdtemp(join(tmpdir(),'mobile-preview-')),editorDir=join(temp,'editor'),project=join(temp,'project');
await cp(new URL('../',import.meta.url),editorDir,{recursive:true,filter:path=>!['.git','node_modules','.editor-workspaces','editor-config.json','output','dist','release'].includes(path.split(/[\\/]/).pop())});
await mkdir(project);
await writeFile(join(project,'index.html'),'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}main{height:1800px}button{position:fixed;bottom:0;height:48px}</style><main>手机内容</main><button id="bottom-action">底部操作</button>');
const server=createDevServer({rootDir:temp,editorDir});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const base=`http://127.0.0.1:${server.address().port}`;
const opened=await (await fetch(base+'/api/projects/open',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({path:project})})).json();
const browser=await chromium.launch();
try{
 const page=await browser.newPage({viewport:{width:1800,height:1000}});
 await page.goto(`${base}/editor/editor.html?project=${opened.id}&entry=index.html`);
 await page.frameLocator('#prototype-frame').locator('#bottom-action').waitFor();
 await page.locator('#canvas-zoom').selectOption('0.75');
 await page.locator('[data-viewport="mobile"]').click();
 assert.equal(await page.locator('#canvas-zoom').inputValue(),'fit','phone mode starts with a complete phone screen instead of filling desktop width');
 const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
 for(const viewport of [{width:1800,height:1000},{width:1280,height:800}]){
  await page.setViewportSize(viewport);await settle();
  const result=await page.locator('#prototype-frame').evaluate(frame=>{
   const phone=frame.getBoundingClientRect(),stage=document.querySelector('#canvas-scroll').getBoundingClientRect();
   return {width:frame.clientWidth,height:frame.clientHeight,scale:phone.width/frame.clientWidth,fits:phone.left>=stage.left&&phone.right<=stage.right&&phone.top>=stage.top&&phone.bottom<=stage.bottom,
    scrollable:frame.contentDocument.scrollingElement.scrollHeight>frame.contentWindow.innerHeight};
  });
  assert.equal(result.width,430);assert.equal(result.height,900);assert.ok(result.scale<=1);assert.ok(result.fits);assert.ok(result.scrollable,'long content scrolls within the complete phone screen');
 }
 await page.locator('[data-viewport="desktop"]').click();assert.equal(await page.locator('#canvas-zoom').inputValue(),'0.75','desktop zoom is preserved independently');
 await page.locator('[data-viewport="mobile"]').click();assert.equal(await page.locator('#canvas-zoom').inputValue(),'fit');
 await page.locator('#canvas-zoom').selectOption('1');
 await page.locator('[data-viewport="desktop"]').click();await page.locator('[data-viewport="mobile"]').click();
 assert.equal(await page.locator('#canvas-zoom').inputValue(),'1','explicit phone zoom remains available and is remembered');
 console.log('PASS mobile preview: complete phone screen, responsive workspace, inner scrolling and independent zoom preferences');
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true});}
