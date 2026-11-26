import test from 'node:test';
import assert from 'node:assert/strict';
import ELK from 'elkjs/lib/elk.bundled.js';
import {arrangeFlowchart,inspectFlowchartGeometry} from '../requirements-flowchart-layout.mjs';

const retryGraph=()=>({id:'flow',layoutOptions:{
 'elk.algorithm':'layered','elk.direction':'DOWN','elk.edgeRouting':'ORTHOGONAL',
 'elk.padding':'[top=32,left=32,bottom=32,right=32]','elk.spacing.nodeNode':'64',
 'elk.layered.spacing.nodeNodeBetweenLayers':'88','elk.spacing.edgeNode':'28',
 'elk.spacing.edgeEdge':'24','elk.edgeLabels.inline':'false',
},children:['s','edit','check','save','done','retry'].map(id=>({id,width:200,height:80})),
 edges:[['s','edit'],['edit','check'],['check','save','信息完整'],['save','done'],['check','retry','信息不完整'],['retry','edit']].map(([a,b,label],i)=>({id:'edge-'+i,sources:[a],targets:[b],...(label?{labels:[{text:label,width:100,height:32}]}:{})}))});

test('automatic layout also tries labels near destinations to shorten conditional flows without losing relationships',async()=>{
 const graph=retryGraph(),original=structuredClone(graph),elk=new ELK();
 const centered=await elk.layout({...structuredClone(graph),layoutOptions:{...graph.layoutOptions,'elk.layered.nodePlacement.strategy':'BRANDES_KOEPF','elk.layered.nodePlacement.bk.fixedAlignment':'BALANCED'}});
 const arranged=await arrangeFlowchart(graph,elk),quality=inspectFlowchartGeometry(arranged);
 assert.equal(quality.collisions,0);assert.equal(quality.crossings,0);
 assert.ok(arranged.height<centered.height-40,'branch labels should not force an otherwise unnecessary full row of whitespace');
 assert.deepEqual(arranged.edges.map(e=>[e.id,e.sources,e.targets,e.labels?.map(l=>l.text)]),graph.edges.map(e=>[e.id,e.sources,e.targets,e.labels?.map(l=>l.text)]));
 assert.deepEqual(graph,original);
});

test('layout evaluation detects cards, labels, and unrelated connectors obscuring each other',()=>{
 const graph={width:500,height:500,children:[{id:'card',x:100,y:100,width:200,height:80}],edges:[
 {id:'a',sections:[{startPoint:{x:200,y:50},endPoint:{x:200,y:300}}],labels:[{x:110,y:110,width:80,height:32}]},
 {id:'b',sections:[{startPoint:{x:50,y:150},endPoint:{x:350,y:150}}],labels:[{x:120,y:115,width:80,height:32}]},
 ]};
 const quality=inspectFlowchartGeometry(graph);
 assert.ok(quality.collisions>=5);assert.equal(quality.crossings,1);
});

test('automatic layout refuses to publish unresolved collisions',async()=>{
 const bad={width:300,height:200,children:[{id:'one',x:10,y:10,width:100,height:80},{id:'two',x:40,y:40,width:100,height:80}],edges:[]};
 await assert.rejects(arrangeFlowchart({id:'flow',children:[],edges:[]},{layout:async()=>bad}),{code:'FLOWCHART_LAYOUT_INVALID'});
});
