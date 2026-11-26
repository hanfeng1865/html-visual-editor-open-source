import test from 'node:test';
import assert from 'node:assert/strict';
import * as ui from '../requirements-planner-ui.mjs';
test('embedded planner rejects responses from a legacy or incorrect iteration service',()=>{
 assert.equal(typeof ui.validatePlannerScope,'function');
 assert.throws(()=>ui.validatePlannerScope({ends:[{name:'旧清单'}]},'A'),/重新启动/);
 assert.throws(()=>ui.validatePlannerScope({iterationId:'B'},'A'),/迭代/);
 assert.doesNotThrow(()=>ui.validatePlannerScope({iterationId:'A'},'A'));
 assert.doesNotThrow(()=>ui.validatePlannerScope({state:{iterationId:'A'}},'A'));
});

test('module cells merge only consecutive identical nonempty module names',()=>{
 assert.deepEqual(ui.moduleRowSpans(['班级管理','班级管理','学生档案','学生档案','班级管理','',''].map(module=>({module}))),[2,0,2,0,1,1,1]);
 assert.deepEqual(ui.moduleRowSpans([]),[]);
});
