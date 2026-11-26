// Stable business names keep restrictions attached when row IDs change on save.
export const questionText=q=>typeof q==='string'?q:q.text;
// Affected scope describes relevance; an advisory can mention features without blocking their prototypes.
export const riskBlocksGeneration=risk=>risk.blocksGeneration!==false&&!!risk.affected?.length;
export const riskQuestion=risk=>risk.question?.trim()||`关于「${risk.warning.replace(/^(?:🚨\s*)?说明与警告[：:]\s*/,'')}」，请补充已确认的条件或本轮采用的处理方案。`;
export function plannerPendingItems(state){
 return [...(state.questions||[]).map((question,index)=>({key:'question:'+index,text:questionText(question),affected:question.affected||[],blocking:question?.kind==='role'})),...(state.risks||[]).flatMap((risk,index)=>riskBlocksGeneration(risk)?[{key:'risk:'+index,text:riskQuestion(risk),warning:risk.warning,affected:risk.affected,blocking:true}]:[])];
}
export function generationRestrictionItems(state,end,row){
 return plannerPendingItems(state).filter(item=>item.blocking&&item.affected.some(scope=>scope.end===end&&(!scope.module||scope.module===row.module)&&(!scope.feature||scope.feature===row.feature)));
}
export function generationRestrictions(state,end,row){
 return generationRestrictionItems(state,end,row).map(item=>item.text);
}

export const cleanPlannerDescription=value=>String(value??'').replace(/supplement\s*=\s*(?:true|false)\s*[：:]?\s*/gi,'');

export const generationKey=(end,row)=>JSON.stringify([end,row.module,row.feature]);
export function generationStatus(state,end,row){
 const item=state.generations?.[generationKey(end,row)];
 if(!item)return 'pending';
 if(item.description!==cleanPlannerDescription(row.description))return item.status==='done'?'stale':'pending';
 return item.status;
}

export const generationIsActive=status=>['queued','running','verifying','saving'].includes(status);
export const generationRunActive=run=>run?.status==='running';
