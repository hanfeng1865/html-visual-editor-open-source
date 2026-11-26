import {flowchartSections} from './requirements-flowchart-document.mjs';

const parse=html=>new DOMParser().parseFromString(html||'','text/html');
const ignored='script,style,template,svg,iframe,object,embed,img,link,meta';
const summaryTags=new Set(['H1','H2','H3','H4','H5','H6','P','UL','OL','LI','DL','DT','DD','STRONG','EM','B','I','BR','BLOCKQUOTE']);
// Rebuild explanatory text without copying attributes or active HTML into the host.
function safeSummary(node){
 if(node.nodeType===3)return document.createTextNode(node.textContent);
 if(node.nodeType!==1||node.matches(ignored))return document.createDocumentFragment();
 const copy=document.createElement(summaryTags.has(node.tagName)?node.localName:'div');
 for(const child of node.childNodes)copy.append(safeSummary(child));
 return copy;
}
function documentNotes(doc){
 const root=doc.querySelector('[data-editor-component="diagram"]'),before=document.createDocumentFragment(),after=document.createDocumentFragment();
 if(!root)return {before,after};
 const omitted=new Set([...root.querySelectorAll('[data-flowchart-section]')].filter(node=>!node.parentElement.closest('[data-flowchart-section]')));
 // Legacy documents can place a heading and its rules beside the canvas.
 for(const svg of root.querySelectorAll('svg')){
  if(svg.closest('[data-flowchart-section]'))continue;
  let node=svg;
  while(node.parentElement&&node.parentElement!==root&&node.parentElement.querySelectorAll('svg').length===1&&!node.parentElement.querySelector('[data-flowchart-section]'))node=node.parentElement;
  omitted.add(node);
  if(node===svg||!node.querySelector('h1,h2,h3,h4,h5,h6')){
   const previous=node.previousElementSibling,hasHeading=previous?.matches('h2,h3,h4,h5,h6');
   if(hasHeading)omitted.add(previous);
   if(node===svg||hasHeading)for(let next=node.nextElementSibling;next&&next.matches('p,ul,ol,dl,figcaption');next=next.nextElementSibling)omitted.add(next);
  }
 }
 let seenChart=false;
 function visit(node){
  if(omitted.has(node)){seenChart=true;return;}
  if(node.nodeType===1&&[...omitted].some(item=>node.contains(item))){for(const child of node.childNodes)visit(child);return;}
  if(node.textContent?.trim())(seenChart?after:before).append(safeSummary(node));
 }
 for(const node of root.childNodes)visit(node);
 return {before,after};
}

