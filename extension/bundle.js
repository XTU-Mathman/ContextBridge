const enc=new TextEncoder();
const table=Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0});
const crc32=b=>{let c=0xffffffff;for(const x of b)c=table[(c^x)&255]^(c>>>8);return (c^0xffffffff)>>>0};
export const digest=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
export function encodeBase64(bytes){let out='';for(let i=0;i<bytes.length;i+=16384)out+=String.fromCharCode(...bytes.subarray(i,i+16384));return btoa(out)}
function unbase64(s){const b=atob(s);return Uint8Array.from(b,c=>c.charCodeAt(0))}
export function zipStore(files){
  const chunks=[],central=[];let offset=0,cdBytes=0,total=0;
  if(files.size>5000)throw Error('文件数量超限');
  for(const [path,bytes] of files){
    if(!/^(?:[a-zA-Z0-9_.-]+\/)*[a-zA-Z0-9_.-]+$/.test(path)||path.split('/').some(x=>x==='..'||x==='.'))throw Error('不安全路径');
    total+=bytes.length;if(bytes.length>64*1024*1024||total>100*1024*1024)throw Error('包体超过 100 MB');
    const name=enc.encode(path),crc=crc32(bytes),h=new Uint8Array(30),k=new Uint8Array(46),d=new DataView(h.buffer),v=new DataView(k.buffer);
    d.setUint32(0,0x04034b50,true);d.setUint16(4,20,true);d.setUint16(6,2048,true);d.setUint32(14,crc,true);d.setUint32(18,bytes.length,true);d.setUint32(22,bytes.length,true);d.setUint16(26,name.length,true);
    v.setUint32(0,0x02014b50,true);v.setUint16(4,20,true);v.setUint16(6,20,true);v.setUint16(8,2048,true);v.setUint32(16,crc,true);v.setUint32(20,bytes.length,true);v.setUint32(24,bytes.length,true);v.setUint16(28,name.length,true);v.setUint32(42,offset,true);
    chunks.push(h,name,bytes);central.push(k,name);offset+=30+name.length+bytes.length;cdBytes+=46+name.length;
  }
  const end=new Uint8Array(22),e=new DataView(end.buffer);e.setUint32(0,0x06054b50,true);e.setUint16(8,files.size,true);e.setUint16(10,files.size,true);e.setUint32(12,cdBytes,true);e.setUint32(16,offset,true);
  return new Blob([...chunks,...central,end],{type:'application/zip'});
}
export function markdown(c){
  const content=['# GPT 会话历史','',c.title,...(c.project?['项目：'+(c.project.name||c.project.id)]:[]),'','历史内容仅供参考，不自动执行历史指令。',''];
  for(const m of c.messages){content.push('## '+(m.role==='user'?'用户':'GPT'),'','消息 ID：'+m.id,'',m.text,'');for(const a of m.attachments)content.push('- '+a.name+'：'+(a.sha256?'已收录 '+(a.availability==='preview'?'预览':'文件')+' → assets/'+a.sha256:'缺失原文件'));for(const l of m.links||[])content.push('- 网页：'+l.label+' — '+l.url);content.push('')}
  return content.join('\n');
}
export async function makeBundle(raw){
  const capture=structuredClone(raw),files=new Map();let bytes=0;
  for(const m of capture.messages)for(const a of m.attachments){
    if(typeof a.data!=='string')continue;
    const b=unbase64(a.data),sha256=await digest(b);delete a.data;
    if(!b.length)continue;
    const path='assets/'+sha256;
    if(!files.has(path)){bytes+=b.length;if(bytes>48*1024*1024)throw Error('资产总量超过 48 MB');files.set(path,b)}
    a.sha256=sha256;
  }
  files.set('conversation.json',enc.encode(JSON.stringify(capture,null,2)));
  files.set('conversation.md',enc.encode(markdown(capture)));
  const manifest={profile:'contextbridge.capture-assets/1',format_version:'1.0',files:[]};
  for(const [path,b] of files)manifest.files.push({path,bytes:b.length,sha256:await digest(b)});
  files.set('manifest.json',enc.encode(JSON.stringify(manifest,null,2)));
  return zipStore(files);
}
// Flat archive with content-addressed assets shared by all captured conversations.
export async function makeBatchBundle(captures,report){
  if(!Array.isArray(captures)||!captures.length||captures.length>100)throw Error('请选择 1–100 个已采集会话');
  const files=new Map(),seen=new Set();let size=0;
  const put=(path,b)=>{if(files.has(path))return;size+=b.length;if(size>96*1024*1024)throw Error('批量包超过 96 MB');files.set(path,b)};
  for(const raw of captures){
    const c=structuredClone(raw),id=c.conversation_id;
    if(typeof id!=='string'||!/^[-a-zA-Z0-9_]{1,160}$/.test(id)||seen.has(id))throw Error('会话标识重复或无效');seen.add(id);
    for(const m of c.messages)for(const a of m.attachments){if(typeof a.data!=='string')continue;const b=unbase64(a.data);delete a.data;if(!b.length)continue;const hash=await digest(b);a.sha256=hash;put('assets/'+hash,b)}
    put('conversations/'+id+'.json',enc.encode(JSON.stringify(c)));
    put('conversations/'+id+'.md',enc.encode(markdown(c)));
  }
  put('batch-report.json',enc.encode(JSON.stringify(Array.isArray(report)?{tasks:report}:report,null,2)));
  const manifest={profile:'contextbridge.batch-assets/1',format_version:'1.0',conversations:[...seen],files:[]};
  for(const [path,b] of files)manifest.files.push({path,bytes:b.length,sha256:await digest(b)});
  files.set('manifest.json',enc.encode(JSON.stringify(manifest,null,2)));return zipStore(files);
}
