import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {chromium} from 'playwright';

let browser;
before(async()=>{browser=await chromium.launch({headless:true});});
after(async()=>{await browser?.close();});
const svg=label=>`<svg viewBox="0 0 320 180"><rect x="20" y="20" width="280" height="100" fill="#fff"/><text x="35" y="65">${label}</text></svg>`;
const section=(label,index)=>`<section data-flowchart-section="${index}"><h2>${label}</h2>${svg(label)}<p>${label}规则</p></section>`;
const markup=`<!doctype html><html lang="zh-CN"><head><title>业务总览</title></head><body><div data-editor-component="diagram" style="color:#234567;font-size:16px"><h1>业务总览</h1><p>总览说明</p>${section('创建',0)}${section('审核',1)}${section('结束',2)}<aside>全局待确认事项</aside></div></body></html>`;
async function api(){return await import('../requirements-flowchart-edit.mjs');}
async function extract(html){const {flowchartDocument}=await import('../requirements-flowchart-document.mjs');const page=await browser.newPage({javaScriptEnabled:false});await page.route('**/*',route=>route.abort());try{await page.setContent(html);return await page.evaluate(flowchartDocument);}finally{await page.close();}}

test('extracts independent sections with inherited styles and stable partial-document originals',async()=>{
 const sections=await extract(markup);assert.equal(sections.length,3);assert.equal(sections[1].title,'审核');assert.equal((sections[1].html.match(/<svg/g)||[]).length,1);assert.match(sections[1].html,/color:\s*(#234567|rgb\(35, 69, 103\))/);assert.match(sections[1].html,/审核规则/);assert.doesNotMatch(sections[1].html,/创建|总览说明|全局待确认/);
 const partial=markup.replace(section('创建',0),'').replace(section('结束',2),'');assert.equal((await extract(partial))[0].html,sections[1].html);
});
test('editing the middle chart preserves other charts and all document-level notes',async()=>{
 const {editFlowchartSection}=await api(),sections=await extract(markup),flowchart={html:markup,title:'业务总览',status:'ready',generationId:'keep'};
 const result=await editFlowchartSection(flowchart,{index:1,original:sections[1].html,html:sections[1].html.replaceAll('审核','复核')});
 const updated=await extract(result.html);assert.equal(updated[0].html,sections[0].html);assert.equal(updated[2].html,sections[2].html);assert.match(updated[1].html,/复核规则/);assert.match(result.html,/<h1>业务总览<\/h1><p>总览说明<\/p>/);assert.match(result.html,/全局待确认事项/);assert.equal(result.generationId,'keep');assert.equal(flowchart.html,markup);assert.ok(Date.parse(result.updatedAt));
});
test('legacy nested charts can be individually edited',async()=>{
 const {editFlowchartSection}=await api(),legacy=`<div data-editor-component="diagram" style="color:#345"><h1>旧总览</h1><div><article><h2>旧流程甲</h2><div>${svg('甲')}</div><p>甲规则</p></article><article><h2>旧流程乙</h2><div>${svg('乙')}</div><p>乙规则</p></article></div><p>共同说明</p></div>`,sections=await extract(legacy);
 assert.equal(sections.length,2);assert.equal(sections[1].title,'旧流程乙');assert.match(sections[1].html,/乙规则/);
 const result=await editFlowchartSection({html:legacy},{index:1,original:sections[1].html,html:sections[1].html.replaceAll('乙','丙')});
 const updated=await extract(result.html);assert.equal(updated.length,2);assert.equal(updated[0].html,sections[0].html);assert.match(updated[1].html,/丙规则/);assert.match(result.html,/共同说明/);
});
test('legacy sibling headings and rules follow a wrapped canvas without mutating the source',async()=>{
 const legacy=`<div data-editor-component="diagram"><h1>业务总览</h1><h2>第一张</h2><div class="canvas">${svg('甲')}</div><p>第一规则</p><h2>第二张</h2><div class="canvas">${svg('乙')}</div><ul><li>第二规则</li></ul><aside>共同说明</aside></div>`;
 const sections=await extract(legacy);assert.equal(sections.length,2);assert.equal(sections[0].title,'第一张');assert.match(sections[0].html,/第一规则/);assert.equal(sections[1].title,'第二张');assert.match(sections[1].html,/第二规则/);assert.doesNotMatch(sections[1].html,/共同说明/);
 const {flowchartDocument}=await import('../requirements-flowchart-document.mjs'),page=await browser.newPage();
 try{await page.setContent(legacy);const before=await page.content();await page.evaluate(flowchartDocument);assert.equal(await page.content(),before);}finally{await page.close();}
 const {editFlowchartSection}=await api(),result=await editFlowchartSection({html:legacy},{index:0,original:sections[0].html,html:sections[0].html.replace('第一规则','修改规则')});
 const updated=await extract(result.html);assert.equal(updated[1].html,sections[1].html);assert.match(updated[0].html,/修改规则/);assert.match(result.html,/共同说明/);
});
test('stale originals and invalid chart indexes fail without changing the current chart',async()=>{
 const {editFlowchartSection}=await api(),sections=await extract(markup),flowchart={html:markup};
 await assert.rejects(editFlowchartSection(flowchart,{index:1,original:sections[1].html+' ',html:sections[1].html}),error=>error.statusCode===409&&/更新|变化|修改/.test(error.message));
 for(const index of [-1,3,'1',1.5])await assert.rejects(editFlowchartSection(flowchart,{index,original:sections[1].html,html:sections[1].html}),/流程图|分图/);
 assert.equal(flowchart.html,markup);
});
test('hostile submitted content is rejected',async()=>{
 const {editFlowchartSection}=await api(),sections=await extract(markup),flowchart={html:markup};
 for(const hostile of ['<script>alert(1)</script>','<img src="https://example.com/a">','<p onclick="alert(1)">危险</p>'])await assert.rejects(editFlowchartSection(flowchart,{index:1,original:sections[1].html,html:sections[1].html.replace('<h2>',hostile+'<h2>')}),/危险|标签|事件|资源/);
 assert.equal(flowchart.html,markup);
});
test('deleting the section preserves an editable blank chart at the same position',async()=>{
 const {editFlowchartSection}=await api(),sections=await extract(markup);
 const result=await editFlowchartSection({html:markup},{index:1,original:sections[1].html,html:'<div data-editor-component="diagram"></div>'});
 const updated=await extract(result.html);assert.equal(updated.length,3);assert.equal(updated[0].html,sections[0].html);assert.equal(updated[2].html,sections[2].html);assert.doesNotMatch(updated[1].html,/<svg/);assert.match(updated[1].html,/data-flowchart-section="1"/);
 const reopened=await editFlowchartSection(result,{index:1,original:updated[1].html,html:updated[1].html.replace('</section>','<p>重新开始</p></section>')});assert.match(reopened.html,/重新开始/);
});
