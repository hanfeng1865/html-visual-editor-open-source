import test from 'node:test';
import assert from 'node:assert/strict';
import {createAIConnectionUI} from '../ai-connection-ui.mjs';
import {readFile} from 'node:fs/promises';

function deferred(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}
function fixture(t,request){
 const original=globalThis.document,nodes=new Map();
 function element(id){
  if(!nodes.has(id))nodes.set(id,{id,value:'',checked:false,hidden:false,dataset:{},options:[],listeners:{},focus(){},replaceChildren(...options){this.options=options;},addEventListener(type,fn){(this.listeners[type]??=[]).push(fn);},dispatch(type){for(const fn of this.listeners[type]||[])fn({target:this});}});
  return nodes.get(id);
 }
 element('ai-connection-kind').value='api';element('ai-runtime-select').value='codex';
 element('ai-runtime-select').options=['codex','claude','workbuddy','deepseek','custom'].map(value=>({value}));
 globalThis.document={getElementById:element,createElement:()=>({value:'',textContent:''})};t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original;});
 const ui=createAIConnectionUI({request});
 function chooseCustom(){element('ai-connection-kind').value='runtime';element('ai-connection-kind').dispatch('change');element('ai-runtime-select').value='custom';element('ai-runtime-select').dispatch('change');element('ai-runtime-command').value='/my/chosen/runtime';element('ai-runtime-command').dispatch('input');}
 return {ui,element,chooseCustom};
}
const emptySettings={connection:'api',ready:false,runtimeProfiles:{}};
const discovery={runtimes:[{id:'codex',available:true,command:'/usr/bin/codex',protocol:'codex',images:true}]};

test('runtime model options load automatically and selecting one is used for testing and saving',async t=>{
 let tested;
 const settings={connection:'runtime',configured:true,ready:true,runtime:{id:'codex',model:'saved-outside-list',args:[]}};
 const f=fixture(t,(path,input)=>{if(path.endsWith('/models'))return Promise.resolve({source:'runtime',models:[{id:'native-model',name:'Native model'}]});if(path.endsWith('/test')){tested=input;return Promise.resolve({elapsedMs:1,model:input.runtime.model});}return Promise.resolve(path.endsWith('/settings')?settings:discovery);});
 await f.ui.load();
 assert.ok(f.element('ai-runtime-model-select').options.some(x=>x.value==='model:native-model'));
 assert.equal(f.element('ai-runtime-model').value,'saved-outside-list');assert.equal(f.element('ai-runtime-model-select').value,'model:saved-outside-list');
 f.element('ai-runtime-model-select').value='model:native-model';f.element('ai-runtime-model-select').dispatch('change');
 await f.element('ai-test').onclick();assert.equal(tested.runtime.model,'native-model');
 f.element('ai-runtime-model-select').value='';f.element('ai-runtime-model-select').dispatch('change');assert.equal(f.element('ai-runtime-model').value,'');
});
test('a late model list for another runtime cannot replace the current options or manual model',async t=>{
 const old=deferred(),started=deferred();
 const f=fixture(t,(path,input)=>{if(path.endsWith('/models')){if(input.runtime.id==='codex'){started.resolve();return old.promise;}return Promise.resolve({source:'runtime',models:[{id:'claude-model',name:'Claude model'}]});}return Promise.resolve(path.endsWith('/settings')?{connection:'runtime',ready:true,runtime:{id:'codex',args:[]}}:discovery);});
 const loading=f.ui.load();await started.promise;
 f.element('ai-runtime-select').value='claude';f.element('ai-runtime-select').dispatch('change');
 await f.element('ai-runtime-models-load').onclick();
 f.element('ai-runtime-model-select').value='manual';f.element('ai-runtime-model-select').dispatch('change');f.element('ai-runtime-model').value='my-manual-model';f.element('ai-runtime-model').dispatch('input');
 old.resolve({source:'runtime',models:[{id:'old-codex-model',name:'Old Codex model'}]});assert.equal((await loading).draftChanged,true);
 assert.equal(f.element('ai-runtime-model').value,'my-manual-model');assert.equal(f.element('ai-runtime-model').hidden,false);
 assert.ok(f.element('ai-runtime-model-select').options.some(x=>x.value==='model:claude-model'));assert.ok(!f.element('ai-runtime-model-select').options.some(x=>x.value==='model:old-codex-model'));
});
test('model-list failures preserve the saved connection and allow manual model entry',async t=>{
 const settings={connection:'runtime',ready:true,runtime:{id:'codex',args:[],model:'saved-model'},connectionTest:{connected:true,elapsedMs:1,model:'saved-model'}};
 const f=fixture(t,path=>path.endsWith('/models')?Promise.reject(Error('模型列表暂不可用')):Promise.resolve(path.endsWith('/settings')?settings:discovery));
 await f.ui.load();assert.equal(f.element('ai-connection').textContent,'已连接');assert.equal(f.element('ai-runtime-model').value,'saved-model');
 assert.match(f.element('ai-runtime-model-status').textContent,/暂不可用/);assert.equal(f.element('ai-runtime-models-load').disabled,false);
 f.element('ai-runtime-model-select').value='manual';f.element('ai-runtime-model-select').dispatch('change');assert.equal(f.element('ai-runtime-model').hidden,false);
});

