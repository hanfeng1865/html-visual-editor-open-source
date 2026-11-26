// Project-level library; local annotation diagrams keep their existing entry points.
export function installBusinessDiagramLibrary({endpoint,getProject,getDocument,diagrams,notify=()=>{}}){
 const dialog=document.createElement('dialog');dialog.id='business-diagram-library';dialog.className='business-library-dialog';dialog.setAttribute('aria-labelledby','business-library-heading');
 dialog.innerHTML=`<header class="business-library-head"><div><span>项目业务流程</span><h2 id="business-library-heading">业务逻辑图</h2></div><button type="button" data-close aria-label="关闭业务图解列表">×</button></header><div class="business-library-content"><section data-list><div class="business-library-actions"><p>统一查看整个业务的流程；局部功能图仍在右侧逻辑说明中。</p><button type="button" class="primary" data-new>＋ 新建业务图解</button></div><button type="button" data-resume hidden>继续查看当前图解</button><p data-status role="status" aria-live="polite"></p><div data-records></div></section><form data-form hidden><div class="business-form-heading"><h3>新建业务图解</h3><button type="button" data-back>返回图解列表</button></div><label>图解名称<input name="name" maxlength="100" required placeholder="例如：租赁管理业务全流程"></label><fieldset><legend>梳理范围</legend><div class="business-scope-options"><label><input type="radio" name="scope" value="current" checked> 当前页面</label><label><input type="radio" name="scope" value="multiple"> 多个页面</label></div><p data-current></p><div data-pages hidden></div><p class="business-library-help">跨页面时一起梳理页面之间的衔接；没有明确依据的规则会列为待确认。</p></fieldset><label>主要图型<select name="type"><option value="flowchart">流程图</option><option value="swimlane">泳道图</option><option value="architecture">架构图</option><option value="sequence">时序图</option></select></label><label>想讲清楚什么？<textarea name="request" rows="4" required placeholder="例如：梳理从查询账单到新增、修改、保存的完整流程，标明关键条件和结果。"></textarea></label><p data-error role="alert"></p><div class="business-form-footer"><button type="button" data-back>取消</button><button type="submit" class="primary">生成业务图解</button></div></form></div>`;
 document.body.append(dialog);
 const $=selector=>dialog.querySelector(selector),list=$('[data-list]'),form=$('[data-form]'),status=$('[data-status]'),records=$('[data-records]');
 let pages=[],items=[],sequence=0,opening=false,removing=false,opener=null;
 const text=(tag,className,value)=>{const node=document.createElement(tag);node.className=className;node.textContent=value;return node;};
 async function read(path,id){const url=new URL(endpoint(path),location.href);if(id)url.searchParams.set('id',id);const response=await fetch(url,{cache:'no-store'}),value=await response.json();if(!response.ok)throw new Error(value.error||'读取业务图解失败');return value;}
 const pageName=entry=>pages.find(page=>page.entry===entry)?.title||entry;
 const currentEntry=()=>{
  const entry=getProject().entry,doc=getDocument?.();let view=entry+(doc?.location.hash||'');
  // Some menus switch the visible view without updating the address fragment.
  for(const link of doc?.querySelectorAll('nav a[aria-current="page"][href], aside a[aria-current="page"][href], [role="navigation"] a[aria-current="page"][href]')||[]){
   let url;try{url=new URL(link.getAttribute('href'),doc.location.href);}catch{continue;}
   if(url.origin===doc.location.origin&&url.pathname===doc.location.pathname){view=entry+url.hash;break;}
  }
  return pages.some(page=>page.entry===view)?view:entry;
 };
 function showList(){list.hidden=false;form.hidden=true;$('[data-resume]').hidden=!diagrams.hasWork;$('[data-resume]').textContent=diagrams.busy?'查看生成进度':'继续查看当前图解';}
 function scopeValue(){return form.elements.scope.value;}
 function updateScope(){const multiple=scopeValue()==='multiple';$('[data-pages]').hidden=!multiple;$('[data-current]').hidden=multiple;}
 function showForm(){
  list.hidden=true;form.hidden=false;form.reset();$('[data-error]').textContent='';
  const current=currentEntry();form.elements.name.value=pageName(current).replace(/\s*[·|｜].*$/,'')+'业务全流程';
  $('[data-current]').textContent=pageName(current);$('[data-pages]').replaceChildren();
  pages.forEach(page=>{const label=text('label','business-page-choice',''),input=document.createElement('input');input.type='checkbox';input.value=page.entry;input.checked=page.entry===current;label.append(input,text('span','',page.title));$('[data-pages]').append(label);});
  updateScope();form.elements.name.focus();
 }
 async function openRecord(id,button){
  if(opening||removing)return;opening=true;button.disabled=true;
  try{const record=await read('/api/diagrams/library',id);dialog.close();diagrams.open({mode:'document',savedDiagram:record,businessScope:{kind:record.kind,entries:record.entries,name:record.title,diagramId:record.id,revision:record.revision},request:record.request});}
  catch(error){status.textContent=error.message;}
  finally{opening=false;if(button.isConnected)button.disabled=false;}
 }
 async function removeRecord(record){
  if(opening||removing)return;
  if(diagrams.busy){status.textContent='有图解正在生成，请完成后再删除。';return;}
  if(!confirm(`删除「${record.title}」？\n删除后无法恢复，原页面和其他业务图解会保留。`))return;
  const request=sequence;removing=true;status.textContent='正在删除业务图解…';
  records.querySelectorAll('button').forEach(button=>button.disabled=true);
  try{
   const response=await fetch(endpoint('/api/diagrams/library'),{method:'DELETE',headers:{'content-type':'application/json'},body:JSON.stringify({id:record.id,revision:record.revision})});
   const value=await response.json();if(!response.ok)throw new Error(value.error||'删除业务图解失败，请重试');
   diagrams.forgetBusinessDiagram?.(record.id);
   if(sequence===request){render(items.filter(item=>item.id!==record.id));showList();status.textContent=`已删除「${record.title}」。`;}
   notify(`已删除「${record.title}」`);
  }catch(error){if(sequence===request)status.textContent=error.message;}
  finally{removing=false;records.querySelectorAll('button').forEach(button=>button.disabled=false);}
 }
 function render(values){
  items=values;
  records.replaceChildren();
  if(!items.length){const empty=text('div','business-library-empty','');empty.append(text('h3','','还没有业务图解'),text('p','','点击“新建业务图解”，从当前页面或多个页面开始梳理。'));records.append(empty);return;}
  items.forEach(record=>{const row=text('article','business-library-record',''),info=text('div','business-library-record-info',''),actions=text('div','business-library-record-actions',''),button=text('button','','查看图解'),remove=text('button','danger','删除图解');button.type=remove.type='button';
   info.append(text('span','business-library-help',record.kind==='multiple'?'多个页面 · '+record.entries.length+' 页':'当前页面'),text('h3','',record.title),text('p','business-library-help',record.entries.map(pageName).join('、')));
   button.onclick=()=>openRecord(record.id,button);remove.onclick=()=>removeRecord(record);actions.append(button,remove);row.append(info,actions);records.append(row);
  });
 }
 async function open(){
  if(dialog.open){showList();return;}opener=document.activeElement;showList();records.replaceChildren();status.textContent='正在读取业务图解…';$('[data-new]').disabled=true;dialog.showModal();
  const request=++sequence;
  try{const [items,choices]=await Promise.all([read('/api/diagrams/library'),read('/api/diagrams/pages')]);if(sequence!==request)return;pages=choices;render(items);status.textContent='';$('[data-new]').disabled=!pages.length;}
  catch(error){if(sequence===request)status.textContent=error.message;}
 }
 $('[data-close]').onclick=()=>dialog.close();dialog.addEventListener('close',()=>{sequence++;opener?.focus({preventScroll:true});});
 $('[data-new]').onclick=showForm;dialog.querySelectorAll('[data-back]').forEach(button=>button.onclick=showList);
 form.querySelectorAll('[name=scope]').forEach(input=>input.onchange=updateScope);
 $('[data-resume]').onclick=()=>{dialog.close();diagrams.resume();};
 form.onsubmit=event=>{
  event.preventDefault();const kind=scopeValue(),entries=kind==='current'?[currentEntry()]:[...form.querySelectorAll('[data-pages] input:checked')].map(input=>input.value);
  if(!entries.length){$('[data-error]').textContent='请至少选择一个页面。';return;}
  if(diagrams.busy){$('[data-error]').textContent='已有图解正在生成，请完成后再新建。';return;}
  const name=form.elements.name.value.trim(),request=form.elements.request.value.trim();if(!name||!request){$('[data-error]').textContent='请填写图解名称和业务描述。';return;}
  dialog.close();diagrams.open({mode:'document',type:form.elements.type.value,businessScope:{kind,entries,name},request,autoGenerate:true});
 };
 return {open};
}
