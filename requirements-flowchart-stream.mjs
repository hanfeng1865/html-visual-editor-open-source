// Consume cumulative public JSON snapshots without reparsing an unfinished document.
// Only complete objects in the root diagrams array are published.
export function createFlowchartStream(onDiagram){
 let cursor=0,depth=0,inString=false,escaped=false,stringStart=0,key='',expectKey=false,arrayDepth=0,start=-1,index=0,started=false;
 return content=>{
  for(;cursor<content.length;cursor++){
   const c=content[cursor];
   if(!started){if(c!=='{')continue;started=true;depth=1;expectKey=true;continue;}
   if(inString){
    if(escaped){escaped=false;continue;}
    if(c==='\\'){escaped=true;continue;}
    if(c==='"'){
     inString=false;
     if(depth===1&&expectKey){try{key=JSON.parse(content.slice(stringStart,cursor+1));}catch{key='';}expectKey=false;}
    }
    continue;
   }
   if(c==='"'){inString=true;stringStart=cursor;continue;}
   if(c==='{'||c==='['){
    if(c==='['&&depth===1&&key==='diagrams')arrayDepth=2;
    if(c==='{'&&arrayDepth&&depth===arrayDepth)start=cursor;
    depth++;continue;
   }
   if(c==='}'||c===']'){
    if(c==='}'&&arrayDepth&&depth===arrayDepth+1&&start>=0){
     const raw=content.slice(start,cursor+1);start=-1;
     if(index<40){let value;try{value=JSON.parse(raw);}catch{continue;}onDiagram(value,index++);}
    }
    if(c===']'&&depth===arrayDepth)arrayDepth=0;
    depth--;continue;
   }
   if(c===','&&depth===1){expectKey=true;key='';}
  }
 };
}
