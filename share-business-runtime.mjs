import {readFileSync} from 'node:fs';
import {dockSharedReader} from './shared-reader-dock.mjs';
import {normalizeDiagramDocument} from './diagram-presentation.mjs';
import {openDiagramReader} from './diagram-reader.mjs';

const styles=readFileSync(new URL('./diagram.css',import.meta.url),'utf8')+`
body.share-has-business-library{box-sizing:border-box;padding-top:48px}
#share-business-toolbar{position:fixed;inset:0 0 auto;height:48px;box-sizing:border-box;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 16px;border-bottom:1px solid #dce3ed;background:#f8fafc;color:#67778b;z-index:2147482999;font:12px system-ui,-apple-system,"Microsoft YaHei",sans-serif}
#share-business-toolbar button{font:500 13px system-ui,sans-serif;padding:7px 12px;background:#fff;border:1px solid #c5d4e9;border-radius:6px;color:#245eaf;cursor:pointer}
#share-business-toolbar button:focus-visible{outline:2px solid #2864c5;outline-offset:2px}
body.share-has-business-library .diagram-reader-docked,body.share-has-business-library .shared-note-reader{top:56px}
body.share-has-business-library .diagram-reader-divider{top:56px}
#share-business-library{font:14px/1.6 system-ui,-apple-system,"Microsoft YaHei",sans-serif}
#share-business-library *{box-sizing:border-box}
#share-business-library button:focus-visible{outline:2px solid #2864c5;outline-offset:2px}
@media(max-width:700px){body.share-has-business-library .diagram-reader-docked,body.share-has-business-library .shared-note-reader,body.share-has-business-library .diagram-reader-divider{top:auto}}
`;

// The toolbar belongs to the outer preview, including pages with no annotations.
export function mountBusinessDiagrams(doc,{diagrams,entry},readers){
 const win=doc.defaultView,outer=win.frameElement?.id==='share-page-frame'?win.parent.document:doc;
 const style=outer.createElement('style');style.textContent=readers.styles;
 const toolbar=outer.createElement('header');toolbar.id='share-business-toolbar';
 const hint=outer.createElement('span');hint.textContent='项目预览 · 只读分享';
 const button=outer.createElement('button');button.type='button';button.id='share-business-diagrams-button';button.textContent='业务逻辑图'+(diagrams.length?`（${diagrams.length}）`:'');button.setAttribute('aria-haspopup','dialog');
 toolbar.append(hint,button);
 const library=outer.createElement('dialog');library.id='share-business-library';library.className='business-library-dialog';library.setAttribute('aria-labelledby','share-business-library-heading');
 library.innerHTML='<header class="business-library-head"><div><span>项目业务流程 · 只读</span><h2 id="share-business-library-heading">业务逻辑图</h2></div><button type="button" aria-label="关闭业务图解列表">×</button></header><div class="business-library-content"><div class="business-library-actions"><p>查看整个项目已保存的业务流程；局部功能图仍在右侧逻辑说明中。</p></div><div data-records></div></div>';
 const records=library.querySelector('[data-records]');let viewer=null;
 const text=(tag,className,value)=>{const node=outer.createElement(tag);node.className=className;node.textContent=value;return node;};
 function showList(){if(!library.open)library.showModal();}
 function showDiagram(diagram){
  library.close();
  for(const reader of outer.querySelectorAll('.diagram-reader-docked[open],.shared-note-reader[open]'))reader.close();
  viewer=readers.openDiagramReader({diagram,opener:button});
  const back=text('button','','返回图解列表');back.type='button';
  back.onclick=()=>{viewer.close();showList();};
  const header=viewer.querySelector('.diagram-head');header.insertBefore(back,header.lastElementChild);back.style.marginLeft='auto';back.style.marginRight='12px';
 }
 if(!diagrams.length){const empty=text('div','business-library-empty','');empty.append(text('h3','','暂未分享业务逻辑图'),text('p','','项目中保存业务图解后，会自动出现在这里。'));records.append(empty);}
 for(const diagram of diagrams){
  const row=text('article','business-library-record',''),info=text('div','business-library-record-info','');
  const entries=diagram.entries||[],current=entries.some(item=>item.split('#')[0]===entry);
  info.append(text('span','business-library-help',current?(entries.length>1?`包含当前页面 · 共 ${entries.length} 个页面`:'当前页面'):(entries.length>1?`其他业务 · 共 ${entries.length} 个页面`:'其他页面')),text('h3','',diagram.title||'业务图解'));
  const view=text('button','','查看图解');view.type='button';view.onclick=()=>showDiagram(diagram);row.append(info,view);records.append(row);
 }
 button.onclick=showList;
 library.querySelector('.business-library-head>button').onclick=()=>library.close();
 library.addEventListener('close',()=>button.focus({preventScroll:true}));
 outer.head.append(style);outer.body.classList.add('share-has-business-library');outer.body.append(toolbar,library);
 outer.defaultView.dispatchEvent(new outer.defaultView.Event('resize'));
 win.addEventListener('pagehide',()=>{
  if(viewer?.open)viewer.close();if(library.open)library.close();
  toolbar.remove();library.remove();style.remove();outer.body.classList.remove('share-has-business-library');
  outer.defaultView.dispatchEvent(new outer.defaultView.Event('resize'));
 },{once:true});
}

export function businessDiagramsScript(value){
 const data=JSON.stringify(value).replace(/</g,'\\u003c'),css=JSON.stringify(styles).replace(/</g,'\\u003c');
 const helpers=[dockSharedReader,normalizeDiagramDocument,openDiagramReader].map(fn=>fn.toString()).join('\n');
 return `<script>(()=>{${helpers}\n(${mountBusinessDiagrams.toString()})(document,${data},{openDiagramReader,styles:${css}});})();</script>`;
}
