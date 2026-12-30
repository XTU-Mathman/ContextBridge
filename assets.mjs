import {randomUUID} from 'node:crypto';
import {sha,validate,zip,canonical} from './core.mjs';
export const MAX_MANUAL=32*1024*1024;
const MAX_REFS=1000,MAX_PART=64*1024*1024;
const mimeOk=/^[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,90}\/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,90}$/;
const STATE_SQL=`CASE WHEN json_extract(b.value,'$.type')='link' THEN 'link' WHEN json_extract(b.value,'$.type')='unavailable' THEN 'missing' WHEN a.sha256 IS NULL THEN 'missing_blob' ELSE json_extract(b.value,'$.availability') END`;
function scope(filters={}){
  const where=["json_extract(b.value,'$.type') IN ('asset','unavailable','link')"],args=[];
  if(!filters.all)where.push('c.rowid=(SELECT max(rowid) FROM conversations WHERE account=c.account AND source_id=c.source_id)');
  if(filters.account){where.push('c.account=?');args.push(String(filters.account))}
  if(filters.q){where.push("instr(lower(coalesce(json_extract(b.value,'$.name'),json_extract(b.value,'$.label'),json_extract(b.value,'$.kind'),'')||' '||c.title||' '||coalesce(json_extract(b.value,'$.sha256'),'')||' '||coalesce(json_extract(b.value,'$.url'),'')),lower(?))>0");args.push(String(filters.q).slice(0,500))}
  if(filters.state){where.push(STATE_SQL+'=?');args.push(String(filters.state))}
  if(filters.kind){where.push("coalesce(json_extract(b.value,'$.kind'),json_extract(b.value,'$.type'))=?");args.push(String(filters.kind))}
  return {from:`FROM conversations c JOIN json_each(c.data,'$.messages') m JOIN json_each(m.value,'$.blocks') b LEFT JOIN assets a ON a.sha256=json_extract(b.value,'$.sha256') WHERE ${where.join(' AND ')}`,args};
}
export function listAssets(db,filters={}){
  const {from,args}=scope(filters),offset=Math.max(0,Math.min(1000000,Number.isInteger(+filters.offset)?+filters.offset:0));
  const count=db.prepare('SELECT count(*) n '+from).get(...args).n;
  const items=db.prepare(`SELECT c.id conversation_id,c.account,c.title,c.source_id,json_extract(c.data,'$.project.name') project,json_extract(m.value,'$.id') message_id,CAST(b.key AS INTEGER) block_index,b.value block,length(a.data) bytes,${STATE_SQL} state,c.rowid=(SELECT max(rowid) FROM conversations WHERE account=c.account AND source_id=c.source_id) latest ${from} ORDER BY c.rowid DESC,m.key,b.key LIMIT 100 OFFSET ?`).all(...args,offset).map(({block,...r})=>({...JSON.parse(block),...r}));
  const summaryScope=scope({...filters,state:'',kind:''}),groups=db.prepare(`SELECT ${STATE_SQL} state,count(*) n ${summaryScope.from} GROUP BY 1`).all(...summaryScope.args);
  const storage=db.prepare('SELECT count(*) n,coalesce(sum(length(data)),0) bytes FROM assets').get();
  return {items,count,offset,groups,storage,accounts:db.prepare('SELECT DISTINCT account FROM conversations ORDER BY account').all().map(x=>x.account)};
}
export function reference(db,ref){
  if(!ref||typeof ref.conversation_id!=='string'||typeof ref.message_id!=='string'||!Number.isInteger(ref.block_index)||ref.block_index<0)throw Error('无效资产位置');
  const row=db.prepare('SELECT rowid,* FROM conversations WHERE id=?').get(ref.conversation_id);if(!row)throw Error('会话不存在');
  const c=JSON.parse(row.data),m=c.messages.find(m=>m.id===ref.message_id),b=m?.blocks[ref.block_index];
  if(!b||!['asset','unavailable','link'].includes(b.type))throw Error('该内容不是可管理资产');return {row,c,m,b};
}
export function verifyAssets(db,refs){
  if(!Array.isArray(refs)||refs.length>100||!refs.length)throw Error('每次校验 1–100 个引用');
  const cache=new Map();return refs.map(ref=>{const {b}=reference(db,ref);let state;
    if(b.type!=='asset')state=b.type==='link'?'link':'missing';else if(cache.has(b.sha256))state=cache.get(b.sha256);else{const data=db.prepare('SELECT data FROM assets WHERE sha256=?').get(b.sha256)?.data;state=!data?'missing_blob':sha(data)!==b.sha256?'corrupt':'verified';cache.set(b.sha256,state)}
    return {...ref,state,sha256:b.sha256||null};});
}
// A completion creates a revision, not a destructive change to the original conversation.
export function repairAsset(db,ref,bytes,filename,mime){
  if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>MAX_MANUAL)throw Error('补充文件须为 1 字节至 32 MiB');
  if(typeof filename!=='string'||!filename.trim()||filename.length>250||/[\\/\x00-\x1f]/.test(filename))throw Error('文件名无效');
  mime=typeof mime==='string'&&mimeOk.test(mime)?mime:'application/octet-stream';const hash=sha(bytes);
  db.exec('BEGIN IMMEDIATE');try{
    const {row,c,m,b}=reference(db,ref);const latest=db.prepare('SELECT id FROM conversations WHERE account=? AND source_id=? ORDER BY rowid DESC LIMIT 1').get(row.account,row.source_id);
    if(latest.id!==row.id)throw Error('该版本不是最新版本，请刷新后选择最新会话补充');
    if(b.type==='asset'&&b.availability!=='preview'){
      if(b.sha256!==hash)throw Error('已收录原文件只能使用 SHA-256 完全相同的文件修复');
      db.prepare('INSERT INTO assets VALUES(?,?) ON CONFLICT(sha256) DO UPDATE SET data=excluded.data').run(hash,bytes);db.exec('COMMIT');return {id:row.id,sha256:hash,repaired_blob:true};
    }
    const kind=b.type==='link'?'web-snapshot':String(b.kind||'file').slice(0,100),name=filename.trim();
    const block={type:'asset',kind,name,sha256:hash,mime,availability:'manual'};
    if(b.type==='link'){if(m.blocks.some(x=>x.type==='asset'&&x.kind==='web-snapshot'&&x.sha256===hash))throw Error('该网页快照已经关联');m.blocks.push(block)}else m.blocks[ref.block_index]=block;
    c.missing=c.messages.reduce((n,m)=>n+m.blocks.filter(b=>b.type==='unavailable').length,0);validate(c);
    const data=JSON.stringify(canonical(c)),contentHash=sha(data);const prev=db.prepare('SELECT id FROM conversations WHERE account=? AND source_id=? AND hash=?').get(row.account,row.source_id,contentHash);
    if(prev)throw Error('相同内容版本已经存在；不重复创建修订');
    db.prepare('INSERT INTO assets VALUES(?,?) ON CONFLICT(sha256) DO UPDATE SET data=excluded.data').run(hash,bytes);
    const id=randomUUID(),now=new Date().toISOString();db.prepare('INSERT INTO conversations VALUES(?,?,?,?,?,?,?,?)').run(id,row.account,row.source_id,contentHash,c.title,c.updated_at,now,data);
    db.prepare('INSERT INTO search_index VALUES(?,?)').run(id,c.title+'\n'+c.messages.flatMap(m=>m.blocks.map(b=>b.text||b.name||'')).join('\n'));
    db.prepare('INSERT INTO batches VALUES(?,?,?,?)').run(randomUUID(),now,row.account,JSON.stringify({added:1,duplicates:0,revisions:1,skipped:0,warnings:['用户手动关联文件；未验证是否为原始附件：'+name]}));
    db.exec('COMMIT');return {id,sha256:hash,repaired_blob:false};
  }catch(e){db.exec('ROLLBACK');throw e}
}
function exportRefs(db,refs){
  if(!Array.isArray(refs)||!refs.length||refs.length>MAX_REFS)throw Error('请选择 1–1000 个资产引用');
  const byHash=new Map(),seen=new Set();
  for(const ref of refs){const {row,m,b}=reference(db,ref);if(b.type!=='asset')throw Error('缺失附件或链接不能直接导出');const key=JSON.stringify([row.id,m.id,ref.block_index]);if(seen.has(key))continue;seen.add(key);
    let group=byHash.get(b.sha256);if(!group){const size=db.prepare('SELECT length(data) bytes FROM assets WHERE sha256=?').get(b.sha256)?.bytes;if(!size||size>MAX_PART)throw Error('资产缺失或超过单包 64 MiB 上限');group={sha256:b.sha256,bytes:size,refs:[]};byHash.set(b.sha256,group)}
    group.refs.push({conversation_id:row.id,message_id:m.id,block_index:ref.block_index,name:b.name,mime:b.mime,availability:b.availability,account:row.account,title:row.title});
  }return [...byHash.values()];
}
export function planAssetExport(db,refs,limit=MAX_PART){
  if(!Number.isInteger(limit)||limit<1||limit>MAX_PART)throw Error('分包大小无效');
  const groups=exportRefs(db,refs),parts=[];let current={bytes:0,refs:[],files:0};
  for(const g of groups){if(g.bytes>limit)throw Error('单文件大于分包大小，请提高分包上限');if(current.files&&(current.bytes+g.bytes>limit||current.files>=500)){parts.push(current);current={bytes:0,refs:[],files:0}}current.bytes+=g.bytes;current.files++;current.refs.push(...g.refs.map(({conversation_id,message_id,block_index})=>({conversation_id,message_id,block_index})));}
  if(current.files)parts.push(current);return {parts,files:groups.length,bytes:groups.reduce((n,g)=>n+g.bytes,0)};
}
export function exportAssetPart(db,refs){
  const groups=exportRefs(db,refs);if(groups.length>500||groups.reduce((n,g)=>n+g.bytes,0)>MAX_PART)throw Error('单包超过 64 MiB 或 500 个文件，请重新分包');
  const files={},index=[];for(const g of groups){const bytes=db.prepare('SELECT data FROM assets WHERE sha256=?').get(g.sha256)?.data;if(!bytes||sha(bytes)!==g.sha256)throw Error('资产损坏，请先补充：'+g.refs[0].name);
    const safe='file-'+g.refs[0].name.replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/[. ]+$/g,'').slice(0,100),path='assets/'+g.sha256+'/'+safe;files[path]=Buffer.from(bytes);index.push({...g,path});}
  files['asset-index.json']=JSON.stringify({format:'contextbridge.asset-export/1',files:index},null,2);files['README.txt']='ContextBridge 资产分包：包含已保存字节及原会话、消息和文件名索引。不是可导入 CBF；请用原会话档案和手动补充功能恢复关联。';
  files['manifest.json']=JSON.stringify({format:'contextbridge.asset-export/1',files:Object.entries(files).map(([path,b])=>({path,bytes:Buffer.byteLength(b),sha256:sha(b)}))},null,2);return zip(files);
}
