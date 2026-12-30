// Render a conservative Markdown subset as DOM text. No raw HTML or external resources.
const make=(tag,text)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=text;return x};
function inline(node,text){
 const re=/(\*\*[^*\n]+\*\*|`[^`\n]+`|\$[^$\n]+\$|\\\([^\n]+?\\\))/g;let start=0;
 for(const m of text.matchAll(re)){node.append(document.createTextNode(text.slice(start,m.index)));const s=m[0];if(s.startsWith('**'))node.append(make('strong',s.slice(2,-2)));else if(s.startsWith('`'))node.append(make('code',s.slice(1,-1)));else{const a=make('code',s);a.className='tex-source';a.title='LaTeX 源码';node.append(a)}start=m.index+s.length}node.append(document.createTextNode(text.slice(start)));
}
export function renderMarkdown(text){
 const root=make('div');root.className='message-text markdown-reader';const lines=String(text).split(/\r?\n/);
 const cells=s=>s.trim().replace(/^\||\|$/g,'').split('|').map(x=>x.trim());
 for(let i=0;i<lines.length;i++){const l=lines[i];if(!l.trim())continue;
  if(/^\s*```/.test(l)){const code=[];while(++i<lines.length&&!/^\s*```/.test(lines[i]))code.push(lines[i]);const p=make('pre');p.append(make('code',code.join('\n')));root.append(p);continue}
  const heading=l.match(/^(#{1,6})\s+(.*)$/);if(heading){const h=make('h'+Math.min(6,heading[1].length+2));inline(h,heading[2]);root.append(h);continue}
  if(l.includes('|')&&/^\s*\|?\s*:?-{3,}/.test(lines[i+1]||'')){const table=make('table'),head=make('thead'),body=make('tbody');let tr=make('tr');for(const c of cells(l)){const a=make('th');inline(a,c);tr.append(a)}head.append(tr);i++;while(i+1<lines.length&&lines[i+1].includes('|')&&lines[i+1].trim()){tr=make('tr');for(const c of cells(lines[++i])){const a=make('td');inline(a,c);tr.append(a)}body.append(tr)}table.append(head,body);root.append(table);continue}
  const type=/^\s*[-*+]\s+/.test(l)?'ul':/^\s*\d+\.\s+/.test(l)?'ol':null;if(type){const list=make(type),pattern=type==='ul'?/^\s*[-*+]\s+/:/^\s*\d+\.\s+/;do{const li=make('li');inline(li,lines[i].replace(pattern,''));list.append(li);i++}while(i<lines.length&&pattern.test(lines[i]));i--;root.append(list);continue}
  const p=make('p');inline(p,l);root.append(p);
 }return root;
}
