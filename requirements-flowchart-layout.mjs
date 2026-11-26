// Compare complete local layouts; business nodes, conditions and outcomes are
// never inferred or removed to improve the drawing.
const overlap=(a,b,inset=0)=>Math.min(a.x+a.width,b.x+b.width)-Math.max(a.x,b.x)>inset&&Math.min(a.y+a.height,b.y+b.height)-Math.max(a.y,b.y)>inset;
function hits(segment,box,inset=2){
 const [a,b]=segment;
 if(Math.abs(a.x-b.x)<.01)return a.x>box.x+inset&&a.x<box.x+box.width-inset&&Math.max(a.y,b.y)>box.y+inset&&Math.min(a.y,b.y)<box.y+box.height-inset;
 if(Math.abs(a.y-b.y)<.01)return a.y>box.y+inset&&a.y<box.y+box.height-inset&&Math.max(a.x,b.x)>box.x+inset&&Math.min(a.x,b.x)<box.x+box.width-inset;
 return false;
}
function crosses(first,second){
 const [a,b]=first,[c,d]=second;
 const vertical=Math.abs(a.x-b.x)<.01,otherVertical=Math.abs(c.x-d.x)<.01;
 if(vertical===otherVertical)return false;
 const [v1,v2]=vertical?first:second,[h1,h2]=vertical?second:first;
 return v1.x>Math.min(h1.x,h2.x)+1&&v1.x<Math.max(h1.x,h2.x)-1&&h1.y>Math.min(v1.y,v2.y)+1&&h1.y<Math.max(v1.y,v2.y)-1;
}

export function inspectFlowchartGeometry(graph){
 const nodes=graph.children||[],labels=[],segments=[];
 let collisions=0,crossings=0,bends=0,length=0;
 for(const edge of graph.edges||[]){
  for(const label of edge.labels||[])labels.push({...label,edge:edge.id});
  for(const section of edge.sections||[]){
   const points=[section.startPoint,...(section.bendPoints||[]),section.endPoint];
   bends+=Math.max(0,points.length-2);
   for(let i=1;i<points.length;i++){
    const pair=[points[i-1],points[i]];
    segments.push({pair,edge:edge.id});length+=Math.abs(pair[0].x-pair[1].x)+Math.abs(pair[0].y-pair[1].y);
    for(const node of nodes)if(hits(pair,node))collisions++;
   }
  }
 }
 for(let a=0;a<nodes.length;a++)for(let b=a+1;b<nodes.length;b++)if(overlap(nodes[a],nodes[b],1))collisions++;
 for(let a=0;a<labels.length;a++){
  for(const node of nodes)if(overlap(labels[a],node,1))collisions++;
  for(let b=a+1;b<labels.length;b++)if(overlap(labels[a],labels[b],1))collisions++;
  for(const segment of segments)if(segment.edge!==labels[a].edge&&hits(segment.pair,labels[a]))collisions++;
 }
 for(let a=0;a<segments.length;a++)for(let b=a+1;b<segments.length;b++)if(segments[a].edge!==segments[b].edge&&crosses(segments[a].pair,segments[b].pair))crossings++;
 const area=graph.width*graph.height;
 return {collisions,crossings,bends,length,area,score:collisions*1e9+crossings*1e6+bends*1000+length+area/1000};
}

export async function arrangeFlowchart(graph,elk){
 const variants=[
  {'elk.layered.nodePlacement.strategy':'BRANDES_KOEPF','elk.layered.nodePlacement.bk.fixedAlignment':'BALANCED'},
  {'elk.layered.nodePlacement.strategy':'NETWORK_SIMPLEX'},
  {'elk.layered.nodePlacement.strategy':'BRANDES_KOEPF','elk.layered.nodePlacement.bk.fixedAlignment':'LEFTUP','elk.spacing.nodeNode':'80','elk.layered.spacing.nodeNodeBetweenLayers':'104'},
  {labelPlacement:'HEAD','elk.spacing.edgeLabel':'28','elk.layered.nodePlacement.strategy':'BRANDES_KOEPF','elk.layered.nodePlacement.bk.fixedAlignment':'BALANCED'},
  {labelPlacement:'HEAD','elk.spacing.edgeLabel':'28','elk.layered.nodePlacement.strategy':'NETWORK_SIMPLEX'},
 ];
 let best;
 for(const {labelPlacement,...options} of variants){
  const input={...structuredClone(graph),layoutOptions:{...graph.layoutOptions,...options}};
  // Center labels can add an entire extra layer. Try destination labels as
  // well, but keep them only when the measured drawing is actually clearer.
  if(labelPlacement)for(const edge of input.edges||[])for(const label of edge.labels||[])label.layoutOptions={...label.layoutOptions,'elk.edgeLabels.placement':labelPlacement};
  const candidate=await elk.layout(input);
  const quality=inspectFlowchartGeometry(candidate);
  if(!best||quality.score<best.quality.score)best={graph:candidate,quality};
 }
 if(best.quality.collisions)throw Object.assign(new Error('流程图排版仍有遮挡，已有流程图已保留'),{code:'FLOWCHART_LAYOUT_INVALID'});
 return best.graph;
}
