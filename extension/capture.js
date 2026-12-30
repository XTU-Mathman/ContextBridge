// Runs only on user request in the active tab's isolated context.
// Keep self-contained: chrome.scripting serializes the function.
export function captureVisibleConversation(options={}) {
  function snapshot() {
  try {
  const u=new URL(location.href);
  if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname))throw Error('请在 ChatGPT 的会话页面使用语桥。');
  const match=u.pathname.match(/\/c\/([a-zA-Z0-9_-]+)\/?$/);
  if(!match)throw Error('当前页面没有已保存的会话 ID；请打开一个历史会话。');
  const visible=e=>{
    if(e.closest('[hidden],[inert],[aria-hidden="true"],[data-app-shell-active-page="false"]'))return false;
    const style=getComputedStyle(e);
    if(style.display==='none'||style.visibility==='hidden')return false;
    return e.getClientRects().length>0||(style.display==='contents'&&[...e.children].some(visible));
  };
  const backtickLength=(s,min)=>{let length=min;for(const x of s.matchAll(/`+/g))length=Math.max(length,x[0].length+1);return length};
  const fence=s=>'`'.repeat(backtickLength(s,3));
  const norm=s=>s.replace(/\r\n?/g,'\n');
  const messages=[],seen=new Set(),warnings=new Set();
  // New ChatGPT work/chat shell exposes message bubbles and assistant response
  // containers, not the legacy data-message-author-role attribute.
  const conversation=[...document.querySelectorAll('[data-chatgpt-conversation-selection-target]')].find(e=>e.getAttribute('data-chatgpt-conversation-selection-target')===match[1]&&!e.closest('[data-app-shell-active-page="false"]'));
  const scope=conversation||document;
  const roleOf=e=>e.getAttribute('data-message-author-role')||(e.hasAttribute('data-chatgpt-assistant-response')?'assistant':e.hasAttribute('data-user-message-bubble')?'user':'');
  const selector='[data-message-author-role],[data-user-message-bubble="true"],[data-chatgpt-assistant-response]';
  const roleNodes=[...scope.querySelectorAll(conversation?selector:'main '+selector.replaceAll(',',',main '))];
  const roots=roleNodes.filter(e=>['user','assistant'].includes(roleOf(e))&&!e.parentElement?.closest(selector)&&visible(e));
  if(!roots.length)throw Error('未找到可见消息（识别候选 '+roleNodes.length+' 个）。请打开已保存会话、等待消息加载后重试。');
  const newLayout=roots.some(e=>e.hasAttribute('data-user-message-bubble')||e.hasAttribute('data-chatgpt-assistant-response'));
  if(newLayout)warnings.add('已识别新版 GPT 消息布局。');
  if(scope.querySelector('[data-virtualized-turns-below],[data-virtualized-turns-above]'))warnings.add('检测到虚拟滚动：当前快照可能仅含屏幕附近的部分轮次；不代表完整会话。');
  function serialize(root){
    const attachments=[];
    const attach=(kind,name)=>{const item={kind,name:String(name||'未命名内容').slice(0,250)};if(!attachments.some(x=>x.kind===item.kind&&x.name===item.name))attachments.push(item)};
    function walk(n){
      if(n.nodeType===Node.TEXT_NODE)return n.nodeValue||'';
      if(n.nodeType!==Node.ELEMENT_NODE)return '';
      const e=n,tag=e.tagName.toLowerCase();
      if(['script','style','noscript','template','svg','input','select','textarea','iframe'].includes(tag)||e.hasAttribute('hidden')||e.hasAttribute('inert')||e.getAttribute('data-markdown-copy')==='exclude')return '';
      // KaTeX often puts accessible TeX in an aria-hidden presentation subtree.
      if(e.matches('.katex-display,.katex,math')){const a=e.querySelector('annotation[encoding="application/x-tex"]');if(a){const t=a.textContent||'';return e.matches('.katex-display')?'\n\n$$\n'+t+'\n$$\n\n':'$'+t+'$'}if(e.matches('math'))warnings.add('部分数学公式未取得原始 TeX，可能仅保留可见文本。')}
      if(e.getAttribute('aria-hidden')==='true'||getComputedStyle(e).display==='none'||getComputedStyle(e).visibility==='hidden')return '';
      if(tag==='img'){attach('image',e.getAttribute('alt')||'图片');return '[图片未包含]'}
      if(['video','audio','object','embed','canvas'].includes(tag)){attach(tag,'媒体内容');return '[媒体未包含]'}
      const testid=e.getAttribute('data-testid')||'';
      if(/attachment|file-(?:card|preview|tile|chip)/i.test(testid)){attach('file',e.innerText?.trim()||e.getAttribute('aria-label')||'文件附件');return '[附件未包含]'}
      if(tag==='button'||e.getAttribute('role')==='button'){return ''}
      if(tag==='pre'){const code=e.querySelector('code'),s=norm((code||e).innerText||(code||e).textContent||''),lang=code?.className?.match?.(/(?:language|lang)-([\w+-]+)/)?.[1]||'',f=fence(s);return '\n\n'+f+lang+'\n'+s+'\n'+f+'\n\n'}
      if(tag==='table'){
        const rows=[...e.querySelectorAll('tr')].map(r=>[...r.children].filter(x=>['TD','TH'].includes(x.tagName)).map(x=>walk(x).trim().replace(/\|/g,'\\|').replace(/\n+/g,' ')));
        if(rows.length){const width=Math.max(...rows.map(r=>r.length));const line=r=>'| '+Array.from({length:width},(_,i)=>r[i]||'').join(' | ')+' |';return '\n\n'+line(rows[0])+'\n'+line(Array(width).fill('---'))+'\n'+rows.slice(1).map(line).join('\n')+'\n\n'}
      }
      if(tag==='br')return '\n';
      const s=[...e.childNodes].map(walk).join('');
      if(tag==='code'){const f='`'.repeat(backtickLength(s,1));return f+s+f}
      if(/^h[1-6]$/.test(tag))return '\n\n'+'#'.repeat(+tag[1])+' '+s.trim()+'\n\n';
      if(tag==='strong'||tag==='b')return '**'+s+'**';
      if(tag==='em'||tag==='i')return '*'+s+'*';
      if(tag==='li'){const parent=e.parentElement;return '\n'+(parent?.tagName==='OL'?(Array.from(parent.children).indexOf(e)+(Number(parent.getAttribute('start'))||1))+'. ':'- ')+s.trim()+'\n'}
      if(tag==='blockquote')return '\n'+s.trim().split('\n').map(x=>'> '+x).join('\n')+'\n';
      if(tag==='a')return s; // URLs can contain signed credentials; retain link labels, not destinations.
      return ['p','section','article','div','ul','ol','hr'].includes(tag)?s+'\n':s;
    }
    const text=norm(walk(root)).trim();
    return {text,attachments};
  }
  for(const root of roots){
    const role=roleOf(root);
    const turn=root.closest('[data-turn-key]')?.getAttribute('data-turn-key');
    const transcript=root.closest('[data-transcript-key]')?.getAttribute('data-transcript-key');
    const domId=root.getAttribute('data-message-id')||root.querySelector('[data-message-id]')?.getAttribute('data-message-id');
    const sourceId=root.getAttribute('data-chatgpt-search-message-ids')?.split(/\s+/).filter(Boolean)[0]||root.querySelector('[data-dil-source-message-id]')?.getAttribute('data-dil-source-message-id');
    const rawId=domId||(sourceId?role+'-'+sourceId:'')||(turn?turn+'-'+role+(transcript?'-'+transcript:''):'');
    const id=rawId&&/^[a-zA-Z0-9_-]{1,160}$/.test(rawId)?rawId:'visible-'+(messages.length+1);
    if(seen.has(id)){warnings.add('检测到重复 DOM 消息，已跳过重复节点。');continue}
    const {text,attachments}=serialize(root);
    if(!text&&!attachments.length){warnings.add('部分已加载消息没有可提取的可见文本。');continue}
    seen.add(id);messages.push({id,role,text,attachments});
  }
  if(!messages.length)throw Error('没有可保存的消息文本或附件占位。');
  warnings.add('仅保存当前页面已加载且可见的消息；未展示的分支、隐藏消息和未加载历史无法确认。');
  warnings.add('链接仅保存显示文字；附件只保存占位，不下载附件文件。');
  if(messages.some(m=>m.id.startsWith('visible-')))warnings.add('部分消息没有稳定网页 ID，使用本次顺序编号。');
  const title=(document.title||'ChatGPT 会话').replace(/\s*[-–|]\s*ChatGPT\s*$/i,'').trim().slice(0,500)||'ChatGPT 会话';
  return {format:'contextbridge.capture/1',source:'chatgpt-web',conversation_id:match[1],title,captured_at:new Date().toISOString(),messages,warnings:[...warnings]};
  } catch(e) {
    return {error:String(e?.message||'读取失败').slice(0,500)};
  }
  }
  if(!options.scan)return snapshot();
  return scan();

  async function scan(){
    // Only the explicitly selected conversation and its own scroll container.
    // No navigation, network requests, or access to hidden application state.
    const originalUrl=location.href;
    const conversationId=new URL(originalUrl).pathname.match(/\/c\/([a-zA-Z0-9_-]+)\/?$/)?.[1];
    if(!conversationId)return {error:'请打开已保存的 GPT 会话。'};
    const initial=snapshot();
    if(initial.error)return initial;
    const scope=[...document.querySelectorAll('[data-chatgpt-conversation-selection-target]')].find(e=>e.getAttribute('data-chatgpt-conversation-selection-target')===conversationId&&!e.closest('[data-app-shell-active-page="false"]'));
    const root=scope||document.querySelector('main');
    if(!root)return {error:'找不到当前会话的滚动区域。'};
    let host=root.closest('[data-app-action-timeline-scroll],[data-mcp-app-scroll-host="true"]');
    if(!host){let p=root.querySelector('[data-message-author-role],[data-user-message-bubble="true"],[data-chatgpt-assistant-response]');while(p&&p!==document.body){const s=getComputedStyle(p);if(/auto|scroll/.test(s.overflowY)&&p.clientHeight>0&&p.scrollHeight>p.clientHeight+2){host=p;break}p=p.parentElement}}
    if(!host){
      // A short conversation may not scroll; never fall back to scrolling an unrelated pane.
      return {...initial,scan:{status:'single_snapshot',steps:1,reached_top:false,reached_bottom:false,gaps:0},warnings:[...initial.warnings,'未检测到独立滚动容器，仅保留当前快照。']};
    }
    if(globalThis.__contextBridgeScan?.running)return {error:'已有扫描正在运行，请等待或取消。'};
    const control={running:true,cancel:false,id:String(options.id||'')};globalThis.__contextBridgeScan=control;
    const savedTop=host.scrollTop,oldBehavior=host.style.scrollBehavior;
    const entries=new Map(),sizes=new Map(),order=[],warnings=new Set(),encoder=new TextEncoder();
    let bytes=0,steps=0,gaps=0,reachedTop=false,reachedBottom=false,lastIds=[],endReason='limit',changed=false;
    const maxTime=240000,maxSteps=900,start=Date.now();
    const pause=ms=>new Promise(r=>setTimeout(r,ms));
    const live=()=>location.href===originalUrl&&host.isConnected!==false;
    async function progress(){
      if(options.id&&typeof chrome!=='undefined'&&chrome.runtime?.sendMessage){
        try{const r=await chrome.runtime.sendMessage({type:'contextbridge-scan-progress',id:control.id,steps,messages:order.length,percent:Math.max(0,Math.min(100,Math.round(host.scrollTop/Math.max(1,host.scrollHeight-host.clientHeight)*100)))});if(r?.cancel)control.cancel=true;if(!r?.ok)control.cancel=true}catch{control.cancel=true}
      }
    }
    function add(data){
      if(data.error)return false;
      for(const w of data.warnings)warnings.add(w);
      const ids=data.messages.map(m=>m.id);
      if(ids.some(id=>id.startsWith('visible-'))){endReason='unstable_ids';return false}
      if(lastIds.length&&!ids.some(id=>lastIds.includes(id)))gaps++;
      lastIds=ids;
      for(let i=0;i<data.messages.length;i++){
        const m=data.messages[i],value=JSON.stringify(m),size=encoder.encode(value).length,old=entries.get(m.id);
        if(bytes-(sizes.get(m.id)||0)+size>26*1024*1024||(!old&&order.length>=20000)){endReason='size_limit';return false}
        if(old&&JSON.stringify(old)!==value)changed=true;
        bytes+=size-(sizes.get(m.id)||0);sizes.set(m.id,size);entries.set(m.id,m);
        if(!old){
          // Preserve DOM order even if lazy loading inserts preceding messages.
          const next=ids.slice(i+1).find(id=>entries.has(id));
          if(next&&order.includes(next))order.splice(order.indexOf(next),0,m.id);
          else order.push(m.id);
        }
      }
      return true;
    }
    try{
      host.style.scrollBehavior='auto';host.scrollTop=0;await pause(450);
      // Some layouts prepend older history asynchronously at the top.
      for(let i=0;i<3&&live()&&!control.cancel;i++){host.scrollTop=0;await pause(250)}
      reachedTop=host.scrollTop<=3;
      let bottomStable=0,lastBottomHeight=-1,empty=0,stalled=0;
      while(steps<maxSteps&&Date.now()-start<maxTime){
        if(!live()){endReason='navigated';break}
        if(control.cancel){endReason='cancelled';break}
        const data=snapshot();steps++;
        if(data.error){if(++empty>=4){endReason='unreadable';break}await pause(350);continue}
        empty=0;
        if(!add(data))break;
        await progress();
        if(control.cancel){endReason='cancelled';break}
        const top=host.scrollTop,height=host.scrollHeight,view=host.clientHeight,max=Math.max(0,height-view);
        if(view<50){endReason='unreadable';break}
        if(top>=max-3){
          bottomStable=Math.abs(height-lastBottomHeight)<=3?bottomStable+1:1;lastBottomHeight=height;
          if(bottomStable>=3){reachedBottom=true;endReason='reached_end';break}
          await pause(500);continue;
        }
        bottomStable=0;
        host.scrollTop=Math.min(max,top+Math.max(40,Math.floor(view*0.65)));
        await pause(240);
        if(Math.abs(host.scrollTop-top)<2){if(++stalled>=5){endReason='stalled';break}}else stalled=0;
      }
    }catch(e){endReason='unreadable';warnings.add('扫描异常：'+String(e?.message||'未知错误').slice(0,300))}
    finally{
      if(live()){host.scrollTop=savedTop;host.style.scrollBehavior=oldBehavior}
      control.running=false;
      if(globalThis.__contextBridgeScan===control)delete globalThis.__contextBridgeScan;
    }
    if(endReason==='navigated')return {error:'扫描期间切换了会话，已停止；未将不同会话混合。'};
    if(!order.length){
      return {...initial,scan:{status:'single_snapshot',steps,reached_top:reachedTop,reached_bottom:false,gaps},warnings:[...initial.warnings,'自动扫描未取得稳定消息 ID 或被中断，仅返回初始快照。']};
    }
    const verifiedBounds=reachedTop&&reachedBottom&&gaps===0&&!changed;
    const status=verifiedBounds?'reached_end':'partial';
    const labels={reached_end:'已滚动至末尾',cancelled:'用户取消',limit:'达到时间或步数限制',unstable_ids:'检测到缺少稳定 ID 的消息',size_limit:'达到导出大小或消息数量限制',unreadable:'页面暂时无法读取',stalled:'滚动位置停止前进'};
    warnings.delete('仅保存当前页面已加载且可见的消息；未展示的分支、隐藏消息和未加载历史无法确认。');
    warnings.delete('检测到虚拟滚动：当前快照可能仅含屏幕附近的部分轮次；不代表完整会话。');
    warnings.add('自动滚动扫描只覆盖网页实际展示的消息；隐藏分支、缺失附件及服务端未加载内容仍不可验证。');
    warnings.add(verifiedBounds?'已到达顶部和底部，未检测到相邻采集区间断层；不保证原账号完整历史。':'扫描结果可能不完整：'+(labels[endReason]||endReason)+(gaps?'；相邻区间出现未重叠':'')+(changed?'；同 ID 内容发生变化':'')+'。');
    return {...initial,captured_at:new Date().toISOString(),messages:order.map(id=>entries.get(id)),warnings:[...warnings],scan:{status,steps,reached_top:reachedTop,reached_bottom:reachedBottom,gaps}};
  }
}
