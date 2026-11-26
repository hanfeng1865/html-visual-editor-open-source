import {readFile,mkdir,writeFile,rename} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {randomUUID} from 'node:crypto';
const fail=(message,statusCode=400)=>Object.assign(new Error(message),{statusCode});
export function createBusinessDiagramStore(){
 const writes=new Map(),fileFor=project=>join(project.root,'.visual-editor','business-diagram-library.json');
 async function records(project){try{const value=JSON.parse(await readFile(fileFor(project),'utf8'));if(value.version!==1||!Array.isArray(value.diagrams))throw fail('业务图解记录格式无效');return value.diagrams;}catch(error){if(error.code==='ENOENT')return [];throw error;}}
 async function read(project,id){
  const items=await records(project);
  if(id!==undefined){const item=items.find(item=>item.id===id);if(!item)throw fail('业务图解不存在，请刷新列表',404);return item;}
  return items.map(({html,component,...summary})=>summary).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 }
 async function save(project,candidate){
  const file=fileFor(project),pending=(writes.get(file)||Promise.resolve()).catch(()=>{}).then(async()=>{
   if(candidate.saved)return candidate.saved;
   const items=await records(project),scope=candidate.businessScope;
   const previous=scope.diagramId?items.find(item=>item.id===scope.diagramId):null;
   if(scope.diagramId&&(!previous||previous.revision!==scope.revision))throw fail('业务图解已被更新，请重新打开后再修改',409);
   const now=new Date().toISOString();
   const diagram={id:previous?.id||randomUUID(),title:scope.name,kind:scope.kind,entries:scope.entries,type:candidate.type,request:candidate.request,html:candidate.html,component:candidate.component,revision:randomUUID(),createdAt:previous?.createdAt||now,updatedAt:now};
   const next=[...items.filter(item=>item.id!==diagram.id),diagram];
   await mkdir(dirname(file),{recursive:true});const temp=file+'.'+randomUUID()+'.tmp';
   await writeFile(temp,JSON.stringify({version:1,diagrams:next})+'\n',{mode:0o600});await rename(temp,file);
   candidate.saved={diagram};return candidate.saved;
  });
  writes.set(file,pending);
  try{return await pending;}finally{if(writes.get(file)===pending)writes.delete(file);}
 }
 async function shared(project){
  return (await records(project)).map(({id,title,kind,entries,html,updatedAt})=>({id,title,kind,entries,html,updatedAt})).sort((a,b)=>b.updatedAt.localeCompare(a.updatedAt));
 }
 async function remove(project,{id,revision}={}){
  if(typeof id!=='string'||!id||typeof revision!=='string'||!revision)throw fail('请选择有效的业务图解后再删除');
  const file=fileFor(project),pending=(writes.get(file)||Promise.resolve()).catch(()=>{}).then(async()=>{
   const items=await records(project),previous=items.find(item=>item.id===id);
   if(!previous)throw fail('业务图解不存在，请刷新列表',404);
   if(previous.revision!==revision)throw fail('业务图解已被更新，请刷新列表后再删除',409);
   const temp=file+'.'+randomUUID()+'.tmp';
   await writeFile(temp,JSON.stringify({version:1,diagrams:items.filter(item=>item.id!==id)})+'\n',{mode:0o600});await rename(temp,file);
   return {id};
  });
  writes.set(file,pending);
  try{return await pending;}finally{if(writes.get(file)===pending)writes.delete(file);}
 }
 return {read,save,shared,remove};
}
