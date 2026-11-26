import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createDiagramService} from '../diagram-service.mjs';

test('diagram requests distinguish business structure from action order, including when an old diagram is provided',async()=>{
 const root=await mkdtemp(join(tmpdir(),'diagram-types-'));
 try{
  await writeFile(join(root,'index.html'),'<title>车辆管理</title><h1>车辆档案、油卡管理、维保明细</h1>');
  const project={id:'types',root,entry:'index.html',annotationsFile:join(root,'notes.json')},calls=[];
  const service=createDiagramService({requirements:{read:async()=>({iterations:[]})},ai:{discussRequirements:async input=>{
   calls.push(input);
   return {title:'车辆管理',html:'<div data-editor-component="diagram"><svg viewBox="0 0 400 150"><rect x="20" y="20" width="160" height="80"/><text x="40" y="60">车辆管理</text></svg></div>'};
  }}});
  const current='<div>查询 → 编辑 → 保存</div>';
  for(const type of ['flowchart','architecture'])await service.generate(project,{mode:'document',type,request:'梳理车辆管理',current});
  const flow=calls[0],architecture=calls[1];
  assert.match(flow.instruction,/流程图内容结构：操作起点、操作步骤、条件分支、结束结果/);
  assert.match(architecture.instruction,/架构图内容结构：模块总览、分组层级、模块职责、模块关系、待确认/);
  assert.match(architecture.instruction,/连接表达模块之间的关系，不表示操作先后/);
  assert.match(architecture.instruction,/旧图仅提取已确认业务事实，按本次图型重新组织节点和关系/);
  assert.doesNotMatch(architecture.instruction,/文档模式返回完整独立 HTML，包含总览、关键流程、规则说明、待确认/);
  assert.equal(architecture.task.current,current,'changing types retains the previous business context');
  assert.equal(architecture.task.type,'architecture');
 }finally{await rm(root,{recursive:true,force:true});}
});
