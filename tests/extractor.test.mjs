import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {captureVisibleConversation} from '../extension/capture.js';
import {normalizeCapture} from '../core.mjs';
const T=s=>({nodeType:3,nodeValue:s,textContent:s});
function element(tag,attributes={},children=[]){
  const e={nodeType:1,tagName:tag.toUpperCase(),attributes,childNodes:children.map(c=>typeof c==='string'?T(c):c),dataset:{messageAuthorRole:attributes['data-message-author-role']},className:attributes.class||'',parentElement:null};
  e.children=e.childNodes.filter(x=>x.nodeType===1);for(const x of e.childNodes)x.parentElement=e;
  Object.defineProperty(e,'textContent',{get:()=>e.childNodes.map(x=>x.textContent).join('')});Object.defineProperty(e,'innerText',{get:()=>e.textContent});
  e.getAttribute=k=>attributes[k]??null;e.hasAttribute=k=>Object.hasOwn(attributes,k);
  e.matches=s=>s.split(',').some(p=>{p=p.trim();if(p.startsWith('.'))return e.className.split(' ').includes(p.slice(1));const a=p.match(/^([a-z]+)?\[([\w-]+)(?:="([^"]*)")?\]$/);if(a)return (!a[1]||a[1].toUpperCase()===e.tagName)&&e.hasAttribute(a[2])&&(a[3]===undefined||attributes[a[2]]===a[3]);return p.toUpperCase()===e.tagName});
  e.closest=s=>e.matches(s)?e:e.parentElement?.closest(s)||null;
  e.querySelectorAll=s=>e.children.flatMap(c=>[...(c.matches(s)?[c]:[]),...c.querySelectorAll(s)]);
  e.querySelector=s=>e.querySelectorAll(s)[0]||null;e.getClientRects=()=>e.hasAttribute('hidden')?[]:[{}];return e;
}
function run(roots,url='https://chatgpt.com/c/demo-123',options={}){
  const main=element('main',{},roots);
  return vm.runInNewContext('('+captureVisibleConversation.toString()+')(options)',{options,URL,location:{href:url},document:{title:'数学项目 - ChatGPT',querySelectorAll:s=>main.querySelectorAll(s.replaceAll('main ','')),querySelector:s=>main.querySelector(s),createElement:()=>({getContext:()=>({drawImage(){}}),toDataURL:()=>'data:image/png;base64,QUJD'})},Node:{TEXT_NODE:3,ELEMENT_NODE:1},getComputedStyle:()=>({display:'block',visibility:'visible'})});
}
test('asset-enabled DOM extraction retains safe links and distinguishes preview images',()=>{
  const image=element('img',{alt:'图示'});Object.assign(image,{complete:true,naturalWidth:100,naturalHeight:100,currentSrc:'https://chatgpt.com/fixture'});
  const root=element('div',{'data-message-author-role':'assistant','data-message-id':'a1'},[image,element('a',{href:'https://example.org/program?token=SECRET#section'},['项目']),element('a',{href:'https://chatgpt.com/backend-api/file?token=secret'},['私有链接']),element('a',{href:'javascript:alert(1)'},['脚本'])]);
  const c=run([root],'https://chatgpt.com/c/demo-123',{assets:true,links:true});
  assert.equal(c.messages[0].attachments[0].availability,'preview');assert.equal(c.messages[0].attachments[0].data,'QUJD');
  assert.equal(c.messages[0].links.length,1);assert.equal(c.messages[0].links[0].url,'https://example.org/program');assert(!JSON.stringify(c).includes('SECRET'));
});
test('synthetic DOM capture serializes visible content safely',()=>{
  const e=element,roots=[
    e('div',{'data-message-author-role':'user','data-message-id':'u1'},[e('p',{},['求解 ',e('strong',{},['方程']),e('span',{class:'katex'},[e('annotation',{encoding:'application/x-tex'},['x^2=1'])])]),e('div',{hidden:''},['hidden-data']),e('button',{},['复制'])]),
    e('div',{'data-message-author-role':'assistant','data-message-id':'a1'},[e('pre',{},[e('code',{class:'language-py'},['x = 1'])]),e('code',{},['a`b']),e('table',{},[e('tr',{},[e('th',{},['A']),e('th',{},['B'])]),e('tr',{},[e('td',{},['1']),e('td',{},['2'])])]),e('a',{href:'https://example.invalid/secret'},['文档']),e('img',{alt:'图片'}),e('button',{'data-testid':'file-card'},['example.pdf'])]),
    e('div',{'data-message-author-role':'assistant',hidden:''},['隐藏历史'])
  ];
  const c=run(roots);assert.equal(c.messages.length,2);assert.equal(c.title,'数学项目');assert(c.messages[0].text.includes('**方程**$x^2=1$'));assert(!c.messages[0].text.includes('hidden-data'));assert(!c.messages[0].text.includes('复制'));assert(c.messages[1].text.includes('x = 1'));assert(c.messages[1].text.includes('| A | B |'));assert(!c.messages[1].text.includes('example.invalid'));assert.equal(normalizeCapture(c).missing,2);
});
test('restricts capture to saved GPT conversation URL; detects missing visible roots',()=>{assert.match(run([], 'https://example.invalid/c/test').error,/ChatGPT/);assert.match(run([], 'https://chatgpt.com/').error,/会话 ID/);assert.match(run([]).error,/可见消息/)});
test('new ChatGPT project layout using observed DOM attributes',()=>{
  const e=element,conversation=e('div',{'data-chatgpt-conversation-selection-target':'demo-123'},[
    e('div',{'data-virtualized-turns-below':'true'},[
      e('div',{'data-turn-key':'turn-1'},[
        e('div',{'data-transcript-key':'user-message-0'},[e('div',{'data-user-message-bubble':'true'},['用户问题'])]),
        e('div',{'data-transcript-key':'assistant-message-0'},[e('div',{'data-chatgpt-assistant-response':'','data-chatgpt-search-message-ids':'msg-1 msg-1'},[e('div',{'data-markdown-copy':'contents'},[e('p',{},['助手回答'])]),e('div',{'data-markdown-copy':'exclude'},['界面控件'])])])
      ])
    ])
  ]);
  const c=run([conversation],'https://chatgpt.com/g/g-p-project-name/c/demo-123');assert(!c.error,c.error);assert.equal(c.messages.length,2);assert.equal(c.messages[0].id,'turn-1-user-user-message-0');assert.equal(c.messages[1].id,'assistant-msg-1');assert.equal(c.messages[1].text,'助手回答');assert(c.warnings.some(w=>w.includes('虚拟滚动')));assert.equal(normalizeCapture(c).messages.length,2);
});
function virtualPage({overlap=true,cancelAt=0,unstable=false}={}){
  const e=element,conversation=e('div',{'data-chatgpt-conversation-selection-target':'long-123'}),host=e('div',{'data-app-action-timeline-scroll':''},[conversation]),main=e('main',{},[host]);
  host.style={scrollBehavior:'smooth'};host.clientHeight=1000;host.scrollHeight=4000;host.isConnected=true;
  let top=1300;
  function update(){
    const i=Math.min(4,Math.floor(top/650)),indices=overlap?[i,i+1]:[i];
    const turns=indices.map(n=>e('div',{'data-turn-key':unstable?'':'turn-'+n},[
      e('div',{'data-transcript-key':'user-message-0'},[e('div',{'data-user-message-bubble':'true'},['问题 '+n])]),
      e('div',{'data-transcript-key':'assistant-message-0'},[e('div',{'data-chatgpt-assistant-response':'','data-chatgpt-search-message-ids':unstable?'':'msg-'+n},['回答 '+n])])
    ]));
    conversation.children=conversation.childNodes=turns;for(const t of turns)t.parentElement=conversation;
  }
  Object.defineProperty(host,'scrollTop',{get:()=>top,set:v=>{top=Math.max(0,Math.min(3000,v));update()}});
  update();
  const context={URL,TextEncoder,location:{href:'https://chatgpt.com/g/g-p-project/c/long-123'},document:{title:'长会话 - ChatGPT',querySelectorAll:s=>main.querySelectorAll(s.replaceAll('main ','')),querySelector:s=>s==='main'?main:main.querySelector(s)},Node:{TEXT_NODE:3,ELEMENT_NODE:1},getComputedStyle:()=>({display:'block',visibility:'visible'}),setTimeout:f=>{f();return 1},chrome:{runtime:{sendMessage:async m=>({ok:true,cancel:cancelAt>0&&m.steps>=cancelAt})}}};
  const result=vm.runInNewContext('('+captureVisibleConversation.toString()+')({scan:true,id:"test"})',context);
  return {result,host};
}
test('automatic viewport scan merges virtualized turns, preserves order, restores position',async()=>{
  const {result,host}=virtualPage();const data=await result;assert(!data.error,data.error);
  assert.equal(data.scan.status,'reached_end');assert(data.scan.reached_top&&data.scan.reached_bottom);assert.equal(data.scan.gaps,0);assert.equal(data.messages.length,12);
  assert.equal(data.messages[0].text,'问题 0');assert.equal(data.messages.at(-1).text,'回答 5');assert.equal(new Set(data.messages.map(m=>m.id)).size,12);assert.equal(host.scrollTop,1300);assert.equal(host.style.scrollBehavior,'smooth');
  const c=normalizeCapture(data);assert.equal(c.scan_status,'reached_end');assert.equal(c.messages.length,12);
});
test('non-overlapping windows are explicitly partial',async()=>{const {result,host}=virtualPage({overlap:false});const data=await result;assert.equal(data.scan.status,'partial');assert(data.scan.gaps>0);assert.equal(host.scrollTop,1300)});
test('cancellation preserves partial data and restores scroll',async()=>{const {result,host}=virtualPage({cancelAt:2});const data=await result;assert.equal(data.scan.status,'partial');assert(data.warnings.some(w=>w.includes('用户取消')));assert(data.messages.length>0&&data.messages.length<12);assert.equal(host.scrollTop,1300)});
test('unstable message identities do not silently merge unrelated turns',async()=>{const {result,host}=virtualPage({unstable:true});const data=await result;assert.equal(data.scan.status,'single_snapshot');assert(data.warnings.some(w=>w.includes('稳定消息 ID')));assert.equal(host.scrollTop,1300)});
