import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {scanDirectory} from '../extension/directory.js';
import {auditCapture,integrityReport,reportMarkdown} from '../extension/integrity.js';
import {createJob,chooseCapture} from '../extension/batch-model.js';
import {makeBatchBundle,encodeBase64} from '../extension/bundle.js';
import {parseInput,normalizeCapture,openVault,commit,archive} from '../core.mjs';

function fixture(cancel=false){
  let top=390;const nav={parentElement:null},host={parentElement:nav,clientHeight:300,scrollHeight:1200,isConnected:true,style:{scrollBehavior:'smooth'}};
  Object.defineProperty(host,'scrollTop',{get:()=>top,set:v=>{top=Math.max(0,Math.min(900,v))}});
  const row=(href,title,hidden=false)=>({getAttribute:k=>k==='href'?href:null,innerText:title,getClientRects:()=>[{}],closest:s=>s.startsWith('aside')?nav:hidden?{}:null,parentElement:host});
  const document={body:{},querySelectorAll:()=>[row('/g/g-p-test/project','科研'),row('/g/g-p-test/c/id'+Math.floor(top/195),'会话 '+Math.floor(top/195)),row('https://evil.invalid/c/no','外链'),row('/c/hidden','隐藏',true)]};
  const context={URL,location:{href:'https://chatgpt.com/',origin:'https://chatgpt.com'},document,getComputedStyle:e=>({overflowY:e===host?'auto':'visible',visibility:'visible'}),setTimeout:f=>{f();return 1},chrome:{runtime:{sendMessage:async m=>({ok:true,cancel:cancel&&m.steps>=2})}}};
  return {host,result:vm.runInNewContext('('+scanDirectory.toString()+')({scroll:true,id:"test"})',context)};
}
test('directory discovery accumulates virtualized entries and restores navigation scroll',async()=>{
  const {host,result}=fixture();const data=await result;assert.equal(data.discovery.reason,'scanned_bounds');assert(data.candidates.length>=5);assert(data.candidates.every(x=>x.project.id==='g-p-test'&&x.project.name==='科研'));assert.equal(data.discovery.at_bounds,1);assert.equal(host.scrollTop,390);assert.equal(host.style.scrollBehavior,'smooth');assert(!data.candidates.some(x=>x.id==='hidden'||x.id==='no'));
});
test('directory cancellation returns observed entries, never server completeness',async()=>{const {host,result}=fixture(true);const d=await result;assert.equal(d.discovery.reason,'cancelled');assert(d.candidates.length>0);assert.equal(host.scrollTop,390);assert.equal(d.discovery.scope,'visible_navigation_only')});
const project={id:'g-p-test',name:'科研'};
const raw={format:'contextbridge.capture/1',source:'chatgpt-web',conversation_id:'a',title:'测试',project,captured_at:'2026-12-30T00:00:00Z',warnings:[],scan:{status:'partial',steps:3,reached_top:true,reached_bottom:false,gaps:2,reason:'limit'},messages:[{id:'visible-1',role:'user',text:'hi',attachments:[{kind:'file',name:'lost.pdf'},{kind:'image',name:'pic',availability:'preview',mime:'image/png',data:encodeBase64(Buffer.from('preview'))}]}]};
test('integrity reports distinguish missing files, preview-only assets and unknown histories',()=>{
  const a=auditCapture(raw);assert.equal(a.missing,1);assert.equal(a.preview,1);assert.equal(a.gaps,2);assert.equal(a.unstable_ids,1);assert.equal(a.verified_server_history,false);
  const j=createJob([{id:'a',url:'https://chatgpt.com/g/g-p-test/c/a',project,title:'测试'},{id:'b',url:'https://chatgpt.com/c/b'}]);assert.deepEqual(j.tasks[0].project,project);Object.assign(j.tasks[0],{audit:a,status:'partial',messages:1});const r=integrityReport(j);assert.equal(r.audited,1);assert.equal(r.unaudited,1);assert.equal(r.counts.missing,1);assert.match(reportMarkdown(r),/lost\.pdf/);assert.match(reportMarkdown(r),/仅预览/);
});
test('project metadata and diagnostics survive batch ZIP, SQLite and CBF restore',async()=>{
  const j=createJob([{id:'a',url:'https://chatgpt.com/g/g-p-test/c/a',project}]);Object.assign(j.tasks[0],{audit:auditCapture(raw),status:'partial'});
  const bytes=Buffer.from(await(await makeBatchBundle([raw],integrityReport(j))).arrayBuffer());const parsed=parseInput(bytes,'batch.zip');assert.deepEqual(parsed.records[0].project,project);assert.equal(parsed.records[0].scan_gaps,2);assert.equal(parsed.records[0].scan_reason,'limit');assert.equal(auditCapture(parsed.records[0]).preview,1);
  const db=openVault(':memory:');commit(db,parsed,'source',[0]);const rows=db.prepare('SELECT * FROM conversations').all();assert.equal(db.prepare("SELECT count(*) n FROM conversations WHERE json_extract(data,'$.project.id')=?").get(project.id).n,1);const restored=parseInput(archive(rows,h=>db.prepare('SELECT data FROM assets WHERE sha256=?').get(h).data),'backup.cbf');assert.deepEqual(restored.records[0].project,project);db.close();
});
test('reject invalid project metadata, old captures remain importable',()=>{
  const v={...raw,messages:[{id:'u1',role:'user',text:'hi',attachments:[]}],project:{id:'bad/path',name:'name'}};assert.throws(()=>normalizeCapture(v),/项目/);delete v.project;delete v.scan.reason;assert.equal(normalizeCapture(v).source_id,'web:a');
});
test('equal-length retry cannot downgrade the better captured assets',()=>{
  const old=structuredClone(raw),next=structuredClone(raw);delete next.messages[0].attachments[1].data;assert.equal(chooseCapture(old,next),old);assert.equal(chooseCapture(next,old),old);
});
