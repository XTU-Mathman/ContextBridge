const $=id=>document.getElementById(id), el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!=null)x.textContent=text;if(cls)x.className=cls;return x};
const labels={original:'已保存原文件',manual:'手动关联',preview:'仅预览',missing:'缺失',missing_blob:'字节缺失',link:'网页链接',verified:'校验通过',corrupt:'文件损坏'};
const ref=x=>({conversation_id:x.conversation_id,message_id:x.message_id,block_index:x.block_index}),key=x=>JSON.stringify(ref(x)),size=n=>n==null?'—':n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB';
export function initAssetUI({api,post,notice,saveBlob,openConversation}){
 let rows=[],offset=0,seq=0,busy=false,pick=null;const selected=new Map(),checks=new Map(),verified=new Map();
 const status=t=>$('assetStatus').textContent=t;
 const action=(name,fn)=>{const b=el('button',name);b.onclick=fn;return b};
 const run=async fn=>{if(busy)return;busy=true;try{await fn()}catch(e){status(e.message);notice(e.message,true)}finally{busy=false}};
 const clearQueue=()=>$('assetQueue').replaceChildren();
 function selection(){ $('assetPlan').textContent='生成分包队列（'+selected.size+'）'; }
 async function load(reset=false){
  if(reset)offset=0;const id=++seq;
  try{const x=await(await api('/api/assets?'+new URLSearchParams({q:$('assetQuery').value,account:$('assetAccount').value,state:$('assetState').value,kind:$('assetKind').value,all:$('assetAll').checked?'1':'0',offset}))).json();if(id!==seq)return;
   rows=x.items;const account=$('assetAccount').value;$('assetAccount').replaceChildren(new Option('全部账号',''),...x.accounts.map(a=>new Option(a,a)));$('assetAccount').value=account;
   $('assetSummary').replaceChildren(...x.groups.map(g=>el('span',(labels[g.state]||g.state)+' '+g.n)),el('span','库内去重存储 '+x.storage.n+' 个 · '+size(x.storage.bytes)));
   $('assetCount').textContent=x.count+' 个引用 · 第 '+(Math.floor(offset/100)+1)+' 页';$('assetPrev').disabled=offset===0;$('assetNext').disabled=offset+100>=x.count;render();
  }catch(e){status(e.message)}
 }
 function render(){
  const list=$('assetItems');list.replaceChildren();checks.clear();
  for(const r of rows){const row=el('article',null,'asset-row'),k=key(r),checkbox=el('input');checkbox.type='checkbox';checkbox.disabled=r.type!=='asset'||r.state==='missing_blob';checkbox.checked=selected.has(k);checkbox.setAttribute('aria-label','选择 '+(r.name||r.label||r.kind));checkbox.onchange=()=>{if(checkbox.checked){if(selected.size>=1000){checkbox.checked=false;return status('最多选择 1000 个引用')}selected.set(k,ref(r))}else selected.delete(k);clearQueue();selection()};checks.set(k,checkbox);
   const info=el('div',null,'asset-info');info.append(el('strong',r.name||r.label||r.kind),el('small',r.account+' · '+r.title+(r.latest?'':' · 历史版本')),el('small',(labels[r.state]||r.state)+' · '+size(r.bytes)+(r.sha256?' · '+r.sha256.slice(0,12)+'…':'')+(verified.has(k)?' · '+labels[verified.get(k)]:'')));if(r.url)info.append(el('small',r.url));
   const controls=el('div',null,'actions');controls.append(action('查看会话',()=>openConversation(r.conversation_id)));
   if(r.type==='asset'&&r.state!=='missing_blob'){const blob=async()=>await(await api('/api/asset?'+new URLSearchParams({id:r.conversation_id,hash:r.sha256}))).blob();controls.append(action('下载',()=>run(async()=>saveBlob(await blob(),r.availability==='preview'?'preview.png':r.name))));
     if(/^image\/(png|jpeg|gif|webp)$/.test(r.mime)||/^text\//.test(r.mime)||/\.(md|txt|json|js|ts|py|html|css|csv|xml|tex|java|c|cpp|rs)$/i.test(r.name)||r.mime==='application/pdf')controls.append(action('预览',()=>run(async()=>{const b=await blob();row.querySelector('.asset-preview')?.remove();const p=el('div',null,'asset-preview');if(/^image\/(png|jpeg|gif|webp)$/.test(r.mime)){const url=URL.createObjectURL(new Blob([b],{type:r.mime})),img=el('img');img.className='asset-image';img.alt=r.name;img.onload=img.onerror=()=>URL.revokeObjectURL(url);img.src=url;p.append(img)}else if(r.mime==='application/pdf'){p.append(el('p','PDF 文件 · '+size(b.size)+'。请下载后使用本地 PDF 阅读器打开；不会执行附件中的内容。'))}else{p.append(el('pre',await b.slice(0,262144).text()));if(b.size>262144)p.append(el('small','仅预览前 256 KiB'))}row.append(p)})));
   }
   if(r.latest)controls.append(action(r.type==='link'?'关联网页快照':r.type==='asset'&&r.availability!=='preview'?'按哈希修复':'补充文件',()=>{pick={row:r};$('assetPicker').multiple=false;$('assetPicker').value='';$('assetPicker').click()}));
   if(r.type==='link')controls.append(action('复制链接',()=>run(async()=>{await navigator.clipboard.writeText(r.url);status('链接已复制')})));
   row.append(checkbox,info,controls);list.append(row);
  }if(!rows.length)list.append(el('p','没有匹配的资产。','muted'));selection();
 }
 async function repair(r,f){const params=new URLSearchParams({...ref(r),filename:f.name,mime:f.type||'application/octet-stream'});return await(await api('/api/assets/repair?'+params,{method:'POST',body:f})).json()}
 $('assetPicker').onchange=()=>run(async()=>{const files=[...$('assetPicker').files];if(!files.length||!pick)return;const task=pick;pick=null;
  if(task.row){if(!confirm('将 '+files[0].name+' 关联至 '+(task.row.name||task.row.label||task.row.kind)+'？'))return;await repair(task.row,files[0]);status('已补全或修复。手动关联不代表已验证来源。')}
  else{const pairs=[],skipped=[];for(const f of files){const candidates=rows.filter(r=>r.latest&&(r.type==='unavailable'||r.availability==='preview')&&r.name===f.name);if(candidates.length!==1||files.filter(a=>a.name===f.name).length!==1)skipped.push(f.name);else pairs.push([candidates[0],f])}if(!pairs.length)return status('本页没有唯一精确文件名匹配；请逐项补全。');if(!confirm('补全 '+pairs.length+' 个唯一匹配（仅本页）：\n'+pairs.map(([r,f])=>f.name+' → '+r.title).join('\n')+'\n跳过 '+skipped.length+' 个歧义或未匹配文件？'))return;
   const latest=new Map(),errors=[];for(const [r,f] of pairs){try{const old=r.conversation_id,a={...r,conversation_id:latest.get(old)||old};const result=await repair(a,f);latest.set(old,result.id)}catch(e){errors.push(f.name+': '+e.message)}}status('补全 '+(pairs.length-errors.length)+' 个；跳过 '+skipped.length+' 个；失败 '+errors.length+(errors.length?'：'+errors.join('；'):''));
  }selected.clear();verified.clear();clearQueue();await load(true);
 });
 $('assetMatch').onclick=()=>{pick={batch:true};$('assetPicker').multiple=true;$('assetPicker').value='';$('assetPicker').click()};
 $('assetSelect').onclick=()=>{for(const r of rows)if(r.type==='asset'&&r.state!=='missing_blob'&&selected.size<1000)selected.set(key(r),ref(r));clearQueue();render()};
 $('assetClear').onclick=()=>{selected.clear();clearQueue();render()};
 $('assetVerify').onclick=()=>run(async()=>{const targets=selected.size?[...selected.values()]:rows.map(ref);if(!targets.length)return status('没有待校验引用');for(let i=0;i<targets.length;i+=100){const result=await post('/api/assets/verify',{refs:targets.slice(i,i+100)});result.forEach(r=>verified.set(key(r),r.state))}status('校验完成：'+targets.length+' 个引用；通过仅指已收录字节哈希一致。');render()});
 $('assetPlan').onclick=()=>run(async()=>{const x=await post('/api/assets/plan',{refs:[...selected.values()]});clearQueue();$('assetQueue').append(el('p',x.parts.length+' 包 · '+x.files+' 个去重文件 · '+size(x.bytes)+'。独立资产 ZIP，不是 CBF。'));x.parts.forEach((p,i)=>{const line=el('div',null,'actions');const b=action('下载第 '+(i+1)+' 包',()=>run(async()=>{b.textContent='正在生成…';try{const r=await api('/api/assets/export',{method:'POST',body:JSON.stringify({refs:p.refs})});saveBlob(await r.blob(),'ContextBridge-assets-'+String(i+1).padStart(3,'0')+'.zip');b.textContent='重新下载第 '+(i+1)+' 包';status('已交给浏览器下载；请检查下载列表。')}catch(e){b.textContent='重试第 '+(i+1)+' 包';throw e}}));line.append(b,el('small',p.files+' 文件 · '+size(p.bytes)));$('assetQueue').append(line)})});
 let delay;$('assetQuery').oninput=()=>{clearTimeout(delay);delay=setTimeout(()=>load(true),200)};$('assetAccount').onchange=$('assetState').onchange=$('assetKind').onchange=$('assetAll').onchange=()=>load(true);$('assetPrev').onclick=()=>{offset=Math.max(0,offset-100);load()};$('assetNext').onclick=()=>{offset+=100;load()};
 return {refresh:()=>load(true)};
}
