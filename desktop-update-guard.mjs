export async function prepareDesktopUpdate({prepare,flush,getState}={}) {
  try {
    await prepare?.();
    if(!flush||await flush()!==true)return {ok:false,message:'浏览器草稿备份未完成，请先保存到项目后重试。'};
    const state=getState?.();
    if(!state)return {ok:false,message:'暂时无法确认编辑状态，请稍后重试。'};
    if(state.busy)return {ok:false,message:'正在保存或执行任务，请等待完成后重试。'};
    if(state.dialog)return {ok:false,message:'请先完成并关闭编辑面板，再重启安装。'};
    if(state.dirty)return {ok:false,message:'存在未保存的修改，请先保存到项目，再重启安装。'};
    return {ok:true};
  }catch{return {ok:false,message:'无法备份或确认草稿，请先保存到项目后重试。'};}
}
