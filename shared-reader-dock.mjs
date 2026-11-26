// The shared note and diagram readers use the same comparison layout.
export function dockSharedReader({dialog,opener,label,onResize=()=>{}}){
 const doc=opener.ownerDocument,win=doc.defaultView;
 let panelWidth=win.innerWidth*.48,panelHeight=win.innerHeight*.5,drag=null;
 const divider=doc.createElement('div');divider.className='diagram-reader-divider';divider.tabIndex=0;
 divider.setAttribute('role','separator');divider.setAttribute('aria-label','调整原页面与'+label+'宽度');divider.title='拖动调整原页面与'+label+'大小';
 const spacer=doc.createElement('div');spacer.className='diagram-reader-space';spacer.setAttribute('aria-hidden','true');
 const shield=doc.createElement('div');shield.className='diagram-reader-drag-shield';shield.hidden=true;
 const shared=Boolean(doc.getElementById('share-canvas'));
 function sizePanel(){
  const narrow=win.innerWidth<=700;
  const min=narrow?180:Math.min(320,win.innerWidth*.4),max=narrow?Math.max(180,win.innerHeight-180):Math.max(min,win.innerWidth-280);
  if(narrow)panelHeight=Math.max(min,Math.min(max,panelHeight));else panelWidth=Math.max(min,Math.min(max,panelWidth));
  for(const node of [dialog,divider,spacer]){node.style.setProperty('--reader-panel-width',panelWidth+'px');node.style.setProperty('--reader-panel-height',panelHeight+'px');}
  divider.setAttribute('aria-orientation',narrow?'horizontal':'vertical');divider.setAttribute('aria-valuemin',String(Math.round(min)));divider.setAttribute('aria-valuemax',String(Math.round(max)));divider.setAttribute('aria-valuenow',String(Math.round(narrow?panelHeight:panelWidth)));divider.setAttribute('aria-valuetext',label+(narrow?'高度 ':'宽度 ')+Math.round(narrow?panelHeight:panelWidth)+' 像素');
  onResize();
 }
 function stopDrag(event){
  if(!drag)return;if(event?.type==='pointercancel'){panelWidth=drag.width;panelHeight=drag.height;sizePanel();}drag=null;
  shield.hidden=true;doc.body.classList.remove('diagram-reader-resizing');
  if(event&&divider.hasPointerCapture(event.pointerId))divider.releasePointerCapture(event.pointerId);
 }
 divider.addEventListener('pointerdown',event=>{if(event.button!==0)return;event.preventDefault();divider.focus();drag={x:event.clientX,y:event.clientY,width:panelWidth,height:panelHeight};divider.setPointerCapture(event.pointerId);shield.hidden=false;doc.body.classList.add('diagram-reader-resizing');});
 divider.addEventListener('pointermove',event=>{if(!drag)return;panelWidth=drag.width+drag.x-event.clientX;panelHeight=drag.height+drag.y-event.clientY;sizePanel();});
 for(const type of ['pointerup','pointercancel','lostpointercapture'])divider.addEventListener(type,stopDrag);
 divider.addEventListener('keydown',event=>{
  const narrow=win.innerWidth<=700;
  if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();event.stopPropagation();if(narrow)panelHeight+=event.key==='ArrowUp'?32:event.key==='ArrowDown'?-32:0;else panelWidth+=event.key==='ArrowLeft'?32:event.key==='ArrowRight'?-32:0;sizePanel();}
  else if(event.key==='Escape'){event.preventDefault();dialog.close();}
 });
 dialog.addEventListener('close',()=>{
  stopDrag();win.removeEventListener('resize',sizePanel);divider.remove();spacer.remove();shield.remove();
  if(shared)doc.body.classList.remove('diagram-reader-comparing');
  win.dispatchEvent(new win.Event('resize'));
 },{once:true});
 doc.body.append(divider,shield);if(shared){doc.body.classList.add('diagram-reader-comparing');doc.body.append(spacer);}
 win.addEventListener('resize',sizePanel);sizePanel();win.dispatchEvent(new win.Event('resize'));
}
