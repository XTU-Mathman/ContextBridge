import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBundle,encodeBase64} from '../extension/bundle.js';
import {parseInput,openVault,commit,archive,unzip,zip,sha,handoff} from '../core.mjs';
const bytes=Buffer.from('fake fixture file content');
const raw={format:'contextbridge.capture/1',source:'chatgpt-web',conversation_id:'assets-demo',title:'附件迁移',captured_at:'2026-12-29T00:00:00Z',warnings:[],messages:[
  {id:'u1',role:'user',text:'请查看附件',attachments:[{kind:'file',name:'材料.pdf',mime:'application/pdf',availability:'manual',data:encodeBase64(bytes)},{kind:'image',name:'无权限图片'}],links:[{label:'学校网站',url:'https://example.org/program'}]},
  {id:'a1',role:'assistant',text:'文件参考',attachments:[{kind:'file',name:'另一个文件.pdf',mime:'application/pdf',availability:'original',data:encodeBase64(bytes)}]}
]};
async function bundle(c=raw){return Buffer.from(await(await makeBundle(c)).arrayBuffer())}
test('asset migration package contains checksummed files, records and readable markdown',async()=>{
  const blob=await bundle(),files=unzip(blob),hash=sha(bytes);
  assert.deepEqual([...files.keys()].sort(),['assets/'+hash,'conversation.json','conversation.md','manifest.json'].sort());
  assert.deepEqual(files.get('assets/'+hash),bytes);
  const parsed=parseInput(blob,'capture.zip'),c=parsed.records[0];assert.equal(c.missing,1);
  assert.equal(c.messages[0].blocks.find(b=>b.type==='asset').availability,'manual');
  assert.equal(c.messages[0].blocks.find(b=>b.type==='link').url,'https://example.org/program');
  assert.equal(parsed.blobs.size,1);assert(handoff(c,'a1','继续',5000).includes('需从迁移包单独提供文件'));
});
test('asset bytes deduplicate across messages, account revisions and backup restore',async()=>{
  const parsed=parseInput(await bundle(),'capture.zip'),db=openVault(':memory:');
  assert.equal(commit(db,parsed,'A',[0]).added,1);assert.equal(commit(db,parsed,'A',[0]).duplicates,1);assert.equal(commit(db,parsed,'B',[0]).added,1);
  assert.equal(db.prepare('SELECT count(*) n FROM assets').get().n,1);
  const backup=archive(db.prepare('SELECT * FROM conversations ORDER BY rowid').all(),hash=>db.prepare('SELECT data FROM assets WHERE sha256=?').get(hash)?.data);
  const restore=parseInput(backup,'backup.cbf'),newDb=openVault(':memory:');assert.equal(commit(newDb,restore,'restore',[0,1]).added,2);
  assert.equal(newDb.prepare('SELECT count(*) n FROM assets').get().n,1);assert.deepEqual(Buffer.from(newDb.prepare('SELECT data FROM assets').get().data),bytes);
  db.close();newDb.close();
});
test('reject altered asset contents and dangling references',async()=>{
  const files=unzip(await bundle()),hash=sha(bytes);files.set('assets/'+hash,Buffer.from('altered'));
  assert.throws(()=>parseInput(zip(Object.fromEntries(files)),'tampered.zip'),/校验/);
  const original=unzip(await bundle()),capture=JSON.parse(original.get('conversation.json'));capture.messages[0].attachments[0].sha256='0'.repeat(64);
  assert.throws(()=>parseInput(Buffer.from(JSON.stringify(capture)),'capture.json'),/资产/);
});
test('reject unsafe link values from an imported package',async()=>{
  const c=structuredClone(raw);c.messages[0].links=[{label:'unsafe',url:'https://example.org/?token=secret'}];
  assert.throws(()=>parseInput(Buffer.from(JSON.stringify(c)),'capture.json'),/链接/);
});
