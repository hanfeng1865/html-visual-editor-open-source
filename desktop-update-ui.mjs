export function updateButtonView({phase='idle',progress=0,error='',info,integrated=true,checking=false}={}){
 const visible=integrated&&['available','downloading','downloaded','installing'].includes(phase);
 const disabled=checking||phase==='downloading'||phase==='installing';
 const label=phase==='downloading'?`正在下载 ${Math.round((Number(progress)||0)*100)}%`:phase==='installing'?'正在重启更新…':phase==='downloaded'?'重启完成更新':error?'更新失败 · 重试':'发现新版本 · 一键更新';
 return {visible,disabled,label,title:[info?.version?`新版本 ${info.version}`:'',phase==='downloaded'?'点击后安装并重新打开客户端':'点击后下载、安装并重新打开客户端'].filter(Boolean).join(' · ')};
}

export function installDesktopUpdateUI({bridge=window.desktopUpdates}={}){
 if(!bridge)return;
 const actions=document.querySelector('.license-account-actions');if(!actions)return;
 const control=document.createElement('div');control.id='desktop-update-control';control.hidden=true;
 const button=document.createElement('button');button.id='desktop-update-button';button.type='button';
 const icon=document.createElement('span');icon.className='desktop-update-icon';icon.textContent='↑';icon.setAttribute('aria-hidden','true');
 const label=document.createElement('span');label.id='desktop-update-label';label.setAttribute('aria-live','polite');button.append(icon,label);
 const message=document.createElement('div');message.id='desktop-update-message';message.hidden=true;
 const detail=document.createElement('span');detail.setAttribute('role','status');
 const dismiss=document.createElement('button');dismiss.type='button';dismiss.textContent='×';dismiss.setAttribute('aria-label','关闭更新提示');dismiss.onclick=()=>{message.hidden=true;};message.append(detail,dismiss);
 control.append(button);actions.prepend(control);document.getElementById('license-account-bar').after(message);
 const overlay=document.createElement('div');overlay.id='desktop-update-overlay';overlay.hidden=true;overlay.setAttribute('role','status');overlay.innerHTML='<div class="desktop-update-card"><span class="desktop-update-spinner" aria-hidden="true"></span><strong>正在安装更新</strong><p>完成后会自动重新打开客户端</p></div>';document.body.append(overlay);
 let current={},pending=false,eventReceived=false,lastError='';
 function render(state){
  current=state;const view=updateButtonView(state);control.hidden=!view.visible;button.disabled=pending||view.disabled;label.textContent=view.label;button.title=view.title;button.dataset.phase=state.phase;
  button.style.setProperty('--update-progress',`${Math.round((Number(state.progress)||0)*100)}%`);
  overlay.hidden=state.phase!=='installing';document.querySelector('.editor-shell').inert=!overlay.hidden;
  if(state.error!==lastError){lastError=state.error||'';detail.textContent=lastError;message.hidden=!lastError;}
 }
 button.onclick=async()=>{
  if(pending)return;pending=true;render(current);message.hidden=true;
  try{await bridge.update();}catch(error){detail.textContent=error.message||'无法启动更新，请重试。';message.hidden=false;}finally{pending=false;render(current);}
 };
 const unsubscribe=bridge.onState(state=>{eventReceived=true;render(state);});
 bridge.getStatus().then(state=>{if(!eventReceived)render(state);}).catch(()=>{});
 window.addEventListener('pagehide',()=>unsubscribe?.(),{once:true});
 return {render};
}