test('a fresh connection form defaults to local runtime while keeping saved API choices',async t=>{
 let settings={...emptySettings,configured:false};
 const f=fixture(t,path=>Promise.resolve(path.endsWith('/settings')?settings:discovery));
 await f.ui.load();
 assert.equal(f.element('ai-connection-kind').value,'runtime');
 assert.equal(f.element('ai-api-fields').hidden,true);assert.equal(f.element('ai-runtime-fields').hidden,false);
 assert.equal(f.element('ai-connection').textContent,'未配置');
 settings={...emptySettings,configured:true,endpoint:'https://example.com/v1',model:'saved-api'};
 await f.ui.load();assert.equal(f.element('ai-connection-kind').value,'api');
 const html=await readFile(new URL('../editor.html',import.meta.url),'utf8');
 assert.match(html,/<select id="ai-connection-kind"><option value="runtime">[^<]+<\/option><option value="api">/);
});
test('saved connection tests remain connected when the AI panel reloads or saves',async t=>{
 const settings={connection:'runtime',ready:true,configured:true,runtime:{id:'codex',args:[],protocol:'codex'},connectionTest:{connected:true,model:'codex',elapsedMs:12}};
 const f=fixture(t,path=>Promise.resolve(path.endsWith('/settings')?settings:discovery));
 for(let i=0;i<2;i++){
  await f.ui.load();assert.equal(f.element('ai-connection').textContent,'已连接');
  assert.equal(f.element('ai-test-result').hidden,false);assert.match(f.element('ai-test-result').textContent,/12 ms.*codex/);
 }
 await f.element('ai-settings-save').onclick();assert.equal(f.element('ai-connection').textContent,'已连接');
 f.element('ai-runtime-model').value='different-model';f.element('ai-runtime-model').dispatch('input');
 assert.equal(f.element('ai-connection').textContent,'待保存');assert.equal(f.element('ai-test-result').hidden,true);
});

test('late saved settings do not replace a form the user has already changed',async t=>{
 const settings=deferred();const f=fixture(t,path=>path.endsWith('/settings')?settings.promise:Promise.resolve(discovery));
 const loading=f.ui.load();f.chooseCustom();settings.resolve(emptySettings);await loading;
 assert.equal(f.element('ai-connection-kind').value,'runtime');assert.equal(f.element('ai-runtime-select').value,'custom');assert.equal(f.element('ai-runtime-command').value,'/my/chosen/runtime');
});
test('late discovery does not auto-select a runtime after the user has chosen another',async t=>{
 const detected=deferred(),started=deferred();
 const f=fixture(t,path=>{if(path.endsWith('/settings'))return Promise.resolve(emptySettings);started.resolve();return detected.promise;});
 const loading=f.ui.load();await started.promise;f.chooseCustom();detected.resolve(discovery);await loading;
 assert.equal(f.element('ai-runtime-select').value,'custom');assert.equal(f.element('ai-runtime-command').value,'/my/chosen/runtime');
});
test('an older settings request cannot overwrite a newer load',async t=>{
 const first=deferred(),second=deferred();let count=0;
 const f=fixture(t,path=>path.endsWith('/settings')?(++count===1?first.promise:second.promise):Promise.resolve(discovery));
 const older=f.ui.load(),newer=f.ui.load();
 second.resolve({connection:'runtime',ready:true,runtime:{id:'custom',command:'/newer/runtime',args:[],protocol:'text'},runtimeProfiles:{}});await newer;
 first.resolve(emptySettings);await older;
 assert.equal(f.element('ai-connection-kind').value,'runtime');assert.equal(f.element('ai-runtime-command').value,'/newer/runtime');
});
test('switching a rendered runtime while discovery is pending never carries over another command',async t=>{
 const detected=deferred(),started=deferred();
 const f=fixture(t,path=>{if(path.endsWith('/settings'))return Promise.resolve({connection:'runtime',ready:true,runtime:{id:'custom',command:'/saved/custom-adapter',args:[],protocol:'text'},runtimeProfiles:{}});started.resolve();return detected.promise;});
 const loading=f.ui.load();await started.promise;
 assert.equal(f.element('ai-runtime-select').value,'custom');
 f.element('ai-runtime-select').value='codex';f.element('ai-runtime-select').dispatch('change');
 detected.resolve(discovery);await loading;
 assert.equal(f.element('ai-runtime-select').value,'codex');assert.notEqual(f.element('ai-runtime-command').value,'/saved/custom-adapter');
});
test('WorkBuddy and DeepSeek can be selected and tested without filling custom invocation fields',async t=>{
 let tested;
 const runtimes=['workbuddy','deepseek'].map(id=>({id,available:true,protocol:id,command:'/Applications/'+id}));
 const f=fixture(t,(path,input)=>{
  if(path.endsWith('/test')){tested=input;return Promise.resolve({elapsedMs:1,model:input.runtime.id});}
  return Promise.resolve(path.endsWith('/settings')?emptySettings:{runtimes});
 });
 await f.ui.load();f.element('ai-connection-kind').value='runtime';f.element('ai-connection-kind').dispatch('change');
 for(const id of ['workbuddy','deepseek']){
  f.element('ai-runtime-select').value=id;f.element('ai-runtime-select').dispatch('change');
  assert.equal(f.element('ai-runtime-protocol-row').hidden,true);assert.equal(f.element('ai-runtime-launch').open,false);
  await f.element('ai-test').onclick();assert.equal(tested.runtime.protocol,id);assert.equal(f.element('ai-test-result').dataset.kind,'success');
 }
});
