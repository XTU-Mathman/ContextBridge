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
function run(roots,url='https://chatgpt.com/c/demo-123'){
  const main=element('main',{},roots);
  return vm.runInNewContext('('+captureVisibleConversation.toString()+')()',{URL,location:{href:url},document:{title:'数学项目 - ChatGPT',querySelectorAll:s=>main.querySelectorAll(s.replaceAll('main ','')),querySelector:s=>main.querySelector(s)},Node:{TEXT_NODE:3,ELEMENT_NODE:1},getComputedStyle:()=>({display:'block',visibility:'visible'})});
}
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
