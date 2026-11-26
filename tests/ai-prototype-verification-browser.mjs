import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const requests=[];
const monitor=`<script>window.__veAIErrors=[];addEventListener('error',e=>window.__veAIErrors.push({kind:'script',message:e.message,url:location.href}));</script>`;
const server=createServer(async(req,res)=>{
 requests.push(req.url);
 if(req.url.endsWith('.mjs')) {
  try {res.setHeader('Content-Type','text/javascript');res.end(await readFile(new URL('..'+req.url,import.meta.url)));}catch{res.statusCode=404;res.end();}return;
 }
 res.setHeader('Content-Type','text/html');
 const preview=req.url.startsWith('/ai-preview/');
 const name=req.url.split('/').at(-1);
 let body='<p>Ready</p>';
 if(name==='secondary.html')body+=preview?'<script>setTimeout(()=>{throw Error("secondary regression")},50)</script>':'';
 if(name==='inherited.htm')body+='<script>throw Error("existing problem")</script><b id="old"></b><i id="old"></i>';
 if(name==='duplicate.html')body+=preview?'<b id="new"></b><i id="new"></i>':'<b id="new"></b>';
 if(name==='slow.html'){setTimeout(()=>res.end(monitor+body),300);return;}
 res.end((name==='unmonitored.html'?'':monitor)+body);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`;
const browser=await chromium.launch({headless:true});
try {
 const page=await browser.newPage();await page.goto(origin);
 const result=await page.evaluate(async()=>{
  let verify;
  try {({verifyPrototypePages:verify}=await import('/ai-prototype-verification.mjs'));}catch{return {missing:true};}
  const proposal={id:'batch',previewUrl:'/ai-preview/batch/current.html',baselineUrl:'/ai-baseline/batch/current.html',changes:['current.html','secondary.html','inherited.htm','duplicate.html','unchanged.html','notes.txt'].map(path=>({path,before:'old',after:path==='unchanged.html'?'old':'new'}))};
  const failures=await verify(proposal,{currentEntry:'current.html',width:900,height:700});
  const unmonitored=await verify({...proposal,changes:[{path:'unmonitored.html',before:'old',after:'new'}]},{});
  const remaining=document.querySelectorAll('iframe').length;
  const controller=new AbortController();
  const pending=verify(proposal,{currentEntry:'current.html',signal:controller.signal});
  setTimeout(()=>controller.abort(),60);
  let aborted=false;try{await pending;}catch(error){aborted=error.name==='AbortError';}
  const loadingController=new AbortController();
  const loading=verify({...proposal,changes:[{path:'slow.html',before:'old',after:'new'}]},{signal:loadingController.signal});
  setTimeout(()=>loadingController.abort(),10);
  let loadingAbort=false;try{await loading;}catch(error){loadingAbort=error.name==='AbortError';}
  const preAborted=new AbortController();preAborted.abort();
  let earlyAbort=false;try{await verify(proposal,{signal:preAborted.signal});}catch(error){earlyAbort=error.name==='AbortError';}
  return {failures,unmonitored,remaining,aborted,loadingAbort,earlyAbort,afterAbort:document.querySelectorAll('iframe').length};
 });
 assert.equal(result.missing,undefined,'additional changed-page verifier must exist');
 assert.equal(result.unmonitored.length,1,'missing runtime monitoring must block saving');
 assert.ok(result.unmonitored[0].includes('unmonitored.html'));
 assert.equal(result.failures.length,2,JSON.stringify(result.failures));
 assert.ok(result.failures.some(value=>value.includes('secondary.html')&&value.includes('secondary regression')));
 assert.ok(result.failures.some(value=>value.includes('duplicate.html')&&value.includes('new')));
 assert.equal(result.remaining,0);assert.equal(result.aborted,true);assert.equal(result.earlyAbort,true);assert.equal(result.loadingAbort,true);assert.equal(result.afterAbort,0);
 assert.ok(!requests.some(url=>/\/(current\.html|unchanged\.html|notes\.txt)$/.test(url)),'only changed additional HTML pages should load');
 console.log('PASS: secondary-page errors, inherited baseline, duplicate IDs, changed-page selection and abort cleanup');
} finally {await browser.close();await new Promise(resolve=>server.close(resolve));}
