import test from 'node:test';
import assert from 'node:assert/strict';
import {separateDocumentQuestions} from '../requirements-document-questions.mjs';
test('moves question paragraphs to the existing directory without duplicating numbered questions',()=>{
 const questions=['Q015【值日生效范围】日期如何生效？','Q016【人员冲突】是否关联档案？'];
 const r=separateDocumentQuestions('### 6.6 值日表\n\n人员必填。\n\n待回答 Q015：日期范围；Q016：人员关联。\n\n候选验收：三项必填。',questions);
 assert.equal(r.document,'### 6.6 值日表\n\n人员必填。\n\n候选验收：三项必填。');assert.deepEqual(r.questions,questions);
});
test('keeps omitted questions when moving lists and question-directory sections',()=>{
 const r=separateDocumentQuestions('## How\n\n业务说明。\n\n待回答：\n- Q001：谁使用？\n- Q002：允许重复吗？\n\n### 6.9 待回答目录\n\n| 编号 | 问题 |\n| --- | --- |\n| Q003 | 谁审核？ |\n\n## How much\n\n资源另行安排。',[]);
 assert.doesNotMatch(r.document,/Q00|待回答|谁审核/);assert.match(r.document,/业务说明/);assert.match(r.document,/How much/);assert.equal(r.questions.length,3);assert.match(r.questions.join('\n'),/谁审核/);
});
test('removes inline question references while retaining facts and qualification',()=>{
 const r=separateDocumentQuestions('保存失败保留表单。待回答 Q006、Q007。\n\n编号固定。该规则为演示实现，编号取得方式待回答 Q001。',['Q006：保存要求？','Q007：恢复要求？','Q001：编号如何生成？']);
 assert.doesNotMatch(r.document,/待回答|Q00/);assert.match(r.document,/保存失败保留表单/);assert.match(r.document,/该规则为演示实现/);
});
test('does not remove business status terminology, normal requirements or code examples',()=>{
 const doc='### 待确认订单\n\n订单处于待确认状态时允许取消。\n\n```text\n待回答 Q001：示例文本\n```';
 assert.equal(separateDocumentQuestions(doc,[]).document,doc);
});
