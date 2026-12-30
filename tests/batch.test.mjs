import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationURL,createJob,discoverConversations,classify,chooseCapture,resetInterrupted,batchCandidates} from '../extension/batch-model.js';
import {makeBatchBundle,encodeBase64} from '../extension/bundle.js';
import {parseInput,commit,openVault,sha,unzip,zip} from '../core.mjs';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const ok={status:'reached_end',steps:5,reached_top:true,reached_bottom:true,gaps:0};
const partial={status:'partial',steps:5,reached_top:true,reached_bottom:false,gaps:1};
const raw=(id,scan=ok,asset=true)=>({format:'contextbridge.capture/1',source:'chatgpt-web',conversation_id:id,title:'对话 '+id,captured_at:'2026-12-29T00:00:00Z',warnings:[],scan,messages:[{id:'msg1',role:'user',text:'历史 '+id,attachments:asset?[{kind:'file',name:'fixture.txt',mime:'text/plain',availability:'manual',data:encodeBase64(Buffer.from('shared bytes'))}]:[]}]});
test('batch manifest requests only optional GPT host access',()=>{const m=JSON.parse(readFileSync(new URL('../extension/manifest.json',import.meta.url)));assert.deepEqual(m.permissions,['activeTab','scripting']);assert.deepEqual(m.optional_host_permissions,['https://chatgpt.com/*','https://chat.openai.com/*']);assert(!m.host_permissions)});
test('strict URL scope and deduplicated user-selected task discovery',()=>{assert.equal(conversationURL('/g/g-p-123-project/c/id1').id,'id1');for(const x of ['https://evil.invalid/c/id','https://chatgpt.com.evil.invalid/c/id','https://token@chatgpt.com/c/id','http://chatgpt.com/c/id','https://chatgpt.com/share/id','https://chatgpt.com/c/id/extra'])assert.equal(conversationURL(x),null);const j=createJob([{id:'id1',url:'https://chatgpt.com/c/id1?secret=123',title:'one'},{id:'id1',url:'https://chatgpt.com/g/project/c/id1',title:'duplicate'},{id:'wrong',url:'https://chatgpt.com/c/id2'}]);assert.equal(j.tasks.length,1);assert.equal(j.tasks[0].selected,false);assert.equal(j.tasks[0].url,'https://chatgpt.com/c/id1')});
test('sidebar discovery ignores hidden, external, and duplicate entries',()=>{
  const a=(href,title,hidden=false)=>({getAttribute:k=>k==='href'?href:null,innerText:title,closest:()=>hidden?{}:null,getClientRects:()=>[{}]});
  const rows=[a('/c/a','A'),a('/g/g-p-project/c/a','duplicate'),a('/g/g-p-project/c/b','B'),a('https://evil.invalid/c/c','C'),a('/c/d','D',true)];
  const data=vm.runInNewContext('('+discoverConversations.toString()+')()',{URL,location:{origin:'https://chatgpt.com',href:'https://chatgpt.com/c/a'},document:{querySelectorAll:()=>rows}});
  assert.deepEqual(Array.from(data,x=>x.id),['a','b']);
});
test('retry classification preserves previously completed capture and interrupted tasks',()=>{
  const best=raw('a'),worse=raw('a',partial);assert.equal(classify(best),'complete');assert.equal(classify(worse),'partial');assert.equal(classify({error:'failed'}),'failed');assert.equal(chooseCapture(best,worse),best);assert.equal(chooseCapture(worse,best),best);
  const job=createJob(['a','b','c'].map(id=>({id,url:'https://chatgpt.com/c/'+id})));job.tasks.forEach(t=>t.selected=true);job.tasks[0].status='running';job.tasks[1].status='complete';job.tasks[2].status='failed';resetInterrupted(job);assert.equal(job.tasks[0].status,'interrupted');assert.deepEqual(batchCandidates(job).map(t=>t.id),['a','c']);
});
test('batch ZIP imports multiple conversations and deduplicates cross-conversation assets',async()=>{
  const report=[{id:'a',title:'A',status:'complete'},{id:'b',title:'B',status:'partial',diagnostic:'gap'},{id:'c',title:'C',status:'failed',diagnostic:'not loaded'}];
  const blob=Buffer.from(await(await makeBatchBundle([raw('a'),raw('b',partial)],report)).arrayBuffer());const p=parseInput(blob,'batch.zip');
  assert.equal(p.records.length,2);assert.equal(p.blobs.size,1);assert.equal(p.skipped,1);assert(p.warnings.some(w=>w.includes('gap')));
  const db=openVault(':memory:');assert.equal(commit(db,p,'account',[0,1]).added,2);assert.equal(db.prepare('SELECT count(*) n FROM assets').get().n,1);assert.equal(commit(db,p,'account',[0,1]).duplicates,2);db.close();
  const files=unzip(blob);files.set('assets/'+sha('shared bytes'),Buffer.from('corrupt'));assert.throws(()=>parseInput(zip(Object.fromEntries(files)),'tampered.zip'),/校验/);
});
