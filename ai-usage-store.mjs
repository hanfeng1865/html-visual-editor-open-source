import {appendFile,mkdir} from 'node:fs/promises';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {join} from 'node:path';

const invalid=message=>Object.assign(new Error(message),{statusCode:400});
const tokenCount=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function normalizeUsage(usage){
 const inputTokens=tokenCount(usage?.prompt_tokens??usage?.input_tokens),outputTokens=tokenCount(usage?.completion_tokens??usage?.output_tokens);
 const totalTokens=tokenCount(usage?.total_tokens)??(inputTokens!==null&&outputTokens!==null?tokenCount(inputTokens+outputTokens):null);
 return {inputTokens,outputTokens,totalTokens};
}
function dateValue(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,10)!==value)throw invalid('请选择有效的起止日期');
 return Date.parse(value);
}
export function createAIUsageStore(editorDir){
 const folder=join(editorDir,'.editor-workspaces'),file=join(folder,'ai-usage.jsonl');
 let pending=Promise.resolve(),storageWarning='';
 function record({model,usage,at=new Date().toISOString()}){
  const entry={at,model:String(model||'未知模型').slice(0,200),...normalizeUsage(usage)};
  const write=pending.then(async()=>{await mkdir(folder,{recursive:true});await appendFile(file,JSON.stringify(entry)+'\n',{mode:0o600});});
  // Metering must never discard an otherwise usable AI reply.
  pending=write.catch(()=>{storageWarning='部分用量未能保存，统计可能不完整。请检查本机存储空间。';});
  return pending;
 }
 async function report({start,end,timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone}={}){
  const first=dateValue(start),last=dateValue(end);
  if(first>last)throw invalid('开始日期不能晚于结束日期');
  if((last-first)/86400000>=366)throw invalid('每次最多查看 366 天，请缩小日期范围');
  let formatter;try{formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'});}catch{throw invalid('日期时区无效');}
  const dayOf=at=>{const parts=Object.fromEntries(formatter.formatToParts(new Date(at)).map(part=>[part.type,part.value]));return `${parts.year}-${parts.month}-${parts.day}`;};
  const dates=[];for(let at=first;at<=last;at+=86400000)dates.push(new Date(at).toISOString().slice(0,10));
  const byModel=new Map();let skipped=0;
  await pending;
  const lines=createInterface({input:createReadStream(file),crlfDelay:Infinity});
  try{for await(const line of lines){
   if(!line.trim())continue;
   let entry,date;try{entry=JSON.parse(line);date=dayOf(entry.at);if(typeof entry.model!=='string')throw Error();}catch{skipped++;continue;}
   if(date<start||date>end)continue;
   if(!byModel.has(entry.model))byModel.set(entry.model,{model:entry.model,totalTokens:0,inputTokens:0,outputTokens:0,requests:0,unreportedRequests:0,values:dates.map(()=>0),missing:dates.map(()=>0),known:dates.map(()=>0)});
   const row=byModel.get(entry.model),index=dates.indexOf(date);row.requests++;
   const total=tokenCount(entry.totalTokens);
   if(total===null){row.unreportedRequests++;row.missing[index]++;continue;}
   row.totalTokens+=total;row.inputTokens+=tokenCount(entry.inputTokens)??0;row.outputTokens+=tokenCount(entry.outputTokens)??0;row.values[index]+=total;row.known[index]++;
  }}catch(error){if(error.code!=='ENOENT')throw new Error('读取 Token 用量失败，请稍后重试');}finally{lines.close();}
  const series=[...byModel.values()].sort((a,b)=>a.model.localeCompare(b.model)).map(({known,...row})=>({...row,values:row.values.map((value,index)=>row.missing[index]&&!known[index]?null:value)}));
  return {start,end,timeZone,dates,series,totalTokens:series.reduce((sum,row)=>sum+row.totalTokens,0),requests:series.reduce((sum,row)=>sum+row.requests,0),unreportedRequests:series.reduce((sum,row)=>sum+row.unreportedRequests,0),storageWarning:storageWarning||(skipped?'部分历史记录无法读取，统计可能不完整。':'')};
 }
 return {record,report};
}
