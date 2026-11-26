import {decodePRDSnapshot} from './prd-annotations-model.mjs';
const fail=message=>Object.assign(new Error(message),{statusCode:400});
export async function captureAIScreenshot(input){
 if(!input?.snapshot)throw fail('页面尚未加载，请稍后重试');
 const snapshot=decodePRDSnapshot(input.snapshot),r=input.region;
 if(!r||!['x','y','width','height'].every(k=>Number.isFinite(r[k]))||r.x<0||r.y<0||r.width<8||r.height<8||r.x+r.width>snapshot.width+1||r.y+r.height>snapshot.height+1)throw fail('请在画布内拖出有效的截图范围');
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({viewport:{width:snapshot.width,height:snapshot.height},javaScriptEnabled:false});
  await page.route('**/*',route=>route.abort());
  await page.setContent(snapshot.html,{waitUntil:'load',timeout:10000});
  await page.evaluate(y=>{for(const node of document.querySelectorAll('[data-ai-scroll-top]')){node.scrollTop=Number(node.getAttribute('data-ai-scroll-top'))||0;node.scrollLeft=Number(node.getAttribute('data-ai-scroll-left'))||0;}window.scrollTo(0,y);},Number.isFinite(snapshot.scrollY)?Math.max(0,snapshot.scrollY):0);
  const bytes=await page.screenshot({clip:{x:r.x,y:r.y,width:Math.min(r.width,snapshot.width-r.x),height:Math.min(r.height,snapshot.height-r.y)},timeout:10000});
  return {name:'界面截图.png',url:'data:image/png;base64,'+bytes.toString('base64')};
 }finally{await browser.close();}
}
