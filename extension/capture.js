// Runs only on user request in the active tab's isolated context.
// Keep self-contained: chrome.scripting serializes the function.
export function captureVisibleConversation(options={}) {
  const pending=new Map(),cache=new Map(),failedDownloads=new Set();let assetBytes=0;
  const MAX_ASSETS=12*1024*1024,MAX_FILE=6*1024*1024;
  function publicLink(href){
    try{
      const u=new URL(href,location.href);
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password||/^(chatgpt\.com|chat\.openai\.com)$/i.test(u.hostname)||/token|secret|signature|credential|authorization|\/download\//i.test(u.pathname))return null;
      u.search='';u.hash='';return u.href.slice(0,2000);
    }catch{return null}
  }
  function previewImage(element,item){
    if(!options.assets||!element.complete||!element.naturalWidth||!element.naturalHeight)return;
    const key=element.currentSrc||element.src?'preview:'+(element.currentSrc||element.src):'';
    if(key&&cache.has(key)){Object.assign(item,cache.get(key));return}
    try{
      const canvas=document.createElement('canvas'),scale=Math.min(1,2048/Math.max(element.naturalWidth,element.naturalHeight));
      canvas.width=Math.max(1,Math.round(element.naturalWidth*scale));canvas.height=Math.max(1,Math.round(element.naturalHeight*scale));
      canvas.getContext('2d').drawImage(element,0,0,canvas.width,canvas.height);
      const data=canvas.toDataURL('image/png').split(',')[1],size=Math.ceil(data.length*3/4);
      if(!data||size>MAX_FILE||assetBytes+size>MAX_ASSETS)return;
      const value={data,mime:'image/png',availability:'preview'};if(key)cache.set(key,value);assetBytes+=size;Object.assign(item,value);
    }catch{/* cross-origin or inaccessible pixels: retain placeholder */}
  }
  function downloadLink(element,item){
    if(!options.downloads||!element?.hasAttribute('download'))return;
    try{const u=new URL(element.getAttribute('href'),location.href);if(u.protocol==='https:'&&u.origin===new URL(location.href).origin&&!u.username&&!u.password)pending.set(item,u.href)}catch{}
  }
  async function enrich(data){
    if(data.error||!options.downloads)return data;
    for(const m of data.messages)for(const a of m.attachments){
      const url=pending.get(a);pending.delete(a);if(!url||a.data||failedDownloads.has(url))continue;
      if(cache.has('download:'+url)){Object.assign(a,cache.get('download:'+url));continue}
      if(assetBytes>=MAX_ASSETS)continue;
      let response,reader;
      try{
        response=await fetch(url,{credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)});
        if(response.status>=500&&response.status<=599){await response.body?.cancel();await new Promise(r=>setTimeout(r,600));response=await fetch(url,{credentials:'same-origin',redirect:'error',referrerPolicy:'no-referrer',signal:AbortSignal.timeout(8000)})}
        const mime=(response.headers.get('content-type')||'application/octet-stream').split(';')[0].toLowerCase(),length=Number(response.headers.get('content-length')||0);
        if(!response.ok||!response.body||mime==='text/html'||length>MAX_FILE||length>MAX_ASSETS-assetBytes){await response.body?.cancel();continue}
        reader=response.body.getReader();const chunks=[];let size=0;
        while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_FILE||assetBytes+size>MAX_ASSETS){await reader.cancel();throw Error('size limit')}chunks.push(value)}
        if(!size)continue;
        const bytes=new Uint8Array(size);let off=0;for(const c of chunks){bytes.set(c,off);off+=c.length}let binary='';for(let i=0;i<size;i+=16384)binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
        const value={data:btoa(binary),mime:/^[a-z0-9][a-z0-9!#$&^_.+-]{0,90}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,90}$/.test(mime)?mime:'application/octet-stream',availability:'original'};assetBytes+=size;cache.set('download:'+url,value);Object.assign(a,value);
      }catch{try{await reader?.cancel()}catch{}}finally{if(!a.data){failedDownloads.add(url);const w='部分明确同源附件未能下载或超限；请在资产中心手动补全。';if(!data.warnings.includes(w))data.warnings.push(w)}}
    }
    return data;
  }
  function snapshot() {
  try {
  const u=new URL(location.href);
  if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname))throw Error('请在 ChatGPT 的会话页面使用语桥。');
  const match=u.pathname.match(/^\/(?:g\/([a-zA-Z0-9_-]{1,200})\/)?c\/([a-zA-Z0-9_-]{1,160})\/?$/);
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
  const conversation=[...document.querySelectorAll('[data-chatgpt-conversation-selection-target]')].find(e=>e.getAttribute('data-chatgpt-conversation-selection-target')===match[2]&&!e.closest('[data-app-shell-active-page="false"]'));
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
    const attachments=[],links=[];
    const attach=(kind,name)=>{const item={kind,name:String(name||'未命名内容').slice(0,250)};attachments.push(item);return item};
    function walk(n){
      if(n.nodeType===Node.TEXT_NODE)return n.nodeValue||'';
      if(n.nodeType!==Node.ELEMENT_NODE)return '';
      const e=n,tag=e.tagName.toLowerCase();
      if(['script','style','noscript','template','svg','input','select','textarea','iframe'].includes(tag)||e.hasAttribute('hidden')||e.hasAttribute('inert')||e.getAttribute('data-markdown-copy')==='exclude')return '';
      // KaTeX often puts accessible TeX in an aria-hidden presentation subtree.
      if(e.matches('.katex-display,.katex,math')){const a=e.querySelector('annotation[encoding="application/x-tex"]');if(a){const t=a.textContent||'';return e.matches('.katex-display')?'\n\n$$\n'+t+'\n$$\n\n':'$'+t+'$'}if(e.matches('math'))warnings.add('部分数学公式未取得原始 TeX，可能仅保留可见文本。')}
      if(e.getAttribute('aria-hidden')==='true'||getComputedStyle(e).display==='none'||getComputedStyle(e).visibility==='hidden')return '';
      if(tag==='img'){const item=attach('image',e.getAttribute('alt')||'图片');previewImage(e,item);return '[图片：'+item.name+']'}
      if(['video','audio','object','embed','canvas'].includes(tag)){attach(tag,'媒体内容');return '[媒体未包含]'}
      const testid=e.getAttribute('data-testid')||'';
      if(/attachment|file-(?:card|preview|tile|chip|pill)/i.test(testid)||e.hasAttribute('data-attachment-id')||e.hasAttribute('data-file-id')||e.hasAttribute('data-file-name')){const a=tag==='a'?e:e.querySelector('a[download]');const item=attach('file',a?.getAttribute('download')||e.getAttribute('data-file-name')||e.innerText?.trim()||e.getAttribute('aria-label')||'文件附件');downloadLink(a,item);return '[附件：'+item.name+']'}
      if(tag==='a'&&e.hasAttribute('download')){const item=attach('file',e.getAttribute('download')||e.innerText?.trim()||'下载文件');downloadLink(e,item);return '[附件：'+item.name+']'}
      if(tag==='a'&&/^sandbox:\//i.test(e.getAttribute('href')||'')){const item=attach('file',e.innerText?.trim()||'GPT 生成文件');return '[附件：'+item.name+']'}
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
      if(tag==='a'){if(options.links){const url=publicLink(e.getAttribute('href'));if(url&&!links.some(x=>x.url===url))links.push({label:(s.trim()||url).slice(0,250),url})}return s}
      return ['p','section','article','div','ul','ol','hr'].includes(tag)?s+'\n':s;
    }
    const text=norm(walk(root)).trim();
    return {text,attachments,links};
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
    const {text,attachments,links}=serialize(root);
    if(!text&&!attachments.length){warnings.add('部分已加载消息没有可提取的可见文本。');continue}
    seen.add(id);messages.push({id,role,text,attachments,...(links.length?{links}:{})});
  }
  if(!messages.length)throw Error('没有可保存的消息文本或附件占位。');
  warnings.add('仅保存当前页面已加载且可见的消息；未展示的分支、隐藏消息和未加载历史无法确认。');
  warnings.add(options.assets||options.links||options.downloads?'图片仅保存可读预览；文件仅尝试明确的同源下载链接或手动补充；网页链接去除查询参数与片段。':'链接仅保存显示文字；附件只保存占位，不下载附件文件。');
  if(messages.some(m=>m.id.startsWith('visible-')))warnings.add('部分消息没有稳定网页 ID，使用本次顺序编号。');
  const title=(document.title||'ChatGPT 会话').replace(/\s*[-–|]\s*ChatGPT\s*$/i,'').trim().slice(0,500)||'ChatGPT 会话';
  return {format:'contextbridge.capture/1',source:'chatgpt-web',conversation_id:match[2],...(match[1]?{project:{id:match[1],name:''}}:{}),title,captured_at:new Date().toISOString(),messages,warnings:[...warnings]};
  } catch(e) {
    return {error:String(e?.message||'读取失败').slice(0,500)};
  }
  }
  if(!options.scan)return options.downloads?enrich(snapshot()):snapshot();
  return scan();

  async function scan(){
    // Only the explicitly selected conversation and its own scroll container.
    // No navigation, network requests, or access to hidden application state.
    const originalUrl=location.href;
    const conversationId=new URL(originalUrl).pathname.match(/\/c\/([a-zA-Z0-9_-]+)\/?$/)?.[1];
    if(!conversationId)return {error:'请打开已保存的 GPT 会话。'};
    const initial=await enrich(snapshot());
    if(initial.error)return initial;
    const scope=[...document.querySelectorAll('[data-chatgpt-conversation-selection-target]')].find(e=>e.getAttribute('data-chatgpt-conversation-selection-target')===conversationId&&!e.closest('[data-app-shell-active-page="false"]'));
    const root=scope||document.querySelector('main');
    if(!root)return {error:'找不到当前会话的滚动区域。'};
    let host=root.closest('[data-app-action-timeline-scroll],[data-mcp-app-scroll-host="true"]');
    if(!host){let p=root.querySelector('[data-message-author-role],[data-user-message-bubble="true"],[data-chatgpt-assistant-response]');while(p&&p!==document.body){const s=getComputedStyle(p);if(/auto|scroll/.test(s.overflowY)&&p.clientHeight>0&&p.scrollHeight>p.clientHeight+2){host=p;break}p=p.parentElement}}
    if(!host){
      // A short conversation may not scroll; never fall back to scrolling an unrelated pane.
      return {...initial,scan:{status:'single_snapshot',steps:1,reached_top:false,reached_bottom:false,gaps:0,reason:'no_scroll_host'},warnings:[...initial.warnings,'未检测到独立滚动容器，仅保留当前快照。']};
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
      const shared=ids.filter(id=>lastIds.includes(id));if(shared.join('|')!==lastIds.filter(id=>ids.includes(id)).join('|'))changed=true;
      lastIds=ids;
      for(let i=0;i<data.messages.length;i++){
        const m=data.messages[i],old=entries.get(m.id);
        if(old){
          const identity=a=>JSON.stringify((a||[]).map(x=>[x.kind,x.name]));
          if(old.text!==m.text||identity(old.attachments)!==identity(m.attachments)||JSON.stringify(old.links||[])!==JSON.stringify(m.links||[]))changed=true;
          else for(let j=0;j<m.attachments.length;j++){const a=m.attachments[j],prior=old.attachments[j];if(!a.data&&prior.data)m.attachments[j]=prior;else if(a.data&&prior.data&&a.data!==prior.data)changed=true}
        }
        const size=encoder.encode(JSON.stringify(m)).length;if(bytes-(sizes.get(m.id)||0)+size>26*1024*1024||(!old&&order.length>=20000)){endReason='size_limit';return false}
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
      let topStable=0,previousHeight=-1;
      for(let i=0;i<12&&live()&&!control.cancel;i++){host.scrollTop=0;await pause(options.retry?450:300);const h=host.scrollHeight;topStable=host.scrollTop<=3&&Math.abs(h-previousHeight)<=3?topStable+1:0;previousHeight=h;if(topStable>=3)break}
      reachedTop=topStable>=3;
      let bottomStable=0,lastBottomHeight=-1,empty=0,stalled=0;
      while(steps<maxSteps&&Date.now()-start<maxTime){
        if(!live()){endReason='navigated';break}
        if(control.cancel){endReason='cancelled';break}
        const data=await enrich(snapshot());steps++;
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
        host.scrollTop=Math.min(max,top+Math.max(40,Math.floor(view*(options.retry?0.4:0.65))));
        await pause(options.retry?420:240);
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
      return {...initial,scan:{status:'single_snapshot',steps,reached_top:reachedTop,reached_bottom:false,gaps,reason:endReason},warnings:[...initial.warnings,'自动扫描未取得稳定消息 ID 或被中断，仅返回初始快照。']};
    }
    const verifiedBounds=reachedTop&&reachedBottom&&gaps===0&&!changed;
    const status=verifiedBounds?'reached_end':'partial';
    const labels={reached_end:'已滚动至末尾',cancelled:'用户取消',limit:'达到时间或步数限制',unstable_ids:'检测到缺少稳定 ID 的消息',size_limit:'达到导出大小或消息数量限制',unreadable:'页面暂时无法读取',stalled:'滚动位置停止前进'};
    warnings.delete('仅保存当前页面已加载且可见的消息；未展示的分支、隐藏消息和未加载历史无法确认。');
    warnings.delete('检测到虚拟滚动：当前快照可能仅含屏幕附近的部分轮次；不代表完整会话。');
    warnings.add('自动滚动扫描只覆盖网页实际展示的消息；隐藏分支、缺失附件及服务端未加载内容仍不可验证。');
    warnings.add(verifiedBounds?'已到达顶部和底部，未检测到相邻采集区间断层；不保证原账号完整历史。':'扫描结果可能不完整：'+(labels[endReason]||endReason)+(gaps?'；相邻区间出现未重叠':'')+(changed?'；同 ID 内容发生变化':'')+'。');
    return {...initial,captured_at:new Date().toISOString(),messages:order.map(id=>entries.get(id)),warnings:[...warnings],scan:{status,steps,reached_top:reachedTop,reached_bottom:reachedBottom,gaps,reason:endReason,changed}};
  }
}
