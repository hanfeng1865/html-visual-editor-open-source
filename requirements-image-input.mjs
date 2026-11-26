// Stored attachments remain untouched. Only the model-bound copies are resized.
// A 24 MP budget stays below the provider's 30,000 image-patch limit,
// including rounding at patch boundaries; the edge cap covers very long captures.
export async function prepareRequirementImages(images){
 if(!images.length)return images;
 const {chromium}=await import('playwright');
 let browser;
 try{
  browser=await chromium.launch({headless:true});
  const page=await browser.newPage();
  await page.route('**/*',route=>route.abort());
  const prepared=[];
  for(const image of images){
   const url=await page.evaluate(async url=>{
    const img=new Image();img.src=url;await img.decode();
    const width=img.naturalWidth,height=img.naturalHeight;
    const ratio=Math.min(1,8192/width,8192/height,Math.sqrt(24_000_000/(width*height)));
    if(ratio===1)return url;
    const canvas=document.createElement('canvas');
    canvas.width=Math.max(1,Math.floor(width*ratio));canvas.height=Math.max(1,Math.floor(height*ratio));
    const context=canvas.getContext('2d');
    context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);
    context.imageSmoothingEnabled=true;context.imageSmoothingQuality='high';
    context.drawImage(img,0,0,canvas.width,canvas.height);
    const png=canvas.toDataURL('image/png');
    return png.length<=Math.ceil(25*1024*1024/3)*4+64?png:canvas.toDataURL('image/jpeg',.92);
   },image.url);
   prepared.push({...image,url});
  }
  return prepared;
 }catch{
  throw Object.assign(new Error('无法准备需求截图，请确认图片能正常打开后重试；已上传的原图和已有需求未被覆盖。'),{statusCode:502});
 }finally{await browser?.close();}
}
