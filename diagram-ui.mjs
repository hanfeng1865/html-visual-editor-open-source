import {createFlowchartPreview} from './requirements-flowchart-preview.mjs';
import {readAIEvents} from './ai-stream.mjs';
import {normalizeDiagramDocument} from './diagram-presentation.mjs';
import {createDiagramManualEditor} from './diagram-manual-editor.mjs';
// Shared generation workspace for inline diagrams and standalone explanations.
export function installDiagramUI({endpoint,getContext,insert,notify=()=>{},onBusyChange=()=>{},onAnnotationSaved=()=>{}}){
 const dialog=document.createElement('dialog');dialog.id='diagram-dialog';dialog.className='diagram-dialog';
 dialog.setAttribute('aria-labelledby','diagram-heading');
 dialog.innerHTML=`<header class="diagram-head"><div><span class="diagram-eyebrow">AI 图解</span><h2 id="diagram-heading">把业务逻辑讲清楚</h2></div><button type="button" data-action="close" aria-label="关闭图解工作区">×</button></header>
 <div class="diagram-workspace"><div class="diagram-controls">
 <label>输出形式<select id="diagram-mode"><option value="component">图解组件 · 插入当前页面</option><option value="document">业务逻辑说明页 · 独立保存</option></select></label>
 <label>主要图型<select id="diagram-type"><option value="flowchart">流程图</option><option value="swimlane">泳道图</option><option value="architecture">架构图</option><option value="sequence">时序图</option></select></label>
 <p id="diagram-scope" class="diagram-help"></p>
 <label for="diagram-request">描述内容或修改意见</label><textarea id="diagram-request" placeholder="例如：梳理员工学习流程，区分日常学习和闯关计划，标出完成条件与待确认规则。"></textarea>
 <p class="diagram-help">参考已保存源码、逻辑说明与已确认需求。当前选区或说明也会随请求提供；页面有未保存修改时，先保存可获得更完整的依据。</p>
 <button type="button" class="primary" data-action="generate">生成预览</button>
 <p id="diagram-status" role="status" aria-live="polite"></p>
 </div><div class="diagram-output"><div id="diagram-empty"><span aria-hidden="true">◇ → ◇</span><h3>先梳理，再成图</h3><p>组件解释局部流程；说明页用总览、关键流程、规则和待确认事项讲清整个业务。</p></div><section id="diagram-progress" class="diagram-progress" hidden aria-labelledby="diagram-progress-heading"><div class="diagram-progress-heading"><span class="diagram-spinner" aria-hidden="true"></span><h3 id="diagram-progress-heading">正在梳理业务与绘制图解</h3><span id="diagram-elapsed"></span></div><p id="diagram-phase" role="status" aria-live="polite"></p><p id="diagram-output-count"></p><div id="diagram-summary" class="diagram-summary"></div><p class="diagram-help">可以关闭窗口继续操作，稍后点击顶部“业务逻辑图”查看进度和结果。</p></section><div id="diagram-preview-pane" class="diagram-preview-pane" hidden><div class="diagram-preview-tools" role="group" aria-label="图解查看方式"><button id="diagram-fit-width" type="button" aria-pressed="true">适合宽度</button><button id="diagram-fit-page" type="button" aria-pressed="false">整页总览</button><div class="diagram-zoom"><button id="diagram-zoom-out" type="button" aria-label="缩小图解">−</button><output id="diagram-zoom-label" aria-live="polite">100%</output><button id="diagram-zoom-in" type="button" aria-label="放大图解">+</button></div><button id="diagram-view-fullscreen" type="button" hidden>全屏查看</button><button id="diagram-edit-manually" type="button">手动编辑</button><button id="diagram-expand" type="button" aria-pressed="false">全屏查看</button></div><div id="diagram-edit-toolbar" class="diagram-edit-toolbar" hidden><p id="diagram-edit-help" role="status">点击选中内容块，双击文字直接修改。修改后点击空白处完成输入。</p><div><button id="diagram-edit-text" type="button" disabled>修改文字</button><button id="diagram-select-parent" type="button" disabled>选择整块</button><button id="diagram-delete-block" type="button" disabled>删除选中块</button><button id="diagram-edit-undo" type="button" disabled>撤销</button><button id="diagram-edit-redo" type="button" disabled>重做</button><button id="diagram-edit-cancel" type="button">取消编辑</button><button id="diagram-edit-save" type="button" class="primary">保存修改</button></div></div><div class="diagram-edit-workarea"><aside id="diagram-shape-library" class="diagram-shape-library" hidden aria-label="流程图编辑工具"><h3>图形库</h3><p>拖到流程图中，或点击后在图内放置</p><div class="diagram-shape-options"><button type="button" data-diagram-tool="select" aria-pressed="true"><span aria-hidden="true">↖</span>选择 / 移动</button><button type="button" data-diagram-tool="process" aria-pressed="false"><span aria-hidden="true">▭</span>处理步骤</button><button type="button" data-diagram-tool="decision" aria-pressed="false"><span aria-hidden="true">◇</span>条件判断</button><button type="button" data-diagram-tool="terminal" aria-pressed="false"><span aria-hidden="true">▢</span>开始 / 结束</button><button type="button" data-diagram-tool="text" aria-pressed="false"><span aria-hidden="true">T</span>文字说明</button><button type="button" data-diagram-tool="connect" aria-pressed="false"><span aria-hidden="true">↗</span>连接节点</button></div><h3>选中内容</h3><label>填充颜色<input id="diagram-node-fill" type="color" value="#dbeafe" disabled></label><label>边框 / 连线<input id="diagram-node-stroke" type="color" value="#64748b" disabled></label><label>连线形状<select id="diagram-edge-route" disabled><option value="orthogonal">折线</option><option value="straight">直线</option></select></label><p>选中图形，拖动四边 + 创建连线<br>直接拖动线段，实时调整走向<br>拖动两端圆点，吸附到其他图形<br>蓝色方点调整每段折线<br>双击连线输入文字，拖动文字调整位置<br>Delete / Backspace 删除<br>⌘ / Ctrl+C 复制；⌘ / Ctrl+V 粘贴<br>⌘ / Ctrl+Z 撤销；Esc 取消</p></aside><div id="diagram-preview-stage" class="diagram-preview-stage"><div id="diagram-preview-canvas"><iframe id="diagram-preview" title="图解生成预览" sandbox="allow-same-origin"></iframe></div></div></div></div></div></div>
 <footer class="diagram-footer"><span id="diagram-result-hint">生成后先预览，再采用。</span><div><button type="button" data-action="new">新建</button><a id="diagram-open" target="_blank" rel="noopener" hidden>打开说明页</a><button type="button" data-action="download" disabled>下载 HTML</button><button type="button" data-action="apply" class="primary" disabled>插入当前页面</button></div></footer>`;
 document.body.append(dialog);
 const divider=document.createElement('div');divider.className='diagram-comparison-divider';
 divider.setAttribute('role','separator');divider.setAttribute('aria-label','调整原页面与图解宽度');
 divider.setAttribute('aria-orientation','vertical');divider.tabIndex=0;divider.title='左右拖动，调整原页面和图解的宽度';
 document.body.append(divider);
 let comparisonRatio=.5;
 function sizeComparison(width){
  const available=Math.max(1,window.innerWidth-24);
  const minimum=Math.min(320,available*.3),maximum=available-minimum;
  const next=Math.max(minimum,Math.min(maximum,width??available*comparisonRatio));
  comparisonRatio=next/available;
  document.body.style.setProperty('--diagram-dock-width',next+'px');
  divider.style.top=dialog.style.getPropertyValue('--diagram-dock-top')||'120px';
  divider.setAttribute('aria-valuemin',String(Math.round(minimum/available*100)));
  divider.setAttribute('aria-valuemax',String(Math.round(maximum/available*100)));
  divider.setAttribute('aria-valuenow',String(Math.round(comparisonRatio*100)));
  divider.setAttribute('aria-valuetext','图解占 '+Math.round(comparisonRatio*100)+'%');
 }
 divider.addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  event.preventDefault();divider.focus();divider.setPointerCapture(event.pointerId);
  document.body.classList.add('is-diagram-resizing');
 });
 divider.addEventListener('pointermove',event=>{
  if(!divider.hasPointerCapture(event.pointerId))return;
  sizeComparison(window.innerWidth-event.clientX-18);
 });
 const stopResizing=()=>document.body.classList.remove('is-diagram-resizing');
 for(const type of ['pointerup','pointercancel','lostpointercapture'])divider.addEventListener(type,stopResizing);
 dialog.addEventListener('close',stopResizing);
 divider.addEventListener('keydown',event=>{
  const available=Math.max(1,window.innerWidth-24);
  let width=available*comparisonRatio;
  if(event.key==='ArrowLeft')width+=32;else if(event.key==='ArrowRight')width-=32;
  else if(event.key==='Home')width=0;else if(event.key==='End')width=available;else return;
  event.preventDefault();sizeComparison(width);
 });
 window.addEventListener('resize',()=>sizeComparison());

 const $=s=>dialog.querySelector(s),mode=$('#diagram-mode'),type=$('#diagram-type'),request=$('#diagram-request'),status=$('#diagram-status'),preview=$('#diagram-preview');
 const generate=$('[data-action="generate"]'),apply=$('[data-action="apply"]'),download=$('[data-action="download"]'),openLink=$('#diagram-open');
 const progress=$('#diagram-progress'),phase=$('#diagram-phase'),summary=$('#diagram-summary'),outputCount=$('#diagram-output-count');
 const previewPane=$('#diagram-preview-pane'),stage=$('#diagram-preview-stage'),canvas=$('#diagram-preview-canvas');
 const layoutWarning=document.createElement('p');layoutWarning.id='diagram-layout-warning';layoutWarning.className='diagram-layout-warning';layoutWarning.hidden=true;layoutWarning.setAttribute('role','status');previewPane.prepend(layoutWarning);
 const cardsPreview=createFlowchartPreview(),cardsStage=document.createElement('div'),viewSwitch=document.createElement('div');
 cardsStage.id='diagram-cards-stage';cardsStage.className='diagram-cards-stage';cardsStage.hidden=true;cardsStage.append(cardsPreview.element);
 viewSwitch.className='diagram-view-switch';viewSwitch.setAttribute('role','group');viewSwitch.setAttribute('aria-label','图解浏览模式');
 viewSwitch.innerHTML='<button id="diagram-show-cards" type="button" aria-pressed="true">逐张查看</button><button id="diagram-show-whole" type="button" aria-pressed="false">整图编辑</button>';
 const previewTools=$('.diagram-preview-tools'),workarea=$('.diagram-edit-workarea');previewTools.prepend(viewSwitch);previewTools.after(cardsStage);
 let cardsView=true;
 function renderPreviewMode(){
  const useCards=cardsView&&!externalView&&!manual;
  viewSwitch.hidden=Boolean(externalView);cardsStage.hidden=!useCards;workarea.hidden=useCards;
  $('#diagram-show-cards').disabled=Boolean(manual);$('#diagram-show-whole').disabled=busy;
  $('#diagram-show-cards').setAttribute('aria-pressed',String(useCards));$('#diagram-show-whole').setAttribute('aria-pressed',String(!useCards));
  for(const control of [$('#diagram-fit-width'),$('#diagram-fit-page'),$('.diagram-zoom')])control.hidden=useCards;
  dialog.classList.toggle('has-diagram-parts',!previewPane.hidden&&useCards&&cardsPreview.count>0);
 }
 function showCards(html){cardsPreview.show({html});cardsView=cardsPreview.count>0;renderPreviewMode();}
 $('#diagram-show-cards').onclick=()=>{if(manual)return;cardsView=true;renderPreviewMode();};
 $('#diagram-show-whole').onclick=()=>{if(busy)return;cardsView=false;renderPreviewMode();scheduleLayout();};
 let fitMode='width',zoom=1,layoutFrame=0;
 function resetPreviewZoom(){fitMode=externalView?'manual':'width';zoom=externalView ? 0.4 : 1;$('#diagram-zoom-label').textContent=externalView?'40%':'100%';$('#diagram-fit-width').setAttribute('aria-pressed',String(!externalView));$('#diagram-fit-page').setAttribute('aria-pressed','false');stage.scrollTo(0,0);}
 function readableNotes(doc,scale){
  let style=doc.getElementById('diagram-readable-notes');
  if(!style){style=doc.createElement('style');style.id='diagram-readable-notes';doc.head.append(style);}
  // Presentation only: keep this outside the component so edits and exported images
  // never save the inverse-zoom font sizes. SVG nodes and labels still scale normally.
  const root='[data-editor-component="diagram"]',prose=':is(p,li,small,figcaption,dt,dd,td,th,blockquote)';
  const css=`${root} ${prose},${root} ${prose} :not(svg):not(svg *){font-size:${18/scale}px!important;line-height:1.75!important}
   ${root} :is(h1,h2,h3,h4,h5,h6){font-size:${20/scale}px!important;line-height:1.4!important}
   ${root} :is(ul,ol,dl){font-size:${18/scale}px!important;max-width:72ch!important;padding-inline-start:${24/scale}px!important;margin-block:${16/scale}px!important}
   ${root} li{margin-block:${10/scale}px!important}
   ${root} [data-flow-notes]{margin-top:${24/scale}px!important;max-width:100%!important}`;
  if(style.textContent!==css)style.textContent=css;
 }
 function layoutPreview(){
  const doc=preview.contentDocument;if(previewPane.hidden||workarea.hidden||!dialog.open||!doc?.querySelector('[data-editor-component="diagram"]'))return;
  const width=Math.max(240,stage.clientWidth-32);preview.style.width=width+'px';
  // Measure authored content without collapsing the focused iframe and scrolling its caret.
  const root=doc.querySelector('[data-editor-component="diagram"]'),view=doc.defaultView;
  const measure=()=>Math.ceil(root.getBoundingClientRect().bottom+view.scrollY+(parseFloat(view.getComputedStyle(doc.body).paddingBottom)||0)+(parseFloat(view.getComputedStyle(doc.body).marginBottom)||0));
  if(fitMode==='width')zoom=1;
  if(fitMode==='page'){
   const available=Math.max(1,stage.clientHeight-32);
   readableNotes(doc,1);zoom=Math.max(.1,Math.min(1,available/measure()));
   // Fixed-size notes can wrap after zooming. Fit their actual displayed height.
   for(let pass=0;pass<12;pass++){
    readableNotes(doc,zoom);const displayed=measure()*zoom;
    if(displayed<=available+.5||zoom<=.1)break;
    zoom=Math.max(.1,zoom*available/displayed);
   }
  }
  readableNotes(doc,zoom);
  // Re-measure after text wraps at its readable size; the last rule must remain reachable.
  const height=measure();
  preview.style.height=height+'px';preview.style.transform=`scale(${zoom})`;canvas.style.width=width*zoom+'px';canvas.style.height=height*zoom+'px';
  $('#diagram-zoom-label').textContent=Math.round(zoom*100)+'%';
  $('#diagram-fit-width').setAttribute('aria-pressed',String(fitMode==='width'));$('#diagram-fit-page').setAttribute('aria-pressed',String(fitMode==='page'));
 }
 function scheduleLayout(){cancelAnimationFrame(layoutFrame);layoutFrame=requestAnimationFrame(layoutPreview);}
 preview.onload=()=>{if(preview.contentDocument){normalizeDiagramDocument(preview.contentDocument);scheduleLayout();}};
 new ResizeObserver(scheduleLayout).observe(stage);
 $('#diagram-fit-width').onclick=()=>{fitMode='width';stage.scrollTo(0,0);scheduleLayout();};
 $('#diagram-fit-page').onclick=()=>{fitMode='page';stage.scrollTo(0,0);scheduleLayout();};
 for(const [id,delta]of [['diagram-zoom-out',-.2],['diagram-zoom-in',.2]])$('#'+id).onclick=()=>{fitMode='manual';zoom=Math.max(.1,Math.min(3,zoom+delta));scheduleLayout();};
 $('#diagram-view-fullscreen').onclick=()=>{const expanded=dialog.classList.toggle('is-viewer-fullscreen');$('#diagram-view-fullscreen').textContent=expanded?'返回对照':'全屏查看';scheduleLayout();};
 $('#diagram-expand').onclick=()=>{if(dialog.classList.contains('is-docked')){dialog.classList.remove('is-docked','is-viewer-fullscreen');dialog.close();dialog.showModal();$('#diagram-view-fullscreen').hidden=true;}const expanded=dialog.classList.toggle('is-preview-expanded');$('#diagram-expand').textContent=expanded?((context?.annotationId||context?.businessScope)?'AI 修改图解':'退出全屏'):'全屏查看';$('#diagram-expand').setAttribute('aria-pressed',String(expanded));scheduleLayout();};
 let candidate=null,busy=false,context=null,initial='',applied=false,opener=null,externalView=null;
 let manual=null,manualOriginal='',manualDirty=false;
 const manualHelp='选中图形，从四边 + 拖到另一个图形即可连线；直接拖动线段调整走向，双击修改文字。Delete / Backspace 删除；⌘ / Ctrl+C 复制，⌘ / Ctrl+V 粘贴。';
 function updateEditSelection(state){
  $('#diagram-delete-block').textContent=state.edge?'删除连线':'删除选中块';$('#diagram-delete-block').disabled=busy||!state.selected;$('#diagram-edit-text').disabled=busy||!state.canEdit;$('#diagram-select-parent').disabled=busy||!state.canExpand;
  $('#diagram-node-fill').disabled=busy||!state.canFill;$('#diagram-node-stroke').disabled=busy||!state.canStyle;$('#diagram-edge-route').disabled=busy||!state.edge;$('#diagram-edge-route').value=state.route||'orthogonal';
  for(const [id,color]of [['diagram-node-fill',state.fill],['diagram-node-stroke',state.stroke]]){const parts=color?.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);if(parts)$('#'+id).value='#'+parts.slice(1).map(n=>Number(n).toString(16).padStart(2,'0')).join('');}
  for(const button of dialog.querySelectorAll('[data-diagram-tool]')){button.disabled=busy;button.setAttribute('aria-pressed',String(button.dataset.diagramTool===state.tool));}
  $('#diagram-edit-help').textContent=state.tool==='connect'?(state.connecting?'已选择起点，请点击终点节点；Esc 取消。':'请依次点击起点和终点节点；Esc 取消。'):state.edge?'双击连线输入文字，拖动文字调整位置；拖动线段调整走向，拖动两端圆点更换连接图形；Esc 取消。':state.tool!=='select'?'连续点击图内空白位置添加图形；按 Esc 或选择“选择 / 移动”结束添加。':(manualDirty?'修改尚未保存。':'')+manualHelp;
 }
 function stopManual(){manual?.destroy();manual=null;manualDirty=false;$('#diagram-edit-toolbar').hidden=true;$('#diagram-shape-library').hidden=true;dialog.classList.remove('is-manual-editing');render();scheduleLayout();}
 function guardManual(){if(!manual)return false;notify('请先保存修改，或点击“取消编辑”后关闭。');return true;}
 $('#diagram-edit-manually').onclick=()=>{
  if(busy||manual||!candidate||externalView?.readOnly)return;
  cardsView=false;renderPreviewMode();scheduleLayout();
  const doc=preview.contentDocument;if(!doc?.querySelector('[data-editor-component="diagram"]'))return;
  manualOriginal=candidate.html;manualDirty=false;
  $('#diagram-edit-toolbar').hidden=false;$('#diagram-shape-library').hidden=false;dialog.classList.add('is-manual-editing');
  $('#diagram-edit-help').textContent='点击选中内容块，双击文字直接修改。修改后点击空白处完成输入。';
  $('#diagram-edit-save').textContent=externalView||context?.businessScope||context?.annotationId?'保存修改':'完成编辑';
  $('#diagram-edit-undo').disabled=$('#diagram-edit-redo').disabled=true;
  manual=createDiagramManualEditor({doc,onSelection:updateEditSelection,onChange:state=>{manualDirty=state.dirty;$('#diagram-edit-undo').disabled=!state.canUndo;$('#diagram-edit-redo').disabled=!state.canRedo;scheduleLayout();}});
  render();
 };
 for(const button of dialog.querySelectorAll('[data-diagram-tool]')){
  const tool=button.dataset.diagramTool;button.onclick=()=>manual?.setTool(tool);
  if(['process','terminal','decision','text'].includes(tool)){
   button.draggable=true;button.title='拖到流程图中添加，也可点击后在图内放置';
   button.ondragstart=event=>{if(!manual||busy){event.preventDefault();return;}event.dataTransfer.effectAllowed='copy';event.dataTransfer.setData('application/x-html-editor-diagram-shape',tool);};
  }
 }
 $('#diagram-node-fill').onchange=event=>manual?.setStyle('fill',event.target.value);
 $('#diagram-node-stroke').onchange=event=>manual?.setStyle('stroke',event.target.value);
 $('#diagram-edge-route').onchange=event=>manual?.setRoute(event.target.value);
 for(const [id,action]of [['diagram-delete-block','remove'],['diagram-edit-text','editText'],['diagram-select-parent','expand'],['diagram-edit-undo','undo'],['diagram-edit-redo','redo']])$('#'+id).onclick=()=>manual?.[action]();
 $('#diagram-edit-cancel').onclick=()=>{if(busy)return;stopManual();preview.srcdoc=manualOriginal;scheduleLayout();};
 $('#diagram-edit-save').onclick=async()=>{
  if(!manual||busy)return;manual.finishText();if(!manualDirty){stopManual();return;}
  busy=true;render();const previous=candidate,wasApplied=applied;
  try{
   if(externalView){
    $('#diagram-edit-help').textContent='正在保存修改，请稍候。其他内容仍在生成时，会等待生成结束后保存。';
    const html=manual.html(),result=await externalView.onSave?.({html});
    candidate={...candidate,title:result?.title||candidate.title,html:result?.html||html};applied=true;
    stopManual();preview.srcdoc=candidate.html;initial=candidate.html;
    $('#diagram-heading').textContent=candidate.title;$('#diagram-result-hint').textContent='修改已保存';
    notify('流程图修改已保存');scheduleLayout();return;
   }
   const scope=context?.businessScope,annotationId=context?.annotationId;
   const identity=scope?.diagramId?{diagramId:scope.diagramId,revision:scope.revision}:annotationId&&context.savedDiagram?{annotationId,original:context.savedDiagram.html}:{id:candidate.id};
   candidate=await post('/api/diagrams/edit',{...identity,html:manual.html()});applied=false;
   const saveOptions={allowLayoutReview:Boolean(candidate.needsLayoutReview)};
   if(scope)await saveBusinessDiagram(saveOptions);else if(annotationId)await saveAnnotationDiagram(saveOptions);
   const html=candidate.html;stopManual();preview.srcdoc=html;initial=html;showCards(html);
   if(scope&&applied)showSavedBusiness();
   if(!scope&&!annotationId){status.textContent='手动修改已保留在预览中，请点击下方按钮采用。';notify('手动修改已完成，请采用预览。');}
   scheduleLayout();
  }catch(error){candidate=previous;applied=wasApplied;$('#diagram-edit-help').textContent='保存失败：'+error.message+'。修改仍保留，可重试或撤销。';}
  finally{busy=false;render();}
 };
 dialog.addEventListener('cancel',event=>{if(manual){event.preventDefault();guardManual();}});
 function render(){
  renderPreviewMode();
  onBusyChange(busy);
  mode.disabled=type.disabled=busy||Boolean(manual);request.disabled=busy||Boolean(manual);generate.disabled=busy||Boolean(manual);$('[data-action="new"]').disabled=busy;
  apply.disabled=download.disabled=busy||!candidate;apply.disabled ||= applied;
  layoutWarning.hidden=!candidate?.needsLayoutReview;
  layoutWarning.textContent=applied?'排版待调整：当前版本已保存，可继续填写修改意见或手动编辑。':'排版待调整：可继续修改或手动编辑，也可先保存当前版本，稍后继续调整。';
  $('#diagram-edit-manually').hidden=Boolean(manual)||Boolean(externalView?.readOnly);$('#diagram-edit-manually').disabled=busy||!candidate;$('#diagram-expand').disabled=busy||Boolean(manual);$('#diagram-expand').hidden=Boolean(externalView);
  $('#diagram-edit-save').disabled=$('#diagram-edit-cancel').disabled=busy;
  preview.inert=busy&&Boolean(manual);
  if(manual){const state=manual.state;for(const control of dialog.querySelectorAll('#diagram-shape-library button,#diagram-shape-library input,#diagram-shape-library select'))control.disabled=busy||(control.id==='diagram-node-fill'&&!state.canFill)||(control.id==='diagram-node-stroke'&&!state.canStyle)||(control.id==='diagram-edge-route'&&!state.edge);for(const [id,enabled]of [['diagram-delete-block',state.selected],['diagram-edit-text',state.canEdit],['diagram-select-parent',state.canExpand],['diagram-edit-undo',state.canUndo],['diagram-edit-redo',state.canRedo]])$('#'+id).disabled=busy||!enabled;}
  if(manual){apply.disabled=true;download.disabled=true;}
  generate.textContent=candidate||initial?'按意见修改预览':'生成预览';
  const linked=Boolean(context?.annotationId||context?.businessScope);
  $('.diagram-eyebrow').textContent=externalView?'需求流程图':'AI 图解';
  $('#diagram-view-fullscreen').hidden=Boolean(externalView)||!dialog.classList.contains('is-docked');
  mode.closest('label').hidden=linked;$('[data-action="new"]').hidden=Boolean(externalView)||linked;apply.hidden=Boolean(externalView)||(linked&&applied);
  apply.textContent=linked?'保存业务图解':mode.value==='document'?'保存说明页':context?.target?'替换选中图解':'插入当前页面';
  $('#diagram-scope').textContent=context?.businessScope?('业务总流程 · '+(context.businessScope.kind==='multiple'?context.businessScope.entries.length+' 个页面':'当前页面')):linked?'生成完成后自动保存到当前逻辑说明，点击“查看业务图解”可放大查看。':mode.value==='document'?'生成独立说明页，不改动原型。保存后可打开编辑器继续编辑和分享。':context?.target?'更新选中图解，保留当前位置；采用后可撤销。':'插入所选容器或所选元素之后；采用后可移动、调整大小和撤销。';
  $('#diagram-expand').textContent=dialog.classList.contains('is-preview-expanded')?(linked?'AI 修改图解':'退出全屏'):'全屏查看';
 }
 function resetResult(){cardsPreview.reset();cardsView=true;cardsStage.scrollTop=0;externalView=null;candidate=null;applied=false;initial='';previewPane.hidden=true;preview.removeAttribute('srcdoc');resetPreviewZoom();dialog.classList.remove('is-preview-expanded','is-docked','is-viewer-fullscreen');$('#diagram-expand').textContent='全屏查看';$('#diagram-expand').setAttribute('aria-pressed','false');progress.hidden=true;$('#diagram-empty').hidden=false;openLink.hidden=true;status.textContent='';$('#diagram-result-hint').textContent='生成后先预览，再采用。';render();}
 mode.onchange=()=>{context=getContext({});resetResult();};
 type.onchange=()=>{const previous=candidate?.html||initial;resetResult();initial=previous;render();};
 $('[data-action="new"]').onclick=()=>open({mode:mode.value});
 async function post(path,body){const response=await fetch(endpoint(path),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});const value=await response.json();if(!response.ok)throw new Error(value.error||'操作失败，请重试');return value;}
 async function saveAnnotationDiagram({allowLayoutReview=false}={}){
  const result=await post('/api/diagrams/save',{id:candidate.id,annotationId:context.annotationId,allowLayoutReview});
  applied=true;context.savedDiagram=result.diagram;onAnnotationSaved(context.annotationId,result.diagram);
  status.textContent='已保存到当前逻辑说明，可点击“查看业务图解”放大查看，也可填写修改意见继续调整。';
  $('#diagram-result-hint').textContent='图解已关联当前逻辑说明';
  notify('业务图解已保存，可在对应逻辑说明中查看');
 }
 async function saveBusinessDiagram({allowLayoutReview=false}={}){
  const result=await post('/api/diagrams/save',{id:candidate.id,allowLayoutReview});
  applied=true;context.savedDiagram=result.diagram;
  context.businessScope={kind:result.diagram.kind,entries:result.diagram.entries,name:result.diagram.title,diagramId:result.diagram.id,revision:result.diagram.revision};
  status.textContent='业务图解已保存，可从顶部“业务逻辑图”列表再次查看。';
  $('#diagram-result-hint').textContent=result.diagram.title;
  notify('业务图解已单独保存');
 }
 function showSavedBusiness(){
  const wasOpen=dialog.open;
  if(dialog.open)dialog.close();
  dialog.classList.add('is-preview-expanded','is-docked');$('#diagram-view-fullscreen').textContent='全屏查看';$('#diagram-expand').setAttribute('aria-pressed','true');
  $('#diagram-heading').textContent=context.businessScope.name;if(wasOpen)showWorkspace();render();scheduleLayout();
 }
 async function generatePreview(body){
  const response=await fetch(endpoint('/api/diagrams/generate'),{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({...body,stream:true})});
  if(!response.ok){const value=await response.json();throw new Error(value.error||'生成失败，请重试');}
  if(!response.headers.get('content-type')?.includes('text/event-stream'))return response.json();
  let result;
  await readAIEvents(response,event=>{
   if(event.type==='error')throw new Error(event.message||'生成失败，请重试');
   if(event.type==='phase')phase.textContent=event.message;
   if(event.type==='summary'){summary.textContent=event.text;phase.textContent='正在输出业务梳理并绘制图解。';}
   if(event.type==='output')outputCount.textContent=`已接收 ${event.characters.toLocaleString()} 字符，图解仍在生成中。`;
   if(event.type==='diagram-reset'){cardsPreview.reset();previewPane.hidden=true;renderPreviewMode();}
   if(event.type==='diagram-part'&&cardsPreview.part(event)){
    cardsView=true;previewPane.hidden=false;renderPreviewMode();
    $('#diagram-result-hint').textContent=`已完成 ${cardsPreview.count} 张图，可逐张查看或复制；全部完成后可采用。`;
   }
   if(event.type==='result')result=event.result;
  },{maxBytes:Infinity});
  if(!result)throw new Error('生成连接已中断，未收到完整图解，请重试');
  return result;
 }
 generate.onclick=async()=>{
  if(busy)return;if(!request.value.trim()){status.textContent='请先填写要表达的业务或修改意见。';request.focus();return;}
  busy=true;status.textContent='正在梳理业务并绘制图解，完成前可关闭窗口，稍后回来查看。';render();
  progress.hidden=false;progress.setAttribute('aria-busy','true');progress.classList.remove('is-error');progress.querySelector('.diagram-spinner').hidden=false;$('#diagram-progress-heading').textContent='正在梳理业务与绘制图解';
  cardsPreview.reset();cardsView=true;cardsStage.scrollTop=0;previewPane.hidden=true;renderPreviewMode();$('#diagram-empty').hidden=true;phase.textContent='正在准备业务资料。';summary.textContent='';outputCount.textContent='模型输出后将在这里实时展示业务梳理。';
  const started=Date.now(),updateElapsed=()=>{$('#diagram-elapsed').textContent=`已用时 ${Math.floor((Date.now()-started)/1000)} 秒`;};updateElapsed();const timer=setInterval(updateElapsed,1000);
  try{
   const result=await generatePreview({mode:mode.value,type:type.value,request:request.value.trim(),current:candidate?.html||initial,context:context?.text||'',...(context?.businessScope?{businessScope:context.businessScope}:{})});
   candidate=result;applied=false;openLink.hidden=true;resetPreviewZoom();preview.srcdoc=result.html;previewPane.hidden=false;stage.scrollTo(0,0);$('#diagram-empty').hidden=true;
   showCards(result.html);progress.hidden=true;
   status.textContent='预览已生成，可填写修改意见继续调整。'+(result.warnings?.length?' '+result.warnings.join('；'):'');
   $('#diagram-result-hint').textContent=result.title||'核对图中业务规则后采用。';
   if(candidate.needsLayoutReview){
    status.textContent='图解已生成，排版仍需调整。可继续填写修改意见或手动编辑，也可点击下方按钮先保存当前版本；当前结果尚未保存。';
    $('#diagram-result-hint').textContent='待调整预览 · 尚未保存';
   }else if(context?.businessScope){
    try{await saveBusinessDiagram();showSavedBusiness();}
    catch(error){status.textContent='图解已生成，但保存失败：'+error.message+'。请点击“保存业务图解”重试。';}
   }else if(context?.annotationId){
    try{await saveAnnotationDiagram();}
    catch(error){status.textContent='图解已生成，但保存失败：'+error.message+'。请点击“保存业务图解”重试。';}
   }
  }catch(error){cardsPreview.reset();if(candidate)showCards(candidate.html);else{previewPane.hidden=true;renderPreviewMode();$('#diagram-result-hint').textContent='本次生成未完成，请重新生成后采用。';}status.textContent=error.message+(candidate?'；上次预览仍保留。':'');phase.textContent=error.message;outputCount.textContent=outputCount.textContent.startsWith('已接收 ')?outputCount.textContent.replace('，图解仍在生成中。','，本次生成已停止。'):'本次生成已停止，可重新生成。';$('#diagram-progress-heading').textContent='本次生成未完成';progress.classList.add('is-error');if(candidate){previewPane.hidden=false;progress.hidden=true;scheduleLayout();}}
  finally{clearInterval(timer);updateElapsed();progress.setAttribute('aria-busy','false');progress.querySelector('.diagram-spinner').hidden=true;busy=false;render();}
 };
 apply.onclick=async()=>{
  if(!candidate||busy||applied)return;busy=true;render();
  try{
   const saveOptions={allowLayoutReview:Boolean(candidate.needsLayoutReview)};
   if(context?.businessScope){await saveBusinessDiagram(saveOptions);showSavedBusiness();}
   else if(context?.annotationId){await saveAnnotationDiagram(saveOptions);}
   else if(mode.value==='document'){
    const result=await post('/api/diagrams/save',{id:candidate.id,...saveOptions});applied=true;
    openLink.href=result.editorUrl||result.url;openLink.hidden=false;
    status.textContent='已保存为 '+result.entry+'。打开后可继续编辑，并使用“局域网分享”。';notify('业务逻辑说明页已保存');
   }else{
    await insert(candidate.component,context);applied=true;dialog.close();notify('图解已加入编辑草稿，可撤销；点击“保存到项目”写入源码。');
   }
  }catch(error){status.textContent=error.message;}
  finally{busy=false;render();}
 };
 download.onclick=()=>{if(!candidate)return;const url=URL.createObjectURL(new Blob([candidate.html],{type:'text/html;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=(candidate.title||'业务图解').replace(/[\\/:*?"<>|]/g,'-').slice(0,80)+'.html';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
 $('[data-action="close"]').onclick=()=>{if(!guardManual())dialog.close();};dialog.addEventListener('close',()=>opener?.focus());
 function showWorkspace(){
  const top=document.querySelector('.editor-main')?.getBoundingClientRect().top||12;
  dialog.style.setProperty('--diagram-dock-top',Math.max(12,top)+'px');
  sizeComparison();
  if(dialog.classList.contains('is-docked'))dialog.show();else dialog.showModal();
 }
 dialog.addEventListener('keydown',event=>{if(event.key==='Escape'&&dialog.classList.contains('is-docked')){event.preventDefault();event.stopPropagation();if(!guardManual())dialog.close();}});
 // Supplied component HTML is already sanitized by the owning feature; saving stays with that owner.
 function view({title='需求流程图',html,onSave,readOnly=false}={}){
  if(guardManual())return false;
  if(busy){notify('已有图解正在生成，请完成后再查看其他流程图。');resume();return false;}
  if(candidate&&!applied&&!externalView){notify('还有尚未采用的图解，请先保存或插入后再查看其他流程图。');resume();return false;}
  opener=document.activeElement;
  if(dialog.open)dialog.close();
  context=null;resetResult();externalView={onSave,readOnly};
  candidate={title,html};initial=html;applied=true;
  preview.srcdoc=html;previewPane.hidden=false;$('#diagram-empty').hidden=true;
  dialog.classList.add('is-preview-expanded');$('#diagram-expand').setAttribute('aria-pressed','true');
  $('#diagram-heading').textContent=title;$('#diagram-result-hint').textContent=readOnly?'查看流程图，可缩放或下载。':'可放大查看，或手动修改图形、文字和连线。';
  resetPreviewZoom();showWorkspace();render();$('#diagram-zoom-in').focus();scheduleLayout();return true;
 }
 function open(options={}){
  if(guardManual())return;
  if(busy&&options.businessScope){notify('已有图解正在生成，请完成后再新建或切换。');resume();return;}
  if(busy&&options.annotationId&&options.annotationId!==context?.annotationId){notify('另一张图解正在生成，请完成后再打开这条说明的图解');return;}
  opener=document.activeElement;
  if(!busy&&dialog.open)dialog.close();
  // Reopening while a request runs must retain that request's target and context.
  if(!busy){
   context=getContext(options);mode.value=options.mode||'document';resetResult();if(options.type)type.value=options.type;initial=context.current||'';request.value=options.request||'';
   if(context.savedDiagram){
    candidate=context.savedDiagram;applied=true;type.value=candidate.type||'flowchart';initial=candidate.html;
    preview.srcdoc=candidate.html;previewPane.hidden=false;showCards(candidate.html);$('#diagram-empty').hidden=true;
    dialog.classList.add('is-preview-expanded','is-docked');$('#diagram-view-fullscreen').textContent='全屏查看';$('#diagram-expand').setAttribute('aria-pressed','true');
    status.textContent='图解已保存到当前逻辑说明。';$('#diagram-result-hint').textContent=candidate.title;
   }
   render();
  }
  $('#diagram-heading').textContent=context?.businessScope?.name||(context?.annotationId?'业务图解':'把业务逻辑讲清楚');
  if(!dialog.open){resetPreviewZoom();showWorkspace();}if(!busy)request.focus();
  if(context?.savedDiagram)$('#diagram-fit-width').focus();scheduleLayout();
  if(options.autoGenerate&&!busy)generate.click();
 }
 // Keep a completed or in-flight draft when reopening from the main entry.
 function resume(options={}){if((candidate||busy||!progress.hidden)&&!options.fresh){opener=document.activeElement;if(!dialog.open){resetPreviewZoom();showWorkspace();}render();scheduleLayout();}else open(options);}
 function forgetBusinessDiagram(id){
  if(context?.businessScope?.diagramId!==id||busy)return;
  stopManual();context=null;resetResult();if(dialog.open)dialog.close();
 }
 return {open,resume,view,forgetBusinessDiagram,get busy(){return busy;},get hasWork(){return Boolean(candidate||busy||!progress.hidden);}};
}
