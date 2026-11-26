// Move explicit question blocks, not business states such as “待确认订单”.
const questionIds=text=>text.match(/\bQ\d{3,}\b/gi)?.map(id=>id.toUpperCase())||[];
export function separateDocumentQuestions(document,questions=[]){
 const merged=[...questions],known=new Set(merged.flatMap(questionIds)),kept=[];
 const move=text=>{
  const value=text.replace(/^\s*(?:[-*+] |\d+[.)] )/,'').trim();
  if(!value||/^\|?[\s:|-]+\|?$/.test(value)||/^\|\s*编号\s*\|/.test(value))return;
  const ids=questionIds(value);
  if(ids.length&&ids.every(id=>known.has(id)))return;
  if(!merged.includes(value))merged.push(value);
  ids.forEach(id=>known.add(id));
 };
 let sectionDepth=0,block=false,fence='';
 for(const line of document.split('\n')){
  const marker=line.match(/^\s*(`{3,}|~{3,})/);
  if(marker){if(!fence)fence=marker[1][0];else if(fence===marker[1][0])fence='';kept.push(line);continue;}
  if(fence){kept.push(line);continue;}
  const heading=line.match(/^(#{1,6})\s+(.+)$/);
  if(heading){
   block=false;
   if(sectionDepth&&heading[1].length<=sectionDepth)sectionDepth=0;
   const title=heading[2].replace(/^\d+(?:\.\d+)*[.、]?\s*/, '').replace(/[*_]/g,'').trim();
   if(/^(?:待回答|待确认问题|待补充问题)(?:目录|清单|汇总|列表)?(?:\s*[（(].*[）)])?$/.test(title)){sectionDepth=heading[1].length;continue;}
  }
  if(sectionDepth){if(!heading)move(line);continue;}
  const plain=line.replace(/^\s*[-*+]\s+/, '').replace(/\*\*/g,'').trim();
  if(/^(?:待回答|待确认问题|待补充问题)\s*(?:[：:]|Q\d)/i.test(plain)){
   block=true;const rest=plain.replace(/^(?:待回答|待确认问题|待补充问题)\s*[：:]?\s*/,'');move(rest);continue;
  }
  if(block){if(!line.trim())block=false;else{move(line);continue;}}
  // A short reference sentence is not part of the requirement. Preserve any
  // preceding factual clause, e.g. “该规则为演示实现，编号方式待回答 Q001”。
  const cleaned=line.replace(/[^。！？；;\n]*待(?:回答|确认)\s*Q\d+[^。！？；;\n]*[。！？；;]?/g,part=>{
   const prefix=part.slice(0,part.search(/待(?:回答|确认)\s*Q\d/));
   const comma=Math.max(prefix.lastIndexOf('，'),prefix.lastIndexOf(','));
   if(comma>=0){move(part.slice(comma+1));return prefix.slice(0,comma)+'。';}
   move(part);return '';
  });
  kept.push(cleaned);
 }
 return {document:kept.join('\n').replace(/\n{3,}/g,'\n\n').trim(),questions:merged};
}
