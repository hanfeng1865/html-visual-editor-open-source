import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createAIService} from '../ai-service.mjs';
import {validateAIContext} from '../ai-context.mjs';
import {mergeAITasks} from '../ai-task-steering.mjs';

const mobile={device:'mobile',width:430,height:900};
const desktop={device:'desktop',width:1440,height:900};

test('preview device context is bounded and normalized without changing legacy callers',()=>{
 assert.deepEqual(validateAIContext({}),{images:[],selection:null});
 const result=validateAIContext({previewViewport:{...mobile,extra:'untrusted'}});
 assert.deepEqual(result.previewViewport,mobile);
 for(const previewViewport of [null,[],{...mobile,device:'tablet'},{...mobile,width:0},{...mobile,height:Infinity},{...mobile,width:10001},{...mobile,width:'430'},{...mobile,height:900.5}]){
  assert.throws(()=>validateAIContext({previewViewport}),error=>error.statusCode===400&&/预览设备/.test(error.message));
 }
});

test('the model and repair receive the captured preview device as secondary context',async t=>{
 const root=await mkdtemp(join(tmpdir(),'ai-device-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const project={root,entry:'index.html',editsFile:join(root,'.visual-editor','edits.json')};
 await writeFile(join(root,'index.html'),'<h1 id="title">Original</h1>');
 const service=createAIService(join(root,'editor'));
 await service.settings({endpoint:'http://127.0.0.1:8317/v1',model:'test',apiKey:'test-only-key'});
 const requests=[];
 t.mock.method(globalThis,'fetch',async(_url,options)=>{
  const envelope=JSON.parse(options.body),task=JSON.parse(envelope.messages[1].content);
  requests.push({task,instruction:envelope.messages[0].content});
  return Response.json({choices:[{message:{content:JSON.stringify({edits:[{path:'index.html',before:task.files['index.html'],after:`<h1 id="title">Version ${requests.length}</h1>`}]})}}]});
 });
 const proposal=await service.generate(project,{request:'做一个学生列表，可以新增学生',previewViewport:mobile});
 await service.generate(project,{repair:{id:proposal.id,failures:['修复返回按钮']},previewViewport:desktop});
 assert.equal(requests.length,2);
 for(const {task,instruction} of requests){
  assert.deepEqual(task.previewViewport,mobile);
  assert.equal(task.request,'做一个学生列表，可以新增学生');
  assert.match(instruction,/previewViewport.*补充依据/);
  assert.match(instruction,/明确要求.*优先于.*画布/);
 }
});

test('steering keeps captured device context and accepts a newer captured preview',()=>{
 const task=(request,previewViewport)=>({request,attachments:{images:[],selection:null},...(previewViewport?{previewViewport}:{})});
 const current=task('学生管理',mobile);
 const retained=mergeAITasks(current,task('补充搜索'));
 assert.deepEqual(retained.previewViewport,mobile);
 const updated=mergeAITasks(current,task('调整桌面端',desktop));
 assert.deepEqual(updated.previewViewport,desktop);
 updated.previewViewport.width=800;
 assert.equal(desktop.width,1440);
 assert.deepEqual(current.previewViewport,mobile);
});
