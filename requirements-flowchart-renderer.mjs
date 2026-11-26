import ELK from 'elkjs/lib/elk.bundled.js';
import {arrangeFlowchart} from './requirements-flowchart-layout.mjs';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const invalid=message=>{throw Object.assign(new Error('流程图结构无效：'+message+'；已有流程图已保留'),{code:'FLOWCHART_STRUCTURE_INVALID'});};
const kinds=new Set(['start','action','decision','end']);
function text(value,name,limit,optional=false){
 if(optional&&(value===undefined||value===''))return '';
 if(typeof value!=='string'||!value.trim()||value.length>limit)invalid(name+'为空或过长');
 return value.trim();
}
function list(value,name){
 if(value===undefined)return [];
 if(!Array.isArray(value)||value.length>100)invalid(name+'格式不正确');
 return value.map(item=>text(item,name,4000));
}

// Validate relationships before layout. No link, branch or outcome is inferred here.
export function validateFlowchart(value){
 const title=text(value?.title,'标题',150),summary=text(value?.summary,'概览',4000,true);
 if(!Array.isArray(value?.diagrams)||value.diagrams.length>40)invalid('缺少流程或流程过多');
 if(!value.diagrams.length&&!summary)invalid('无需成图时必须提供文字说明');
 const diagrams=value.diagrams.map(diagram=>{
  const title=text(diagram?.title,'分图标题',150);
  if(!Array.isArray(diagram.nodes)||!diagram.nodes.length||diagram.nodes.length>9||!Array.isArray(diagram.edges)||diagram.edges.length>120)invalid('每张分图需有 1–9 个步骤，最多 12 条连线');
  const ids=new Set();
  const nodes=diagram.nodes.map(node=>{
   if(typeof node?.id!=='string'||!/^[a-zA-Z0-9_-]{1,60}$/.test(node.id)||ids.has(node.id)||!kinds.has(node.kind))invalid('步骤标识重复或类型不正确');
   ids.add(node.id);
   return {id:node.id,kind:node.kind,label:text(node.label,'步骤名称',80),detail:text(node.detail,'步骤说明',2000,true)};
  });
  const connections=new Set(),edges=[];
  for(const edge of diagram.edges){
   if(!edge||!ids.has(edge.from)||!ids.has(edge.to)||edge.from===edge.to)invalid('连线指向不存在的步骤或自身');
   const label=text(edge.label,'分支条件',80,true),key=JSON.stringify([edge.from,edge.to,label]);
   // Only identical relationships are redundant. Different named conditions
   // can legitimately lead to the same outcome and must remain visible.
   if(connections.has(key))continue;
   connections.add(key);edges.push({from:edge.from,to:edge.to,label});
  }
  if(edges.length>12)invalid('每张分图最多 12 条不同的连线');
  const starts=nodes.filter(node=>node.kind==='start'),ends=nodes.filter(node=>node.kind==='end');
  if(starts.length!==1||!ends.length)invalid('每张分图需要一个起点和明确的结束结果');
  for(const node of nodes){
   const outgoing=edges.filter(edge=>edge.from===node.id);
   if(node.kind==='end'&&outgoing.length)invalid('结束结果不能继续连向正常步骤');
   if(node.kind==='decision'&&(outgoing.length<2||outgoing.length>3||outgoing.some(edge=>!edge.label)||new Set(outgoing.map(edge=>edge.label)).size!==outgoing.length))invalid('判断必须有 2–3 条不同且明确的条件分支');
   if(['start','action'].includes(node.kind)&&outgoing.length!==1)invalid('操作步骤需要一个明确的后续步骤，多种结果请使用判断步骤');
  }
  function reachable(initial,reverse=false){
   const visited=new Set(initial),queue=[...initial];
   for(const id of queue)for(const edge of edges)if((reverse?edge.to:edge.from)===id){const next=reverse?edge.from:edge.to;if(!visited.has(next)){visited.add(next);queue.push(next);}}
   return visited;
  }
  if(reachable([starts[0].id]).size!==nodes.length||reachable(ends.map(node=>node.id),true).size!==nodes.length)invalid('存在脱离主流程或无法到达结果的步骤');
  return {title,nodes,edges,rules:list(diagram.rules,'业务规则')};
 });
 return {title,summary,diagrams,rules:list(value.rules,'业务规则'),questions:list(value.questions,'待确认事项')};
}

