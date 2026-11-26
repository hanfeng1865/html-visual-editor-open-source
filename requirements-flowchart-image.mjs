import {chromium} from 'playwright';

const invalid=message=>Object.assign(new Error(message),{statusCode:400});
// Render the complete selected component, independently of its scrolled preview.
// Like the existing screenshot service, this page has no scripts or network access.
export async function captureFlowchartImage({html}={}){
 if(typeof html!=='string'||!html.trim()||Buffer.byteLength(html)>2*1024*1024)throw invalid('流程图内容为空或过大，请重新打开后重试');
 const browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:1100,height:900},deviceScaleFactor:2,javaScriptEnabled:false});
  await page.route('**/*',route=>route.abort());
  await page.setContent(html,{waitUntil:'load',timeout:10000});
  const bounds=await page.evaluate(()=>{
   const roots=document.querySelectorAll('[data-editor-component="diagram"]');
   if(roots.length!==1||roots[0].localName!=='div'||roots[0].querySelectorAll('svg').length>1)return null;
   const root=roots[0];document.body.replaceChildren(root);
   document.documentElement.style.cssText='background:white;color-scheme:light';
   document.body.style.cssText='margin:0;padding:24px;background:white';
   root.style.display='flow-root';
   const rect=root.getBoundingClientRect();
   return {x:Math.max(0,rect.x),y:Math.max(0,rect.y),width:Math.ceil(Math.max(rect.width,root.scrollWidth)),height:Math.ceil(Math.max(rect.height,root.scrollHeight))};
  });
  if(!bounds||bounds.width<1||bounds.height<1)throw invalid('请选择一张完整的流程图后再复制');
  if(bounds.width>16000||bounds.height>16000||bounds.width*bounds.height>16000000)throw invalid('这张流程图过大，请拆分后再复制为图片');
  await page.evaluate(()=>document.fonts.ready);
  return await page.screenshot({type:'png',fullPage:true,clip:bounds,scale:bounds.width*bounds.height>8000000?'css':'device',timeout:15000});
 }finally{await browser.close();}
}
