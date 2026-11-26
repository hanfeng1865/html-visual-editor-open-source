import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,mkdir,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';
import {createDiagramService} from '../diagram-service.mjs';
const html='<div data-editor-component="diagram"><h2>业务全流程</h2><p>查询后维护账单。</p><svg viewBox="0 0 400 120"><rect x="20" y="20" width="160" height="60"/><text x="30" y="50">查询账单</text></svg></div>';
async function fixture(run){
 const root=await mkdtemp(join(tmpdir(),'business-library-'));
 try{
  for(const [name,body] of Object.entries({'index.html':'<h1>账单查询</h1>','detail.html':'<h1>维护账单</h1>','other.html':'<h1>无关业务</h1>'}))await writeFile(join(root,name),body);
  const dir=join(root,'.visual-editor',createHash('sha256').update('detail.html').digest('hex').slice(0,20));await mkdir(dir,{recursive:true});
  await writeFile(join(dir,'change-annotations.json'),JSON.stringify({version:1,hidden:[],boxes:[],notes:{detail:'整月账单统一修改'},colors:{}}));
  const project={id:'one',root,entry:'index.html',pages:['index.html','detail.html','other.html'],annotationsFile:join(root,'.visual-editor','index','change-annotations.json')},calls=[];
  const options={requirements:{read:async()=>({iterations:[{name:'明细维护',pages:['detail.html'],document:'跨页面需求'}]})},ai:{discussRequirements:async call=>{calls.push(call);return {title:'模型标题',html};}}};
  await run({project,calls,options,service:createDiagramService(options)});
 }finally{await rm(root,{recursive:true,force:true});}
}
test('business diagrams collect only selected pages and their notes and persist across entry changes',()=>fixture(async({project,calls,options,service})=>{
 assert.deepEqual(await service.library(project),[]);
 const scope={kind:'multiple',entries:['index.html','detail.html'],name:'租赁管理全流程'};
 const candidate=await service.generate(project,{mode:'document',type:'flowchart',request:'梳理整个业务',businessScope:scope});
 assert.deepEqual(Object.keys(calls[0].task.files).sort(),['detail.html','index.html']);
 assert.deepEqual(calls[0].task.pages,['index.html','detail.html']);
 assert.equal(calls[0].task.pageAnnotations['detail.html'].notes.detail,'整月账单统一修改');
 assert.equal(calls[0].task.confirmedRequirements[0].name,'明细维护');
 const [a,b]=await Promise.all([service.save(project,{id:candidate.id}),service.save(project,{id:candidate.id})]);assert.deepEqual(a,b);
 const otherEntry={...project,entry:'detail.html'},reopened=createDiagramService(options),list=await reopened.library(otherEntry);
 assert.equal(list.length,1);assert.equal(list[0].title,'租赁管理全流程');assert.deepEqual(list[0].entries,scope.entries);assert.equal(list[0].html,undefined);
 const saved=await reopened.library(otherEntry,a.diagram.id);assert.equal(saved.html,candidate.html);
 assert.equal(await readFile(join(project.root,'index.html'),'utf8'),'<h1>账单查询</h1>');
 assert.deepEqual(await service.library({...project,root:join(project.root,'unopened-project')}),[]);
}));
test('scope validation happens before the model and stale edits cannot replace saved records',()=>fixture(async({project,calls,service})=>{
 for(const scope of [{kind:'multiple',entries:[],name:'总流程'},{kind:'multiple',entries:['../outside.html'],name:'总流程'},{kind:'current',entries:['detail.html'],name:'总流程'},{kind:'all',entries:['index.html'],name:'总流程'}])await assert.rejects(service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:scope}));
 assert.equal(calls.length,0);
 const businessScope={kind:'current',entries:['index.html'],name:'租赁全流程'};
 const first=await service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope});const saved=(await service.save(project,{id:first.id})).diagram;
 const editScope={...businessScope,diagramId:saved.id,revision:saved.revision};
 const a=await service.generate(project,{mode:'document',type:'flowchart',request:'修改一',businessScope:editScope}),b=await service.generate(project,{mode:'document',type:'flowchart',request:'修改二',businessScope:editScope});
 await service.save(project,{id:a.id});await assert.rejects(service.save(project,{id:b.id}),/已.*更新|变化/);
 assert.equal((await service.library(project,saved.id)).request,'修改一');
}));

