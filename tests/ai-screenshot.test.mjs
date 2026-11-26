import test from 'node:test';
import assert from 'node:assert/strict';
import {captureAIScreenshot} from '../ai-screenshot-service.mjs';
const snapshot={width:300,height:200,html:'<!doctype html><html><body>截图</body></html>',scrollY:0};
test('screenshot requires a loaded page and a visible region',async()=>{
 await assert.rejects(captureAIScreenshot({}),/尚未加载/);
 for(const region of [{x:-1,y:0,width:30,height:30},{x:0,y:0,width:7,height:30},{x:280,y:0,width:40,height:30},{x:0,y:190,width:20,height:20},{x:0,y:NaN,width:20,height:20},null])await assert.rejects(captureAIScreenshot({snapshot,region}),/有效.*截图范围/);
});
test('screenshot rejects malformed or oversized snapshot data',async()=>{
 for(const invalid of [{...snapshot,width:9000},{...snapshot,html:''},{width:300,height:200,htmlGzip:'invalid'}])await assert.rejects(captureAIScreenshot({snapshot:invalid,region:{x:0,y:0,width:20,height:20}}),/截图/);
});
