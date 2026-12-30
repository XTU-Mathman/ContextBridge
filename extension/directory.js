// Self-contained, injected only after a click in the active GPT tab.
// Never clicks links or expands projects; only scrolls a sidebar containing saved conversations.
export async function scanDirectory(options={}){
  const original=location.href,origin=location.origin,found=new Map(),names=new Map(),saved=new Map();
  const cap=500,deadline=Date.now()+35000,pause=ms=>new Promise(r=>setTimeout(r,ms));
  let steps=0,reason='loaded_only',scrolled=0,atBounds=0;
  const visible=e=>!e.closest('[hidden],[inert],[aria-hidden="true"],[data-app-shell-active-page="false"]')&&e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
  const link=e=>{try{const u=new URL(e.getAttribute('href'),location.href);return u.origin===origin&&u.protocol==='https:'&&['chatgpt.com','chat.openai.com'].includes(u.hostname)&&!u.username&&!u.password&&!u.port?u:null}catch{return null}};
  const title=e=>String(e.innerText||e.getAttribute('aria-label')||'').trim().slice(0,250);
  const anchors=()=>[...document.querySelectorAll('aside a[href],nav a[href],[role="navigation"] a[href]')].filter(visible);
  const projectPath=/^\/g\/([a-zA-Z0-9_-]{1,200})(?:\/project)?\/?$/;
  const convPath=/^\/(?:g\/([a-zA-Z0-9_-]{1,200})\/)?c\/([a-zA-Z0-9_-]{1,160})\/?$/;
  function collect(){
    const rows=anchors(),hosts=new Set();
    for(const a of rows){const u=link(a),p=u?.pathname.match(projectPath);if(p&&title(a))names.set(p[1],title(a))}
    for(const a of rows){
      const u=link(a),m=u?.pathname.match(convPath);if(!m)continue;
      const project=m[1],id=m[2],old=found.get(id);
      const entry={id,url:u.origin+u.pathname.replace(/\/$/,''),title:title(a)||'未命名会话',...(project?{project:{id:project,name:names.get(project)||''}}:{})};
      if(!old||(!old.project&&project))found.set(id,entry);
      if(found.size>=cap)break;
      // Restrict to a navigation ancestor, never body, main or document scrolling.
      const nav=a.closest('aside,nav,[role="navigation"]');
      for(let p=a.parentElement;nav&&p&&p!==document.body;p=p.parentElement){
        if(p===nav.parentElement)break;
        if(/auto|scroll/.test(getComputedStyle(p).overflowY||'')&&p.clientHeight>=40&&p.scrollHeight>p.clientHeight+3){hosts.add(p);break}
        if(p===nav)break;
      }
    }
    return hosts;
  }
  async function live(){
    if(location.href!==original){reason='navigated';return false}
    if(found.size>=cap){reason='limit';return false}
    if(Date.now()>=deadline||steps>=150){reason='limit';return false}
    if(options.id&&typeof chrome!=='undefined'&&chrome.runtime?.sendMessage){try{const r=await chrome.runtime.sendMessage({type:'contextbridge-directory-progress',id:options.id,steps,count:found.size});if(!r?.ok||r.cancel){reason='cancelled';return false}}catch{reason='cancelled';return false}}
    return true;
  }
  try{
    const initial=collect();
    if(options.scroll){
      // Scan only discovered navigation containers. New lazy-loaded containers may join the queue.
      const queue=[...initial];reason=queue.length?'scanned_bounds':'no_scroll_host';
      for(let i=0;i<queue.length;i++){
        if(!await live())break;
        const host=queue[i];if(!host.isConnected)continue;
        saved.set(host,{top:host.scrollTop,behavior:host.style.scrollBehavior});scrolled++;
        host.style.scrollBehavior='auto';host.scrollTop=0;await pause(350);
        let stable=0,lastHeight=-1,lastCount=-1,topSeen=host.scrollTop<=3,completed=false;
        while(await live()){
          if(!host.isConnected){reason='layout_changed';break}
          steps++;for(const h of collect())if(!queue.includes(h)&&queue.length<8)queue.push(h);
          const height=host.scrollHeight,view=host.clientHeight,top=host.scrollTop,max=Math.max(0,height-view);
          if(top>=max-3){stable=height===lastHeight&&found.size===lastCount?stable+1:1;lastHeight=height;lastCount=found.size;if(stable>=3){completed=topSeen;break}await pause(400);continue}
          stable=0;host.scrollTop=Math.min(max,top+Math.max(30,Math.floor(view*.65)));await pause(300);
          if(host.scrollTop<=top+1){reason='stalled';break}
        }
        if(completed)atBounds++;else if(reason==='scanned_bounds')reason='partial';
        if(['cancelled','navigated','limit'].includes(reason))break;
      }
    }
  }catch{reason='layout_changed'}finally{for(const [host,s] of saved)if(host.isConnected){host.scrollTop=s.top;host.style.scrollBehavior=s.behavior}}
  if(location.href!==original)return {candidates:[],discovery:{reason:'navigated',count:0,steps,scrolled,at_bounds:atBounds,scope:'visible_navigation_only'}};
  if(found.size>=cap)reason='limit';
  for(const c of found.values())if(c.project&&names.has(c.project.id))c.project.name=names.get(c.project.id);
  return {candidates:[...found.values()],discovery:{reason,count:found.size,steps,scrolled,at_bounds:atBounds,scope:'visible_navigation_only'}};
}
