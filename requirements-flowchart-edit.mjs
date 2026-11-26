import {chromium} from 'playwright';
import {sanitizeDiagram} from './diagram-sanitize.mjs';
import {flowchartDocument} from './requirements-flowchart-document.mjs';

const fail=(message,statusCode=400)=>Object.assign(new Error(message),{statusCode});
let browserPromise,activePages=0,closeTimer;
async function parsingPage(){
 clearTimeout(closeTimer);activePages++;
 try{
  browserPromise??=chromium.launch({headless:true});
  const browser=await browserPromise;
  const page=await browser.newPage({javaScriptEnabled:false,viewport:{width:1200,height:900}});
  await page.route('**/*',route=>route.abort());
  return page;
 }catch(error){activePages--;browserPromise=undefined;throw error;}
}
async function releasePage(page){
 try{await page.close();}finally{
  activePages--;
  if(!activePages)closeTimer=setTimeout(()=>{const browser=browserPromise;browserPromise=undefined;browser?.then(value=>value.close()).catch(()=>{});},250);
 }
}

export async function editFlowchartSection(flowchart,{index,original,html}={}){
 if(!flowchart||typeof flowchart.html!=='string'||!flowchart.html.trim())throw fail('还没有可修改的流程图，请先生成流程图');
 if(!Number.isSafeInteger(index)||index<0)throw fail('请选择有效的流程图后再保存');
 if(typeof original!=='string'||!original.trim())throw fail('缺少流程图原始内容，请重新打开后再保存');
 if(typeof html!=='string'||!html.trim())throw fail('流程图内容无效，请重新打开后再保存');
 const page=await parsingPage();
 try{
  await page.setContent(flowchart.html,{waitUntil:'domcontentloaded',timeout:10000});
  const sections=await page.evaluate(flowchartDocument);
  if(!sections[index])throw fail('这张流程图已不存在，请重新打开后再保存');
  if(sections[index].html!==original)throw fail('这张流程图已更新，请重新打开后再修改；已有内容已保留',409);
  const clean=await sanitizeDiagram(html,sections[index].title,{requireSvg:false,componentOnly:true});
  const updated=await page.evaluate(flowchartDocument,{action:'replace',index,html:clean.component});
  if(!updated)throw fail('无法保存这张流程图，请重新打开后再试');
  return {...flowchart,html:updated,updatedAt:new Date().toISOString()};
 }finally{await releasePage(page);}
}
