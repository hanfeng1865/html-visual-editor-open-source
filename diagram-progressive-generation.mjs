import {createFlowchartStream} from './requirements-flowchart-stream.mjs';
import {sanitizeDiagram} from './diagram-sanitize.mjs';
import {renderStructuredDiagram,renderStructuredDiagrams} from './diagram-structured.mjs';

const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fail=message=>Object.assign(new Error(message),{statusCode:502});
export const customDiagramPartsInstruction=`本轮输出协议优先：只返回 JSON {"summary":"一两句业务概览","title":"业务标题","diagrams":[{"title":"分图标题","html":"一个完整的 div data-editor-component=diagram，内含恰好一张 SVG 及本图规则说明"}],"questions":[]}。每完成一张就写完这个对象，再写下一张，不将所有图塞入 html 字符串。不得输出坐标占位符或未完成 SVG；可用静态内联样式，不得含脚本、事件、图片、外链或资源。用产品经理能理解的业务语言，未确定规则放 questions。摘要简短，尽快开始第一张图。复杂流程按图分开，但保留关键业务条件和异常分支；异常分支必须明确结束或返回，不能跳过条件接回正常流程。每图最多9个节点12条连线，正文和标签清楚分隔。`;

function packageHTML(title,sections,{summary='',questions=[],rules=[]}={}){
 const component=`<div data-editor-component="diagram" style="width:100%;max-width:1100px;margin:0 auto;color:#2d3142;font:16px/1.6 system-ui,-apple-system,'Microsoft YaHei',sans-serif;overflow-wrap:anywhere"><h1>${escape(title)}</h1>${summary?'<p>'+escape(summary)+'</p>':''}${sections.join('')}${rules.length?'<h2>业务规则</h2><ul>'+rules.map(value=>'<li>'+escape(value)+'</li>').join('')+'</ul>':''}${questions.length?'<h2>待确认事项</h2><ul>'+questions.map(value=>'<li>'+escape(value)+'</li>').join('')+'</ul>':''}</div>`;
 return {component,html:'<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>'+escape(title)+'</title></head><body style="margin:0;padding:24px;background:white">'+component+'</body></html>'};
}
export function createDiagramDelivery({type,onProgress}){
 let queue=Promise.resolve();const cached=new Map();
 async function render(diagram,index){
  if(typeof diagram?.html!=='string')return renderStructuredDiagram(diagram,{type,index});
  if(typeof diagram.title!=='string'||!diagram.title.trim()||diagram.title.length>150)throw fail('分图标题无效');
  const clean=await sanitizeDiagram(diagram.html,diagram.title);
  if((clean.component.match(/<svg\b/g)||[]).length!==1)throw fail('每个分图需要包含一张完整的图');
  const section=`<section data-flowchart-section="${index}">${clean.component.replace(/\sdata-editor-component="diagram"/,'')}</section>`;
  return {...clean,...packageHTML(diagram.title,[section]),section,title:diagram.title};
 }
 function enqueue(diagram,index){
  const signature=JSON.stringify(diagram);if(cached.get(index)?.signature===signature)return;
  const entry={signature};cached.set(index,entry);
  queue=queue.then(async()=>{
   try{
    entry.value=await render(diagram,index);
    if(!entry.value.layoutIssues?.length)onProgress?.({type:'diagram-part',index,title:entry.value.title,html:entry.value.html});
   }catch(error){entry.error=error;}
  });
 }
 return {
  accept:createFlowchartStream(enqueue),
  settled:()=>queue,
  async finish(result){
   if(!Array.isArray(result.diagrams)||(type!=='flowchart'&&!result.diagrams.length)||result.diagrams.length>40)throw fail('图解缺少完整分图或分图过多');
   result.diagrams.forEach(enqueue);await queue;
   for(const entry of cached.values())if(entry.error)throw entry.error;
   const parts=result.diagrams.map((_,index)=>cached.get(index).value);
   if(result.diagrams.every(diagram=>typeof diagram.html!=='string'))return renderStructuredDiagrams(result,{type});
   if(result.diagrams.some(diagram=>typeof diagram.html!=='string'))throw fail('图解返回了混合格式，请重新生成');
   if(result.summary!==undefined&&(typeof result.summary!=='string'||result.summary.length>4000))throw fail('图解概览无效');
   if(result.questions!==undefined&&(!Array.isArray(result.questions)||result.questions.length>100||result.questions.some(value=>typeof value!=='string'||value.length>4000)))throw fail('待确认事项格式无效');
   if(result.rules!==undefined&&(!Array.isArray(result.rules)||result.rules.length>100||result.rules.some(value=>typeof value!=='string'||!value.trim()||value.length>4000)))throw fail('业务规则格式无效');
   return {...packageHTML(result.title,parts.map(part=>part.section),result),warnings:parts.flatMap(part=>part.warnings||[]),layoutIssues:parts.flatMap(part=>part.layoutIssues||[])};
  },
 };
}
