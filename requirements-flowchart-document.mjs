// This helper is intentionally self-contained: the server runs the same DOM
// operation inside an isolated, JavaScript-disabled Chromium page.
export function flowchartDocument({doc=globalThis.document,action='list',index,html}={}){
 const root=doc?.querySelector('[data-editor-component="diagram"]');
 if(!root)return action==='list'?[]:null;
 const marker='data-flowchart-section';
 const marked=[...root.querySelectorAll(`[${marker}]`)].filter(node=>!node.parentElement?.closest(`[${marker}]`));
 const descriptors=marked.map(node=>({node,nodes:[node]}));
 for(const svg of root.querySelectorAll('svg')){
  if(svg.closest(`[${marker}]`))continue;
  let node=svg;
  while(node.parentElement&&node.parentElement!==root&&node.parentElement.querySelectorAll('svg').length===1&&!node.parentElement.querySelector(`[${marker}]`))node=node.parentElement;
  if(descriptors.some(item=>item.node.contains(node)))continue;
  const nodes=[node];
  // Some old diagrams put the heading, SVG, and rules directly beside one
  // another, with no section wrapper. Keep those authored siblings together.
  if(node===svg||!node.querySelector('h1,h2,h3,h4,h5,h6')){
   const previous=node.previousElementSibling;
   if(previous?.matches('h2,h3,h4,h5,h6'))nodes.unshift(previous);
   if(node===svg||nodes.length>1)for(let next=node.nextElementSibling;next&&next.matches('p,ul,ol,dl,figcaption');next=next.nextElementSibling)nodes.push(next);
  }
  descriptors.push({node,nodes});
 }
 descriptors.sort((a,b)=>a.node.compareDocumentPosition(b.node)&4?-1:1);
 function describe(item,position){
  const needsWrapper=item.node.localName==='svg'||item.nodes.length>1;
  const section=needsWrapper?doc.createElement('section'):item.node.cloneNode(true);
  if(needsWrapper)for(const node of item.nodes)section.append(node.cloneNode(true));
  const sectionId=item.node.getAttribute(marker)??String(position);
  section.setAttribute(marker,sectionId);
  const title=section.querySelector('h1,h2,h3,h4,h5,h6')?.textContent?.trim()||section.getAttribute('data-flowchart-title')||section.querySelector('svg > title')?.textContent?.trim()||`流程图 ${/^\d+$/.test(sectionId)?Number(sectionId)+1:position+1}`;
  const component=root.cloneNode(false);component.removeAttribute(marker);
  let parent=component;
  const ancestors=[];for(let node=item.node.parentElement;node&&node!==root;node=node.parentElement)ancestors.unshift(node);
  for(const ancestor of ancestors){const clone=ancestor.cloneNode(false);clone.removeAttribute('data-editor-component');parent.append(clone);parent=clone;}
  parent.append(section);
  return {index:position,title,html:component.outerHTML,sectionId};
 }
 const sections=descriptors.map(describe);
 if(action==='list')return sections.map(({sectionId,...section})=>section);
 if(action!=='replace'||!descriptors[index])return null;
 const selected=descriptors[index],info=sections[index];
 const replacementDoc=new DOMParser().parseFromString(html,'text/html');
 const component=replacementDoc.querySelector('[data-editor-component="diagram"]');
 if(!component)return null;
 const candidates=[...component.querySelectorAll(`[${marker}]`)];
 let replacement=candidates.find(node=>node.getAttribute(marker)===info.sectionId);
 if(!replacement){
  replacement=doc.createElement('section');
  for(const node of [...component.childNodes])replacement.append(doc.importNode(node,true));
 }
 replacement=doc.importNode(replacement,true);
 replacement.removeAttribute('data-editor-component');
 replacement.setAttribute(marker,info.sectionId);
 replacement.setAttribute('data-flowchart-title',info.title);
 for(const node of replacement.querySelectorAll(`[${marker}]`))node.removeAttribute(marker);
 selected.nodes[0].before(replacement);for(const node of selected.nodes)node.remove();
 return (doc.doctype?'<!DOCTYPE '+doc.doctype.name+'>\n':'')+doc.documentElement.outerHTML;
}

export function flowchartSections(doc){return flowchartDocument({doc});}
