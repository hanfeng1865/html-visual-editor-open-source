import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {createAIService} from '../ai-service.mjs';
async function setup(t){const root=await mkdtemp(join(tmpdir(),'requirements-image-input-'));t.after(()=>rm(root,{recursive:true,force:true}));const service=createAIService(root);await service.settings({endpoint:'http://127.0.0.1:8317/v1',model:'test',apiKey:'test-private-key'});return service;}
test('long requirement screenshots are fitted for the model without changing originals or dropping content',async t=>{
 const service=await setup(t),browser=await chromium.launch({headless:true});t.after(()=>browser.close());const page=await browser.newPage();
 const images=await page.evaluate(()=>[[3816,8910],[700,300]].map(([width,height],index)=>{const c=document.createElement('canvas');c.width=width;c.height=height;const x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,width,height);x.fillStyle='red';x.fillRect(0,0,width,80);x.fillStyle='blue';x.fillRect(0,height-80,width,80);return {name:index+'.png',url:c.toDataURL('image/png')};}));
 const originals=structuredClone(images);let sent;
 t.mock.method(globalThis,'fetch',async(_url,options)=>{sent=JSON.parse(options.body);return Response.json({choices:[{message:{content:'{"ok":true}'}}]});});
 assert.deepEqual(await service.discussRequirements({instruction:'看图',task:{},images}),{ok:true});
 const outgoing=sent.messages[1].content.filter(part=>part.type==='image_url');assert.equal(outgoing.length,2);
 const dimensions=await page.evaluate(async url=>{const img=new Image();img.src=url;await img.decode();const c=document.createElement('canvas');c.width=img.width;c.height=img.height;const x=c.getContext('2d');x.drawImage(img,0,0);return {width:img.width,height:img.height,top:[...x.getImageData(10,10,1,1).data],bottom:[...x.getImageData(10,img.height-10,1,1).data]};},outgoing[0].image_url.url);
 assert.ok(dimensions.width*dimensions.height<=24_000_000,'model receives a safe pixel count');assert.ok(Math.max(dimensions.width,dimensions.height)<=8192);
 assert.ok(Math.abs(dimensions.width/dimensions.height-3816/8910)<.001,'aspect ratio is preserved');assert.deepEqual(dimensions.top,[255,0,0,255]);assert.deepEqual(dimensions.bottom,[0,0,255,255],'bottom of long screenshot is not cropped');
 assert.equal(outgoing[1].image_url.url,images[1].url,'ordinary screenshots stay unchanged');assert.deepEqual(images,originals);
});
test('requirement errors show the actual provider reason and never guess image incompatibility from HTTP status',async t=>{
 const service=await setup(t);
 const cases=[
  ['The image you provided requires 33480 patches after processing, exceeding the limit of 30000. Please resize the image and try again.',/像素|尺寸/],
  ['Invalid parameter stream_options test-private-key',/stream_options/],
  ['context length exceeded',/上下文/],
 ];
 for(const [message,expected] of cases){t.mock.method(globalThis,'fetch',async()=>Response.json({error:{message}},{status:400}));await assert.rejects(service.discussRequirements({instruction:'测试',task:{}}),error=>{assert.match(error.message,expected);assert.doesNotMatch(error.message,/test-private-key|请确认接口支持图片输入/);assert.match(error.message,/未被覆盖/);return true;});t.mock.restoreAll();}
});
