import {spawn} from 'node:child_process';
import {access,mkdtemp,writeFile,rm,readdir} from 'node:fs/promises';
import {constants} from 'node:fs';
import {homedir,tmpdir} from 'node:os';
import {join,delimiter,isAbsolute,dirname,extname} from 'node:path';
import {parseDocument} from 'yaml';

const fail=(message,statusCode=400)=>Object.assign(new Error(message),{statusCode});
const codexRestrictions=[
 'features.hooks=false','notify=[]','features.plugins=false','features.apps=false',
 'features.multi_agent=false','features.shell_tool=false','features.computer_use=false',
 'features.browser_use=false','features.browser_use_external=false','features.in_app_browser=false',
 'features.image_generation=false','features.code_mode=false','features.code_mode_host=false','web_search="disabled"'
].flatMap(value=>['-c',value]);

function terminateProcessTree(child,{platform,env}){
 if(child.exitCode!==null||child.signalCode!==null){
  if(platform!=='win32'&&child.pid)try{process.kill(-child.pid,'SIGKILL');}catch{}
  return Promise.resolve();
 }
 return new Promise(resolve=>{
  let timer,killedTree=Promise.resolve();
  child.once('close',async()=>{
   clearTimeout(timer);
   if(platform!=='win32'&&child.pid)try{process.kill(-child.pid,'SIGKILL');}catch{}
   await killedTree;resolve();
  });
  try{
   if(platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGTERM');
   else if(child.pid){
    const killer=spawn(join(env.SystemRoot||env.SYSTEMROOT||'C:\\Windows','System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{stdio:'ignore',windowsHide:true,shell:false});
    killedTree=new Promise(done=>{killer.once('error',()=>{child.kill();done();});killer.once('close',done);});
    killer.once('exit',code=>{if(code)child.kill();});
   }else child.kill();
  }catch{}
  timer=setTimeout(()=>{try{if(platform!=='win32'&&child.pid)process.kill(-child.pid,'SIGKILL');else child.kill('SIGKILL');}catch{}},1000);timer.unref();
 });
}
const definitions=[
 {id:'codex',name:'Codex',commands:['codex'],protocol:'codex',images:true},
 {id:'claude',name:'Claude Code',commands:['claude'],protocol:'claude',images:true},
 {id:'workbuddy',name:'WorkBuddy',commands:['workbuddy'],protocol:'workbuddy',images:true},
 {id:'deepseek',name:'DeepSeek Harness',commands:['dsh'],protocol:'deepseek',images:false},
 {id:'custom',name:'其他 runtime',commands:[],protocol:'text',images:false}
];

export function normalizeAIRuntime(value){
 if(!value||typeof value!=='object'||Array.isArray(value))throw fail('请选择本机 runtime');
 const definition=definitions.find(item=>item.id===value.id);if(!definition)throw fail('未知的 runtime 类型');
 const builtin=value.id!=='custom';
 const protocol=builtin?definition.protocol:value.protocol||'text';
 if(!['codex','claude','workbuddy','deepseek','text','openai-json'].includes(protocol))throw fail('不支持此 runtime 输入输出协议');
 const command=typeof value.command==='string'?value.command.trim():'';
 if(command.length>4096||/[\r\n\0]/.test(command)||command&&!isAbsolute(command)&&!(/^[\w.+-]+$/.test(command)))throw fail('启动程序请填写完整路径或命令名，参数须另行填写');
 if(!builtin&&!command)throw fail('请填写 runtime 的启动程序');
 const args=value.args??[];
 if(!Array.isArray(args)||args.length>64||args.some(arg=>typeof arg!=='string'||arg.length>8192||arg.includes('\0')))throw fail('启动参数须为字符串组成的 JSON 数组');
 const model=typeof value.model==='string'?value.model.trim():'';
 if(model.length>200||/[\r\n\0]/.test(model))throw fail('runtime 模型名称无效');
 return {id:value.id,protocol,command,args,model,images:['text','deepseek'].includes(protocol)?false:['codex','claude','workbuddy'].includes(protocol)||value.images===true};
}

// Discovery only checks files. It never starts a model, runs a login flow or reads credentials.
export function createAIRuntimeManager({env=process.env,home=homedir(),extraBinDirs,appPaths,platform=process.platform}={}){
 const active=new Set();let disposed=false;
 const apps=appPaths??(platform==='darwin'?[
  ...['/Applications',join(home,'Applications')].flatMap(root=>[{id:'workbuddy',path:join(root,'WorkBuddy.app')},{id:'workbuddy',path:join(root,'WorkBuddy AI.app')},{id:'deepseek',path:join(root,'DeepSeek Harness.app')}])
 ]:[]);
 async function binDirs(){
  const extra=extraBinDirs??[join(home,'.local','bin'),join(home,'.local','nodejs','current','bin'),join(home,'.npm-global','bin'),join(home,'.bun','bin'),join(home,'.volta','bin'),'/opt/homebrew/bin','/usr/local/bin',...(env.APPDATA?[join(env.APPDATA,'npm')]:[])];
  const dirs=[...(env.PATH||env.Path||'').split(delimiter).filter(Boolean),...extra];
  if(extraBinDirs===undefined){
   const nvm=join(home,'.nvm','versions','node');
   try{for(const version of (await readdir(nvm)).sort().reverse())dirs.push(join(nvm,version,'bin'));}catch{}
  }
  return [...new Set(dirs)];
 }
 async function executable(command,dirs){
  const candidates=isAbsolute(command)?[command]:dirs.flatMap(dir=>platform==='win32'?[join(dir,command+'.exe'),join(dir,command+'.cmd'),join(dir,command)]:[join(dir,command)]);
  for(const path of candidates){try{await access(path,platform==='win32'?constants.F_OK:constants.X_OK);return path;}catch{}}
  return null;
 }
 async function bundledRuntime(id){
  for(const app of apps.filter(item=>item.id===id)){
   const command=id==='workbuddy'?join(app.path,'Contents','Resources','app.asar.unpacked','cli','bin','codebuddy'):join(app.path,'Contents','Resources','runtime','cli','bin','dsh');
   try{await access(command,id==='workbuddy'?constants.R_OK:constants.X_OK);return command;}catch{}
  }
  return null;
 }
 async function resolveRuntime(value){
  const runtime=normalizeAIRuntime(value),definition=definitions.find(item=>item.id===runtime.id),dirs=await binDirs();
  let command=null;
  for(const name of runtime.command?[runtime.command]:definition.commands){command=await executable(name,dirs);if(command)break;}
  if(!command&&!runtime.command)command=await bundledRuntime(runtime.id);
  if(!command)throw fail(`未找到 ${definition.name} 启动程序，请安装后重新检测，或填写完整路径`);
  let prefix=[],extraEnv={};
  if(runtime.protocol==='workbuddy'&&command.replaceAll('\\','/').endsWith('/cli/bin/codebuddy')){
   const script=command;prefix=[script];command=await executable('node',dirs)||process.execPath;
   extraEnv={CODEBUDDY_FORCE_LITE_WB_BUNDLE:'1',CODEBUDDY_DISABLE_IDE:'1',ACC_PRODUCT_CONFIG_PATH:join(dirname(dirname(script)),'product.json')};
  }
  // npm's Windows launchers cannot be executed with shell:false. Resolve only
  // the two known npm entry points instead of evaluating a .cmd file.
  if(platform==='win32'&&extname(command).toLowerCase()==='.cmd'){
   const scripts={codex:join('node_modules','@openai','codex','bin','codex.js'),claude:join('node_modules','@anthropic-ai','claude-code','cli.js')};
   const relative=scripts[runtime.protocol];if(!relative)throw fail('此启动器需要命令行脚本，请改用可执行程序，或填写 node.exe 并将脚本路径放入参数');
   const script=join(dirname(command),relative);try{await access(script);}catch{throw fail('未找到 runtime 的命令行脚本，请填写可执行程序完整路径');}
   prefix=[script];command=await executable('node',dirs)||process.execPath;
  }
  return {...runtime,command,prefix,env:{...env,...extraEnv,PATH:[dirname(command),...dirs].join(delimiter),...(command===process.execPath&&process.versions.electron?{ELECTRON_RUN_AS_NODE:'1'}:{})}};
 }
 async function discover(){
  const dirs=await binDirs();
  const runtimes=await Promise.all(definitions.map(async definition=>{
   let command;
   for(const name of definition.commands){command=await executable(name,dirs);if(command)break;}
   if(!command&&['workbuddy','deepseek'].includes(definition.id))command=await bundledRuntime(definition.id);
   let installed=Boolean(command);
   if(!installed)for(const app of apps.filter(item=>item.id===definition.id)){try{await access(app.path);installed=true;break;}catch{}}
   const available=definition.id!=='custom'&&Boolean(command);
   return {id:definition.id,name:definition.name,installed,available,command:command||'',images:definition.images,protocol:definition.protocol,
    message:available?'已找到，测试连接后确认登录与可用性':installed?'已安装，请配置可后台调用的程序与协议':definition.id==='custom'?'填写其他 runtime 的调用方式':'未检测到，可安装后重新检测或填写启动程序'};
  }));
  return {runtimes};
 }
 async function status(value){
  try{const resolved=await resolveRuntime(value);return {ready:true,message:'已找到启动程序，测试连接后确认可用性',command:resolved.command};}
  catch(error){return {ready:false,message:error.message};}
 }
 async function metadata(runtime,args,workspace,signal,{input='',onLine}={}){
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const child=spawn(runtime.command,[...runtime.prefix,...runtime.args,...args],{cwd:workspace,env:runtime.env,stdio:['pipe','pipe','pipe'],detached:platform!=='win32',windowsHide:true,shell:false});
    let stdout='',buffer='',size=0,error,answer,answered=false,termination=Promise.resolve(),stopping=false;
    function stop(reason){error||=reason;if(stopping)return;stopping=true;termination=terminateProcessTree(child,{platform,env});}
    const send=value=>child.stdin.write(JSON.stringify(value)+'\n');
    const finish=value=>{answer=value;answered=true;stop();};
    const abort=()=>stop(signal.reason),timer=setTimeout(()=>stop(Error()),15000);
    signal.addEventListener('abort',abort,{once:true});
    child.stdout.setEncoding('utf8');child.stderr.resume();
    child.stdout.on('data',chunk=>{
     if(error||answered)return;size+=Buffer.byteLength(chunk);if(size>1024*1024)return stop(Error());
     if(!onLine){stdout+=chunk;return;}
     buffer+=chunk;let end;
     try{while(!answered&&(end=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,end);buffer=buffer.slice(end+1);if(line.trim())onLine(JSON.parse(line),send,finish);}}catch{stop(Error());}
    });
    child.once('error',reason=>{error=reason;});child.stdin.on('error',()=>{});if(onLine)child.stdin.write(input);else child.stdin.end();
    child.once('close',async code=>{
     clearTimeout(timer);signal.removeEventListener('abort',abort);await termination;
     if(error||!answered&&code!==0||onLine&&!answered)return reject(error||Error());
     resolve(answered?answer:stdout);
    });
    if(signal.aborted)abort();
  });
 }
 function modelRows(rows){
  if(!Array.isArray(rows)||rows.length>2000)throw Error();
  const seen=new Set(),models=[];
  for(const row of rows){
   if(!row||row.hidden===true)continue;
   const id=row.model||row.value||row.id,name=row.displayName||row.name||id;
   if(typeof id!=='string'||!id.trim()||id.length>200||/[\x00-\x1f\x7f]/.test(id)||seen.has(id))continue;
   seen.add(id);models.push({id,name:typeof name==='string'?name.replace(/[\x00-\x1f\x7f]/g,' ').slice(0,160):id});
  }
  return models;
 }
 async function models(value,{signal}={}){
  if(disposed)throw fail('runtime 连接已关闭');
  const lifetime=new AbortController();signal=signal?AbortSignal.any([signal,lifetime.signal]):lifetime.signal;
  let settled,workspace;const done=new Promise(resolve=>{settled=resolve;});const entry={stop:()=>lifetime.abort(),done};active.add(entry);
  try{
   signal.throwIfAborted();const input=normalizeAIRuntime(value);
   if(input.id==='custom')return {models:[],source:'unsupported',message:'此 runtime 未提供统一的模型列表，可使用默认模型或手动填写。'};
   const runtime=await resolveRuntime(input);signal.throwIfAborted();workspace=await mkdtemp(join(tmpdir(),'html-editor-runtime-models-'));
   if(runtime.id==='codex'){
    let requestId=1,pages=0;const rows=[];
    const result=await metadata(runtime,[...codexRestrictions,'app-server'],workspace,signal,{
     input:JSON.stringify({id:1,method:'initialize',params:{clientInfo:{name:'html_visual_editor',version:'1.0.0'}}})+'\n',
     onLine(message,send,finish){
      if(message.id!==requestId)return;if(message.error)throw Error();
      if(requestId===1){send({method:'initialized'});send({id:++requestId,method:'model/list',params:{limit:100,includeHidden:false}});return;}
      if(!Array.isArray(message.result?.data))throw Error();rows.push(...message.result.data);if(rows.length>2000)throw Error();
      if(message.result.nextCursor){if(++pages>=20)throw Error();send({id:++requestId,method:'model/list',params:{limit:100,includeHidden:false,cursor:message.result.nextCursor}});}else finish(rows);
     }
    });
    return {models:modelRows(result),source:'runtime'};
   }
   if(['claude','workbuddy'].includes(runtime.id)){
    const flags=runtime.id==='claude'?['--safe-mode','--no-chrome']:['--no-plugin-management','--settings','{"disableAllHooks":true,"hooks":{},"disableWorkflows":true}'];
    const result=await metadata(runtime,[...flags,'--print','--verbose','--input-format','stream-json','--output-format','stream-json','--tools','','--no-session-persistence','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources',runtime.id==='workbuddy'?'none':'user'],workspace,signal,{
     input:JSON.stringify({type:'control_request',request_id:'models',request:{subtype:'initialize'}})+'\n',
     onLine(message,_send,finish){if(message.type==='control_response'&&message.response?.request_id==='models'){if(message.response.subtype!=='success')throw Error();finish(message.response.response?.models);}}
    });
    return {models:modelRows(result),source:'runtime'};
   }
   const tree=parseDocument(await metadata(runtime,['--profile','headless','--dump-config'],workspace,signal)).toJS();
   if(!Array.isArray(tree))throw Error();const configured=tree.find(row=>row?.id==='agent-default-model'&&!row.disabled)?.config;
   const id=configured?.provider&&configured?.model?configured.provider+'/'+configured.model:'';
   return {models:modelRows(id?[{id}]:[]),source:'configured',message:'工具未提供完整模型列表，已读取配置中的模型；也可使用默认模型或手动填写。'};
  }catch(error){signal.throwIfAborted();if(error.statusCode)throw error;throw fail('无法加载此 runtime 的模型列表，请确认工具版本、登录和网络后重试，也可手动填写。',502);}
  finally{try{if(workspace)await rm(workspace,{recursive:true,force:true});}finally{active.delete(entry);settled();}}
 }
 async function codexIsolation(runtime,workspace,signal){
  // Empty TOML tables are deep-merged by Codex. Inspect names only, then
  // disable each server; transport metadata may contain secrets.
  let names;
  try{
   const servers=JSON.parse(await metadata(runtime,[...codexRestrictions,'mcp','list','--json'],workspace,signal));
   if(!Array.isArray(servers))throw Error();names=servers.map(server=>server.name);
  }catch{
   signal.throwIfAborted();throw fail('无法确认 Codex 的工具隔离设置，请检查 Codex 版本和配置后重试',502);
  }
  if(names.some(name=>typeof name!=='string'||!/^[A-Za-z0-9_-]+$/.test(name)))throw fail('Codex 的 MCP 名称无法安全隔离，请将名称改为字母、数字、下划线或短横线',502);
  return [...codexRestrictions,...names.flatMap(name=>['-c',`mcp_servers.${name}.enabled=false`])];
 }
 async function deepseekIsolation(runtime,workspace,signal){
  // Disable every unknown plugin as well as all filesystem, shell, MCP,
  // workflow and subagent producers. Only reply-generation services remain.
  // Parse metadata without evaluating !!js expressions or logging config.
  const names={timer:'cordis-plugin-timer',llm:'dsh-llm',session:'dsh-session',agent:'dsh-agent',tools:'dsh-tools','agent-loop':'dsh-agent-loop','agent-default-model':'dsh-agent-default-model','system-prompt':'dsh-system-prompt','llm-retry':'dsh-llm-retry','session-title':'dsh-session-title','session-log-deepseek':'dsh-session-log-deepseek','deepseek-llm-api-extensions':'dsh-deepseek-llm-api-extensions','llm-deepseek':'dsh-llm-deepseek-api-key','llm-deepseek-account':'dsh-llm-deepseek-account','llm-pi-ai':'dsh-llm-pi-ai',credentials:'dsh-credentials-local',authorization:'dsh-authorization','deepseek-account':'dsh-deepseek-account-platform','headless-startup':'dsh-headless/startup','headless-runner':'dsh-headless','session-persistence-jsonl':'dsh-session-persistence-jsonl','storage':'dsh-storage','storage-json':'dsh-storage-json','storage-domain':'dsh-storage-domain','mcp-resources':'dsh-mcp-resources','session-projection':'dsh-session-projection','attachment-local':'dsh-attachment-local'};
  let rows;
  try{
   const doc=parseDocument(await metadata(runtime,['--profile','headless','--dump-config'],workspace,signal),{logLevel:'silent'});
   if(doc.errors.length)throw Error();rows=doc.toJS({maxAliasCount:50});
   if(!Array.isArray(rows)||rows.length>512)throw Error();
   const seen=new Set();for(const row of rows){if(!row||row.group||Array.isArray(row.config)||typeof row.id!=='string'||!/^[\w-]+$/.test(row.id)||seen.has(row.id))throw Error();seen.add(row.id);}
   for(const id of ['llm','session','agent','tools','agent-loop','agent-default-model','headless-startup','headless-runner'])if(!rows.some(row=>row.id===id&&row.name==='@deepseek-ai/'+names[id]))throw Error();
  }catch{signal.throwIfAborted();throw fail('无法确认 DeepSeek Harness 的后台调用与工具隔离设置，请检查版本后重试',502);}
  const patch=rows.map(row=>({id:row.id,...(row.name!=='@deepseek-ai/'+names[row.id]?{disabled:true}:row.id==='credentials'?{disabled:false}:{})}));
  const config=(id,value)=>{const row=patch.find(row=>row.id===id&&!row.disabled);if(row)row.config=value;};
  config('tools',{mode:'native'});config('agent-loop',{agents:[]});
  config('system-prompt',{personaPrefix:'You help edit HTML documents.',includeHarnessIdentity:false,includeRuntimeContext:false});
  config('session-persistence-jsonl',{root:join(workspace,'sessions')});config('storage-json',{root:join(workspace,'storage')});
  if(runtime.model){
   const slash=runtime.model.indexOf('/'),current=rows.find(row=>row.id==='agent-default-model')?.config;
   const provider=slash>0?runtime.model.slice(0,slash):current?.provider;
   if(typeof provider!=='string'||!provider.trim())throw fail('无法确认 DeepSeek Harness 当前提供方，请保留默认模型，或填写 提供方/模型',400);
   config('agent-default-model',{...current,provider,model:slash>0?runtime.model.slice(slash+1):runtime.model});
  }
  const path=join(workspace,'reply-only.json');await writeFile(path,JSON.stringify(patch));return path;
 }
 async function request(value,body,{signal,maxBytes=12*1024*1024}={}){
  if(disposed)throw fail('runtime 连接已关闭');
  const lifetime=new AbortController();signal=signal?AbortSignal.any([signal,lifetime.signal]):lifetime.signal;
  let settled,workspace;const done=new Promise(resolve=>{settled=resolve;});
  const entry={stop:()=>lifetime.abort(),done};active.add(entry);
  try{
   signal.throwIfAborted();
   const runtime=await resolveRuntime(value);
   const images=body.messages.flatMap(message=>Array.isArray(message.content)?message.content.filter(part=>part.type==='image_url'):[]);
   if(images.length&&!runtime.images)throw fail('当前 runtime 不支持图片输入，请切换支持图片的连接或移除图片');
   signal.throwIfAborted();workspace=await mkdtemp(join(tmpdir(),'html-editor-runtime-'));
   signal?.throwIfAborted();
   const prompt=body.messages.map(message=>`${message.role}:\n${typeof message.content==='string'?message.content:message.content.filter(part=>part.type==='text').map(part=>part.text).join('\n')}`).join('\n\n');
   let args=[...runtime.prefix,...runtime.args],input=prompt;
   if(runtime.protocol==='codex'){
    if(runtime.id==='codex')args.push(...await codexIsolation(runtime,workspace,signal));
    args.push('exec','--json','--ephemeral','--sandbox','read-only','--skip-git-repo-check','-C',workspace);
    if(runtime.model)args.push('--model',runtime.model);
    for(const [index,image] of images.entries()){
     const match=/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(image.image_url?.url||'');
     if(!match)throw fail('runtime 图片须为有效的本地图片');
     const path=join(workspace,`image-${index}.${match[1].split('/')[1]}`);await writeFile(path,Buffer.from(match[2],'base64'));args.push('--image',path);
    }
    args.push('-');
   }else if(['claude','workbuddy'].includes(runtime.protocol)){
    if(runtime.protocol==='claude')args.push('--safe-mode','--no-chrome');
    else args.push('--no-plugin-management','--settings','{"disableAllHooks":true,"hooks":{},"disableWorkflows":true}');
    args.push('-p','--verbose','--input-format','stream-json','--output-format','stream-json','--include-partial-messages','--tools','','--no-session-persistence','--strict-mcp-config','--mcp-config','{"mcpServers":{}}','--setting-sources',runtime.protocol==='workbuddy'?'none':'user');
    if(runtime.model)args.push('--model',runtime.model);
    const content=[{type:'text',text:prompt}];
    for(const image of images){
     const match=/^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(image.image_url?.url||'');
     if(!match)throw fail('runtime 图片须为有效的本地图片');
     content.push({type:'image',source:{type:'base64',media_type:match[1],data:match[2]}});
    }
    input=JSON.stringify({type:'user',message:{role:'user',content},parent_tool_use_id:null})+'\n';
   }else if(runtime.protocol==='deepseek')args.push('--profile','headless','--patch',await deepseekIsolation(runtime,workspace,signal),'--json','-');
   else if(runtime.protocol==='openai-json')input=JSON.stringify({...body,model:runtime.model||body.model,stream:false})+'\n';
   signal?.throwIfAborted();
   const child=spawn(runtime.command,args,{cwd:workspace,env:runtime.env,stdio:['pipe','pipe','pipe'],shell:false,windowsHide:true,detached:platform!=='win32'});
   let controller,abandoned=false,failure=null,buffer='',lastMessage='',streamed='',usage,usageComplete=true,completed=false,receivedBytes=0,stderr='',terminating=false,termination=Promise.resolve();
   const encoder=new TextEncoder();
   function stop(error){
    failure||=error;if(terminating)return;terminating=true;
    termination=terminateProcessTree(child,{platform,env});
   }
   const abort=()=>stop(signal.reason?.name==='TimeoutError'?fail('runtime 请求超时，请检查对应工具的网络和服务状态',504):fail('runtime 已停止',499));
   signal?.addEventListener('abort',abort,{once:true});
   const stream=new ReadableStream({start(value){controller=value;},cancel(){abandoned=true;stop(fail('runtime 已停止',499));}});
   function emit(event){if(!abandoned&&!failure)controller.enqueue(encoder.encode('data: '+JSON.stringify(event)+'\n\n'));}
   function text(value){if(value)emit({choices:[{delta:{content:value}}]});}
   function event(value){
    if(runtime.protocol==='codex'){
     if(value.type==='item.completed'&&value.item?.type==='agent_message')lastMessage=value.item.text||'';
     if(value.type==='turn.completed'){completed=true;usage=value.usage;}
     if(['turn.failed','error'].includes(value.type))throw fail('Codex 执行失败，请在 Codex 中检查登录、额度和服务状态',502);
    }else if(runtime.protocol==='deepseek'){
     if(value.type==='error')throw fail('DeepSeek Harness 执行失败，请在对应工具中检查模型、登录与额度',502);
     if(value.type==='status'&&value.phase==='step_end'){
      const input=value.usage?.inputTokens,output=value.usage?.outputTokens;
      if(value.truncated||![input,output].every(n=>Number.isSafeInteger(n)&&n>=0))usageComplete=false;
      else usage={input_tokens:(usage?.input_tokens||0)+input,output_tokens:(usage?.output_tokens||0)+output};
     }
     if(value.type==='final'){lastMessage=typeof value.text==='string'?value.text:'';completed=true;if(!usageComplete)usage=undefined;}
    }else{
     if(value.type==='stream_event'&&value.event?.type==='content_block_delta'&&value.event.delta?.type==='text_delta'){
      const delta=value.event.delta.text||'';streamed+=delta;text(delta);
     }
     if(value.type==='result'){
      if(runtime.protocol==='workbuddy'&&value.is_error&&Array.isArray(value.errors)&&value.errors.some(error=>typeof error==='string'&&/authentication required|unauthorized|please.{0,30}login|登录/i.test(error)))throw fail('WorkBuddy 后台程序尚未登录，请先在其命令行中完成登录；桌面端登录不代表后台已登录',502);
      if(value.is_error||value.subtype!=='success')throw fail(`${runtime.protocol==='workbuddy'?'WorkBuddy':'Claude Code'} 执行失败，请在对应工具中检查登录、额度和服务状态`,502);
      lastMessage=typeof value.result==='string'?value.result:'';usage=value.usage;completed=true;
     }
    }
   }
   child.stdout.setEncoding('utf8');child.stderr.setEncoding('utf8');
   child.stderr.on('data',chunk=>{if(stderr.length<8192)stderr+=chunk.slice(0,8192-stderr.length);});
   child.stdout.on('data',chunk=>{
    if(failure)return;
    try{
     receivedBytes+=Buffer.byteLength(chunk);if(receivedBytes>maxBytes*3+1024*1024)throw fail('runtime 回复过大，请缩小任务范围',502);
     if(runtime.protocol==='text'){text(chunk);return;}
     buffer+=chunk;
     if(runtime.protocol!=='openai-json'){
      let index;while((index=buffer.indexOf('\n'))>=0){const line=buffer.slice(0,index).trim();buffer=buffer.slice(index+1);if(line)event(JSON.parse(line));}
     }
    }catch(error){stop(error.statusCode?error:fail('runtime 未返回有效的协议数据，请检查调用方式',502));}
   });
   child.once('error',()=>{failure=fail('无法启动 runtime，请检查程序路径和执行权限',502);});
   child.stdin.on('error',error=>{if(error.code!=='EPIPE')stop(fail('无法向 runtime 发送任务',502));});
   child.once('close',async code=>{
    signal?.removeEventListener('abort',abort);
    await termination;
    try{
     if(!failure&&!completed&&runtime.protocol==='workbuddy'&&/login|log in|auth|credential|登录/i.test(stderr))throw fail('WorkBuddy 后台程序尚未登录，请先在其命令行中完成登录；桌面端登录不代表后台已登录',502);
     if(!failure&&code!==0)failure=fail(/unknown option|unrecognized.{0,30}option|unexpected argument/i.test(stderr)?'runtime 版本不支持当前调用方式，请升级对应工具后重试':/login|log in|auth|credential|unauthorized|登录/i.test(stderr)?'runtime 尚未登录或登录已失效，请先在对应工具中登录':'runtime 运行失败，请在对应工具中检查状态和调用参数',502);
     if(!failure&&runtime.protocol!=='text'){
      if(runtime.protocol==='openai-json'){
       const output=JSON.parse(buffer);lastMessage=output.choices?.[0]?.message?.content;usage=output.usage;
       if(output.choices?.[0]?.finish_reason==='length')throw fail('runtime 回复被截断，请调整模型或缩小任务范围',502);
       completed=typeof lastMessage==='string'&&Boolean(lastMessage.trim());
      }else if(buffer.trim())event(JSON.parse(buffer.trim()));
      if(!completed||!lastMessage?.trim())throw fail('runtime 回复未完成或连接中断，请重试',502);
      if(['claude','workbuddy'].includes(runtime.protocol)&&streamed&&!lastMessage.startsWith(streamed))throw fail('runtime 流式回复与最终结果不一致，请重试',502);
     }
     if(!failure&&runtime.protocol==='text'&&!receivedBytes)throw fail('runtime 未返回有效回复',502);
    }catch(error){failure=error.statusCode?error:fail('runtime 未返回有效的协议数据，请检查调用方式',502);}
    try{await rm(workspace,{recursive:true,force:true});}catch{failure||=fail('runtime 临时任务清理失败，请检查本机存储权限',502);}
    if(!abandoned){
     if(failure)controller.error(failure);
     else{if(runtime.protocol!=='text')text(lastMessage.slice(streamed.length));emit({model:runtime.model||runtime.id,choices:[{delta:{},finish_reason:'stop'}],...(usage?{usage}:{})});controller.close();}
    }
    active.delete(entry);settled();
   });
   child.stdin.end(input);if(signal?.aborted)abort();
   return new Response(stream,{headers:{'content-type':'text/event-stream'}});
  }catch(error){if(workspace)await rm(workspace,{recursive:true,force:true}).catch(()=>{});active.delete(entry);settled();throw error;}
 }
 return {discover,status,models,request,async close(){disposed=true;const entries=[...active];for(const entry of entries)entry.stop();await Promise.all(entries.map(entry=>entry.done));}};
}
