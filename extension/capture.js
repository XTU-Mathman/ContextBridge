// Runs only on user request in the active tab's isolated context.
// Keep self-contained: chrome.scripting serializes the function.
export function captureVisibleConversation() {
  const u=new URL(location.href);
  if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname))throw Error('请在 ChatGPT 的会话页面使用语桥。');
  const match=u.pathname.match(/\/c\/([a-zA-Z0-9_-]+)\/?$/);
  if(!match)throw Error('当前页面没有已保存的会话 ID；请打开一个历史会话。');
  const visible=e=>!e.closest('[hidden],[inert],[aria-hidden="true"]')&&getComputedStyle(e).display!=='none'&&getComputedStyle(e).visibility!=='hidden'&&e.getClientRects().length>0;
  const backtickLength=(s,min)=>{let length=min;for(const x of s.matchAll(/`+/g))length=Math.max(length,x[0].length+1);return length};
  const fence=s=>'`'.repeat(backtickLength(s,3));
  const norm=s=>s.replace(/\r\n?/g,'\n');
  const messages=[],seen=new Set(),warnings=new Set();
  const roles=[...document.querySelectorAll('main [data-message-author-role]')];
  const roots=roles.filter(e=>!e.parentElement?.closest('[data-message-author-role]')&&['user','assistant'].includes(e.dataset.messageAuthorRole)&&visible(e));
  if(!roots.length)throw Error('没有找到可见消息。可能还未加载完成，或 GPT 页面结构已经变化。');
  function serialize(root){
    const attachments=[];
    const attach=(kind,name)=>{const item={kind,name:String(name||'未命名内容').slice(0,250)};if(!attachments.some(x=>x.kind===item.kind&&x.name===item.name))attachments.push(item)};
    function walk(n){
      if(n.nodeType===Node.TEXT_NODE)return n.nodeValue||'';
      if(n.nodeType!==Node.ELEMENT_NODE)return '';
      const e=n,tag=e.tagName.toLowerCase();
      if(['script','style','noscript','template','svg','input','select','textarea','iframe'].includes(tag)||e.hasAttribute('hidden')||e.hasAttribute('inert'))return '';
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
    const role=root.dataset.messageAuthorRole;
    const rawId=root.getAttribute('data-message-id')||root.querySelector('[data-message-id]')?.getAttribute('data-message-id')||'';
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
}
