import {randomUUID,createHash} from 'node:crypto';
import {createBusinessDiagramStore} from './business-diagram-store.mjs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {join,resolve,dirname} from 'node:path';
import {readLogicSources} from './logic-note-ai.mjs';
import {readAnnotations} from './change-annotations-store.mjs';
import {loadDefaultGenerationSkill} from './generation-skills.mjs';
import {confirmedRequirementAnswers} from './prd-knowledge.mjs';
import {projectUrl} from './project-workspaces.mjs';
import {sanitizeDiagram} from './diagram-sanitize.mjs';
import {diagramPageChoices} from './diagram-pages.mjs';
import {structuredDiagramInstruction} from './diagram-structured.mjs';
import {flowchartNecessityInstruction} from './flowchart-policy.mjs';
import {createDiagramDelivery,customDiagramPartsInstruction} from './diagram-progressive-generation.mjs';
const fail=(message,statusCode=400)=>Object.assign(new Error(message),{statusCode});
export function createDiagramService({ai,skills,requirements}){
 const candidates=new Map(),ttl=30*60*1000;
 const annotationWrites=new Map(),businessLibrary=createBusinessDiagramStore();
 const annotationFile=project=>join(dirname(project.annotationsFile),'business-diagrams.json');
 async function annotationDiagrams(project){
  try{return JSON.parse(await readFile(annotationFile(project),'utf8'));}
  catch(error){if(error.code==='ENOENT')return {};throw error;}
 }
 const key=p=>JSON.stringify([p.id,resolve(p.root),p.entry]);
 const prune=()=>{for(const [id,c]of candidates)if(Date.now()-c.created>ttl)candidates.delete(id);};
 async function generate(project,input,{onProgress}={}){
  if(!input||!['component','document'].includes(input.mode)||!['flowchart','swimlane','architecture','sequence'].includes(input.type))throw fail('图解形式或类型无效');
  for(const field of ['request','current','context'])if(input[field]!==undefined&&typeof input[field]!=='string')throw fail('图解输入无效');
  if(!input.request?.trim())throw fail('请填写图解描述');
  onProgress?.({type:'phase',message:'正在整理当前页面、业务说明和已确认需求。'});
  let businessScope=null,pages=[project.entry],pageScopes;
  if(input.businessScope!==undefined){
   const scope=input.businessScope;
   if(input.mode!=='document'||!scope||!['current','multiple'].includes(scope.kind)||typeof scope.name!=='string'||!scope.name.trim()||scope.name.length>100||!Array.isArray(scope.entries)||!scope.entries.length||!scope.entries.every(entry=>typeof entry==='string'))throw fail('请选择有效的业务范围、页面和图解名称');
   const choices=await diagramPageChoices(project);
   if(!scope.entries.every(entry=>choices.some(page=>page.entry===entry)))throw fail('请选择有效的业务范围、页面和图解名称');
   pages=[...new Set(scope.entries)];
   pageScopes=pages.map(entry=>({entry,title:choices.find(page=>page.entry===entry).title,sourceEntry:entry.split('#')[0]}));
   if(scope.kind==='current'&&(pages.length!==1||(!scope.diagramId&&pageScopes[0].sourceEntry!==project.entry)))throw fail('当前页面范围必须使用正在查看的页面');
   if(scope.diagramId!==undefined){
    if(typeof scope.diagramId!=='string'||typeof scope.revision!=='string')throw fail('业务图解版本无效');
    const saved=await businessLibrary.read(project,scope.diagramId);
    if(saved.revision!==scope.revision)throw fail('业务图解已被更新，请重新打开后再修改',409);
   }
   businessScope={kind:scope.kind,name:scope.name.trim(),entries:pages,...(scope.diagramId?{diagramId:scope.diagramId,revision:scope.revision}:{})};
  }
  const sourceEntries=[...new Set((pageScopes||pages.map(entry=>({sourceEntry:entry}))).map(page=>page.sourceEntry))];
  const pageProjects=sourceEntries.map(entry=>entry===project.entry?project:{...project,entry,annotationsFile:join(project.root,'.visual-editor',createHash('sha256').update(entry).digest('hex').slice(0,20),'change-annotations.json')});
  const [sources,notes,state,generationSkill,reference]=await Promise.all([Promise.all(pageProjects.map(page=>readLogicSources(page,{maxBytes:Infinity,maxFiles:Infinity}))),Promise.all(pageProjects.map(page=>readAnnotations(page.annotationsFile))),requirements.read(project),skills?skills.load('diagram-design'):loadDefaultGenerationSkill('diagram-design'),readFile(new URL('./generation-skills/diagram-design/references/type-'+input.type+'.md',import.meta.url),'utf8')]);
  const files=Object.assign({},...sources.map(source=>source.files)),excluded=sources.flatMap(source=>source.excluded),annotations=notes[0],pageAnnotations=Object.fromEntries(pages.map(entry=>[entry,notes[sourceEntries.indexOf(entry.split('#')[0])]]));
  const confirmedRequirements=(state.iterations||[]).filter(i=>i.pages?.some(entry=>sourceEntries.includes(entry))||i.scope==='all').map(i=>({name:i.name,document:i.document,confirmedAnswers:confirmedRequirementAnswers(i),questions:i.questions,conflicts:i.conflicts}));
  onProgress?.({type:'phase',message:'页面内容已整理，正在梳理业务流程。'});
  const flowchartPolicy=input.type==='flowchart'?'\n'+flowchartNecessityInstruction:'';
  const legacyInstruction=generationSkill.instruction+'\n类型参考（只用布局与结构，输出及安全约束以上述编辑器协议为准）：\n'+reference+'\n本轮固定输出协议：仅 JSON {"summary":"面向用户的业务梳理摘要","title":"标题","html":"静态 HTML/SVG"}。summary 必须是第一个字段，用 1–2 句直接说明用户操作或业务结果，不凑字数，不重复正文，不包含内部推理。随后输出 title 和 html。所有图解内容必须在单个 div data-editor-component="diagram" 中。HTML 不得包含资源、脚本或事件。本轮展示要求优先于类型参考：读者是产品经理，只用业务语言描述用户操作、条件和结果。避免“加载、持久化、固定编号、校验”等实现术语，不展示源码路径、文件名、函数名或“依据”“来源”说明；未知规则列入待确认。卡片互不重叠，间距至少 24px，连线不能穿过其他卡片；异常分支必须明确结束或返回操作，不能跳过条件直接接回正常流程。CSS 必须使用静态、具体的内联值，不含 CSS 注释、@ 规则、自定义属性、var()、伪元素、图片或外部资源；SVG 箭头可引用本地 #片段。若本轮提供 styleFeedback，优先修复 current 中不兼容的样式，保持现有业务内容与图型不变。若本轮提供 layoutFeedback，按指出的位置重新排版，保持业务含义不变。SVG 必须 width:100%;min-width:0;height:auto，采用紧凑纵向流程或拆分为多图，不设置横向滚动或固定最小宽度。'+flowchartPolicy;
  const instruction=generationSkill.skill?.source==='custom'?generationSkill.instruction+'\n'+reference+'\n'+customDiagramPartsInstruction+flowchartPolicy:structuredDiagramInstruction(input.type);
  let result,clean;const layoutFeedback=[],styleFeedback=[],structureFeedback=[];
  for(let attempt=0;attempt<2;attempt++){
  if(attempt)onProgress?.({type:'diagram-reset'});
  const delivery=createDiagramDelivery({type:input.type,onProgress});
  // Diagram capacity follows the selected model, without an editor byte budget.
  try{result=await ai.discussRequirements({onProgress,maxContextBytes:Infinity,maxResponseBytes:Infinity,onContent:delivery.accept,instruction:attempt&&!structureFeedback.length?legacyInstruction:instruction,task:{mode:input.mode,type:input.type,request:input.request,...(businessScope?{businessScope,pages,pageScopes,pageAnnotations,scopeInstruction:'梳理所选业务入口的完整业务主流程、页面之间的衔接、关键条件与结果，不局限于当前选区。pageScopes 中的 title 是用户所选业务名称，sourceEntry 对应包含该入口的源码；同一文件可包含多个业务入口，只梳理所选入口，其余代码只用于确认关联规则，不扩展为未选择的业务。多个页面的关系只按证据确认；无法确认的衔接单独列为待确认。图解名称使用 businessScope.name。'}:{}),current:attempt?(structureFeedback.length?result:result.html):input.current||'',layoutFeedback:[...layoutFeedback],styleFeedback:[...styleFeedback],...(structureFeedback.length?{structureFeedback:[...structureFeedback]}:{}),context:input.context||'',entry:project.entry,files,excludedSources:excluded,annotations,confirmedRequirements,evidenceNote:'源码与逻辑说明为已保存版本。需求正文是人工维护文档；未回答问题和冲突不视为已确认。当前选区和旧图仅作补充。来源路径只供内部核对，不出现在输出内容中。图中只展示业务流程、规则和待确认事项，不把未知规则写成已确认。'}});}finally{await delivery.settled();}
  if(typeof result?.title!=='string'||!result.title.trim()||result.title.length>150)throw fail('AI 未返回有效图解标题',502);
  onProgress?.({type:'phase',message:'图解已生成，正在检查文字、卡片和连线是否清楚。'});
  if(Object.hasOwn(result,'diagrams')){
   try{clean=await delivery.finish({...result,title:businessScope?.name||result.title.trim()});break;}
   catch(error){
    if(error.code!=='FLOWCHART_STRUCTURE_INVALID'||attempt===1)throw error;
    structureFeedback.push(error.message);
    onProgress?.({type:'phase',message:'发现部分流程关系不完整，正在根据原始业务资料修正。'});
    continue;
   }
  }
  try{clean=await sanitizeDiagram(result.html,result.title.trim());}
  catch(error){
   if(!/^(?:图解包含非本地或不支持的 CSS 资源|图解不支持 CSS 变量|图解包含不支持的资源样式|图解只支持静态 CSS 样式规则|图解不支持动态或伪元素样式|图解禁止 CSS 图片资源)/.test(error.message))throw error;
   if(attempt===1)throw fail('图解样式调整后仍未通过检查，请重新生成；原有图解未被替换。',502);
   styleFeedback.push(error.message+'。将现有图解改为静态、内联的具体样式值，删除 CSS 注释、@ 规则、自定义属性、var()、伪元素、图片与外部资源，只保留 SVG 的本地 #片段引用；保留已有业务文字、流程和所选图型，不增加或改写业务规则。');
   onProgress?.({type:'phase',message:'正在调整不兼容的图解样式，业务内容保持不变。'});
   continue;
  }
  if(!clean.layoutIssues.length)break;
  if(attempt===1){clean.warnings.push('部分卡片或连线排布仍需调整，当前预览尚未保存。');break;}
  layoutFeedback.splice(0,layoutFeedback.length,...clean.layoutIssues);
  onProgress?.({type:'phase',message:'发现部分卡片或连线排布拥挤，正在重新排版。'});
  }
  prune();while(candidates.size>=30)candidates.delete(candidates.keys().next().value);
  const value={...clean,id:randomUUID(),title:businessScope?.name||result.title.trim(),type:input.type,needsLayoutReview:clean.layoutIssues.length>0,skill:generationSkill.skill,...(businessScope?{businessScope}:{})};
  candidates.set(value.id,{...value,mode:input.mode,request:input.request,businessScope,project:key(project),created:Date.now()});return value;
 }
 // Manual changes use the same static-content checks as generated diagrams.
 async function edit(project,input){
  prune();
  if(!input||typeof input.html!=='string'||!input.html.trim())throw fail('图解内容为空或无效');
  let source,businessScope=null;
  if(input.diagramId){
   source=await businessLibrary.read(project,input.diagramId);
   if(source.revision!==input.revision)throw fail('业务图解已被更新，请重新打开后再修改',409);
   businessScope={kind:source.kind,entries:source.entries,name:source.title,diagramId:source.id,revision:source.revision};
  }else if(input.annotationId){
   source=(await annotationDiagrams(project))[input.annotationId];
   if(!source)throw fail('对应的业务图解已不存在，请重新打开',404);
   if(source.html!==input.original)throw fail('业务图解已被更新，请重新打开后再修改',409);
  }else{
   source=candidates.get(input.id);
   if(!source||source.project!==key(project))throw fail('图解候选不存在或已过期，请重新打开',404);
   businessScope=source.businessScope;
   // A generated draft may already have been saved automatically.
   if(source.saved?.diagram){const saved=source.saved.diagram;businessScope={kind:saved.kind,entries:saved.entries,name:saved.title,diagramId:saved.id,revision:saved.revision};}
  }
  const clean=await sanitizeDiagram(input.html,source.title,{requireSvg:false,componentOnly:true});
  const value={id:randomUUID(),title:source.title,type:source.type,...clean,...(source.needsLayoutReview&&clean.layoutIssues.length?{needsLayoutReview:true}:{}),...(businessScope?{businessScope}:{})};
  while(candidates.size>=30)candidates.delete(candidates.keys().next().value);
  candidates.set(value.id,{...value,mode:source.mode||'document',request:source.request||'',businessScope,project:key(project),created:Date.now()});
  return value;
 }
 async function save(project,input){
  prune();const candidate=candidates.get(input?.id);
  if(!candidate||candidate.project!==key(project))throw fail('图解候选不存在或已过期，请重新生成',404);
  if(candidate.needsLayoutReview&&input.allowLayoutReview!==true)throw fail('图解排版仍需调整，可在预览中主动保存当前版本；原有图解未被替换。',422);
  if(candidate.businessScope){if(input.annotationId!==undefined)throw fail('业务总图不能保存到局部标记');return businessLibrary.save(project,candidate);}
  if(input.annotationId!==undefined){
   const annotationId=input.annotationId;
   if(typeof annotationId!=='string'||!annotationId||annotationId.length>500)throw fail('逻辑说明编号无效');
   const file=annotationFile(project);
   const pending=(annotationWrites.get(file)||Promise.resolve()).catch(()=>{}).then(async()=>{
    const annotations=await readAnnotations(project.annotationsFile);
    if(!annotations.boxes.some(box=>box.id===annotationId))throw fail('对应的逻辑说明已不存在，请重新选择。',404);
    const records=await annotationDiagrams(project);
    const diagram={title:candidate.title,type:candidate.type,html:candidate.html,component:candidate.component};
    const active=new Set(annotations.boxes.map(box=>box.id));
    const next=Object.fromEntries(Object.entries(records).filter(([id])=>active.has(id)));
    Object.defineProperty(next,annotationId,{value:diagram,enumerable:true,configurable:true});
    await mkdir(dirname(file),{recursive:true});
    const temp=file+'.'+randomUUID()+'.tmp';await writeFile(temp,JSON.stringify(next)+'\n');await rename(temp,file);
    return {annotationId,diagram};
   });
   annotationWrites.set(file,pending);
   try{return await pending;}finally{if(annotationWrites.get(file)===pending)annotationWrites.delete(file);}
  }
  if(candidate.mode!=='document')throw fail('组件请在编辑器中采用后保存');
  if(candidate.saved)return candidate.saved;
  if(candidate.saving)return candidate.saving;
  candidate.saving=(async()=>{
  const entry='diagram-'+randomUUID()+'.html';
  await writeFile(join(project.root,entry),candidate.html,{flag:'wx',mode:0o600});
  const url=projectUrl(project.id,entry),editorUrl='/editor/editor.html?'+new URLSearchParams({project:project.id,entry});
  candidate.saved={entry,url,editorUrl};return candidate.saved;
  })();
  try{return await candidate.saving;}finally{delete candidate.saving;}
 }
 return {generate,edit,save,remove:businessLibrary.remove,annotationDiagrams,library:businessLibrary.read,sharedLibrary:businessLibrary.shared,pageChoices:diagramPageChoices};
}
