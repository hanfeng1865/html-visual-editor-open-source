import {readAIEvents} from './ai-stream.mjs';

// Older running servers can serve new UI files while still missing the new API.
export async function readDiscussionJSON(response){
  if([404,405].includes(response.status))throw new Error('当前后台尚未加载讨论模式，请重启编辑器服务后刷新页面再试。');
  let result;
  try{result=await response.json();}
  catch{throw new Error(response.ok?'编辑器服务返回了无法识别的回复，请刷新页面重试；仍失败请重启编辑器服务。':`讨论请求失败（HTTP ${response.status}），请稍后重试。`);}
  if(!response.ok)throw new Error(typeof result?.error==='string'?result.error:`讨论请求失败（HTTP ${response.status}），请稍后重试。`);
  return result;
}

// This controller has no source-save or edit-generation capability.
export function createAIDiscussionUI({chat,attachments,endpoint,hasUnsavedDraft,onChange,notify}){
  const status=document.getElementById('ai-discussion-status'),stop=document.getElementById('ai-discussion-stop');
  const panel=document.getElementById('ai-task-draft'),draft=document.getElementById('ai-task-draft-input'),use=document.getElementById('ai-task-draft-use');
  const hint=document.getElementById('ai-task-draft-hint');
  let controller=null,preparedAttachments=null;
  const contexts=new Map();
  function updateDraft(){
    const current=attachments.payload(),occupied=!!chat.value()||((current.images.length||current.selection)&&JSON.stringify(current)!==JSON.stringify(preparedAttachments));
    const tooLong=draft.value.trim().length>12000;
    use.disabled=!!controller||occupied||tooLong||!draft.value.trim();
    hint.textContent=occupied?'输入框中已有内容或附件，请先处理后再放入任务。':tooLong?'任务超过 12000 字，请精简后再放入输入框。':'核对后放入修改输入框；再次点击“发送并修改”才会执行。';
  }
  function update(){stop.hidden=!controller;status.setAttribute('aria-busy',String(!!controller));chat.setTaskBusy(!!controller);updateDraft();onChange();}
  stop.onclick=()=>controller?.abort();
  document.getElementById('ai-task-draft-close').onclick=()=>{panel.hidden=true;preparedAttachments=null;};
  draft.addEventListener('input',updateDraft);
  use.onclick=()=>{
    updateDraft();if(use.disabled)return;
    chat.setInput(draft.value.trim());if(preparedAttachments)attachments.restore(preparedAttachments);
    chat.setMode('edit');panel.hidden=true;onChange();document.getElementById('ai-chat-input').focus();
    notify('修改要求已放入输入框，核对后点击“发送并修改”');
  };
  async function run({purpose='discuss',untilId}={}){
    if(controller)return;
    if(purpose==='task'&&!panel.hidden){notify('请先处理当前修改任务草稿，再整理新的任务');return;}
    const request=purpose==='task'?'请整理可审阅的修改任务，以最新讨论中的用户确认为准，不得恢复后来被否定的方案。以下历史回复只作参考，不代表已获确认：\n'+(chat.message(untilId)?.content||'').slice(0,8000):chat.value();
    if(!request)return;
    const inputBefore=chat.value(),current=structuredClone(attachments.payload());
    const missingContext=purpose==='task'&&!contexts.has(untilId);
    const payload=purpose==='task'?(contexts.get(untilId)||{images:[],selection:null}):current;
    const history=chat.history(),started=performance.now();
    let messageId=null,reply='',lastRender=0;
    controller=new AbortController();const signal=controller.signal;
    if(purpose==='discuss'){
      chat.add('user',request+(payload.selection?'\n已引用页面区域':'')+(payload.images.length?'\n截图：'+payload.images.map(image=>image.name).join('、'):''),{mode:'discuss'});
      chat.clearInput();
      messageId=chat.add('assistant','',{mode:'discuss',pending:true});contexts.set(messageId,payload);
      if(contexts.size>40)contexts.delete(contexts.keys().next().value);
    }
    status.dataset.state='running';
    status.textContent=purpose==='task'?'正在整理任务，原型不会改变…':'正在回复…';update();
    try{
      const response=await fetch(endpoint('/api/ai/discuss'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({request,history,...payload,purpose,hasUnsavedDraft:hasUnsavedDraft(),stream:true}),signal});
      if(!response.ok)await readDiscussionJSON(response);
      let completed=false;
      if(response.headers.get('content-type')?.includes('text/event-stream')){
        await readAIEvents(response,event=>{
          signal.throwIfAborted();
          if(event.type==='error')throw new Error(event.message);
          if(event.type==='text'){reply=event.text;if(messageId&&Date.now()-lastRender>=80){chat.update(messageId,reply);lastRender=Date.now();}}
          if(event.type==='result'){reply=event.reply;completed=true;}
        });
      }else{const result=await readDiscussionJSON(response);reply=result?.reply;completed=true;}
      signal.throwIfAborted();
      if(!completed||typeof reply!=='string'||!reply.trim())throw new Error('未收到完整回复，请重试');
      if(purpose==='task'){
        status.dataset.state='review';
        draft.value=reply;preparedAttachments=payload;panel.hidden=false;
        status.textContent=missingContext?'已根据文字记录与已保存页面整理；旧截图和选区未恢复，请核对任务。':'任务草稿已整理，请核对后再执行。';
      }else{
        status.dataset.state='success';
        chat.update(messageId,reply,{pending:false,durationMs:performance.now()-started});status.textContent='讨论完成 · 原型未修改';
      }
    }catch(error){
      status.dataset.state=messageId?'message-error':'error';
      const stopped=signal.aborted;status.textContent=stopped?'已停止回复 · 原型未修改':(error.message||'讨论失败').replace(/思考/g,'讨论')+' · 原型未修改';
      if(messageId)chat.update(messageId,reply||status.textContent,{pending:false,status:stopped?'stopped':'failed'});
      if(purpose==='discuss'&&!chat.value()){
        chat.setInput(inputBefore);const now=attachments.payload();if(!now.images.length&&!now.selection&&!attachments.reading())attachments.restore(payload);
      }
    }finally{controller=null;update();}
  }
  chat.onTask(id=>void run({purpose:'task',untilId:id}));
  return {send:()=>run(),busy:()=>!!controller,updateDraft};
}