// Conservative character widths also cover CJK and long unbroken labels.
function lines(value,columns){
 const result=[];
 for(const paragraph of value.split(/\r?\n/)){
  const chars=Array.from(paragraph);
  for(let i=0;i<chars.length;i+=columns)result.push(chars.slice(i,i+columns).join(''));
  if(!chars.length)result.push('');
 }
 return result;
}
const paragraph=value=>'<p style="margin:8px 0;line-height:1.6">'+escape(value)+'</p>';
const distinct=values=>[...new Set(values.map(value=>value.trim()))];
function noteText(value){const match=/^([^：:\n]{1,24})[：:]\s*([\s\S]+)$/.exec(value);return match?'<strong>'+escape(match[1])+'：</strong>'+escape(match[2]):escape(value);}
const items=values=>values.length?'<ul style="margin:12px 0;padding-left:24px;max-width:760px;font-size:16px;line-height:1.8">'+distinct(values).map(value=>'<li style="margin:10px 0">'+noteText(value)+'</li>').join('')+'</ul>':'';
function diagramNotes(diagram){
 const rules=distinct(diagram.rules),details=diagram.nodes.filter(n=>n.detail&&n.detail!==n.label&&!rules.includes(n.detail));
 const group=(kind,title,body)=>`<div data-flow-notes="${kind}" style="margin:24px 0 0;max-width:760px"><h3 style="margin:0 0 8px;font-size:17px">${title}</h3>${body}</div>`;
 return (rules.length?group('rules','关键规则',items(rules)):'')+(details.length?group('details','操作补充','<ul style="margin:0;padding-left:24px;font-size:16px;line-height:1.8">'+details.map(n=>`<li data-flow-note-for="${escape(n.id)}" style="margin:10px 0"><strong>${escape(n.label)}：</strong>${escape(n.detail)}</li>`).join('')+'</ul>'):'');
}

