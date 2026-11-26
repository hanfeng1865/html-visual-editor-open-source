// Direct editing lives in the preview; saved output contains only authored content.
export function createDiagramManualEditor({doc,onChange=()=>{},onSelection=()=>{}}){
 let root=doc.querySelector('[data-editor-component="diagram"]'),selection=[],textTarget=null,typing=null,history=[],index=0,clipboard=null;
 const original=root.outerHTML;
 const win=doc.defaultView,svgNS='http://www.w3.org/2000/svg';
 const overlay=doc.createElement('div');overlay.dataset.diagramEditOverlay='';
 overlay.style.cssText='position:absolute;inset:0;pointer-events:none;z-index:2147483646';doc.body.append(overlay);
 const outline=doc.createElement('div');outline.dataset.diagramSelectionOutline='';outline.style.cssText='position:absolute;border:2px solid #2563eb;background:#2563eb0a;border-radius:4px;box-sizing:border-box;pointer-events:none';overlay.append(outline);
 const isSVG=node=>node?.namespaceURI===svgNS;
 const visible=node=>{const b=node.getBoundingClientRect();return b.width>0&&b.height>0;};
 const contains=(box,point,pad=3)=>point.x>=box.left-pad&&point.x<=box.right+pad&&point.y>=box.top-pad&&point.y<=box.bottom+pad;
 const center=node=>{const b=node.getBoundingClientRect();return {x:b.left+b.width/2,y:b.top+b.height/2};};
 const isDecoration=node=>node.hasAttribute('data-diagram-container-background')||node.hasAttribute('data-diagram-lifeline');
 const isShape=node=>!isDecoration(node)&&!node.hasAttribute('data-diagram-edge-label-background')&&(node.matches('rect,circle,ellipse,polygon')||(node.matches('path')&&win.getComputedStyle(node).fill!=='none'&&/[zZ]\s*$/.test(node.getAttribute('d')||'')));
 const shapes=svg=>[...svg.querySelectorAll('rect,circle,ellipse,polygon,path')].filter(node=>!node.closest('defs,marker,clipPath')&&isShape(node)&&visible(node));
 function textOf(node){
  if(!node)return '';
  if(isSVG(node)&&node.children.length){return [...node.children].map((child,i)=>(i&&(child.hasAttribute('dy')||child.getAttribute('y')!==node.children[i-1].getAttribute('y'))?'\n':'')+child.textContent).join('');}
  return node.textContent;
 }
 function selectionFor(target){
  if(!target||!root.contains(target))return [];
  if(isDecoration(target))return [];
  const explicit=target.closest('[data-diagram-node]');if(explicit&&explicit!==root)return [explicit];
  if(!isSVG(target))return [target.closest('h1,h2,h3,h4,h5,h6,p,li,td,th,figcaption,dt,dd,section,article,aside,header,footer,div')].filter(n=>n&&n!==root);
  const svg=target.closest('svg');if(!svg||target.closest('defs,marker,title,desc'))return [];
  if(target.hasAttribute('data-diagram-edge-label-background')){const label=[...svg.querySelectorAll('text')].find(node=>node.dataset.diagramEdgeLabel===target.dataset.diagramEdgeLabelBackground);return label?[label]:[];}
  const text=target.closest('text');
  const shape=isShape(target)?target:text?shapes(svg).filter(n=>contains(n.getBoundingClientRect(),center(text))).sort((a,b)=>{const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return x.width*x.height-y.width*y.height;})[0]:null;
  if(shape){
   const group=shape.closest('g');
   if(group&&shapes(group).length===1&&!group.querySelector('line,polyline,[marker-end]'))return [group];
   const box=shape.getBoundingClientRect();return [shape,...[...svg.querySelectorAll('text')].filter(n=>contains(box,center(n)))];
  }
  return target===svg?[]:[text||target];
 }
 function draw(){
  selection=selection.filter(n=>n.isConnected);const boxes=selection.map(n=>n.getBoundingClientRect());outline.hidden=!boxes.length||Boolean(selectedEdge());drawEdgeInk();
  if(boxes.length){const x=Math.min(...boxes.map(b=>b.left)),y=Math.min(...boxes.map(b=>b.top));Object.assign(outline.style,{left:x+win.scrollX-3+'px',top:y+win.scrollY-3+'px',width:Math.max(...boxes.map(b=>b.right))-x+6+'px',height:Math.max(...boxes.map(b=>b.bottom))-y+6+'px'});}
  drawHandles();onSelection(editState());
 }
 function choose(target){
  selection=selectionFor(target);
  textTarget=target?.closest('text,h1,h2,h3,h4,h5,h6,p,li,td,th,figcaption,dt,dd')||null;
  if(!textTarget&&selection.length)textTarget=selection.find(n=>n.matches('text,h1,h2,h3,h4,p,li'))||selection[0].querySelector('text,h1,h2,h3,h4,p,li');
  draw();
 }
 function snapshot(){return root.outerHTML;}
 function record(){const html=snapshot();if(history[index]===html)return;history=history.slice(0,index+1);history.push(html);if(history.length>51)history.shift();index=history.length-1;onChange({canUndo:index>0,canRedo:false,dirty:snapshot()!==original});draw();}
 function restore(next){finishText();source=null;tool='select';doc.documentElement.style.cursor='';index=next;root.outerHTML=history[index];root=doc.querySelector('[data-editor-component="diagram"]');selection=[];textTarget=null;draw();onChange({canUndo:index>0,canRedo:index<history.length-1,dirty:snapshot()!==original});}
 function writeText(target,value){
  const spans=[...target.children];
  if(isSVG(target)&&spans.length&&spans.every(n=>n.localName==='tspan')){
   const lines=value.split('\n'),templates=spans.map(n=>n.cloneNode(false));target.replaceChildren();
   lines.forEach((line,i)=>{const span=(templates[i]||templates.at(-1)).cloneNode(false);if(i>=templates.length){span.removeAttribute('y');span.setAttribute('dy','1.3em');span.setAttribute('x',templates[0].getAttribute('x')||target.getAttribute('x')||'0');}span.textContent=line;target.append(span);});
  }else if(isSVG(target)&&value.includes('\n')){
   target.replaceChildren();value.split('\n').forEach((line,i)=>{const span=doc.createElementNS(svgNS,'tspan');span.setAttribute('x',target.getAttribute('x')||'0');span.setAttribute('dy',i?'1.3em':'0');span.textContent=line;target.append(span);});
  }else target.textContent=value;
 }
 function finishText(cancel=false){
  if(!typing)return;
  const {input,target,before,created}=typing;typing=null;const value=input.value;input.remove();
  if(created&&(cancel||!value.trim())){target.remove();textTarget=null;}else if(!cancel&&value!==before){writeText(target,value);const svg=target.closest('svg');if(svg)fitCanvas(svg);record();}draw();
 }
 function editText(at){
  finishText();let created=false;const edge=selectedEdge();if(edge){bindEdges(edge.closest('svg'));let label=edgeLabel(edge);if(!label){created=true;label=make('text',{'font-size':16,fill:'#334155','text-anchor':'middle','data-diagram-edge-label':key(edge),'data-diagram-label-position':at?nearestPosition(edge,at):.5,'paint-order':'stroke',stroke:'#fff','stroke-width':6,'stroke-linejoin':'round'});edge.closest('svg').append(label);const p=local(label,edge.getPointAtLength(edge.getTotalLength()*Number(label.dataset.diagramLabelPosition)).matrixTransform(edge.getScreenCTM()));label.setAttribute('x',p.x);label.setAttribute('y',p.y);label.setAttribute('dominant-baseline','middle');}textTarget=label;}
  if(!textTarget)return;
  const target=textTarget;let box=target.getBoundingClientRect();if(created){const p=point(+target.getAttribute('x'),+target.getAttribute('y'),target.getScreenCTM());box={left:p.x,top:p.y,width:0,height:0};}const style=win.getComputedStyle(target),input=doc.createElement('textarea');
  input.dataset.diagramTextEditor='';input.setAttribute('aria-label','修改图解文字');input.value=textOf(target);
  input.style.cssText='position:absolute;z-index:2147483647;box-sizing:border-box;resize:vertical;outline:none;border:2px solid #2563eb;border-radius:4px;background:white;color:#1e293b;padding:6px;line-height:1.4;box-shadow:0 4px 16px #1e293b22';
  const available=Math.max(80,doc.documentElement.clientWidth-16),width=Math.min(available,Math.max(220,box.width+24));
  Object.assign(input.style,{left:Math.max(8,Math.min(box.left-8,available-width))+win.scrollX+'px',top:box.top-6+win.scrollY+'px',width:width+'px',height:Math.max(72,box.height+28)+'px',fontFamily:style.fontFamily,fontSize:Math.min(28,parseFloat(style.fontSize)||16)+'px'});
  typing={input,target,before:input.value,created};doc.body.append(input);
  input.addEventListener('blur',()=>finishText());input.addEventListener('keydown',event=>{event.stopPropagation();if(event.isComposing)return;if(event.key==='Escape'){event.preventDefault();finishText(true);}else if(event.key==='Enter'&&(event.ctrlKey||event.metaKey)){event.preventDefault();finishText();}});
  input.focus({preventScroll:true});input.select();
 }
 function connectedLines(){
  const selectedShapes=selection.flatMap(n=>isShape(n)?[n]:[...n.querySelectorAll('rect,circle,ellipse,polygon,path')].filter(isShape));
  const edges=new Set();
  for(const shape of selectedShapes){
   const box=shape.getBoundingClientRect(),svg=shape.closest('svg');if(!svg)continue;
   for(const edge of svg.querySelectorAll('path,line,polyline')){
    if(edge.closest('defs,marker,clipPath')||isShape(edge)||selection.some(n=>n.contains(edge)))continue;
    if(shape.dataset.diagramKey&&(edge.dataset.diagramFrom||edge.dataset.diagramTo)){if(edge.dataset.diagramFrom===shape.dataset.diagramKey||edge.dataset.diagramTo===shape.dataset.diagramKey)edges.add(edge);continue;}
    try{const length=edge.getTotalLength(),matrix=edge.getScreenCTM(),first=edge.getPointAtLength(0).matrixTransform(matrix),last=edge.getPointAtLength(length).matrixTransform(matrix);if(contains(box,first,8)||contains(box,last,8))edges.add(edge);}catch{}
   }
  }
  return edges;
 }
 function remove(){
  finishText();if(!selection.length)return;
  const svg=selection[0].closest('svg'),section=svg?.closest('[data-flowchart-section]')||root;
  const removedNodes=selection.flatMap(n=>[...(n.matches('[data-flow-node]')?[n]:[]),...n.querySelectorAll('[data-flow-node]')]).map(n=>({id:n.dataset.flowNode,label:[...n.querySelectorAll('text')].map(textOf).filter(t=>t!=='判断条件').join('')}));
  if(svg)bindEdges(svg);
  for(const line of new Set([...connectedLines(),...selection.filter(isEdge)])){const label=edgeLabel(line);labelBackground(label)?.remove();label?.remove();line.remove();}
  selection.forEach(n=>{labelBackground(n)?.remove();n.remove();});selection=[];textTarget=null;
  for(const node of removedNodes){
   if([...section.querySelectorAll('[data-flow-node]')].some(n=>n.dataset.flowNode===node.id))continue;
   for(const note of section.querySelectorAll('li')){
    const linked=note.dataset.flowNoteFor===node.id,legacy=!note.hasAttribute('data-flow-note-for')&&node.label&&note.textContent.trim().startsWith(node.label+'：');
    if(!linked&&!legacy)continue;
    const list=note.parentElement,group=list.closest('[data-flow-notes]');note.remove();if(!list.children.length){list.remove();if(group&&!group.querySelector('li'))group.remove();}
   }
  }
  if(svg?.isConnected)fitCanvas(svg,true);record();
 }
 function copySelection(){
  if(gesture||!selection.length)return false;
  const nodes=new Set(selection);
  for(const node of selection){const label=isEdge(node)?edgeLabel(node):null;if(label)nodes.add(label);const background=labelBackground(label||node);if(background)nodes.add(background);}
  const items=[...nodes].filter(n=>n.isConnected&&!n.closest('defs,marker,clipPath')&&![...nodes].some(parent=>parent!==n&&parent.contains(n))).sort((a,b)=>a.compareDocumentPosition(b)&4?-1:1);
  if(!items.length)return false;
  clipboard={count:0,items:items.map(node=>{
   const clone=node.cloneNode(true),svg=node.closest('svg');
   if(svg&&node!==svg){
    // Flatten the parent transform so a pasted shape keeps its size and position.
    const m=svg.getScreenCTM().inverse().multiply(node.parentNode.getScreenCTM());
    clone.setAttribute('transform',`matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e} ${m.f}) ${node.getAttribute('transform')||''}`.trim());
    const style=win.getComputedStyle(node);for(const property of ['fill','stroke','stroke-width','font-family','font-size','font-weight','font-style','text-anchor','dominant-baseline','color'])clone.style.setProperty(property,style.getPropertyValue(property));
   }
   return {clone,svg:Boolean(svg&&node!==svg),parent:nodePath(svg&&node!==svg?svg:node.parentElement)};
  })};return true;
 }
 function pasteSelection(){
  if(gesture||!clipboard)return false;
  const targets=clipboard.items.map(item=>({...item,parent:resolvePath(item.parent)}));
  if(targets.some(item=>!item.parent||!root.contains(item.parent)||item.svg&&item.parent.localName!=='svg'))return false;
  const clones=targets.map(item=>item.clone.cloneNode(true)),all=clones.flatMap(n=>[n,...n.querySelectorAll('*')]),ids=new Map(),keys=new Map();
  for(const n of all){if(n.id)ids.set(n.id,'copy-'+uid());for(const name of ['diagramKey','diagramEdgeLabel','diagramEdgeLabelBackground'])if(n.dataset[name]&&!keys.has(n.dataset[name]))keys.set(n.dataset[name],'item-'+uid());}
  for(const n of all){
   if(n.id)n.id=ids.get(n.id);
   if(n.dataset.diagramKey)n.dataset.diagramKey=keys.get(n.dataset.diagramKey);
   for(const name of ['diagramFrom','diagramTo','diagramEdgeLabel','diagramEdgeLabelBackground'])if(n.dataset[name]){const next=keys.get(n.dataset[name]);if(next)n.dataset[name]=next;else delete n.dataset[name];}
   for(const attr of [...n.attributes]){const value=attr.value.replace(/url\(#([^)]*)\)/g,(match,id)=>ids.has(id)?`url(#${ids.get(id)})`:match);if(value!==attr.value)n.setAttribute(attr.name,value);else if(['href','xlink:href'].includes(attr.name)&&ids.has(value.slice(1)))n.setAttribute(attr.name,'#'+ids.get(value.slice(1)));}
  }
  const offset=24*++clipboard.count,canvases=new Set();
  targets.forEach((item,i)=>{const node=clones[i];if(item.svg){node.setAttribute('transform',`translate(${offset} ${offset}) ${node.getAttribute('transform')||''}`.trim());canvases.add(item.parent);}item.parent.append(node);});
  selection=clones;textTarget=clones.find(n=>n.matches('text,h1,h2,h3,h4,p,li'))||clones[0].querySelector('text,h1,h2,h3,h4,p,li');source=null;tool='select';doc.documentElement.style.cursor='';
  for(const svg of canvases)fitCanvas(svg);record();return true;
 }
 function click(event){if(event.target.closest('[data-diagram-text-editor]'))return;win.focus();event.preventDefault();event.stopPropagation();if(suppressClick||event.target.closest('[data-diagram-handle]'))return;finishText();
  if(tool==='connect'){connect(event.target);return;}const svg=canvasAt(event);if(tool!=='select'&&svg&&root.contains(svg)){addNode(svg,{x:event.clientX,y:event.clientY},true);return;}choose(hitTarget(event));
 }
 function doubleClick(event){if(tool!=='select')return;if(event.target.closest('[data-diagram-text-editor]'))return;event.preventDefault();choose(hitTarget(event));editText({x:event.clientX,y:event.clientY});}
 function keydown(event){
  event.stopPropagation();if(event.target.closest('textarea,input,select,[contenteditable]')||event.isComposing||typing)return;
  if((event.metaKey||event.ctrlKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='c'){if(copySelection())event.preventDefault();}
  else if((event.metaKey||event.ctrlKey)&&!event.altKey&&!event.shiftKey&&event.key.toLowerCase()==='v'){if(pasteSelection())event.preventDefault();}
  else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){event.preventDefault();event.shiftKey?redo():undo();}
  else if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='y'){event.preventDefault();redo();}
  else if(['Delete','Backspace'].includes(event.key)&&selection.length){event.preventDefault();remove();}
  else if(event.key==='Enter'&&(textTarget||selectedEdge())){event.preventDefault();editText();}
  else if(event.key==='Escape'){event.preventDefault();if(gesture)cancelGesture();setTool('select');selection=[];textTarget=null;draw();}
 }
 // SVG geometry is edited in place, so older AI diagrams remain editable.
 let tool='select',source=null,gesture=null,suppressClick=false;
 const editStyle=doc.createElement('style');editStyle.textContent='[data-editor-component="diagram"] svg{touch-action:none;user-select:none;background-image:radial-gradient(#94a3b838 1px,transparent 1px);background-size:20px 20px}';doc.head.append(editStyle);
 const handles=doc.createElement('div');overlay.append(handles);
 const point=(x,y,matrix)=>new win.DOMPoint(x,y).matrixTransform(matrix);
 const local=(node,p)=>point(p.x,p.y,node.getScreenCTM().inverse());
 const make=(tag,attrs={})=>{const n=doc.createElementNS(svgNS,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);return n;};
 const uid=()=>Array.from(win.crypto.getRandomValues(new Uint32Array(4)),n=>n.toString(16)).join('-');
 const key=node=>node.dataset.diagramKey||(node.dataset.diagramKey='item-'+uid());
 const byKey=(svg,id)=>id?[...svg.querySelectorAll('[data-diagram-key]')].find(n=>n.dataset.diagramKey===id):null;
 const selectedShape=()=>selection.filter(n=>n.localName!=='svg').flatMap(n=>isShape(n)?[n]:isSVG(n)?shapes(n):[])[0];
 const isEdge=n=>isSVG(n)&&n.matches('path,line,polyline')&&!isDecoration(n)&&!isShape(n)&&!n.closest('defs,marker,clipPath');
 const selectedEdge=()=>selection.find(isEdge);
 // Make thin connectors selectable without changing saved SVG geometry.
 function canvasAt(event){return event.target.closest('svg')||[...root.querySelectorAll('svg')].find(svg=>contains(svg.getBoundingClientRect(),{x:event.clientX,y:event.clientY},0));}
 function hitTarget(event){
  const target=event.target,svg=canvasAt(event);if(!svg||(isSVG(target)&&target!==svg))return target;
  let nearest=null,distance=12/viewScale();
  for(const edge of [...svg.querySelectorAll('path,line,polyline')].filter(isEdge)){
   const length=edge.getTotalLength(),m=edge.getScreenCTM(),steps=Math.min(1500,Math.max(1,Math.ceil(length*Math.hypot(m.a,m.b)/4)));
   for(let i=0;i<=steps;i++){const p=edge.getPointAtLength(length*i/steps).matrixTransform(m),d=Math.hypot(p.x-event.clientX,p.y-event.clientY);if(d<distance){nearest=edge;distance=d;}}
  }
  return nearest||target;
 }
 function vertices(edge){
  if(edge.localName==='line')return [{x:+edge.getAttribute('x1'),y:+edge.getAttribute('y1')},{x:+edge.getAttribute('x2'),y:+edge.getAttribute('y2')}];
  if(edge.localName==='polyline')return [...edge.points].map(p=>({x:p.x,y:p.y}));
  const d=edge.getAttribute('d')||'';if(/[a-df-gi-kn-uw-z]/i.test(d))return null;
  const tokens=d.match(/[MLHVmlhv]|[-+]?(?:\d*\.)?\d+(?:e[-+]?\d+)?/g)||[];let i=0,cmd='',x=0,y=0,result=[];
  while(i<tokens.length){if(/^[MLHV]$/i.test(tokens[i]))cmd=tokens[i++];if(!cmd)return null;const relative=cmd===cmd.toLowerCase(),c=cmd.toUpperCase(),a=Number(tokens[i++]);if(!Number.isFinite(a))return null;
   if(c==='H')x=(relative?x:0)+a;else if(c==='V')y=(relative?y:0)+a;else{const b=Number(tokens[i++]);if(!Number.isFinite(b))return null;x=(relative?x:0)+a;y=(relative?y:0)+b;}result.push({x,y});if(c==='M')cmd=relative?'l':'L';
  }
  return result.length>1?result:null;
 }
 const vertexPath=points=>points.map((p,i)=>`${i?'L':'M'}${p.x} ${p.y}`).join('');
 function endpoints(edge){try{const m=edge.getScreenCTM();return [edge.getPointAtLength(0).matrixTransform(m),edge.getPointAtLength(edge.getTotalLength()).matrixTransform(m)];}catch{return [];}}
 function port(shape,p){const b=shape.getBoundingClientRect();return [['left',Math.abs(p.x-b.left)],['right',Math.abs(p.x-b.right)],['top',Math.abs(p.y-b.top)],['bottom',Math.abs(p.y-b.bottom)]].sort((a,b)=>a[1]-b[1])[0][0];}
 function anchor(shape,side){const b=shape.getBoundingClientRect();return {x:side==='left'?b.left:side==='right'?b.right:b.left+b.width/2,y:side==='top'?b.top:side==='bottom'?b.bottom:b.top+b.height/2};}
 function shapeAt(svg,p,padding=10){return shapes(svg).filter(n=>contains(n.getBoundingClientRect(),p,padding)).sort((a,b)=>{const x=a.getBoundingClientRect(),y=b.getBoundingClientRect();return x.width*x.height-y.width*y.height;})[0];}
 function edgeLabel(edge){if(!edge.dataset.diagramKey)return null;return [...edge.closest('svg').querySelectorAll('text')].find(n=>n.dataset.diagramEdgeLabel===edge.dataset.diagramKey);}
 function labelBackground(label){const id=label?.dataset.diagramEdgeLabel,svg=label?.closest('svg');return id&&svg?[...svg.querySelectorAll('[data-diagram-edge-label-background]')].find(node=>node.dataset.diagramEdgeLabelBackground===id):null;}
 const participantShape=(svg,id)=>[...svg.querySelectorAll('[data-diagram-participant]')].find(node=>node.dataset.diagramParticipant===id)?.querySelector('rect');
 function bindEdges(svg){
  for(const edge of [...svg.querySelectorAll('path,line,polyline')].filter(isEdge)){
   if(edge.hasAttribute('data-diagram-sequence-from')){
    for(const side of ['From','To'])if(!byKey(svg,edge.dataset['diagram'+side])){const shape=participantShape(svg,edge.dataset['diagramSequence'+side]);if(shape)edge.dataset['diagram'+side]=key(shape);}
    continue;
   }
   const ends=endpoints(edge);if(ends.length!==2)continue;
   for(const i of [0,1]){
    if(byKey(svg,edge.dataset['diagram'+(i?'To':'From')]))continue;
    const shape=shapeAt(svg,ends[i]);if(shape){edge.dataset['diagram'+(i?'To':'From')]=key(shape);edge.dataset['diagram'+(i?'To':'From')+'Port']=port(shape,ends[i]);}
   }
   if(edgeLabel(edge))continue;
   // Legacy branch labels have no metadata. Match only text outside nodes.
   for(const label of svg.querySelectorAll('text')){
    if(label.dataset.diagramEdgeLabel||shapeAt(svg,center(label),0))continue;
    const p=center(label),length=edge.getTotalLength(),m=edge.getScreenCTM();let distance=Infinity;
    for(let i=0;i<=30;i++){const q=edge.getPointAtLength(length*i/30).matrixTransform(m);distance=Math.min(distance,Math.hypot(p.x-q.x,p.y-q.y));}
    if(distance<24){label.dataset.diagramEdgeLabel=key(edge);break;}
   }
  }
 }
 function translate(node,dx,dy,base=node.getAttribute('transform')||''){
  const inv=node.parentNode.getScreenCTM().inverse(),a=point(0,0,inv),b=point(dx,dy,inv);
  node.setAttribute('transform',`translate(${b.x-a.x} ${b.y-a.y}) ${base}`.trim());
 }
 // Shared by the drag preview and committed line so releasing never changes its route.
 function orthogonalPath(a,b,start='right',end='left',gap=24){
  const directions={left:[-1,0],right:[1,0],top:[0,-1],bottom:[0,1]},u=directions[start],v=directions[end];
  const c={x:a.x+u[0]*gap,y:a.y+u[1]*gap},d={x:b.x+v[0]*gap,y:b.y+v[1]*gap};let middle=[];
  if(u[0]&&v[0]){const x=start===end?(start==='left'?Math.min(c.x,d.x):Math.max(c.x,d.x)):(c.x+d.x)/2;middle=[{x,y:c.y},{x,y:d.y}];}
  else if(u[1]&&v[1]){const y=start===end?(start==='top'?Math.min(c.y,d.y):Math.max(c.y,d.y)):(c.y+d.y)/2;middle=[{x:c.x,y},{x:d.x,y}];}
  else middle=[u[0]?{x:d.x,y:c.y}:{x:c.x,y:d.y}];
  const points=[a,c,...middle,d,b].filter((p,i,all)=>!i||Math.hypot(p.x-all[i-1].x,p.y-all[i-1].y)>.01);
  for(let i=1;i<points.length-1;){const [p,q,r]=points.slice(i-1,i+2);if((p.x===q.x&&q.x===r.x&&(q.y-p.y)*(r.y-q.y)>=0)||(p.y===q.y&&q.y===r.y&&(q.x-p.x)*(r.x-q.x)>=0))points.splice(i,1);else i++;}
  return vertexPath(points);
 }
 function nearestPosition(edge,p){
  const length=edge.getTotalLength(),m=edge.getScreenCTM(),steps=Math.min(2000,Math.max(20,Math.ceil(length*Math.hypot(m.a,m.b)/3)));let best=0,distance=Infinity;
  for(let i=0;i<=steps;i++){const q=edge.getPointAtLength(length*i/steps).matrixTransform(m),d=Math.hypot(p.x-q.x,p.y-q.y);if(d<distance){distance=d;best=i/steps;}}return best;
 }
 function moveEdgeLabel(edge){const label=edgeLabel(edge);if(label){const positioned=label.hasAttribute('data-diagram-label-position'),ratio=positioned?Math.max(0,Math.min(1,Number(label.dataset.diagramLabelPosition))):.5,p=edge.getPointAtLength(edge.getTotalLength()*ratio).matrixTransform(edge.getScreenCTM()),c=center(label),dx=p.x-c.x,dy=p.y-c.y-(positioned?0:12),background=labelBackground(label);translate(label,dx,dy);if(background)translate(background,dx,dy);}}

 function routeEdge(original,preview={}){
  let edge=original;const svg=edge.closest('svg'),ends=endpoints(edge);if(ends.length!==2)return edge;
  const from=byKey(svg,edge.dataset.diagramFrom),to=byKey(svg,edge.dataset.diagramTo);
  if(edge.hasAttribute('data-diagram-sequence-from')&&!preview.start&&!preview.end){
   const points=vertices(edge);if(!points||!from||!to)return edge;
   const oldCenter=(points[0].x+points.at(-1).x)/2,a=local(edge,center(from)),b=local(edge,center(to));
   if(from===to){const dx=a.x-points[0].x;for(const p of points)p.x+=dx;}else{points[0].x=a.x;points[points.length-1].x=b.x;}
   edge.setAttribute('d',vertexPath(points));
   const label=edgeLabel(edge);if(label){const m=edge.getScreenCTM(),before=point(oldCenter,0,m),after=point((a.x+b.x)/2,0,m),background=labelBackground(label);translate(label,after.x-before.x,after.y-before.y);if(background)translate(background,after.x-before.x,after.y-before.y);}
   return edge;
  }
  const a=local(edge,preview.start||(from?anchor(from,edge.dataset.diagramFromPort):ends[0])),b=local(edge,preview.end||(to?anchor(to,edge.dataset.diagramToPort):ends[1]));
  if(edge.localName!=='path'){const path=make('path');for(const attr of edge.attributes)if(!['x1','x2','y1','y2','points'].includes(attr.name))path.setAttribute(attr.name,attr.value);edge.replaceWith(path);selection=selection.map(n=>n===edge?path:n);edge=path;}
  const horizontal=['left','right'].includes(edge.dataset.diagramFromPort||'right');
  const bend=Number(edge.dataset.diagramBend),middle=Number.isFinite(bend)?bend:horizontal?(a.x+b.x)/2:(a.y+b.y)/2;
  const oldPoints=vertices(edge);
  if(!preview.reroute&&!edge.dataset.diagramRoute&&oldPoints?.length>3){const first=oldPoints[0],last=oldPoints.at(-1),next=oldPoints[1],prev=oldPoints.at(-2);if(first.x===next.x)next.x=a.x;else next.y=a.y;if(last.x===prev.x)prev.x=b.x;else prev.y=b.y;oldPoints[0]=a;oldPoints[oldPoints.length-1]=b;}
  const endHorizontal=['left','right'].includes(edge.dataset.diagramToPort||'left');
  const d=!preview.reroute&&!edge.dataset.diagramRoute&&oldPoints?.length>3?vertexPath(oldPoints):edge.dataset.diagramRoute==='straight'?`M${a.x} ${a.y}L${b.x} ${b.y}`:!edge.hasAttribute('data-diagram-bend')?orthogonalPath(a,b,preview.startPort||edge.dataset.diagramFromPort||'right',preview.endPort||edge.dataset.diagramToPort||'left',24/(Math.hypot(edge.getScreenCTM().a,edge.getScreenCTM().b)*viewScale())):horizontal!==endHorizontal?(horizontal?`M${a.x} ${a.y}H${b.x}V${b.y}`:`M${a.x} ${a.y}V${b.y}H${b.x}`):horizontal?`M${a.x} ${a.y}H${middle}V${b.y}H${b.x}`:`M${a.x} ${a.y}V${middle}H${b.x}V${b.y}`;
  edge.setAttribute('d',d);edge.style.fill='none';
  moveEdgeLabel(edge);
  return edge;
 }
 function reroute(svg,moved){
  for(const line of svg.querySelectorAll('line[data-diagram-lifeline]')){const shape=participantShape(svg,line.dataset.diagramLifeline);if(shape&&(!moved||moved.has(shape.dataset.diagramKey))){const x=local(line,center(shape)).x;line.setAttribute('x1',x);line.setAttribute('x2',x);}}
  for(const edge of [...svg.querySelectorAll('path,line,polyline')].filter(isEdge))if(!moved||moved.has(edge.dataset.diagramFrom)||moved.has(edge.dataset.diagramTo))routeEdge(edge);
 }
 function fitCanvas(svg,compact=false){
  const view=svg.viewBox.baseVal,inv=svg.getScreenCTM().inverse();let left=view.x,top=view.y,right=view.x+view.width,bottom=compact?view.y+120:view.y+view.height;
  for(const n of svg.querySelectorAll('rect,circle,ellipse,polygon,path,text,line,polyline')){if(n.closest('defs,marker,clipPath'))continue;const b=n.getBoundingClientRect();if(!b.width&&!b.height)continue;const a=point(b.left,b.top,inv),z=point(b.right,b.bottom,inv);left=Math.min(left,a.x-20);top=Math.min(top,a.y-20);right=Math.max(right,z.x+20);bottom=Math.max(bottom,z.y+20);}
  svg.setAttribute('viewBox',`${left} ${top} ${right-left} ${bottom-top}`);
  if(compact)svg.style.setProperty('height','auto','important');
 }
 function editState(){const shape=selectedShape(),edge=selectedEdge();return {selected:selection.length>0,canEdit:Boolean(textTarget||edge),canExpand:selection.length>0&&selection[0].parentElement!==root&&selection[0].parentElement!==doc.body,canStyle:Boolean(shape||edge),canFill:Boolean(shape),edge:Boolean(edge),tool,connecting:Boolean(source),fill:shape?win.getComputedStyle(shape).fill:'',stroke:shape||edge?win.getComputedStyle(shape||edge).stroke:'',route:edge?.dataset.diagramRoute||'orthogonal'};}
 const viewScale=()=>{const frame=win.frameElement;return frame&&frame.offsetWidth?Math.max(.1,frame.getBoundingClientRect().width/frame.offsetWidth):1;};
 const edgeInk=make('svg',{'data-diagram-selected-edge':''});edgeInk.style.cssText='position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none';overlay.prepend(edgeInk);
 const connectionPreview=make('svg',{'data-diagram-connection-preview':''});connectionPreview.style.cssText=edgeInk.style.cssText;overlay.append(connectionPreview);
 const snapOutline=doc.createElement('div');snapOutline.dataset.diagramSnapTarget='';snapOutline.hidden=true;snapOutline.style.cssText='position:absolute;border:3px solid #16a34a;background:#22c55e18;border-radius:6px;pointer-events:none;box-sizing:border-box';overlay.append(snapOutline);
 function drawEdgeInk(){
  edgeInk.replaceChildren();const edge=selectedEdge();if(!edge)return;const ink=edge.cloneNode(false),m=edge.getScreenCTM();
  for(const attr of [...ink.attributes])if(!['d','points','x1','x2','y1','y2'].includes(attr.name))ink.removeAttribute(attr.name);
  ink.setAttribute('transform',`matrix(${m.a} ${m.b} ${m.c} ${m.d} ${m.e+win.scrollX} ${m.f+win.scrollY})`);
  ink.setAttribute('fill','none');ink.setAttribute('stroke','#2563eb');ink.setAttribute('stroke-width',3/viewScale());ink.setAttribute('vector-effect','non-scaling-stroke');ink.setAttribute('opacity','.7');edgeInk.append(ink);
 }
 function positionHandle(el,p){const size=24/viewScale();Object.assign(el.style,{left:p.x+win.scrollX-size/2+'px',top:p.y+win.scrollY-size/2+'px'});}
 function handle(name,p,title){
  const el=doc.createElement('button'),scale=viewScale(),size=24/scale,isPort=name.startsWith('connect-');el.type='button';el.dataset.diagramHandle=name;el.setAttribute('aria-label',title);el.title=title;
  el.style.cssText=`position:absolute;pointer-events:auto;touch-action:none;width:${size}px;height:${size}px;padding:0;border:0;background:transparent;display:grid;place-items:center;cursor:${isPort?'crosshair':name==='resize'?'nwse-resize':'move'}`;
  const dot=doc.createElement('span');dot.style.cssText=`pointer-events:none;box-sizing:border-box;display:grid;place-items:center;width:${(isPort?19:12)/scale}px;height:${(isPort?19:12)/scale}px;border:${2/scale}px solid #2563eb;background:${isPort?'#dbeafe':name.startsWith('segment-')||name==='bend'?'#2563eb':'white'};border-radius:${isPort||name==='start'||name==='end'?'50%':'2px'};font:${16/scale}px Arial;color:#2563eb;line-height:1`;if(isPort)dot.textContent='+';el.append(dot);positionHandle(el,p);handles.append(el);return el;
 }
 function segmentIndex(edge,p){
  const points=vertices(edge);if(!points)return null;const m=edge.getScreenCTM();let best=null,distance=Infinity;
  for(let i=0;i<points.length-1;i++){const a=point(points[i].x,points[i].y,m),b=point(points[i+1].x,points[i+1].y,m),dx=b.x-a.x,dy=b.y-a.y,length=dx*dx+dy*dy;if(length<1)continue;const t=Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.y-a.y)*dy)/length)),d=Math.hypot(p.x-a.x-t*dx,p.y-a.y-t*dy);if(d<distance){best=i;distance=d;}}
  return best;
 }
 function drawHandles(){
  if(gesture){const edge=selectedEdge();if(edge){const ends=endpoints(edge);for(const name of ['start','end']){const h=handles.querySelector(`[data-diagram-handle="${name}"]`);if(h)positionHandle(h,ends[name==='start'?0:1]);}}return;}
  handles.replaceChildren();if(tool!=='select')return;const shape=selectedShape(),edge=selectedEdge();
  if(shape){const boxes=selection.map(n=>n.getBoundingClientRect());handle('resize',{x:Math.max(...boxes.map(b=>b.right)),y:Math.max(...boxes.map(b=>b.bottom))},'拖动调整节点大小');
   for(const side of ['top','right','bottom','left']){const p=anchor(shape,side),offset=18/viewScale();p.x+=side==='left'?-offset:side==='right'?offset:0;p.y+=side==='top'?-offset:side==='bottom'?offset:0;handle('connect-'+side,p,'从这里拖到另一个图形，创建连线');}
  }
  if(edge){const ends=endpoints(edge);if(ends.length!==2)return;handle('start',ends[0],'拖动更换起点');handle('end',ends[1],'拖动更换终点');const points=vertices(edge);
   if(points){for(let i=0;i<points.length-1;i++){const a=points[i],b=points[i+1],m=edge.getScreenCTM(),pa=point(a.x,a.y,m),pb=point(b.x,b.y,m);if(Math.hypot(pa.x-pb.x,pa.y-pb.y)*viewScale()<28)continue;handle('segment-'+i,{x:(pa.x+pb.x)/2,y:(pa.y+pb.y)/2},'拖动这一段，调整折线位置');}}
   else handle('bend',edge.getPointAtLength(edge.getTotalLength()/2).matrixTransform(edge.getScreenCTM()),'拖动调整连线走向');
  }
 }
 function showSnap(shape){snapOutline.hidden=!shape;if(!shape)return;const b=shape.getBoundingClientRect(),pad=5/viewScale();Object.assign(snapOutline.style,{left:b.left+win.scrollX-pad+'px',top:b.top+win.scrollY-pad+'px',width:b.width+pad*2+'px',height:b.height+pad*2+'px'});}
 function clearConnectionPreview(){connectionPreview.replaceChildren();snapOutline.hidden=true;}
 function nodePath(node){const path=[];for(let n=node;n&&n!==root;n=n.parentElement)path.unshift([...n.parentElement.children].indexOf(n));return node?path:null;}
 const resolvePath=path=>path?.reduce((n,i)=>n?.children[i],root);
 function cancelGesture(){const g=gesture;if(!g)return;gesture=null;if(g.capture.hasPointerCapture(g.id))g.capture.releasePointerCapture(g.id);root.outerHTML=g.before;root=doc.querySelector('[data-editor-component="diagram"]');selection=g.selectionPaths.map(resolvePath).filter(Boolean);textTarget=resolvePath(g.textPath);clearConnectionPreview();suppressClick=true;draw();}
 function connectionTarget(g,p){const shape=shapeAt(g.svg,p,14/viewScale());const other=g.kind==='connect-new'?g.from:byKey(g.svg,g.edge?.dataset[g.kind==='start'?'diagramTo':'diagramFrom']);return shape&&shape!==other?shape:null;}
 function previewConnection(g,p){
  const shape=connectionTarget(g,p);g.target=shape;g.targetPort=shape?port(shape,p):null;showSnap(shape);const end=shape?anchor(shape,g.targetPort):p;
  if(g.kind==='connect-new'){
   const start=anchor(g.from,g.startPort),a={x:start.x+win.scrollX,y:start.y+win.scrollY},b={x:end.x+win.scrollX,y:end.y+win.scrollY},endPort=g.targetPort||(['left','right'].includes(g.startPort)?(end.x>=start.x?'left':'right'):(end.y>=start.y?'top':'bottom'));
   const color=shape?'#16a34a':'#2563eb',marker=make('marker',{id:'diagram-drag-arrow',markerWidth:8,markerHeight:8,refX:7,refY:4,orient:'auto'});marker.append(make('path',{d:'M0 0L8 4L0 8Z',fill:color}));const defs=make('defs');defs.append(marker);
   connectionPreview.replaceChildren(defs,make('path',{d:orthogonalPath(a,b,g.startPort,endPort,24/viewScale()),fill:'none',stroke:color,'stroke-width':2/viewScale(),'marker-end':'url(#diagram-drag-arrow)'}));
  }else{g.edge=routeEdge(g.edge,{[g.kind]:end,[g.kind+'Port']:g.targetPort||undefined,reroute:true});positionHandle(g.capture,end);}
 }
 function setTool(next){finishText();win.focus();tool=['select','process','terminal','decision','text','connect'].includes(next)?next:'select';source=null;doc.documentElement.style.cursor=tool==='select'?'':'crosshair';draw();}
 function addNode(svg,p,repeat=false){
  const at=local(svg,p),group=make('g',{'data-diagram-node':'',transform:`translate(${at.x-90} ${at.y-40})`});let shape;
  if(tool==='decision')shape=make('polygon',{points:'90,-10 190,40 90,90 -10,40',fill:'#fef3c7'});
  else if(tool!=='text')shape=make('rect',{width:180,height:80,rx:tool==='terminal'?40:6,fill:tool==='terminal'?'#fce7f3':'#dbeafe'});
  if(shape){shape.setAttribute('stroke','#64748b');shape.setAttribute('stroke-width','1.5');group.append(shape);}
  const text=make('text',{x:90,y:40,'text-anchor':'middle','dominant-baseline':'middle','font-size':16,fill:'#1e293b'});text.textContent=tool==='decision'?'是否满足条件？':tool==='terminal'?'开始 / 结束':tool==='text'?'文字说明':'处理步骤';group.append(text);svg.append(group);selection=[group];textTarget=text;if(!repeat){tool='select';doc.documentElement.style.cursor='';}fitCanvas(svg);record();
 }
 const shapeDragType='application/x-html-editor-diagram-shape';
 const dropOutline=doc.createElement('div');dropOutline.hidden=true;
 dropOutline.style.cssText='position:absolute;pointer-events:none;border:2px dashed #2563eb;border-radius:6px;background:#2563eb08;box-sizing:border-box';overlay.append(dropOutline);
 function dropCanvas(event){
  if(!event.dataTransfer?.types.includes(shapeDragType))return null;
  const svg=canvasAt(event);return svg&&root.contains(svg)?svg:null;
 }
 function dragover(event){
  const svg=dropCanvas(event);dropOutline.hidden=!svg;if(!svg)return;
  event.preventDefault();event.stopPropagation();event.dataTransfer.dropEffect='copy';
  const b=svg.getBoundingClientRect();Object.assign(dropOutline.style,{left:b.left+win.scrollX+'px',top:b.top+win.scrollY+'px',width:b.width+'px',height:b.height+'px'});
 }
 function drop(event){
  dropOutline.hidden=true;const svg=dropCanvas(event);if(!svg)return;
  event.preventDefault();event.stopPropagation();const next=event.dataTransfer.getData(shapeDragType);
  if(!['process','terminal','decision','text'].includes(next))return;
  finishText();tool=next;source=null;addNode(svg,{x:event.clientX,y:event.clientY});win.focus();
 }
 const clearDrop=()=>{dropOutline.hidden=true;};
 doc.addEventListener('dragover',dragover,true);doc.addEventListener('drop',drop,true);doc.addEventListener('dragleave',clearDrop,true);doc.addEventListener('dragend',clearDrop,true);
 function connect(target){
  choose(target);const shape=selectedShape();if(!shape)return;
  if(!source){source=shape;draw();return;}
  if(shape===source||shape.closest('svg')!==source.closest('svg'))return;
  const svg=shape.closest('svg'),a=center(source),b=center(shape),horizontal=Math.abs(a.x-b.x)>Math.abs(a.y-b.y);
  const start=horizontal?(b.x>a.x?'right':'left'):(b.y>a.y?'bottom':'top'),end=horizontal?(b.x>a.x?'left':'right'):(b.y>a.y?'top':'bottom');
  createConnection(source,shape,start,end);
 }
 function createConnection(from,shape,start,end){
  const svg=shape.closest('svg');
  const marker=make('marker',{id:'arrow-'+uid(),markerWidth:8,markerHeight:8,refX:7,refY:4,orient:'auto',markerUnits:'userSpaceOnUse'});marker.append(make('path',{d:'M0 0L8 4L0 8Z',fill:'#64748b'}));let defs=svg.querySelector('defs');if(!defs){defs=make('defs');svg.prepend(defs);}defs.append(marker);
  const edge=make('path',{d:'M0 0L1 1',fill:'none',stroke:'#64748b','stroke-width':2,'marker-end':`url(#${marker.id})`,'data-diagram-from':key(from),'data-diagram-to':key(shape),'data-diagram-from-port':start,'data-diagram-to-port':end});svg.insertBefore(edge,defs.nextSibling);routeEdge(edge);selection=[edge];textTarget=null;source=null;tool='select';doc.documentElement.style.cursor='';record();
 }
 function setStyle(property,value){finishText();if(!['fill','stroke'].includes(property)||!/^#[\da-f]{6}$/i.test(value))return;const node=property==='fill'?selectedShape():selectedShape()||selectedEdge();if(node){node.style.setProperty(property,value);record();}}
 function setRoute(value){const edge=selectedEdge();if(!edge)return;bindEdges(edge.closest('svg'));edge.dataset.diagramRoute=value==='straight'?'straight':'orthogonal';delete edge.dataset.diagramBend;routeEdge(edge);record();}
 function pointerdown(event){
  suppressClick=false;if(event.button!==0||event.target.closest('textarea,input'))return;
  const h=event.target.closest('[data-diagram-handle]');if(!h&&!root.contains(event.target)&&!canvasAt(event))return;
  win.focus();if(tool!=='select')return;finishText();if(!h)choose(hitTarget(event));
  const svg=selection[0]?.closest('svg');if(!svg||!selection.every(n=>isSVG(n)&&n.localName!=='svg'))return;
  let kind=h?.dataset.diagramHandle||'move';
  bindEdges(svg);const label=event.target.closest('text[data-diagram-edge-label]')||(event.target.hasAttribute('data-diagram-edge-label-background')?selection.find(node=>node.matches('text[data-diagram-edge-label]')):null),labelEdge=label?byKey(svg,label.dataset.diagramEdgeLabel):null;if(!h&&labelEdge)kind='label';
  if(kind==='move'&&selectedEdge()){const i=segmentIndex(selectedEdge(),{x:event.clientX,y:event.clientY});kind=i===null?'bend':'segment-'+i;}
  const from=selectedShape(),startPort=kind.startsWith('connect-')?kind.slice(8):null;if(startPort)kind='connect-new';
  event.preventDefault();const capture=h||event.target;capture.setPointerCapture(event.pointerId);
  gesture={kind,label,labelEdge,svg,x:event.clientX,y:event.clientY,capture,id:event.pointerId,started:false,before:snapshot(),selectionPaths:selection.map(nodePath),textPath:nodePath(textTarget),from,startPort};
 }
 function pointermove(event){
  const g=gesture;if(!g)return;const dx=event.clientX-g.x,dy=event.clientY-g.y,p={x:event.clientX,y:event.clientY};
  if(!g.started&&Math.hypot(dx,dy)*viewScale()<3)return;
  if(!g.started){g.started=true;bindEdges(g.svg);g.transforms=selection.map(n=>[n,n.getAttribute('transform')||'']);g.moved=new Set(selection.flatMap(n=>isShape(n)?[key(n)]:shapes(n).map(key)));const boxes=selection.map(n=>n.getBoundingClientRect());g.box={x:Math.min(...boxes.map(b=>b.left)),y:Math.min(...boxes.map(b=>b.top)),right:Math.max(...boxes.map(b=>b.right)),bottom:Math.max(...boxes.map(b=>b.bottom))};g.edge=selectedEdge();g.vertices=g.edge?vertices(g.edge):null;
   if(g.edge&&g.edge.localName!=='path'){const edge=make('path');for(const attr of g.edge.attributes)if(!['x1','x2','y1','y2','points'].includes(attr.name))edge.setAttribute(attr.name,attr.value);edge.setAttribute('d',vertexPath(g.vertices));g.edge.replaceWith(edge);selection=[edge];g.edge=edge;}
  }
  if(g.kind==='label'){g.label.dataset.diagramLabelPosition=nearestPosition(g.labelEdge,p);moveEdgeLabel(g.labelEdge);}
  else if(g.kind==='move'){for(const [n,base]of g.transforms)translate(n,dx,n.hasAttribute('data-diagram-participant')?0:dy,base);reroute(g.svg,g.moved);}
  else if(g.kind==='resize'){
   const sx=Math.max(.3,(g.box.right-g.box.x+dx)/(g.box.right-g.box.x)),sy=Math.max(.3,(g.box.bottom-g.box.y+dy)/(g.box.bottom-g.box.y));
   for(const [n,base]of g.transforms){const p=local(n.parentNode,{x:g.box.x,y:g.box.y});n.setAttribute('transform',`translate(${p.x} ${p.y}) scale(${sx} ${sy}) translate(${-p.x} ${-p.y}) ${base}`);}reroute(g.svg,g.moved);
  }else if(g.kind.startsWith('segment-')&&g.edge&&g.vertices){
   const i=Number(g.kind.slice(8)),points=g.vertices.map(p=>({...p})),a=local(g.edge,{x:g.x,y:g.y}),b=local(g.edge,p),first={...points[0]},last={...points.at(-1)},horizontal=Math.abs(points[i].y-points[i+1].y)<.01,vertical=Math.abs(points[i].x-points[i+1].x)<.01;
   for(const index of [i,i+1]){if(!horizontal)points[index].x+=b.x-a.x;if(!vertical)points[index].y+=b.y-a.y;}
   if(i===0){const next=g.vertices[1],length=Math.hypot(next.x-first.x,next.y-first.y),ratio=Math.min(.25,20/Math.max(1,length)),stub={x:first.x+(next.x-first.x)*ratio,y:first.y+(next.y-first.y)*ratio};points[0]={x:stub.x+(horizontal?0:b.x-a.x),y:stub.y+(vertical?0:b.y-a.y)};points.unshift(first,stub);}
   if(i===g.vertices.length-2){const prev=g.vertices.at(-2),length=Math.hypot(prev.x-last.x,prev.y-last.y),ratio=Math.min(.25,20/Math.max(1,length)),stub={x:last.x+(prev.x-last.x)*ratio,y:last.y+(prev.y-last.y)*ratio};points[points.length-1]={x:stub.x+(horizontal?0:b.x-a.x),y:stub.y+(vertical?0:b.y-a.y)};points.push(stub,last);}
   delete g.edge.dataset.diagramRoute;delete g.edge.dataset.diagramBend;g.edge.setAttribute('d',vertexPath(points));moveEdgeLabel(g.edge);if(g.capture.dataset?.diagramHandle)positionHandle(g.capture,p);
  }else if(g.kind==='bend'&&g.edge){const at=local(g.edge,p);g.edge.dataset.diagramBend=String(['left','right'].includes(g.edge.dataset.diagramFromPort||'right')?at.x:at.y);g.edge.dataset.diagramRoute='orthogonal';g.edge=routeEdge(g.edge);}
  else if(['start','end','connect-new'].includes(g.kind))previewConnection(g,p);
  draw();
 }
 function pointerup(event){
  const g=gesture;if(!g)return;
  if(event.type==='pointercancel'){cancelGesture();return;}
  const connecting=['start','end','connect-new'].includes(g.kind);
  if(g.started&&connecting){previewConnection(g,{x:event.clientX,y:event.clientY});if(!g.target){cancelGesture();return;}}
  gesture=null;if(g.capture.hasPointerCapture(g.id))g.capture.releasePointerCapture(g.id);clearConnectionPreview();
  if(g.started){
   if(g.kind==='connect-new')createConnection(g.from,g.target,g.startPort,g.targetPort);
   else{if(connecting){const name=g.kind==='start'?'From':'To';g.edge.dataset['diagram'+name]=key(g.target);g.edge.dataset['diagram'+name+'Port']=g.targetPort;delete g.edge.dataset.diagramBend;g.edge.dataset.diagramRoute=g.edge.dataset.diagramRoute==='straight'?'straight':'orthogonal';routeEdge(g.edge);}fitCanvas(g.svg);record();}
   suppressClick=true;
  }draw();
 }
 doc.addEventListener('pointerdown',pointerdown,true);doc.addEventListener('pointermove',pointermove,true);doc.addEventListener('pointerup',pointerup,true);doc.addEventListener('pointercancel',pointerup,true);

 const undo=()=>{if(index>0)restore(index-1);},redo=()=>{if(index<history.length-1)restore(index+1);};
 const resize=()=>draw();win.addEventListener('resize',resize);doc.addEventListener('click',click,true);doc.addEventListener('dblclick',doubleClick,true);doc.addEventListener('keydown',keydown);
 history=[snapshot()];draw();
 return {remove,editText,undo,redo,setTool,setStyle,setRoute,get state(){return {...editState(),canUndo:index>0,canRedo:index<history.length-1};},expand(){finishText();if(!selection.length)return;const parent=selection[0].parentElement;if(parent&&parent!==root&&parent!==doc.body){selection=[parent];draw();}},finishText,
  html(){finishText();return root.outerHTML;},
  destroy(){finishText(true);editStyle.remove();doc.documentElement.style.cursor='';for(const [type,fn]of [['pointerdown',pointerdown],['pointermove',pointermove],['pointerup',pointerup],['pointercancel',pointerup],['dragover',dragover],['drop',drop],['dragleave',clearDrop],['dragend',clearDrop]])doc.removeEventListener(type,fn,true);overlay.remove();doc.removeEventListener('click',click,true);doc.removeEventListener('dblclick',doubleClick,true);doc.removeEventListener('keydown',keydown);win.removeEventListener('resize',resize);}
 };
}
