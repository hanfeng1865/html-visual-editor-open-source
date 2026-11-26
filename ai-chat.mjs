// Conversation and mode are scoped to the currently opened project and page.
export function createAIChat({input,log,storageKey,markdown}) {
  const historyPanel=log.closest('#ai-chat-history');
  let messages=[],mode='edit',onTask=()=>{},taskBusy=false;
  try {
    const saved=JSON.parse(localStorage.getItem(storageKey)||'{}');
    messages=(Array.isArray(saved.messages)?saved.messages:[]).filter(item=>item && ['user','assistant'].includes(item.role) && typeof item.content==='string').slice(-40).map(item=>({...item,id:item.id||crypto.randomUUID(),mode:item.mode||'edit',content:item.content.slice(0,100000),pending:false,status:item.pending?'interrupted':item.status}));
    input.value=typeof saved.input==='string'?saved.input.slice(0,12000):'';
  }catch{}
  function save(){
    let size=0;const retained=[];
    for(const item of [...messages].reverse()){size+=item.content.length+500;if(size>400000)break;retained.unshift(item);}
    try{localStorage.setItem(storageKey,JSON.stringify({messages:retained,input:input.value}));}catch{}
  }
  function render(forceBottom=false){
    const scrollTop=log.scrollTop,atBottom=log.scrollHeight-scrollTop-log.clientHeight<60;
    log.replaceChildren();log.hidden=!messages.length;
    if(historyPanel)historyPanel.hidden=!messages.length;
    for(const item of messages){
      const row=document.createElement('article'),name=document.createElement('b'),text=document.createElement('div');
      row.className=`ai-chat-message ${item.role}`;row.dataset.pending=String(!!item.pending);row.dataset.messageId=item.id;
      name.textContent=(item.role==='user'?'你':'AI')+' · '+({discuss:'讨论',task:'任务草稿',edit:'修改'}[item.mode]||'修改');
      text.className='ai-chat-content';
      if(item.role==='assistant' && markdown)text.innerHTML=markdown(item.content||'正在回复…');else text.textContent=item.content;
      if(item.status){const status=document.createElement('small');status.className='ai-chat-duration';status.textContent={stopped:'已停止 · 上方为未完成回复',failed:'回复失败',interrupted:'回复已中断，请重新发送'}[item.status]||item.status;text.append(status);}
      const meta=document.createElement('div');meta.className='ai-chat-meta';
      if(item.role==='assistant' && Number.isFinite(item.durationMs) && item.durationMs>=0){
        const duration=document.createElement('small');duration.className='ai-chat-duration';duration.textContent=`用时 ${Math.floor(item.durationMs/1000)} 秒`;meta.append(duration);
      }
      if(item.role==='assistant' && item.mode==='discuss' && !item.pending && !item.status && item.content){
        const button=document.createElement('button');button.type='button';button.className='ai-secondary';button.dataset.aiDiscussionTask=item.id;button.textContent='整理为修改任务 →';button.disabled=taskBusy;button.onclick=()=>onTask(item.id);meta.append(button);
      }
      if(meta.childNodes.length)text.append(meta);
      row.append(name,text);log.append(row);
    }
    log.scrollTop=forceBottom||atBottom?log.scrollHeight:scrollTop;
  }
  input.addEventListener('input',save);render();
  return {
    value:()=>input.value.trim(),mode:()=>mode,
    setMode(value){mode=value==='edit'?'edit':'discuss';save();},
    message(id){return messages.find(item=>item.id===id);},
    history(untilId){const end=untilId?messages.findIndex(item=>item.id===untilId)+1:messages.length;return messages.slice(0,end).filter(item=>item.content.trim()&&!item.pending&&!item.status).slice(-12).map(({role,content,mode})=>({role,content:content.length<=12000?content:content.slice(0,5900)+'\n[长回复中段已省略；以下为末尾结论，必要时请用户补充中段]\n'+content.slice(-5900),mode}));},
    add(role,content,{durationMs,mode:messageMode=mode,pending=false}={}){const item={id:crypto.randomUUID(),role,mode:messageMode,content:content.slice(0,role==='assistant'?100000:12000),pending};if(role==='assistant' && Number.isFinite(durationMs)&&durationMs>=0)item.durationMs=durationMs;messages.push(item);messages=messages.slice(-40);save();render(true);return item.id;},
    update(id,content,options={}){const item=messages.find(item=>item.id===id);if(!item)return;item.content=content.slice(0,100000);Object.assign(item,options);save();render();},
    setInput(value){input.value=value;save();input.dispatchEvent(new Event('input',{bubbles:true}));},
    clearInput(){input.value='';save();},
    onTask(callback){onTask=callback;render();},
    setTaskBusy(value){taskBusy=value;render();},
  };
}
