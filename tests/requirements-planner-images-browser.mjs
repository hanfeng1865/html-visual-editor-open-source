import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createRequirementsPlanner} from '../requirements-planner-service.mjs';
const root=await mkdtemp(join(tmpdir(),'planner-images-')),project={root};
const service=createRequirementsPlanner(root,{});
const server=createServer(async(req,res)=>{try{
 if(req.url.split('?')[0]==='/api/requirements-planner'){let value;if(req.method==='POST'){let body='';for await(const c of req)body+=c;value=await service.change(project,JSON.parse(body));}else value=await service.read(project);res.setHeader('content-type','application/json');res.end(JSON.stringify({...value,iterationId:'test'}));return;}
 if(['/requirements-planner-ui.mjs','/requirements-planner-policy.mjs','/requirements.css'].includes(req.url)){res.setHeader('content-type',req.url.endsWith('.css')?'text/css':'text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));return;}
 res.setHeader('content-type','text/html; charset=utf-8');res.end(`<link rel="stylesheet" href="/requirements.css"><script type="module">import {createRequirementsPlannerUI} from '/requirements-planner-ui.mjs';window.ui=createRequirementsPlannerUI({endpoint:p=>p});await ui.open();</script>`);
}catch(e){res.writeHead(500,{'content-type':'application/json'});res.end(JSON.stringify({error:e.message}));}});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const browser=await chromium.launch();
try{
 const page=await browser.newPage();page.setDefaultTimeout(3000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(`http://127.0.0.1:${server.address().port}`);await page.locator('#rp-description').waitFor();
 async function transfer(kind,{name='截图.png',type='image/png',size=1}={}){return page.evaluate(({kind,name,type,size})=>{const data=new DataTransfer();data.items.add(new File([size===1?Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XkAAAAASUVORK5CYII='),c=>c.charCodeAt(0)):new Uint8Array(size)],name,{type}));const event=kind==='paste'?new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true}):new DragEvent(kind,{dataTransfer:data,bubbles:true,cancelable:true});document.querySelector('#rp-description').dispatchEvent(event);return event.defaultPrevented;},{kind,name,type,size});}
 assert.equal(await transfer('paste'),true,'pasted image is consumed');
 await page.waitForFunction(()=>document.querySelectorAll('.rp-images img').length===1);
 assert.equal(await page.locator('[data-rp=analyze]').isEnabled(),true,'image-only requirement can be analyzed');
 await page.locator('#rp-description').fill('保留文字');
 assert.equal(await page.evaluate(()=>{const data=new DataTransfer();data.setData('text/plain','补充文字');const event=new ClipboardEvent('paste',{clipboardData:data,bubbles:true,cancelable:true});document.querySelector('#rp-description').dispatchEvent(event);return event.defaultPrevented;}),false,'text paste keeps native behavior');
 assert.equal(await transfer('dragover'),true);
 assert.equal(await page.locator('#rp-description').evaluate(el=>el.classList.contains('rp-image-dragover')),true);
 await transfer('drop',{name:'拖入.png'});await page.waitForFunction(()=>document.querySelectorAll('.rp-images img').length===2);
 assert.equal(await page.locator('#rp-description').inputValue(),'保留文字');
 await transfer('paste',{size:25*1024*1024+1});await page.getByRole('status').filter({hasText:'每张不超过 25MB'}).first().waitFor();
 assert.equal(await page.locator('.rp-images img').count(),2);
 await transfer('drop',{name:'不支持.gif',type:'image/gif'});await page.getByRole('status').filter({hasText:'截图需为'}).first().waitFor();assert.equal(await page.locator('.rp-images img').count(),2);
 await page.locator('[data-rp-images]').setInputFiles({name:'选择.png',mimeType:'image/png',buffer:Buffer.concat([Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9XkAAAAASUVORK5CYII=','base64'),Buffer.alloc(21*1024*1024)])});await page.waitForFunction(()=>document.querySelectorAll('.rp-images img').length===3);
 for(let count=4;count<=10;count++){await transfer('paste');await page.waitForFunction(n=>document.querySelectorAll('.rp-images img').length===n,count);}
 await transfer('paste');await page.getByRole('status').filter({hasText:'最多添加 10 张截图'}).first().waitFor();assert.equal(await page.locator('.rp-images img').count(),10);
 await page.locator('[data-remove-image="0"]').click();await transfer('drop',{name:'补入.png'});await page.waitForFunction(()=>document.querySelectorAll('.rp-images img').length===10);
 await page.locator('[data-rp=save]').click();await page.waitForFunction(()=>document.querySelector('[data-rp=save]')?.disabled===false);
 const saved=await service.read(project);assert.equal(saved.images.length,10);assert.equal(saved.description,'保留文字');
 await page.locator('[data-rp-images]').setInputFiles({name:'课程需求.txt',mimeType:'text/plain',buffer:Buffer.from('老师维护课程，学生浏览课程')});
 await page.locator('.rp-file').waitFor();assert.match(await page.locator('.rp-file').innerText(),/课程需求.txt/);
 await page.locator('[data-rp=save]').click();await page.waitForFunction(()=>document.querySelector('[data-rp=save]')?.disabled===false);
 assert.match((await service.read(project)).files[0].text,/老师维护课程/);
 await page.evaluate(()=>ui.open());await page.locator('.rp-file').waitFor();
 await page.locator('[data-remove-file="0"]').click();assert.equal(await page.locator('.rp-file').count(),0);
 await page.locator('#rp-description').fill('');
 while(await page.locator('[data-remove-image]').count())await page.locator('[data-remove-image]').first().click();
 assert.equal(await page.locator('[data-rp=analyze]').isDisabled(),true);
 await page.locator('[data-rp-images]').setInputFiles({name:'业务.md',mimeType:'text/markdown',buffer:Buffer.from('# 业务规则\n学生选择课程')});await page.locator('.rp-file').waitFor();assert.equal(await page.locator('[data-rp=analyze]').isEnabled(),true);
 await page.locator('[data-rp=save]').click();await page.waitForFunction(()=>document.querySelector('[data-rp=save]')?.disabled===false);
 await page.evaluate(()=>ui.open({readOnly:true}));await page.locator('#rp-description:disabled').waitFor();await transfer('paste');assert.equal(await page.locator('.rp-images img').count(),0);assert.equal(await page.locator('.rp-file').count(),1);assert.deepEqual(errors,[]);
 await page.setViewportSize({width:1800,height:1000});
 await page.evaluate(async()=>{document.querySelector('dialog').close();document.querySelector('dialog').remove();const {createRequirementsPlannerUI}=await import('/requirements-planner-ui.mjs');const host=document.createElement('div');host.className='req-workspace';host.style.cssText='width:1500px;max-width:none;margin:0;padding:0;';document.body.append(host);const embeddedUI=createRequirementsPlannerUI({endpoint:p=>p+'?iteration=test',embedded:true});host.append(embeddedUI.element);await embeddedUI.open();});
 const box=await page.locator('.rp-layout').boundingBox(),inputBox=await page.locator('#rp-description').boundingBox();assert.ok(box.width>1450,'card uses the available workspace width');assert.ok(inputBox.height>400,'input grows with desktop viewport');
 await page.setViewportSize({width:390,height:844});await page.evaluate(()=>document.querySelector('.req-workspace').style.width='100%');assert.ok((await page.locator('#rp-description').boundingBox()).width<390,'input fits mobile width');
 console.log('PASS: paste, drop, documents, text preservation, limits, removal, persistence, read-only protection and responsive layout.');
}finally{await browser.close();server.closeAllConnections();await new Promise(r=>server.close(r));await rm(root,{recursive:true,force:true});}
