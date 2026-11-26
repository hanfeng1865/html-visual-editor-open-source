import {readFile} from 'node:fs/promises';
import {insideProject} from './project-workspaces.mjs';

// A business page can be a menu destination inside a shared HTML document.
export async function diagramPageChoices(project){
 const entries=(project.pages||[project.entry]).filter(entry=>!/(?:^|\/)diagram-[\w-]+\.html$/.test(entry));
 const sources=await Promise.all(entries.map(async entry=>{
  try{return {entry,source:await readFile(await insideProject(project.root,entry),'utf8')};}
  catch{return {entry,source:''};}
 }));
 const {chromium}=await import('playwright'),browser=await chromium.launch({headless:true});
 try{
  const page=await browser.newPage({javaScriptEnabled:false});
  await page.route('**/*',route=>route.abort());
  return await page.evaluate(sources=>{
   const origin='https://diagram-pages.invalid',documents=sources.map(({entry,source})=>({entry,doc:new DOMParser().parseFromString(source,'text/html')}));
   const available=new Set(sources.map(item=>item.entry)),destinations=new Map();
   for(const {entry,doc} of documents){
    for(const link of doc.querySelectorAll('nav a[href], aside a[href], [role="navigation"] a[href]')){
     if(link.closest('[hidden], [aria-hidden="true"], [data-ve-deleted], template')||link.hasAttribute('download'))continue;
     const href=link.getAttribute('href').trim();if(!href||href==='#')continue;
     let url,path;try{url=new URL(href,origin+'/'+entry.split('/').map(encodeURIComponent).join('/'));path=decodeURIComponent(url.pathname).slice(1);}catch{continue;}
     if(url.origin!==origin||url.search||!available.has(path))continue;
     const copy=link.cloneNode(true);copy.querySelectorAll('svg, [aria-hidden="true"]').forEach(node=>node.remove());
     const title=(link.getAttribute('aria-label')||copy.textContent).replace(/\s+/g,' ').trim();if(!title)continue;
     const destination=path+url.hash;
     if(!destinations.has(destination))destinations.set(destination,{entry:destination,title});
    }
   }
   return documents.flatMap(({entry,doc})=>[
    destinations.get(entry)||{entry,title:doc.title.replace(/\s+/g,' ').trim()||entry},
    ...[...destinations.values()].filter(item=>item.entry.startsWith(entry+'#'))
   ]);
  },sources);
 }finally{await browser.close();}
}
