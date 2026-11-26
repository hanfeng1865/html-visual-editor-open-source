import test from 'node:test';
import assert from 'node:assert/strict';
import {readAIEvents,readAIModelResponse} from '../ai-stream.mjs';
function streamResponse(text,step=7){
 const bytes=new TextEncoder().encode(text);
 return new Response(new ReadableStream({start(controller){for(let i=0;i<bytes.length;i+=step)controller.enqueue(bytes.slice(i,i+step));controller.close();}}),{headers:{'content-type':'text/event-stream'}});
}
const frame=value=>'data: '+JSON.stringify(value)+'\r\n\r\n';
test('SSE preserves Chinese text across byte boundaries and ignores heartbeat frames',async()=>{
 const events=[];
 await readAIEvents(streamResponse(': keepalive\r\n\r\n'+frame({text:'修改标题'})+'data: [DONE]\r\n\r\n',1),event=>events.push(event));
 assert.deepEqual(events,[{text:'修改标题'}]);
});
test('model summaries arrive incrementally while code and reasoning fields stay out of progress',async()=>{
 const content=JSON.stringify({summary:'修改标题，\n保留交互。',edits:[{after:'<h1>新标题</h1>'}],explanation:'已修改'}),events=[];
 const messages=[];
 for(let i=0;i<content.length;i+=6)messages.push(frame({choices:[{delta:{content:content.slice(i,i+6),reasoning_content:'private draft'}}]}));
 messages.push(frame({choices:[{delta:{},finish_reason:'stop'}]}),'data: [DONE]\n\n');
 const result=await readAIModelResponse(streamResponse(messages.join('')),event=>events.push(event));
 assert.equal(result.choices[0].message.content,content);
 const summaries=events.filter(event=>event.type==='summary');
 assert.ok(summaries.length>1);assert.equal(summaries.at(-1).text,'修改标题，\n保留交互。');
 assert.ok(!JSON.stringify(events).includes('private draft'));assert.ok(!JSON.stringify(events).includes('<h1>'));
});
test('interrupted or malformed streams do not produce an applicable result',async()=>{
 await assert.rejects(readAIModelResponse(streamResponse(frame({choices:[{delta:{content:'{"summary":"未完成'}}]}))),/中断/);
 await assert.rejects(readAIModelResponse(streamResponse('data: {invalid}\n\n')),/格式无效/);
});
test('non-streaming model responses remain supported',async()=>{
 const content=JSON.stringify({summary:'更新标题',edits:[],explanation:'修改说明'}),progress=[];
 const response=new Response(JSON.stringify({choices:[{message:{content}}]}),{headers:{'content-type':'application/json'}});
 const result=await readAIModelResponse(response,event=>progress.push(event));
 assert.equal(result.choices[0].message.content,content);assert.deepEqual(progress,[{type:'summary',text:'更新标题'}]);
});

test('stream overhead and private reasoning do not consume the generated content budget',async()=>{
 const content=JSON.stringify({summary:'更新页面',edits:[],explanation:'完成'}),progress=[];
 const metadata={id:'chat-test',model:'test',usage:null};
 const reasoning=frame({...metadata,choices:[{delta:{reasoning_content:'private draft '.repeat(500)}}]});
 const wire=reasoning.repeat(2100)+frame({choices:[{delta:{content},finish_reason:'stop'}]});
 assert.ok(Buffer.byteLength(wire)>12*1024*1024);
 const result=await readAIModelResponse(streamResponse(wire,65536),event=>progress.push(event));
 assert.equal(result.choices[0].message.content,content);
 assert.ok(!JSON.stringify(progress).includes('private draft'));
});

test('progress events may cumulatively exceed the budget while each event stays bounded',async()=>{
 const events=Array.from({length:20},()=>({type:'output',characters:100}));
 events.push({type:'result',proposal:{id:'complete'}});
 const received=[];
 await readAIEvents(streamResponse(events.map(frame).join(''),65536),event=>received.push(event),{maxBytes:128});
 assert.deepEqual(received,events);
});

test('an event at the byte limit is accepted even when its separator crosses network chunks',async()=>{
 const event={text:'修改页面'},wire=frame(event),maxBytes=Buffer.byteLength(wire)-4;
 for(const step of [1,65536]){
  const received=[];
  await readAIEvents(streamResponse(wire,step),event=>received.push(event),{maxBytes});
  assert.deepEqual(received,[event]);
 }
});

test('emoji split across model events use the UTF-8 size of the joined text',async()=>{
 const messages=Array.from({length:100},()=>frame({choices:[{delta:{content:'\ud83d'}}]})+frame({choices:[{delta:{content:'\ude00'}}]}));
 messages.push(frame({choices:[{delta:{},finish_reason:'stop'}]}));
 const result=await readAIModelResponse(streamResponse(messages.join('')),undefined,{maxBytes:400});
 assert.equal(result.choices[0].message.content,'😀'.repeat(100));
});

test('the model content budget counts accumulated UTF-8 bytes, not characters',async()=>{
 const messages=Array.from({length:100},()=>frame({choices:[{delta:{content:'修改'}}]}));
 messages.push(frame({choices:[{delta:{},finish_reason:'stop'}]}));
 await assert.rejects(readAIModelResponse(streamResponse(messages.join('')),undefined,{maxBytes:599}),/模型响应超过/);
 const result=await readAIModelResponse(streamResponse(messages.join('')),undefined,{maxBytes:600});
 assert.equal(result.choices[0].message.content,'修改'.repeat(100));
});

test('oversized complete and unfinished SSE frames are rejected and the reader is cancelled',async()=>{
 for(const ending of ['\n\n','']){
  let cancelled=false;
  const response=new Response(new ReadableStream({start(controller){
   controller.enqueue(new TextEncoder().encode('data: '+JSON.stringify({text:'文'.repeat(100)})+ending));
  },cancel(){cancelled=true;}}));
  await assert.rejects(readAIEvents(response,()=>assert.fail('oversized frame must not be delivered'),{maxBytes:128}),/模型响应超过/);
  assert.equal(cancelled,true);
  assert.equal(response.body.locked,false);
 }
});

test('diagram responses can exceed the default response budget in JSON and streaming modes',async()=>{
 const content=JSON.stringify({title:'完整图解',html:'x'.repeat(13*1024*1024)});
 const json=JSON.stringify({choices:[{message:{content}}]});
 await assert.rejects(readAIModelResponse(new Response(json)),/12MB/);
 assert.equal((await readAIModelResponse(new Response(json),undefined,{maxBytes:Infinity})).choices[0].message.content,content);
 const events=frame({choices:[{delta:{content},finish_reason:'stop'}]})+'data: [DONE]\n\n';
 const result=await readAIModelResponse(streamResponse(events,65536),undefined,{maxBytes:Infinity});
 assert.equal(result.choices[0].message.content,content);
 let received;
 await readAIEvents(streamResponse(frame({type:'result',result:{html:content}}),65536),event=>{received=event.result.html;},{maxBytes:Infinity});
 assert.equal(received,content);
});