async function renderDiagram(diagram,index,elk){
 const nodeLines=new Map(diagram.nodes.map(node=>[node.id,lines(node.label,13)]));
 const edgeLines=diagram.edges.map(edge=>edge.label?lines(edge.label,10):[]);
 const visited=new Set(),active=new Set(),feedback=new Set();
 function visit(id){
  visited.add(id);active.add(id);
  diagram.edges.forEach((edge,i)=>{if(edge.from!==id)return;if(active.has(edge.to))feedback.add(i);else if(!visited.has(edge.to))visit(edge.to);});
  active.delete(id);
 }
 visit(diagram.nodes.find(node=>node.kind==='start').id);
 const ports=new Map(diagram.nodes.map(node=>[node.id,[]]));
 diagram.edges.forEach((edge,i)=>{
  ports.get(edge.from).push({id:'out-'+i,width:0,height:0,layoutOptions:{'elk.port.side':feedback.has(i)?'EAST':'SOUTH'}});
  ports.get(edge.to).push({id:'in-'+i,width:0,height:0,layoutOptions:{'elk.port.side':feedback.has(i)?'EAST':'NORTH'}});
 });
 const graph=await arrangeFlowchart({id:'flow-'+index,layoutOptions:{
  'elk.algorithm':'layered','elk.direction':'DOWN','elk.edgeRouting':'ORTHOGONAL',
  'elk.padding':'[top=32,left=32,bottom=32,right=32]',
  'elk.spacing.nodeNode':'64','elk.layered.spacing.nodeNodeBetweenLayers':'88',
  'elk.spacing.edgeNode':'28','elk.spacing.edgeEdge':'24',
  'elk.layered.spacing.edgeNodeBetweenLayers':'28',
  'elk.edgeLabels.inline':'false','elk.layered.considerModelOrder.strategy':'NODES_AND_EDGES',
  'elk.layered.thoroughness':'12','elk.randomSeed':'1','elk.layered.feedbackEdges':'true',
 },children:diagram.nodes.map(node=>({id:node.id,width:Math.max(192,Math.min(248,Math.max(...nodeLines.get(node.id).map(line=>Array.from(line).length))*16+40)),height:48+nodeLines.get(node.id).length*24+(node.kind==='decision'?24:0),ports:ports.get(node.id),layoutOptions:{'elk.portConstraints':'FIXED_SIDE',...(node.kind==='start'?{'elk.layered.layering.layerConstraint':'FIRST_SEPARATE'}:{})}})),
 edges:diagram.edges.map((edge,i)=>({id:'edge-'+i,sources:['out-'+i],targets:['in-'+i],...(edge.label?{labels:[{text:edge.label,width:Math.max(...edgeLines[i].map(line=>Array.from(line).length))*14+20,height:edgeLines[i].length*20+12}]}:{})})),
 },elk);
 const marker='flow-arrow-'+index;
 let svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${Math.ceil(graph.width)} ${Math.ceil(graph.height)}" role="img" aria-labelledby="flow-title-${index} flow-desc-${index}" style="width:100%;max-width:${Math.ceil(graph.width)}px;height:auto;display:block;margin:0 auto"><title id="flow-title-${index}">${escape(diagram.title)}</title><desc id="flow-desc-${index}">沿箭头查看操作顺序；判断步骤按连线上的条件进入对应分支。</desc><defs><marker id="${marker}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="#4f5d75"/></marker></defs>`;
 for(const edge of graph.edges){
  const i=Number(edge.id.slice(5));
  if(!edge.sections?.length)invalid('连线排布未完成');
  for(const section of edge.sections){
   const points=[section.startPoint,...(section.bendPoints||[]),section.endPoint];
   svg+=`<path data-diagram-key="flow-${index}-edge-${i}" data-flow-from="${escape(diagram.edges[i].from)}" data-flow-to="${escape(diagram.edges[i].to)}" d="${points.map((point,n)=>(n?'L':'M')+' '+point.x+' '+point.y).join(' ')}" fill="none" stroke="#60728c" stroke-width="1.5" stroke-linejoin="round" ${feedback.has(i)?'stroke-dasharray="5 4" ':''}marker-end="url(#${marker})"/>`;
  }
 }
 for(const edge of graph.edges)for(const label of edge.labels||[]){
  const i=Number(edge.id.slice(5));
  svg+=`<rect data-diagram-edge-label-background="flow-${index}-edge-${i}" x="${label.x}" y="${label.y}" width="${label.width}" height="${label.height}" rx="6" fill="#ffffff" stroke="#e2e8f0"/>`;
  svg+=`<text data-diagram-edge-label="flow-${index}-edge-${i}" x="${label.x+label.width/2}" y="${label.y+20}" text-anchor="middle" font-size="14" fill="#4f5d75">${edgeLines[i].map((line,n)=>`<tspan x="${label.x+label.width/2}" dy="${n?20:0}">${escape(line)}</tspan>`).join('')}</text>`;
 }
 for(const node of graph.children){
  const original=diagram.nodes.find(item=>item.id===node.id),decision=original.kind==='decision',terminal=['start','end'].includes(original.kind);
  const fill=decision?'#fff7e6':original.kind==='start'?'#edf3ff':terminal?'#eef2f7':'#ffffff';
  const stroke=decision?'#d4a24b':original.kind==='start'?'#7a98cc':'#b7c4d5';
  svg+=`<g data-flow-node="${escape(original.id)}"><rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="${terminal?24:10}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;
  if(decision)svg+=`<text x="${node.x+node.width/2}" y="${node.y+26}" text-anchor="middle" font-size="13" fill="#9b762e">判断条件</text>`;
  svg+=`<text x="${node.x+node.width/2}" y="${node.y+40+(decision?24:0)}" text-anchor="middle" font-size="16" fill="#2d3142">${nodeLines.get(original.id).map((line,n)=>`<tspan x="${node.x+node.width/2}" dy="${n?24:0}">${escape(line)}</tspan>`).join('')}</text></g>`;
 }
 svg+='</svg>';
 return `<section data-flowchart-section="${index}" style="margin:24px 0;padding:24px;background:#f8fafc;border:1px solid #e0e7f0;border-radius:12px"><h2 style="margin:0 0 16px;font-size:18px">${escape(diagram.title)}</h2>${feedback.size?'<p style="margin:0 0 12px;font-size:13px;color:#64748b">虚线表示返回前序步骤，调整后重新检查。</p>':''}${svg}${diagramNotes(diagram)}</section>`;
}

export async function renderFlowchart(value,{questions=[],risks=[],startIndex=0}={}){
 const flow=validateFlowchart(value),elk=new ELK();
 const sections=[];
 // The bundled Node implementation runs in-process and does not own a worker thread.
 for(const [index,diagram]of flow.diagrams.entries())sections.push(await renderDiagram(diagram,index+startIndex,elk));
 const pending=[...new Set([...questions,...flow.questions].filter(Boolean))];
 const component=`<div data-editor-component="diagram" style="width:100%;max-width:1100px;margin:0 auto;color:#2d3142;font-family:system-ui,-apple-system,'Microsoft YaHei','PingFang SC',sans-serif;font-size:16px;overflow-wrap:anywhere"><h1 style="margin:0 0 16px;font-size:24px">${escape(flow.title)}</h1>${flow.summary?paragraph(flow.summary):''}${sections.join('')}${flow.rules.length?'<h2 style="font-size:18px">业务规则</h2>'+items(flow.rules):''}${risks.length?'<h2 style="font-size:18px">业务提醒</h2>'+items(risks):''}${pending.length?'<h2 style="font-size:18px">待确认事项</h2>'+items(pending):''}</div>`;
 return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>'+escape(flow.title)+'</title></head><body style="margin:0;padding:24px;background:#ffffff">'+component+'</body></html>';
}
