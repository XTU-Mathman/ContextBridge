import http from 'node:http';
import {listAssets,verifyAssets,repairAsset,planAssetExport,exportAssetPart,MAX_MANUAL} from './assets.mjs';
import {auditCapture} from './extension/integrity.js';
import {randomUUID} from 'node:crypto';
import {mkdirSync,readFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {openVault,parseInput,commit,archive,handoff,leaves,branch,zip,sha} from './core.mjs';
const root=dirname(fileURLToPath(import.meta.url));
const directory=process.env.CB_DATA||join(process.env.LOCALAPPDATA||root,'ContextBridge');
mkdirSync(directory,{recursive:true});
const db=openVault(join(directory,'vault.sqlite')),session=randomUUID(),staged=new Map();
let origin;
function body(req,max){return new Promise((resolve,reject)=>{let n=0;const chunks=[];req.on('data',c=>{n+=c.length;if(n>max){reject(Error('请求过大'));req.destroy()}else chunks.push(c)});req.on('end',()=>resolve(Buffer.concat(chunks)));req.on('error',reject)})}
function json(res,data,status=200){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(data))}
function download(res,data,mime,name){res.writeHead(200,{'Content-Type':mime,'Content-Disposition':'attachment; filename="'+name+'"'});res.end(data)}
const rowById=id=>{const row=db.prepare('SELECT * FROM conversations WHERE id=?').get(id);if(!row)throw Error('会话不存在');return row};
const getAsset=hash=>db.prepare('SELECT data FROM assets WHERE sha256=?').get(hash)?.data;
const allRows=()=>db.prepare('SELECT * FROM conversations ORDER BY rowid ASC').all();
const server=http.createServer(async(req,res)=>{
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data: blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  try{
    if(req.headers.host!==new URL(origin).host||req.headers.origin&&req.headers.origin!==origin){json(res,{error:'拒绝外部来源'},403);return}
    const url=new URL(req.url,origin),p=url.pathname;
    if(req.method==='GET'&&['/','/app.js','/style.css','/asset-ui.js','/reading.js'].includes(p)){
      const file=p==='/'?'index.html':p.slice(1),type=p==='/'?'text/html':p.endsWith('.js')?'text/javascript':'text/css';
      res.writeHead(200,{'Content-Type':type+'; charset=utf-8'});res.end(readFileSync(join(root,'public',file),'utf8').replace('%%SESSION%%',session));return;
    }
    if(req.headers['x-contextbridge-token']!==session){json(res,{error:'本地会话校验失败'},403);return}
    if(req.method==='GET'&&p==='/api/assets'){const q=Object.fromEntries(url.searchParams);json(res,listAssets(db,{...q,all:q.all==='1'}));return}
    if(req.method==='POST'&&p==='/api/assets/verify'){const x=JSON.parse(await body(req,1024*1024));json(res,verifyAssets(db,x.refs));return}
    if(req.method==='POST'&&p==='/api/assets/repair'){const q=Object.fromEntries(url.searchParams);json(res,repairAsset(db,{...q,block_index:Number(q.block_index)},await body(req,MAX_MANUAL),q.filename,q.mime));return}
    if(req.method==='POST'&&p==='/api/assets/plan'){const x=JSON.parse(await body(req,2*1024*1024));json(res,planAssetExport(db,x.refs,x.limit));return}
    if(req.method==='POST'&&p==='/api/assets/export'){const x=JSON.parse(await body(req,2*1024*1024));download(res,exportAssetPart(db,x.refs),'application/zip','ContextBridge-assets.zip');return}
    if(req.method==='GET'&&p==='/api/list'){
      const q=(url.searchParams.get('q')||'').trim().slice(0,500),account=url.searchParams.get('account')||'',showAll=url.searchParams.get('all')==='1';
      const project=url.searchParams.get('project')||'';const clauses=[],args=[];
      if(!showAll)clauses.push('c.rowid=(SELECT max(rowid) FROM conversations WHERE account=c.account AND source_id=c.source_id)');
      if(account){clauses.push('c.account=?');args.push(account)}
      if(project==='__unknown')clauses.push("json_extract(c.data,'$.project.id') IS NULL");else if(project){clauses.push("json_extract(c.data,'$.project.id')=?");args.push(project)}
      if(q){clauses.push('c.id IN (SELECT id FROM search_index WHERE instr(lower(body),lower(?))>0)');args.push(q)}
      const where=clauses.length?' WHERE '+clauses.join(' AND '):'';
      const count=db.prepare('SELECT count(*) n FROM conversations c'+where).get(...args).n;
      const offset=Math.max(0,Math.min(1000000,Number(url.searchParams.get('offset'))||0));
      const items=db.prepare("SELECT id,account,title,updated_at,imported_at,json_extract(c.data,'$.project.id') project_id,json_extract(c.data,'$.project.name') project_name,(SELECT count(*) FROM conversations WHERE account=c.account AND source_id=c.source_id) revisions FROM conversations c"+where+' ORDER BY coalesce(updated_at,imported_at) DESC,id LIMIT 100 OFFSET ?').all(...args,offset);
      const projects=db.prepare("SELECT json_extract(data,'$.project.id') id, max(json_extract(data,'$.project.name')) name FROM conversations WHERE json_extract(data,'$.project.id') IS NOT NULL GROUP BY 1 ORDER BY 2,1").all();
      json(res,{items,count,projects,accounts:db.prepare('SELECT DISTINCT account FROM conversations ORDER BY account').all().map(x=>x.account),total:db.prepare('SELECT count(*) n FROM conversations').get().n});return;
    }
    if(req.method==='GET'&&p==='/api/conversation'){const row=rowById(url.searchParams.get('id'));const c=JSON.parse(row.data);json(res,{...c,id:row.id,account:row.account,leaves:leaves(c),audit:auditCapture(c)});return}
    if(req.method==='GET'&&p==='/api/asset'){
      const c=JSON.parse(rowById(url.searchParams.get('id')).data),hash=url.searchParams.get('hash');
      const ref=c.messages.flatMap(m=>m.blocks).find(b=>b.type==='asset'&&b.sha256===hash);
      if(!ref)throw Error('该会话没有此资产');const data=getAsset(hash);if(!data||sha(Buffer.from(data))!==hash)throw Error('资产缺失或损坏');
      download(res,Buffer.from(data),'application/octet-stream','asset.bin');return;
    }
    if(req.method==='GET'&&p==='/api/batches'){json(res,db.prepare('SELECT * FROM batches ORDER BY date DESC LIMIT 100').all().map(x=>({...x,report:JSON.parse(x.report)})));return}
    if(req.method==='POST'&&p==='/api/inspect'){
      const bytes=await body(req,128*1024*1024),parsed=parseInput(bytes,url.searchParams.get('name')||'conversations.json'),id=randomUUID();staged.clear();staged.set(id,{parsed,expires:Date.now()+15*60*1000});
      json(res,{id,format:parsed.format,skipped:parsed.skipped,warnings:parsed.warnings,items:parsed.records.map((c,i)=>({index:i,title:c.title,messages:c.messages.filter(m=>m.blocks.length).length,missing:c.missing,assets:c.messages.flatMap(m=>m.blocks).filter(b=>b.type==='asset').length,links:c.messages.flatMap(m=>m.blocks).filter(b=>b.type==='link').length,account:c.account,project:c.project,audit:auditCapture(c)}))});return;
    }
    if(req.method==='POST'&&p==='/api/commit'){const x=JSON.parse(await body(req,2*1024*1024));const stage=staged.get(x.id);if(!stage||stage.expires<Date.now())throw Error('预览已过期，请重新导入');const report=commit(db,stage.parsed,x.account,x.indices);staged.delete(x.id);json(res,report);return}
    if(req.method==='POST'&&p==='/api/cancel'){staged.clear();json(res,{ok:true});return}
    if(req.method==='POST'&&p==='/api/handoff'){const x=JSON.parse(await body(req,1024*1024)),c=JSON.parse(rowById(x.id).data);if(!c.messages.some(m=>m.id===x.leaf))throw Error('无效分支');json(res,{text:handoff(c,x.leaf,String(x.goal||'').slice(0,4000),x.budget)});return}
    if(req.method==='POST'&&p==='/api/archive'){const x=JSON.parse(await body(req,1024*1024)),rows=x.id?[rowById(x.id)]:allRows();if(!rows.length)throw Error('没有可导出的会话');download(res,archive(rows,getAsset),'application/zip','ContextBridge.cbf');return}
    if(req.method==='POST'&&p==='/api/handoff-bundle'){
      const x=JSON.parse(await body(req,1024*1024)),c=JSON.parse(rowById(x.id).data);if(!c.messages.some(m=>m.id===x.leaf))throw Error('无效分支');
      const records={'START_HERE.md':handoff(c,x.leaf,String(x.goal||'').slice(0,4000),x.budget)},manifest=[];
      for(const m of branch(c,x.leaf))for(const b of m.blocks){
        if(b.type!=='asset'&&b.type!=='unavailable'&&b.type!=='link')continue;
        const entry={message_id:m.id,...b};
        if(b.type==='asset'){
          const raw=getAsset(b.sha256),bytes=raw&&Buffer.from(raw);if(!bytes||sha(bytes)!==b.sha256)throw Error('资产缺失或损坏');
          const safe=(b.availability==='preview'?'preview.png':b.name).replace(/[\\/:*?"<>|\x00-\x1f]/g,'_').replace(/^\.+|[. ]+$/g,'').slice(0,100)||'file.bin';
          entry.path='assets/'+b.sha256+'/'+safe;records[entry.path]=bytes;
        }
        manifest.push(entry);
      }
      records['asset-index.json']=JSON.stringify(manifest,null,2);
      download(res,zip(records),'application/zip','GPT-Handoff.zip');return;
    }
    json(res,{error:'请求不存在'},404);
  }catch(e){if(!res.headersSent)json(res,{error:e.message||'操作失败'},400);else res.end()}
});
const timer=setInterval(()=>{for(const [id,s] of staged)if(s.expires<Date.now())staged.delete(id)},60000);timer.unref();
server.listen(Number(process.env.CB_PORT||0),'127.0.0.1',()=>{origin='http://127.0.0.1:'+server.address().port;console.log('ContextBridge: '+origin);if(process.argv.includes('--open'))import('node:child_process').then(({spawn})=>{const child=spawn('rundll32.exe',['url.dll,FileProtocolHandler',origin],{windowsHide:true,detached:true,stdio:'ignore'});child.on('error',()=>{});child.unref()})});