export function createFlowchartPreview({onView=()=>{}}={}){
 const element=document.createElement('div');element.className='rp-flowchart-cards';element.style.cssText='display:grid;gap:16px;min-width:0';
 const intro=document.createElement('div'),cards=document.createElement('div'),notes=document.createElement('div');
 intro.className=notes.className='rp-flowchart-document-notes';
 for(const block of [intro,notes])block.style.cssText='line-height:1.75;overflow-wrap:anywhere';
 cards.style.cssText='display:grid;gap:16px;min-width:0';element.append(intro,cards,notes);
 const entries=new Map();let shownHTML=null;
 function upsert(section){
  let entry=entries.get(section.index);
  if(!entry){
   const card=document.createElement('section'),head=document.createElement('header'),heading=document.createElement('h3'),button=document.createElement('button'),copy=document.createElement('button'),actions=document.createElement('div'),feedback=document.createElement('p'),frame=document.createElement('iframe');
   card.className='rp-flowchart-card';card.dataset.flowchartIndex=String(section.index);card.style.cssText='overflow:hidden;border:1px solid #dce3ed;border-radius:10px;background:#fff;min-width:0';
   head.style.cssText='display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:16px;padding:12px 16px;border-bottom:1px solid #e6eaf0';
   heading.style.cssText='margin:0;font-size:15px;line-height:1.5';button.type='button';button.textContent='放大查看';button.style.cssText='flex-shrink:0;padding:7px 12px;border:1px solid #cbd5e1;border-radius:6px;background:#fff;color:#245bb3;cursor:pointer';
   actions.style.cssText='display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;flex-shrink:0';copy.type='button';copy.textContent='复制为图片';copy.style.cssText=button.style.cssText;
   feedback.setAttribute('role','status');feedback.hidden=true;feedback.style.cssText='margin:0;padding:8px 16px;font-size:13px;line-height:1.5';
   frame.className='rp-flowchart-preview';frame.title=section.index===0?'需求流程图':`需求流程图 ${section.index+1}`;frame.setAttribute('sandbox','allow-same-origin');frame.style.cssText='display:block;border:0;width:100%;height:clamp(320px,55vh,620px);background:#fff';
   actions.append(copy,button);head.append(heading,actions);card.append(head,feedback,frame);entry={card,heading,frame,section:null,scroll:{x:0,y:0}};entries.set(section.index,entry);
   frame.onload=()=>{
    const view=frame.contentWindow;if(!view)return;
    view.scrollTo(entry.scroll.x,entry.scroll.y);
    view.addEventListener('scroll',()=>{entry.scroll={x:view.scrollX,y:view.scrollY};},{passive:true});
   };
   button.onclick=()=>onView({...entry.section});
   copy.onclick=async()=>{
    if(copy.disabled)return;copy.disabled=true;copy.textContent='正在复制…';feedback.hidden=false;feedback.textContent='正在准备完整图片…';feedback.style.color='#475569';
    try{
     if(!navigator.clipboard?.write||!globalThis.ClipboardItem)throw new Error('当前浏览器不支持复制图片，请使用新版浏览器打开编辑器。');
     const html=entry.section.html;
     const image=(async()=>{
      const response=await fetch('/api/requirements-planner/flowchart-image',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({html})});
      if(!response.ok){const value=await response.json().catch(()=>({}));throw new Error(value.error||'图片生成失败，请重试。');}
      if(!response.headers.get('content-type')?.startsWith('image/png'))throw new Error('未收到图片，请重试。');
      return response.blob();
     })();
     // Start clipboard.write during the click gesture, even while PNG rendering is pending.
     image.catch(()=>{});
     await navigator.clipboard.write([new ClipboardItem({'image/png':image})]);
     feedback.textContent='已复制图片，可在微信中粘贴发送。';feedback.style.color='#15803d';
    }catch(error){feedback.textContent='未能复制图片：'+(error.name==='NotAllowedError'?'请允许浏览器访问剪贴板后重试。':error.message);feedback.style.color='#b91c1c';}
    finally{copy.disabled=false;copy.textContent='复制为图片';}
   };
   const next=[...entries].filter(([index])=>index>section.index).sort(([a],[b])=>a-b)[0]?.[1].card;cards.insertBefore(card,next||null);
  }
  entry.heading.textContent=section.title;
  if(entry.section?.html!==section.html){entry.scroll={x:0,y:0};entry.frame.srcdoc=section.html;}
  entry.section=section;
 }
 function show(flowchart){
  const html=typeof flowchart==='string'?flowchart:flowchart?.html||'';
  if(html===shownHTML)return;shownHTML=html;
  const doc=parse(html),sections=flowchartSections(doc),wanted=new Set(sections.map(section=>section.index));
  for(const [index,entry]of entries)if(!wanted.has(index)){entry.card.remove();entries.delete(index);}
  for(const section of sections)upsert(section);
  const summary=documentNotes(doc);intro.replaceChildren(summary.before);notes.replaceChildren(summary.after);intro.hidden=!intro.textContent.trim();notes.hidden=!notes.textContent.trim();
 }
 function part({index,title,html}={}){
  if(!Number.isInteger(index)||index<0||typeof html!=='string')return false;
  const sections=flowchartSections(parse(html)),section=sections.length===1?sections[0]:sections[index];
  if(!section)return false;
  upsert({index,title:title||section.title,html:section.html});return true;
 }
 function reset(){shownHTML=null;entries.clear();cards.replaceChildren();intro.replaceChildren();notes.replaceChildren();}
 return {element,show,part,reset,get count(){return entries.size;}};
}
