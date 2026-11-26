// Connection settings stay independent from the editing/discussion UI and the
// API model picker. Switching modes preserves drafts in both forms.
export function createAIConnectionUI({request,onStatus=()=>{},onChange=()=>{},onAPILoad=()=>{},isBusy=()=>false}){
 const el=id=>document.getElementById(id),kind=el('ai-connection-kind'),select=el('ai-runtime-select'),badge=el('ai-connection'),result=el('ai-test-result');
 const labels={codex:'Codex',claude:'Claude Code',workbuddy:'WorkBuddy',deepseek:'DeepSeek Harness',custom:'其他 runtime'};
 let saved={},profiles={},detected=[],revision=0,loadSequence=0,modelSequence=0,testing=false,saving=false,detecting=null,loading=false,currentRuntime=select.value;
 const builtin=()=>select.value!=='custom';
 function remember(){profiles[select.value]={id:select.value,command:el('ai-runtime-command').value,argsText:el('ai-runtime-args').value,protocol:el('ai-runtime-protocol').value,model:el('ai-runtime-model').value,images:el('ai-runtime-images').checked};}
 function fromSaved(value){return {...value,argsText:JSON.stringify(value.args||[])};}
 function renderModelOptions(rows=[]){
  const input=el('ai-runtime-model'),picker=el('ai-runtime-model-select'),manual=picker.value==='manual'&&!input.hidden;
  const option=(value,text)=>{const node=document.createElement('option');node.value=value;node.textContent=text;return node;};
  const models=rows.filter(row=>typeof row?.id==='string'),options=[option('','使用 runtime 默认模型')];
  for(const model of models)options.push(option('model:'+model.id,model.name&&model.name!==model.id?model.name+' · '+model.id:model.id));
  if(input.value&&!models.some(model=>model.id===input.value))options.push(option('model:'+input.value,input.value+'（当前设置）'));
  options.push(option('manual','手动填写模型名称…'));picker.replaceChildren(...options);
  picker.value=manual?'manual':input.value?'model:'+input.value:'';input.hidden=!manual;
 }
 function invalidateModels(){
  modelSequence++;el('ai-runtime-models-load').disabled=false;el('ai-runtime-models-load').textContent='刷新模型';
 }
 async function loadRuntimeModels(){
  if(kind.value!=='runtime')return;
  const at=++modelSequence,button=el('ai-runtime-models-load'),status=el('ai-runtime-model-status');
  button.disabled=true;button.textContent='加载中…';status.textContent='正在读取所选 runtime 的模型…';
  try{
   const data=await request('/api/ai/models',payload());if(at!==modelSequence||kind.value!=='runtime')return;
   const models=Array.isArray(data.models)?data.models:[];renderModelOptions(models);
   status.textContent=data.message||(models.length?'模型来自所选 runtime，实际可用性以测试连接为准。':'工具未返回模型列表，可使用默认模型或手动填写。');
  }catch(error){if(at===modelSequence){renderModelOptions([]);status.textContent=error.message;}}
  finally{if(at===modelSequence){button.disabled=false;button.textContent='刷新模型';}}
 }
 function showRuntime(id){
  select.value=id;currentRuntime=id;
  const found=detected.find(item=>item.id===id),value=profiles[id]||{command:found?.command||'',argsText:'',model:'',protocol:found?.protocol||'text',images:found?.images||false};
  for(const [field,key] of [['command','command'],['args','argsText'],['model','model'],['protocol','protocol']])el('ai-runtime-'+field).value=value[key]|| (field==='protocol'?'text':'');
  el('ai-runtime-images').checked=value.images===true;el('ai-runtime-launch').open=!builtin();
  invalidateModels();el('ai-runtime-model').hidden=true;renderModelOptions();el('ai-runtime-model-status').textContent='';render();
 }
 function render(){
  const local=kind.value==='runtime';el('ai-api-fields').hidden=local;el('ai-runtime-fields').hidden=!local;
  const found=detected.find(item=>item.id===select.value);
  el('ai-runtime-status').textContent=(found?.message||'可填写启动程序和调用方式，测试后确认是否可用。')+(select.value==='workbuddy'?'。不读取已保存的用户模型和接口设置，默认使用后台内置模型。':'');
  el('ai-runtime-model').placeholder='输入模型名称或 ID';
  el('ai-runtime-protocol-row').hidden=builtin();
  el('ai-runtime-images-label').hidden=el('ai-runtime-protocol').value!=='openai-json'||builtin();
  el('ai-connection-privacy').textContent=local?'任务交给所选 runtime，模型服务、登录与额度遵循该工具设置。编辑器不会复制登录凭证。':'生成时会将相关源码发送至此接口。';
 }
 function changed(event){
  if(loading)return;revision++;result.hidden=true;badge.textContent='待保存';badge.dataset.ready='false';onStatus('连接设置已调整，保存后生效。');
  if(event&&['ai-runtime-command','ai-runtime-args','ai-runtime-protocol','ai-runtime-images'].includes(event.target.id)){invalidateModels();renderModelOptions();el('ai-runtime-model-status').textContent='调用方式已调整，点击刷新模型重新加载。';}
  if(!event||['ai-endpoint','ai-key-env','ai-api-key'].includes(event.target.id))onChange();render();
 }
 function applyBadge(value){
  result.hidden=true;
  if(value.ready&&value.connectionTest?.connected){showConnected(value.connectionTest);return;}
  badge.textContent=value.connection==='runtime'?(value.ready?'已找到 · 待测试':'不可用'):value.ready?'已配置':value.configured?'待设置密钥':'未配置';badge.dataset.ready=String(value.ready);
 }
 function showConnected(value){
  badge.textContent='已连接';badge.dataset.ready='true';result.hidden=false;result.dataset.kind='success';result.textContent='已连接 · '+value.elapsedMs+' ms · '+value.model+' — OK';
 }
 async function detect(){
  if(detecting)return detecting;
  const button=el('ai-runtime-detect');button.disabled=true;button.textContent='检测中…';
  detecting=(async()=>{
   try{
    const data=await request('/api/ai/runtimes');detected=data.runtimes;
    for(const option of select.options){const found=detected.find(item=>item.id===option.value);option.textContent=labels[option.value]+(found?.available?' · 已找到':found?.installed?' · 已安装':'');}
    render();
   }catch(error){el('ai-runtime-status').textContent='自动检测失败：'+error.message+'；可手动填写启动程序。';}
   finally{button.disabled=false;button.textContent='重新检测';detecting=null;}
  })();
  return detecting;
 }
 function payload(){
  if(kind.value==='api')return {connection:'api',endpoint:el('ai-endpoint').value,model:el('ai-model').value,apiKeyEnv:el('ai-key-env').value,apiKey:el('ai-api-key').value,maxOutputTokens:el('ai-max-output-tokens').value};
  remember();const value=profiles[select.value];let args;
  try{args=value.argsText.trim()?JSON.parse(value.argsText):[];}catch{throw new Error('启动参数请填写有效的 JSON 数组，例如 ["--print"]');}
  return {connection:'runtime',runtime:{id:select.value,command:value.command.trim(),args,protocol:builtin()?select.value:value.protocol,model:value.model.trim(),images:value.images}};
 }
 async function load(){
  const sequence=++loadSequence,at=++revision;
  const value=await request('/api/ai/settings');
  if(sequence!==loadSequence||at!==revision)return {...saved,draftChanged:true};
  saved=value;loading=true;
  try{
   for(const [id,key] of [['ai-endpoint','endpoint'],['ai-model','model'],['ai-key-env','apiKeyEnv'],['ai-max-output-tokens','maxOutputTokens']])el(id).value=saved[key]||'';
   el('ai-api-key').value='';el('ai-api-key').placeholder=saved.hasAPIKey?'密钥已保存，留空继续使用':'填写供应商提供的 API Key';
   kind.value=saved.configured===false?'runtime':saved.connection||'runtime';profiles=Object.fromEntries(Object.entries(saved.runtimeProfiles||{}).map(([id,value])=>[id,fromSaved(value)]));
   if(saved.runtime)profiles[saved.runtime.id]=fromSaved(saved.runtime);
   showRuntime(saved.runtime?.id||'codex');
   el('ai-http-note').hidden=!el('ai-endpoint').value.startsWith('http:');
   el('ai-settings').open=!saved.ready;applyBadge(saved);
  }finally{loading=false;}
  await detect();
  if(sequence!==loadSequence||at!==revision)return {...saved,draftChanged:true};
  if(!saved.runtime&&!profiles[select.value]?.command){const found=detected.find(item=>item.available);if(found)showRuntime(found.id);}
  if(kind.value==='runtime')await loadRuntimeModels();
  if(sequence!==loadSequence||at!==revision)return {...saved,draftChanged:true};
  if(saved.ready&&kind.value==='api')onAPILoad();
  return saved;
 }
 kind.addEventListener('change',()=>{remember();invalidateModels();changed();if(kind.value==='runtime')void detect().then(loadRuntimeModels);});
 select.addEventListener('change',()=>{if(currentRuntime!==select.value){const next=select.value;select.value=currentRuntime;remember();showRuntime(next);currentRuntime=next;}changed();void loadRuntimeModels();});
 el('ai-runtime-model-select').addEventListener('change',()=>{
  const picker=el('ai-runtime-model-select'),input=el('ai-runtime-model');input.hidden=picker.value!=='manual';
  if(picker.value==='manual'){input.focus();return;}input.value=picker.value.startsWith('model:')?picker.value.slice(6):'';changed();
 });
 el('ai-runtime-models-load').onclick=loadRuntimeModels;
 for(const id of ['ai-endpoint','ai-model','ai-key-env','ai-api-key','ai-max-output-tokens','ai-runtime-command','ai-runtime-args','ai-runtime-model','ai-runtime-protocol','ai-runtime-images'])el(id).addEventListener('input',changed);
 el('ai-runtime-protocol').addEventListener('change',changed);
 el('ai-runtime-detect').onclick=async()=>{await detect();await loadRuntimeModels();};
 el('ai-settings-save').onclick=async()=>{
  if(saving)return;if(isBusy()){onStatus('请等待当前 AI 任务完成后再保存连接设置。');return;}
  const button=el('ai-settings-save');
  try{
   const input=payload(),at=revision;saving=true;button.disabled=true;
   saved=await request('/api/ai/settings',input);
   if(at!==revision){onStatus('连接设置已保存；当前新调整仍需保存。');return;}
   if(input.connection==='api'){
    el('ai-key-env').value=saved.apiKeyEnv||'';
    if(saved.hasAPIKey){el('ai-api-key').value='';el('ai-api-key').placeholder='密钥已保存，留空继续使用';}
   }
   applyBadge(saved);onStatus(saved.connection==='runtime'?'连接设置已保存，当前使用 '+labels[select.value]+'。'+(saved.ready?'':saved.runtimeStatus?.message||'请测试连接。'):saved.ready?'接口设置已保存。':'设置已保存；请设置密钥环境变量并重启服务。');
  }catch(error){onStatus(error.message);}finally{saving=false;button.disabled=false;}
 };
 el('ai-test').onclick=async()=>{
  if(testing)return;const button=el('ai-test');let at;
  try{
   const input=payload();at=revision;testing=true;button.disabled=true;button.textContent='测试中…';result.hidden=false;result.dataset.kind='loading';result.textContent=input.connection==='runtime'?'正在启动 runtime 并验证回复…':'正在请求模型接口…';badge.textContent='测试中';badge.dataset.ready='false';
   const value=await request('/api/ai/test',input);if(at!==revision)return;
   showConnected(value);
  }catch(error){if(at!==undefined&&at!==revision)return;badge.textContent='连接失败';badge.dataset.ready='false';result.hidden=false;result.dataset.kind='error';result.textContent=error.message;}
  finally{testing=false;button.disabled=false;button.textContent='测试连接';}
 };
 return {load,connection:()=>kind.value};
}