test('business scope lists menu views sharing an HTML file and generates with the selected business names',()=>fixture(async({project,calls,service,options})=>{
 await writeFile(join(project.root,'index.html'),`<title>车辆管理 · 行政驾驶舱</title><nav>
 <a href="./index.html"><svg><title>档案图标</title></svg><span>车辆档案</span></a>
 <a href="#fuel-cards">油卡管理</a><a href="#maintenance-details">维保明细表</a>
 <a href="#mileage-report">里程填报情况</a><a href="./detail.html">租赁管理</a>
 <a href="https://outside.invalid/index.html#outside">外站</a><a href="../outside.html#escape">外部文件</a><a href="#">无目标</a>
 </nav><main><h1>车辆档案</h1><section id="fuel-cards">油卡业务</section></main>`);
 await writeFile(join(project.root,'detail.html'),'<title>租赁管理 · 行政驾驶舱</title><aside><a href="./index.html#fuel-cards">油卡管理</a><a href="./index.html#mileage-report">里程填报情况</a></aside>');
 const choices=await service.pageChoices(project);
 assert.deepEqual(choices.map(({entry,title})=>({entry,title})),[
  {entry:'index.html',title:'车辆档案'},{entry:'index.html#fuel-cards',title:'油卡管理'},
  {entry:'index.html#maintenance-details',title:'维保明细表'},{entry:'index.html#mileage-report',title:'里程填报情况'},
  {entry:'detail.html',title:'租赁管理'},{entry:'other.html',title:'other.html'}
 ]);
 const businessScope={kind:'multiple',entries:['index.html#fuel-cards','index.html#mileage-report','detail.html'],name:'车辆业务衔接'};
 const candidate=await service.generate(project,{mode:'document',type:'flowchart',request:'梳理业务衔接',businessScope});
 assert.deepEqual(calls[0].task.pages,businessScope.entries);
 assert.deepEqual(calls[0].task.pageScopes,[
  {entry:'index.html#fuel-cards',title:'油卡管理',sourceEntry:'index.html'},
  {entry:'index.html#mileage-report',title:'里程填报情况',sourceEntry:'index.html'},
  {entry:'detail.html',title:'租赁管理',sourceEntry:'detail.html'}
 ]);
 assert.deepEqual(Object.keys(calls[0].task.files).sort(),['detail.html','index.html']);
 assert.match(calls[0].task.scopeInstruction,/所选.*入口/);
 const saved=(await service.save(project,{id:candidate.id})).diagram;
 assert.deepEqual((await createDiagramService(options).library(project,saved.id)).entries,businessScope.entries);
 await assert.rejects(service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:{...businessScope,entries:['index.html#invented']}}),/有效/);
 const current=await service.generate(project,{mode:'document',type:'flowchart',request:'油卡业务',businessScope:{kind:'current',entries:['index.html#fuel-cards'],name:'油卡业务'}});
 assert.deepEqual(current.businessScope.entries,['index.html#fuel-cards']);
}));

test('manual edits survive service restarts, preserve the record, reject stale revisions and never call AI',()=>fixture(async({project,calls,options,service})=>{
 const candidate=await service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:{kind:'current',entries:['index.html'],name:'账单流程'}});
 const saved=(await service.save(project,{id:candidate.id})).diagram;
 const reopened=createDiagramService(options),changed=saved.html.replace('查询账单','确认账单');
 const edit=await reopened.edit(project,{diagramId:saved.id,revision:saved.revision,html:changed});
 const result=(await reopened.save(project,{id:edit.id})).diagram;
 assert.equal(result.id,saved.id);assert.notEqual(result.revision,saved.revision);assert.match(result.html,/确认账单/);assert.equal(calls.length,1);
 await assert.rejects(reopened.edit(project,{diagramId:saved.id,revision:saved.revision,html:changed}),/更新/);
 await assert.rejects(reopened.edit({...project,root:join(project.root,'other')},{diagramId:saved.id,revision:result.revision,html:changed}),/不存在/);
 await assert.rejects(reopened.edit(project,{diagramId:saved.id,revision:result.revision,html:changed.replace('<h2','<script>alert(1)</script><h2')}),/危险/);
 assert.equal((await reopened.library(project,saved.id)).revision,result.revision);
 const textOnly=await reopened.edit(project,{diagramId:saved.id,revision:result.revision,html:result.html.replace(/<svg[\s\S]*?<\/svg>/,'')});
 assert.doesNotMatch(textOnly.component,/<svg/);assert.match(textOnly.component,/业务全流程/);
 const preview=await service.generate(project,{mode:'component',type:'flowchart',request:'组件'});
 const editedPreview=await service.edit(project,{id:preview.id,html:preview.html.replace('查询账单','修改账单')});
 assert.match(editedPreview.component,/修改账单/);assert.equal(calls.length,2);
}));

