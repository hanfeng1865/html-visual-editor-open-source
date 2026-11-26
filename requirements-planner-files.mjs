const fail=message=>{throw Object.assign(new Error(message),{statusCode:400});};
const textTypes=new Set(['txt','md','markdown','csv','tsv','json','xml','yaml','yml','html','htm','log']);
const officeTypes=new Set(['pdf','docx','xlsx','pptx','odt','ods','odp','rtf']);
export function validatePlannerFiles(files=[]){
 if(!Array.isArray(files)||files.length>5)fail('最多添加 5 个文档附件');
 let total=0;
 return files.map(file=>{
  if(!file||typeof file.name!=='string'||!file.name.trim()||file.name.length>200||typeof file.text!=='string'||!file.text.trim()||file.text.length>80000||!Number.isInteger(file.size)||file.size<1||file.size>10*1024*1024)fail('附件内容无效，单个文件需在 10MB、8 万字以内');
  total+=file.text.length;if(total>160000)fail('附件文字总量超过 16 万字，请拆分后添加');
  return {name:file.name,text:file.text,size:file.size};
 });
}
export async function parsePlannerFile({name,data}){
 if(typeof name!=='string'||!name.trim()||name.length>200)fail('文件名称无效');
 const ext=name.split('.').pop().toLowerCase();
 if(!textTypes.has(ext)&&!officeTypes.has(ext))fail('暂不支持此格式，请选择 PDF、Word（docx）、Excel（xlsx）、PPT（pptx）或文字文件');
 if(typeof data!=='string'||!data.length)fail('文件为空，无法读取');
 if(data.length>14*1024*1024||data.length%4||! /^[A-Za-z0-9+/]+={0,2}$/.test(data))fail('文件读取失败或超过 10MB');
 const bytes=Buffer.from(data,'base64');if(bytes.length>10*1024*1024)fail('每个文档附件不能超过 10MB');
 let content;
 if(textTypes.has(ext)){
  const utf8=new TextDecoder('utf-8').decode(bytes);
  content=bytes[0]===0xff&&bytes[1]===0xfe?new TextDecoder('utf-16le').decode(bytes):bytes[0]===0xfe&&bytes[1]===0xff?new TextDecoder('utf-16be').decode(bytes):utf8.includes('\ufffd')?new TextDecoder('gb18030').decode(bytes):utf8;
 }else{
  try{const {OfficeParser}=await import('officeparser');const ast=await OfficeParser.parseOffice(bytes,{ocr:false,extractAttachments:false,decompressionLimits:{maxUncompressedBytes:64*1024*1024,maxZipEntries:3000,maxTableCells:100000}});content=(await ast.to('text')).value;}
  catch{fail('无法读取「'+name+'」，请确认文件完整、未加密，或转成文字文件后重试');}
 }
 content=content?.trim();if(!content)fail('未能读取到文字；扫描版文件请改用截图或可复制文字的文档');
 return validatePlannerFiles([{name,text:content,size:bytes.length}])[0];
}
