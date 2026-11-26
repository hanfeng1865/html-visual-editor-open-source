import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';

const source=await readFile(new URL('../editor.js',import.meta.url),'utf8');
function functionSource(name){
  const start=source.indexOf(`function ${name}(`);
  return start<0?'':source.slice(start,source.indexOf('\nfunction ',start+1));
}
function clickLink(href,options={}){
  const navigations=[];
  const link={href:new URL(href,'http://localhost:4175/project/one/pages/expenses.html').href,
    ownerDocument:{baseURI:'http://localhost:4175/project/one/pages/expenses.html'},
    hasAttribute:name=>name==='download'&&!!options.download};
  const event={button:0,prevented:false,stopped:false,
    target:{closest:selector=>selector==='a[href]'?link:null},
    preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...options};
  const context=vm.createContext({URL,decodeURIComponent,mode:'preview',suppressNextClick:false,
    location:{href:'http://localhost:4175/editor/editor.html',origin:'http://localhost:4175'},
    projectId:'one',projectConfig:{pages:['pages/expenses.html','pages/library.html','pages/学习中心.html']},
    projectEntry:'pages/expenses.html',
    switchProjectPage:(...args)=>navigations.push(args),
  });
  for(const name of ['previewProjectDestination','handlePreviewProjectClick','handleFrameClick'])vm.runInContext(functionSource(name),context);
  context.event=event;vm.runInContext('handleFrameClick(event)',context);
  return {event,navigations};
}

test('preview routes project links through the editor instead of opening blocked windows',()=>{
  const {event,navigations}=clickLink('./library.html');
  assert.deepEqual(navigations,[['one','pages/library.html','']]);
  assert.equal(event.prevented,true);
  assert.equal(event.stopped,true);
});

test('preview preserves destination anchors and decodes registered page names',()=>{
  assert.deepEqual(clickLink('./library.html#fuel-cards').navigations,[['one','pages/library.html','#fuel-cards']]);
  assert.deepEqual(clickLink('./%E5%AD%A6%E4%B9%A0%E4%B8%AD%E5%BF%83.html').navigations,[['one','pages/学习中心.html','']]);
});

test('preview leaves same-page actions, downloads and non-project destinations alone',()=>{
  for(const [href,options] of [
    ['#fees',{}],['./expenses.html#fees',{}],['./library.html',{download:true}],
    ['https://example.com/pages/library.html',{}],['/project/two/pages/library.html',{}],
    ['./missing.html',{}],['mailto:user@example.com',{}],['javascript:void(0)',{}],
    ['./library.html',{ctrlKey:true}],['./library.html',{metaKey:true}],
    ['./library.html',{shiftKey:true}],['./library.html',{altKey:true}],['./library.html',{button:1}],
  ]){
    const {event,navigations}=clickLink(href,options);
    assert.deepEqual(navigations,[],href);
    assert.equal(event.prevented,false,href);
  }
});
