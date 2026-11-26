import test from 'node:test';
import assert from 'node:assert/strict';
import {generatePlannerFlowchart} from '../requirements-planner-flowchart.mjs';
import {createFlowchartStream} from '../requirements-flowchart-stream.mjs';

const diagram=title=>({title,nodes:[{id:'start',kind:'start',label:'填写申请'},{id:'done',kind:'end',label:'完成申请'}],edges:[{from:'start',to:'done'}]});
const state={description:'申请流程',images:[],ends:[{name:'用户端',rows:[{module:'业务',feature:'申请',description:'填写并提交'}]}],questions:[],risks:[],files:[]};
const skills={load:async()=>({instruction:'',skill:{source:'default'}})};
const deferred=()=>{let resolve;return {promise:new Promise(r=>{resolve=r;}),resolve:value=>resolve(value)};};

test('stream parser handles strings, nested arrays, escapes and arbitrary boundaries without premature output',()=>{
 const expected=[{title:'中文 😀 \\" } ] {',nodes:[{label:'"diagrams":[{}]'}],rules:['a\\b']},{title:'二',nodes:[]}];
 const content='```json\n'+JSON.stringify({summary:'diagrams [{fake}]',other:{diagrams:[{fake:true}]},diagrams:expected,questions:[]})+'\n```';
 for(const size of [1,2,7,content.length]){
  const result=[],accept=createFlowchartStream((diagram,index)=>result.push({diagram,index}));
  for(let i=0;i<content.length;i+=size)accept(content.slice(0,i));
  accept(content);accept(content);
  assert.deepEqual(result,expected.map((diagram,index)=>({diagram,index})));
 }
 const result=[],accept=createFlowchartStream(value=>result.push(value));
 accept('{"diagrams":[{"title":"unfinished\\"');assert.deepEqual(result,[]);
});

test('a complete flowchart is displayed before the model finishes the remaining diagrams',async()=>{
 const first=diagram('先看这张图'),second=diagram('之后追加这张图'),value={title:'申请流程',diagrams:[first,second],questions:[]};
 const gate=deferred(),ready=deferred(),events=[];
 const prefix='{"title":"申请流程","diagrams":['+JSON.stringify(first)+',';
 const pending=generatePlannerFlowchart(state,{skills,onProgress:event=>{events.push(event);if(event.type==='flowchart-part')ready.resolve();},ai:{discussRequirements:async({onContent})=>{
  for(let end=1;end<=prefix.length;end++)onContent?.(prefix.slice(0,end));
  await gate.promise;onContent?.(JSON.stringify(value));return value;
 }}});
 let timer;
 try{
  await Promise.race([ready.promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('首张完整流程图未在后续生成结束前交付')),3000);})]);
  assert.equal(events.filter(event=>event.type==='flowchart-part').length,1);
  assert.match(events.find(event=>event.type==='flowchart-part').html,/先看这张图/);
 }finally{clearTimeout(timer);gate.resolve();}
 const result=await pending;
 assert.equal(events.filter(event=>event.type==='flowchart-part').length,2);
 assert.match(result.html,/之后追加这张图/);
});
