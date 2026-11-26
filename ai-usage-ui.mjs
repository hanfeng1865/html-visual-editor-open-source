const colors=['#2563eb','#0d9488','#d97706','#9333ea','#e11d48','#0891b2','#4f46e5','#65a30d'];
const number=value=>value.toLocaleString('zh-CN');
const compact=value=>value>=1e6?`${+(value/1e6).toFixed(1)}M`:value>=1e3?`${+(value/1e3).toFixed(1)}K`:String(value);
const day=date=>`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`;
function node(tag,className,text){const element=document.createElement(tag);if(className)element.className=className;if(text!==undefined)element.textContent=text;return element;}
function svgNode(tag,attributes={},text){const element=document.createElementNS('http://www.w3.org/2000/svg',tag);for(const [key,value] of Object.entries(attributes))element.setAttribute(key,value);if(text!==undefined)element.textContent=text;return element;}
function renderChart(report,container){
 container.replaceChildren();
 const {dates,series}=report,width=Math.max(300,Math.min(920,window.innerWidth-100)),height=300,left=60,right=26,top=28,bottom=42;
 const plotWidth=width-left-right,plotHeight=height-top-bottom;
 const maximum=Math.max(1,...series.map(row=>Math.max(...row.values.filter(value=>value!==null))));
 const unit=10**Math.floor(Math.log10(maximum)),ceiling=Math.ceil(maximum/unit)*unit;
 const x=index=>left+(dates.length===1?plotWidth/2:index/(dates.length-1)*plotWidth),y=value=>top+plotHeight-value/ceiling*plotHeight;
 const svg=svgNode('svg',{viewBox:`0 0 ${width} ${height}`,role:'img','aria-label':'各模型每日 Token 消耗折线图，精确数值可查看下方每日明细'});
 for(let index=0;index<=4;index++){
  const value=ceiling*index/4,position=y(value);
  svg.append(svgNode('line',{x1:left,x2:width-right,y1:position,y2:position,stroke:'#e7edf5','stroke-dasharray':'4 4'}),svgNode('text',{x:left-12,y:position+4,'text-anchor':'end',fill:'#718096','font-size':12},compact(value)));
 }
 svg.append(svgNode('text',{x:left,y:14,fill:'#718096','font-size':11},'Tokens'));
 const labelCount=Math.min(7,dates.length,Math.max(2,Math.floor(plotWidth/80))),indices=new Set();for(let i=0;i<labelCount;i++)indices.add(labelCount===1?0:Math.round(i*(dates.length-1)/(labelCount-1)));
 for(const index of indices)svg.append(svgNode('text',{x:x(index),y:height-14,'text-anchor':'middle',fill:'#718096','font-size':12},dates[index].slice(5).replace('-','/')));
 series.forEach((row,index)=>{
  const color=colors[index%colors.length];let path='',connected=false;
  row.values.forEach((value,i)=>{if(value===null){connected=false;return;}path+=`${connected?'L':'M'}${x(i)},${y(value)} `;connected=true;});
  svg.append(svgNode('path',{d:path,fill:'none',stroke:color,'stroke-width':2.5,'stroke-linejoin':'round','stroke-linecap':'round',...(index>=colors.length?{'stroke-dasharray':'6 4'}:{})}));
  row.values.forEach((value,i)=>{if(value===null)return;if(dates.length>60&&value===0)return;const dot=svgNode('circle',{cx:x(i),cy:y(value),r:dates.length>60?2:3,fill:color,stroke:'white','stroke-width':1});dot.append(svgNode('title',{},`${dates[i]} · ${row.model}：${number(value)} Tokens${row.missing[i]?'（另有未返回用量的请求）':''}`));svg.append(dot);});
 });
 const cursor=svgNode('line',{y1:top,y2:height-bottom,stroke:'#94a3b8','stroke-dasharray':'3 3',visibility:'hidden'});svg.append(cursor);
 const tip=node('div','usage-tooltip');tip.hidden=true;
 svg.addEventListener('pointermove',event=>{
  const rect=svg.getBoundingClientRect(),position=(event.clientX-rect.left)/rect.width*width;
  const index=dates.length===1?0:Math.max(0,Math.min(dates.length-1,Math.round((position-left)/plotWidth*(dates.length-1))));
  cursor.setAttribute('x1',x(index));cursor.setAttribute('x2',x(index));cursor.setAttribute('visibility','visible');
  tip.replaceChildren(node('strong','',dates[index]));
  series.forEach((row,i)=>{const line=node('div','usage-tooltip-row');const label=node('span','',row.model);label.style.color=colors[i%colors.length];line.append(label,node('span','',row.values[index]===null?'未返回用量':`${number(row.values[index])}${row.missing[index]?' + 未知':''}`));tip.append(line);});
  tip.hidden=false;
  tip.style.left=Math.max(4,Math.min(event.clientX-rect.left+16,container.clientWidth-tip.offsetWidth-4))+'px';
  tip.style.top='30px';
 });
 svg.addEventListener('pointerleave',()=>{tip.hidden=true;cursor.setAttribute('visibility','hidden');});
 container.append(svg,tip);
}
export function installAIUsageUI(){
 const opener=document.getElementById('ai-usage-button');if(!opener)return;
 const dialog=node('dialog','usage-dialog');dialog.id='ai-usage-dialog';dialog.setAttribute('aria-labelledby','usage-title');
 dialog.innerHTML=`<header class="usage-header"><div><div class="usage-eyebrow">AI 用量</div><h2 id="usage-title">Token 消耗统计</h2><p>按日期查看不同模型的用量变化</p></div><button type="button" class="usage-close" aria-label="关闭 Token 统计">×</button></header>
 <form class="usage-filters"><div class="usage-presets" aria-label="快捷日期"><button type="button" data-days="7">近 7 天</button><button type="button" data-days="30">近 30 天</button><button type="button" data-days="month">本月</button></div><div class="usage-date-range"><label>开始日期<input name="start" aria-label="开始日期" type="date" required></label><span>至</span><label>结束日期<input name="end" aria-label="结束日期" type="date" required></label><button type="submit" class="usage-apply">查询</button></div></form>
 <p class="usage-status" role="status" aria-live="polite"></p><div class="usage-results"></div>
 <footer class="usage-footer">统计本机所有项目的 AI 文本请求，按所选模型归类；仅累计接口返回的实际 Token 用量，包含测试连接与重试。历史用量无法补录，未返回用量的请求不计入总量。</footer>`;
 document.body.append(dialog);
 const form=dialog.querySelector('form'),start=form.elements.start,end=form.elements.end,status=dialog.querySelector('.usage-status'),results=dialog.querySelector('.usage-results');
 const timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone;let sequence=0,controller,latestReport;
 function markPreset(value){dialog.querySelectorAll('[data-days]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.days===value)));}
 function preset(value){const today=new Date(),from=new Date(today);if(value==='month')from.setDate(1);else from.setDate(from.getDate()-Number(value)+1);start.value=day(from);end.value=day(today);markPreset(value);}
 async function load(){
  const version=++sequence;controller?.abort();controller=new AbortController();latestReport=null;results.replaceChildren();results.removeAttribute('aria-busy');
  if(!start.value||!end.value){status.textContent='请选择起止日期';return;}
  if(start.value>end.value){status.textContent='开始日期不能晚于结束日期';return;}
  if((Date.parse(end.value)-Date.parse(start.value))/86400000>=366){status.textContent='每次最多查看 366 天，请缩小日期范围';return;}
  status.textContent='正在读取用量…';results.setAttribute('aria-busy','true');
  try{
   const response=await fetch('/api/ai/usage?'+new URLSearchParams({start:start.value,end:end.value,timeZone}),{signal:controller.signal});
   if(response.status===404||response.status===405)throw new Error('统计服务尚未加载，请重启编辑器后重试');
   let report;try{report=await response.json();}catch{throw new Error('无法读取用量，请重启编辑器后重试');}
   if(!response.ok)throw new Error(report.error||'读取用量失败，请重试');if(version!==sequence)return;
   latestReport=report;
   status.textContent=`${report.start} 至 ${report.end} · 按 ${report.timeZone} 日期统计`;
   const metrics=node('div','usage-metrics');
   for(const [label,value,caption] of [['已记录 Token',number(report.totalTokens),'所选日期内合计'],['使用模型',number(report.series.length),'各模型分别展示'],['已接收响应',number(report.requests),'含重试与测试连接']]){const card=node('div','usage-metric');card.append(node('span','',label),node('strong','',value),node('small','',caption));metrics.append(card);}results.append(metrics);
   if(report.unreportedRequests||report.storageWarning){const warning=node('p','usage-warning',[report.unreportedRequests?`有 ${number(report.unreportedRequests)} 次请求未返回 Token 用量，实际消耗可能高于已记录总量。`:'',report.storageWarning].filter(Boolean).join(' '));results.append(warning);}
   if(!report.requests){results.append(node('div','usage-empty','所选日期暂无用量记录。使用 AI 功能后，可在这里查看消耗趋势。'));return;}
   if(report.requests===report.unreportedRequests){results.append(node('div','usage-empty','这些请求均未返回 Token 用量，暂时无法绘制消耗折线。'));}
   else{const graph=node('section','usage-chart');renderChart(report,graph);results.append(graph);}
   const legend=node('div','usage-legend');report.series.forEach((row,i)=>{const item=node('div','usage-legend-item'),swatch=node('i');swatch.style.background=colors[i%colors.length];item.append(swatch,node('span','',row.model),node('strong','',row.requests===row.unreportedRequests?'用量未知':`${number(row.totalTokens)} Tokens`));legend.append(item);});results.append(legend);
   const details=node('details','usage-details');details.append(node('summary','','每日明细'));
   const scroll=node('div','usage-table-scroll'),table=node('table'),head=node('thead'),heading=node('tr');
   ['日期','模型','已记录 Tokens','未返回用量的请求'].forEach(label=>heading.append(node('th','',label)));head.append(heading);table.append(head);
   const body=node('tbody');report.dates.forEach((date,index)=>{for(const row of report.series){const tr=node('tr');[date,row.model,row.values[index]===null?'—':number(row.values[index]),number(row.missing[index])].forEach(value=>tr.append(node('td','',value)));body.append(tr);}});table.append(body);scroll.append(table);details.append(scroll);results.append(details);
  }catch(error){if(version===sequence&&error.name!=='AbortError')status.textContent=error.message||'读取用量失败，请重试';}
  finally{if(version===sequence)results.removeAttribute('aria-busy');}
 }
 window.addEventListener('resize',()=>{const chart=results.querySelector('.usage-chart');if(dialog.open&&chart&&latestReport)renderChart(latestReport,chart);});
 dialog.querySelector('.usage-close').addEventListener('click',()=>dialog.close());
 dialog.addEventListener('close',()=>{sequence++;controller?.abort();opener.focus();});
 form.addEventListener('submit',event=>{event.preventDefault();load();});
 form.addEventListener('change',()=>{markPreset('');load();});
 dialog.querySelectorAll('[data-days]').forEach(button=>button.addEventListener('click',()=>{preset(button.dataset.days);load();}));
 opener.addEventListener('click',()=>{if(!start.value)preset('30');dialog.showModal();load();});
}
