import {captureVisibleConversation} from './capture.js';
import {conversationURL,classify,chooseCapture,resetInterrupted,batchCandidates} from './batch-model.js';
import {saveJob,loadJobs,loadCapture,checkpoint,deleteJob} from './batch-store.js';
import {makeBundle,makeBatchBundle} from './bundle.js';
import {auditCapture,integrityReport,reportMarkdown} from './integrity.js';
const $=id=>document.getElementById(id),pause=ms=>new Promise(r=>setTimeout(r,ms));
let job=null,running=false,stopping=false,active=null;
const labels={pending:'待扫描',running:'扫描中',complete:'到达首尾',partial:'部分结果',failed:'失败',interrupted:'已中断'};
function status(text,error=false){$('status').textContent=text;$('status').className='status'+(error?' error':'')}
function cell(row,text,cls){const c=document.createElement('td');c.textContent=text;if(cls)c.className=cls;row.append(c);return c}
function visibleTasks(){const project=$('projectFilter').value,filter=$('filter').value.toLowerCase();return (job?.tasks||[]).filter(t=>(!project||(project==='__unknown'?!t.project:t.project?.id===project))&&[t.title,t.project?.name,t.project?.id].filter(Boolean).join(' ').toLowerCase().includes(filter))}
function render(){
  const tasks=job?.tasks||[];const prev=$('projectFilter').value;const projects=new Map(tasks.filter(t=>t.project).map(t=>[t.project.id,t.project.name||t.project.id]));$('projectFilter').replaceChildren(new Option('全部项目',''),new Option('未识别项目','__unknown'),...[...projects].map(([id,name])=>new Option(name,id)));$('projectFilter').value=prev;if(!$('projectFilter').value)$('projectFilter').value='';
  const report=job?integrityReport(job):null;$('auditSummary').textContent=report?'已审计 '+report.audited+'/'+report.reported+' · 缺失附件 '+report.counts.missing+' · 仅预览 '+report.counts.preview+' · 已检测断层 '+report.counts.gaps+' · 断层未知 '+report.unknown_gap_records+'；未审计项不代表完整。':'';
  $('directorySummary').textContent=job?.discovery?'目录：'+job.discovery.count+' 条 · '+job.discovery.steps+' 步 · '+({loaded_only:'仅已加载',scanned_bounds:'已滚动可识别侧栏',no_scroll_host:'未找到独立滚动区域',cancelled:'已取消',limit:'达到扫描上限',partial:'部分结果',stalled:'滚动停滞',layout_changed:'布局变化'}[job.discovery.reason]||job.discovery.reason)+'；未展开项目及服务端历史未知。':'旧任务：未记录目录扫描诊断。';
  $('total').textContent=tasks.length;$('selected').textContent=tasks.filter(t=>t.selected).length;
  for(const [id,state] of [['done','complete'],['partial','partial'],['failed','failed']])$(id).textContent=tasks.filter(t=>t.status===state).length;
  $('tasks').replaceChildren();
  for(const t of visibleTasks()){
    const row=document.createElement('tr'),check=document.createElement('input');check.type='checkbox';check.checked=t.selected;check.disabled=running;
    check.setAttribute('aria-label','选择 '+t.title);check.onchange=async()=>{t.selected=check.checked;try{await saveJob(job);render()}catch(e){status(e.message,true)}};
    cell(row,'').append(check);cell(row,t.title+(t.project?' · '+(t.project.name||t.project.id):' · 未识别项目'),'title');cell(row,labels[t.status]||t.status,t.status);cell(row,String(t.messages||0));cell(row,String(t.attempts||0));
    const diag=cell(row,(t.diagnostic||'—')+(t.audit?' · 缺失 '+t.audit.missing+' / 仅预览 '+t.audit.preview:' · 未审计'),'diagnostic');
    if(t.messages){const button=document.createElement('button');button.textContent='导出此会话';button.disabled=running;button.onclick=async()=>{try{const data=await loadCapture(job.id,t.id);if(!data)throw Error('采集数据不存在');save(await makeBundle(data),'ContextBridge-'+t.id+'.zip')}catch(e){status(e.message,true)}};diag.append(document.createElement('br'),button)}
    $('tasks').append(row);
  }
  for(const id of ['jobs','refresh','selectAll','clearSelection','start','export','report','removeJob','images','links','files','reportMd','selectFiltered','projectFilter'])$(id).disabled=running||(!job&&['start','export','report','removeJob','selectAll','clearSelection'].includes(id));
  $('stop').disabled=!running||stopping;
}
async function refresh(preferred){
  const jobs=(await loadJobs()).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  $('jobs').replaceChildren(...jobs.map(j=>new Option(new Date(j.created_at).toLocaleString()+' · '+j.tasks.length+' 个会话',j.id)));
  job=jobs.find(j=>j.id===preferred)||jobs[0]||null;if(job)$('jobs').value=job.id;
  render();if(!job)status('尚无任务；请打开 GPT，展开项目目录，点击语桥扩展中的批量迁移入口。');
}
$('jobs').onchange=()=>refresh($('jobs').value).catch(e=>status(e.message,true));$('refresh').onclick=()=>refresh(job?.id).catch(e=>status(e.message,true));$('filter').oninput=render;$('projectFilter').onchange=render;$('selectFiltered').onclick=async()=>{if(job&&!running){for(const t of visibleTasks())t.selected=true;try{await saveJob(job);render()}catch(e){status(e.message,true)}}};
async function selectAll(value){if(!job||running)return;for(const t of job.tasks)t.selected=value;await saveJob(job);render()}
$('selectAll').onclick=()=>selectAll(true).catch(e=>status(e.message,true));$('clearSelection').onclick=()=>selectAll(false).catch(e=>status(e.message,true));
function save(blob,name){const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000)}
async function downloadReport(asMd){if(!job||running)return;running=true;render();try{for(const t of job.tasks)if(t.messages&&!t.audit){const data=await loadCapture(job.id,t.id);if(data)t.audit=auditCapture(data)}await saveJob(job);const r=integrityReport(job);save(new Blob([asMd?reportMarkdown(r):JSON.stringify(r,null,2)],{type:asMd?'text/markdown;charset=utf-8':'application/json;charset=utf-8'}),'ContextBridge-Integrity.'+(asMd?'md':'json'))}catch(e){status(e.message,true)}finally{running=false;render()}}
$('report').onclick=()=>downloadReport(false);$('reportMd').onclick=()=>downloadReport(true);
$('removeJob').onclick=async()=>{if(!job||running||!confirm('删除此扩展本地任务及全部已采集结果？已下载的 ZIP 和语桥主程序档案不会删除。请先保存需要的内容。'))return;
  try{await navigator.locks.request('contextbridge-batch-runner',{ifAvailable:true},async lock=>{if(!lock)throw Error('请先结束正在运行的批量任务');await deleteJob(job)});await refresh();status('该扩展本地任务已删除。')}catch(e){status(e.message,true)}
};
chrome.runtime.onMessage.addListener((m,sender,respond)=>{
  if(m?.type!=='contextbridge-scan-progress'||!active||m.id!==active.scanId||sender.tab?.id!==active.tabId)return;
  $('progress').hidden=false;$('progress').value=m.percent;
  status('扫描 '+active.title+' · '+m.messages+' 条消息 · '+m.percent+'% · 第 '+m.steps+' 次采集');
  respond({ok:true,cancel:stopping||active.cancel});
});
async function waitReady(tabId,id){
  const end=Date.now()+45000;
  while(Date.now()<end&&!stopping){
    const t=await chrome.tabs.get(tabId);const actual=conversationURL(t.url||'');
    if(t.status==='complete'&&actual?.id===id){
      const [r]=await chrome.scripting.executeScript({target:{tabId},func:()=>!!document.querySelector('main [data-message-author-role],main [data-user-message-bubble="true"],main [data-chatgpt-assistant-response]')}).catch(()=>[]);
      if(r?.result)return true;
    }
    await pause(650);
  }
  return false;
}
async function scanTask(t,options){
  const target=conversationURL(t.url);if(!target||target.id!==t.id)throw Error('会话地址不可用');
  const tab=await chrome.tabs.create({url:target.url,active:true});
  active={tabId:tab.id,title:t.title,scanId:crypto.randomUUID(),cancel:false};
  let timer;
  try{
    if(!await waitReady(tab.id,t.id))throw Error(stopping?'用户暂停':'等待会话加载超时，可能需要登录或页面无法访问');
    const [r]=await Promise.race([
      chrome.scripting.executeScript({target:{tabId:tab.id},func:captureVisibleConversation,args:[{...options,scan:true,id:active.scanId}]}),
      new Promise((_,reject)=>{timer=setTimeout(()=>{if(active)active.cancel=true;reject(Error('批量扫描超时'))},300000)})
    ]);
    const data=r?.result;if(data?.error)throw Error(data.error);
    if(data?.conversation_id!==t.id||!data.messages?.length)throw Error('采集内容与所选会话不一致');
    if(t.project&&data.project?.id===t.project.id)data.project={...t.project};return data;
  }finally{
    clearTimeout(timer);
    // Only close our own temporary tab if it is still on the selected conversation.
    try{const current=await chrome.tabs.get(tab.id);if(conversationURL(current.url||'')?.id===t.id)await chrome.tabs.remove(tab.id)}catch{}
    active=null;
  }
}
async function run(options){
  const manager=await chrome.tabs.getCurrent();
  job=resetInterrupted(job);await saveJob(job);
  const tasks=batchCandidates(job,true);
  for(let i=0;i<tasks.length&&!stopping;i++){
    const t=tasks[i];let best=await loadCapture(job.id,t.id),lastError='';
    for(let attempt=0;attempt<2&&!stopping;attempt++){
      t.status='running';t.attempts++;t.diagnostic='批次 '+(i+1)+'/'+tasks.length+' · 第 '+(attempt+1)+' 次尝试';await saveJob(job);render();
      try{const next=await scanTask(t,{...options,retry:attempt>0});best=chooseCapture(best,next);t.status=classify(best);t.messages=best.messages.length;t.audit=auditCapture(best);t.diagnostic=(best.scan?.status==='reached_end'?'滚动扫描到达首尾':'仅部分采集')+' · '+(best.scan?.gaps||0)+' 个检测断层';await checkpoint(job,t,best);render();
        if(t.status==='complete'||stopping)break;
      }catch(e){lastError=e.message;t.status=stopping?'interrupted':best?classify(best):'failed';t.diagnostic=lastError.slice(0,500);t.messages=best?.messages.length||0;if(best)t.audit=auditCapture(best);await checkpoint(job,t,best);render()}
      if(!stopping)await pause(700);
    }
    if(stopping&&t.status==='running'){t.status='interrupted';await saveJob(job)}
  }
  if(manager?.id)try{await chrome.tabs.update(manager.id,{active:true})}catch{}
  status(stopping?'已暂停。已保存的结果可以导出，剩余或部分任务可继续。':'批次结束。检查失败、部分结果及文件缺失，再导出选中会话。');
}
$('start').onclick=async()=>{
  if(running||!job)return;
  // Interrupted jobs might still display as running before resetting.
  const selected=job.tasks.filter(t=>t.selected&&t.status!=='complete');
  if(!selected.length){status('请选择待处理、失败或部分完成的会话。',true);return}
  if(selected.length>100){status('单次最多处理 100 个会话，请分批选择。',true);return}
  const origins=[...new Set(selected.map(t=>new URL(t.url).origin+'/*'))];
  const options={assets:$('images').checked,links:$('links').checked,downloads:$('files').checked};
  // The user requests this optional permission from an explicit start click.
  try{
    if(!await chrome.permissions.request({origins})){status('未获得批量访问权限；单会话功能仍可用。',true);return}
    running=true;stopping=false;render();
    await navigator.locks.request('contextbridge-batch-runner',{ifAvailable:true},async lock=>{
      if(!lock)throw Error('另一个批量管理页面正在扫描，请先完成或暂停。');
      try{await run(options)}finally{try{await chrome.permissions.remove({origins})}catch{}}
    });
  }catch(e){status(e.message,true)}
  finally{running=false;stopping=false;active=null;$('progress').hidden=true;render()}
};
$('stop').onclick=()=>{stopping=true;if(active)active.cancel=true;render();status('正在暂停，已取得结果将保留…')};
$('export').onclick=async()=>{
  if(!job||running)return;
  const selected=job.tasks.filter(t=>t.selected&&t.messages>0);if(!selected.length){status('请选择至少一个已有采集结果的会话。',true);return}
  $('export').disabled=true;try{
    const captures=[];for(const t of selected){const data=await loadCapture(job.id,t.id);if(!data)throw Error('检查点缺少采集数据：'+t.title);t.audit=auditCapture(data);captures.push(data)}
    await saveJob(job);const report=integrityReport(job,job.tasks.filter(t=>t.selected));
    save(await makeBatchBundle(captures,report),'ContextBridge-Batch.zip');status('已请求下载批量 ZIP，包括结果及失败/缺失报告。')
  }catch(e){status(e.message+'；请减少选中会话，分批导出。',true)}finally{$('export').disabled=false}
};
refresh(new URL(location.href).searchParams.get('job')).catch(e=>status(e.message,true));