test('an already-open manual editor can retry extension-contaminated HTML without losing its edits',()=>fixture(async({project,options,service,calls})=>{
 const candidate=await service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:{kind:'current',entries:['index.html'],name:'账单流程'}});
 const saved=(await service.save(project,{id:candidate.id})).diagram;
 const changed=saved.html.replace('业务全流程','手动修改已保留').replace(/<rect[^>]*><\/rect>/,'');
 const contaminated=changed.replace('</head>','<style>body{--extension-color:red}</style></head>').replace('</body>','<chatgpt-sidebar><button onclick="alert(1)">扩展操作</button></chatgpt-sidebar></body>');
 const reopened=createDiagramService(options),draft=await reopened.edit(project,{diagramId:saved.id,revision:saved.revision,html:contaminated});
 const result=(await reopened.save(project,{id:draft.id})).diagram;
 assert.match(result.html,/手动修改已保留/);assert.doesNotMatch(result.html,/<rect|chatgpt-sidebar|扩展操作|extension-color/);assert.equal(calls.length,1);
 await assert.rejects(reopened.edit(project,{diagramId:saved.id,revision:result.revision,html:result.html.replace('<h2','<script>alert(1)</script><h2')}),/危险/);
 await assert.rejects(reopened.edit(project,{diagramId:saved.id,revision:result.revision,html:'<p>没有图解</p>'}),/单个.*图解/);
}));

test('deleting a business diagram persists across restarts and leaves other diagrams and prototype files intact',()=>fixture(async({project,service,options,calls})=>{
 const make=async name=>{const draft=await service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:{kind:'current',entries:['index.html'],name}});return (await service.save(project,{id:draft.id})).diagram;};
 const first=await make('资产流程'),second=await make('费用流程');
 assert.equal(typeof service.remove,'function','business diagrams need a delete operation');
 await service.remove(project,{id:first.id,revision:first.revision});
 const reopened=createDiagramService(options);
 assert.deepEqual((await reopened.library({...project,entry:'detail.html'})).map(item=>item.id),[second.id]);
 await assert.rejects(reopened.library(project,first.id),{statusCode:404});
 assert.equal(await readFile(join(project.root,'index.html'),'utf8'),'<h1>账单查询</h1>');
 assert.equal(calls.length,2,'deleting must not call the model');
 await reopened.remove(project,{id:second.id,revision:second.revision});
 assert.deepEqual(await createDiagramService(options).library(project),[]);
}));

test('deletion rejects stale revisions, unknown records and other projects, and old drafts cannot recreate a deleted diagram',()=>fixture(async({project,service,options})=>{
 const scope={kind:'current',entries:['index.html'],name:'资产流程'};
 const draft=await service.generate(project,{mode:'document',type:'flowchart',request:'业务',businessScope:scope}),saved=(await service.save(project,{id:draft.id})).diagram;
 assert.equal(typeof service.remove,'function');
 const pending=await service.generate(project,{mode:'document',type:'flowchart',request:'修改',businessScope:{...scope,diagramId:saved.id,revision:saved.revision}});
 const edit=await service.edit(project,{diagramId:saved.id,revision:saved.revision,html:saved.html.replace('查询账单','确认账单')});
 const revised=(await service.save(project,{id:edit.id})).diagram;
 await assert.rejects(service.remove(project,{id:saved.id,revision:saved.revision}),{statusCode:409});
 await assert.rejects(service.remove(project,{id:saved.id}),{statusCode:400});
 await assert.rejects(service.remove({...project,root:join(project.root,'other')},{id:saved.id,revision:revised.revision}),{statusCode:404});
 await service.remove(project,{id:saved.id,revision:revised.revision});
 await assert.rejects(service.remove(project,{id:saved.id,revision:revised.revision}),{statusCode:404});
 await assert.rejects(service.save(project,{id:pending.id}),{statusCode:409});
 assert.deepEqual(await createDiagramService(options).library(project),[]);
}));
