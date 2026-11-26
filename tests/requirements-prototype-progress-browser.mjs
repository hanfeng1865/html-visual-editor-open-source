import {chromium} from 'playwright';
import {createServer} from 'node:http';
import {mkdtemp,mkdir,cp,writeFile,readFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import assert from 'node:assert/strict';
import {createDevServer} from '../dev-server.mjs';
const temp=await mkdtemp(join(tmpdir(),'prototype-progress-')),editor=join(temp,'editor'),root=join(temp,'project');
await mkdir(root);await cp(new URL('../',import.meta.url),editor,{recursive:true,filter:path=>!['.git','node_modules','.editor-workspaces','editor-config.json','output','.visual-editor','dist','.superpowers'].includes(path.split(/[\\/]/).pop())});
await writeFile(join(root,'index.html'),'<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>邀约</title></head><body><h1>邀约报备</h1><section id="form">表单待生成</section><section id="progress">进度待生成</section><section id="detail">明细待生成</section><section id="profile">资料待生成</section></body></html>');
const features=['填写线索','提交与反馈','进度查询','进度明细','个人资料'];
const generated=[],planRequests=[];
const replacements=[['表单待生成','线索表单与提交反馈已完成'],['资料待生成','个人资料已完成'],['进度待生成','进度查询已完成'],['明细待生成','进度明细已完成']];
let releaseSecond,secondRequested;
const secondStarted=new Promise(resolve=>{secondRequested=resolve;});
const secondGate=new Promise(resolve=>{releaseSecond=resolve;});
const model=createServer(async(req,res)=>{
 if(req.method==='GET'){res.setHeader('content-type','application/json');res.end(JSON.stringify({data:[{id:'test'}]}));return;}
 let body='';for await(const c of req)body+=c;const parsed=JSON.parse(body),content=parsed.messages[1].content,task=JSON.parse(typeof content==='string'?content:content[0].text);
 let output;
 if(task.type==='prototype-batches'){
  planRequests.push(task);const rows=task.features;
  output={batches:[{id:'form',label:'线索填写与提交反馈',featureIds:rows.slice(0,2).map(r=>r.id),dependsOn:[],entry:'index.html'},{id:'progress',label:'进度查询',featureIds:[rows[2].id],dependsOn:['form'],entry:'index.html'},{id:'detail',label:'进度明细',featureIds:[rows[3].id],dependsOn:['progress'],entry:'index.html'},{id:'profile',label:'个人资料',featureIds:[rows[4].id],dependsOn:[],entry:'index.html'}]};
 }else if(task.request){const [before,after]=replacements[generated.length]||['个人资料已完成','个人资料恢复后已完成'];generated.push(task);output={summary:'生成本批并保留已有结果',edits:[{path:'index.html',before,after}],explanation:after};}
 else output={summary:'邀约管理',risks:[],questions:[],ends:[{name:'客服端',rows:features.map(feature=>({module:'邀约管理',feature,description:'实现'+feature+'操作',supplement:false}))}]};
 res.setHeader('content-type','application/json');res.end(JSON.stringify({choices:[{finish_reason:'stop',message:{content:JSON.stringify(output)}}]}));
});
await new Promise(r=>model.listen(0,'127.0.0.1',r));
const server=createDevServer({rootDir:root,editorDir:editor});await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
const api=async(path,body)=>{const response=await fetch(base+path,body?{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)}:{});const value=await response.json();assert.ok(response.ok,JSON.stringify(value));return value;};
const browser=await chromium.launch({headless:true});
try{
 const project=await api('/api/projects/open',{path:root});await api('/api/ai/settings',{endpoint:`http://127.0.0.1:${model.address().port}/v1`,model:'test',apiKey:'test-key'});
 const reqURL='/api/requirements?project='+project.id;
 let state=await api(reqURL,{action:'create',version:0,name:'逐批原型',scene:'new',scope:'all'});const iteration=state.iterations[0].id;await api(reqURL,{action:'start',version:state.version,id:iteration});
 const url='/api/requirements-planner?project='+project.id+'&iteration='+iteration;
 state=await api(url,{action:'save',version:0,description:'邀约原型',images:[]});state=await api(url,{action:'analyze',version:state.version});await api(url,{action:'confirm',version:state.version});
 const page=await browser.newPage({viewport:{width:1440,height:960}}),errors=[];page.on('pageerror',e=>errors.push(e.message));page.setDefaultTimeout(12000);
 let calls=0;await page.route('**/api/ai/generate?*',async route=>{calls++;if(calls===2){secondRequested();await secondGate;await route.fulfill({status:503,json:{error:'进度查询连接中断'}});}else await route.continue();});
 await page.goto(base+'/editor/editor.html?project='+project.id+'&entry=index.html');await page.frameLocator('#prototype-frame').locator('body[data-ve-editor-ready=true]').waitFor();
 const openPlanner=async()=>{await page.click('#requirements-button');await page.locator('[data-workflow="planner"]').click();await page.locator('[data-rp="select-end"]').waitFor();};
 await openPlanner();await page.click('[data-rp="select-end"]');await page.click('[data-rp="prototype"]');
 await Promise.race([secondStarted,new Promise((_,reject)=>setTimeout(()=>reject(new Error('second batch did not start')),12000))]);
 state=await api(url);const [runId,run]=Object.entries(state.generationRuns).at(-1);
 assert.equal(planRequests.length,1);assert.equal(run.batches.length,4);assert.equal(run.batches[0].status,'done');assert.equal(run.batches[1].status,'running');assert.equal(run.batches[2].status,'queued');
 assert.equal(generated.length,1);assert.match(await readFile(join(root,'index.html'),'utf8'),/线索表单与提交反馈已完成/);
 await page.locator('#ai-prototype-progress').click();const progress=page.locator('[data-prototype-progress]');assert.match(await progress.innerText(),/已完成 1\/4 批/);
 if(process.env.PROTOTYPE_VISUAL_ONLY){console.log(JSON.stringify({url:base+'/editor/editor.html?project='+project.id+'&entry=index.html',pid:process.pid}));await new Promise(resolve=>process.once('SIGUSR2',resolve));}
 await page.locator('[data-prototype-view]').first().click();await page.locator('.rp-prototype-preview[open]').waitFor();
 assert.match(await page.frameLocator('.rp-prototype-preview iframe').locator('body').innerText(),/线索表单与提交反馈已完成/);
 assert.equal(calls,2,'viewing a completed batch leaves the active generation intact');
 await page.locator('[data-close-prototype-preview]').click();
 // A focused manual checklist edit must survive live progress updates.
 const description=page.locator('[data-row="4"][data-field="description"]');await description.fill('保留本地说明草稿');
 releaseSecond();await page.waitForFunction(()=>document.querySelector('[data-prototype-progress]')?.textContent.includes('已完成 2/4 批'));
 assert.equal(await description.inputValue(),'保留本地说明草稿');
 state=await api(url);const statuses=state.generationRuns[runId].batches.map(b=>b.status);assert.deepEqual(statuses,['done','failed','blocked','done']);
 assert.match(generated[1].files['index.html'],/线索表单与提交反馈已完成/,'independent batch consumes latest saved source');
 // Discard only the deliberate test draft before retrying the failed/dependent batches.
 await page.click('[data-rp="undo-table"]');const retryStarted=page.waitForRequest(request=>request.url().includes('/api/ai/generate'));await page.locator('[data-prototype-retry]').click();await retryStarted;
 await page.waitForFunction(()=>document.querySelector('#ai-run-state').dataset.state==='success' && document.querySelectorAll('#ai-task-list li').length===0);
 state=await api(url);assert.deepEqual(state.generationRuns[runId].batches.map(b=>b.status),['done','done','done','done']);assert.equal(generated.length,4,'completed form and profile are not generated again');
 await page.locator('#ai-run-state').waitFor({state:'hidden',timeout:5000});
 assert.equal(await page.locator('#ai-prototype-progress').isVisible(),false,'completed batch feedback automatically disappears from the AI sidebar');
 assert.match(generated[2].files['index.html'],/个人资料已完成/);assert.match(generated[3].files['index.html'],/进度查询已完成/);
 await openPlanner();assert.equal(await progress.count(),0,'completed batches no longer occupy checklist space');assert.equal(await page.locator('.rp-status-done').count(),5);
 await page.setViewportSize({width:760,height:900});
 const nextRun=await api(url,{action:'start-generation',version:state.version,ids:[state.ends[0].rows.at(-1).id]});
 await page.click('[data-action="dismiss"]');await openPlanner();assert.equal(await progress.count(),1,'only unfinished generation needs a progress card');
 assert.equal(await page.locator('[data-prototype-run-card="'+runId+'"]').count(),0,'completed history stays out of the checklist');
 assert.equal(await progress.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true,'batch progress fits narrow workspace');
 const recoveryStarted=page.waitForRequest(request=>request.url().includes('/api/ai/generate'));await page.locator('[data-prototype-recover="'+nextRun.runId+'"]').click();await recoveryStarted;
 await page.waitForFunction(()=>document.querySelector('#ai-run-state').dataset.state==='success'&&document.querySelectorAll('#ai-task-list li').length===0);
 state=await api(url);assert.equal(state.generationRuns[nextRun.runId].status,'done','reopened editor can recover interrupted work');assert.match(await readFile(join(root,'index.html'),'utf8'),/个人资料恢复后已完成/);
 assert.deepEqual(errors,[]);console.log('PASS: semantic grouping, progressive saved preview, latest source, independent continuation, blocked dependencies, draft preservation and targeted retry.');
}finally{releaseSecond();await browser.close();server.closeAllConnections();model.closeAllConnections();await Promise.all([new Promise(r=>server.close(r)),new Promise(r=>model.close(r))]);await rm(temp,{recursive:true,force:true});}
