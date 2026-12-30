export function conversationURL(value,base='https://chatgpt.com/'){
  try{const u=new URL(value,base);if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname)||u.username||u.password||u.port)return null;
    const m=u.pathname.match(/^\/(?:g\/[a-zA-Z0-9_-]{1,200}\/)?c\/([a-zA-Z0-9_-]{1,160})\/?$/);if(!m)return null;
    return {id:m[1],url:u.origin+u.pathname.replace(/\/$/,'')};
  }catch{return null}
}
// Serialized into the active ChatGPT tab: inspect only visible/loaded sidebar anchors.
export function discoverConversations(){
  const found=new Map(),origin=location.origin;
  for(const a of document.querySelectorAll('aside a[href],nav a[href],[role="navigation"] a[href]')){
    if(a.closest('[hidden],[inert],[aria-hidden="true"],[data-app-shell-active-page="false"]')||!a.getClientRects().length)continue;
    try{const u=new URL(a.getAttribute('href'),location.href);if(u.origin!==origin||u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname)||u.username||u.password||u.port)continue;
      const m=u.pathname.match(/^\/(?:g\/[a-zA-Z0-9_-]{1,200}\/)?c\/([a-zA-Z0-9_-]{1,160})\/?$/);if(!m)continue;
      const title=(a.innerText||a.getAttribute('aria-label')||'未命名会话').trim().slice(0,500)||'未命名会话';
      if(!found.has(m[1]))found.set(m[1],{id:m[1],url:u.origin+u.pathname.replace(/\/$/,''),title});
      if(found.size>=500)break;
    }catch{}
  }
  return [...found.values()];
}
export function createJob(candidates){
  const unique=new Map();
  for(const c of candidates){const u=conversationURL(c.url);if(!u||u.id!==c.id||unique.has(c.id))continue;unique.set(c.id,{...u,title:String(c.title||'未命名会话').slice(0,500),...(u.url.match(/\/g\/([a-zA-Z0-9_-]+)\/c\//)?{project:{id:u.url.match(/\/g\/([a-zA-Z0-9_-]+)\/c\//)[1],name:c.project?.id===u.url.match(/\/g\/([a-zA-Z0-9_-]+)\/c\//)[1]?String(c.project.name||'').slice(0,250):''}}:{}),selected:false,status:'pending',attempts:0,messages:0,diagnostic:''});if(unique.size===500)break}
  return {id:crypto.randomUUID(),created_at:new Date().toISOString(),tasks:[...unique.values()]};
}
export function classify(data){
  if(!data||data.error||!Array.isArray(data.messages)||!data.messages.length)return 'failed';
  return data.scan?.status==='reached_end'&&data.scan.reached_top&&data.scan.reached_bottom&&data.scan.gaps===0?'complete':'partial';
}
export function chooseCapture(old,next){
  if(!old)return next;
  if(!next||classify(next)==='failed')return old;
  if(classify(old)==='complete'&&classify(next)!=='complete')return old;
  if(classify(next)==='complete'&&classify(old)!=='complete')return next;
  // Retain the larger usable capture; do not silently merge uncertain scan order.
  if(next.messages.length!==old.messages.length)return next.messages.length>old.messages.length?next:old;
  const quality=c=>c.messages.reduce((n,m)=>n+(m.attachments||[]).reduce((s,a)=>s+(a.data?(a.availability==='preview'?1:3):0),0),0);
  return quality(next)>=quality(old)?next:old;
}
export function resetInterrupted(job){
  for(const t of job.tasks)if(t.status==='running'){t.status='interrupted';t.diagnostic='任务中断，可继续；原有采集数据保留。'}
  return job;
}
export function batchCandidates(job,retry=true){return job.tasks.filter(t=>t.selected&&(t.status==='pending'||t.status==='interrupted'||retry&&['partial','failed'].includes(t.status)))}
