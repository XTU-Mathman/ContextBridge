import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {once} from 'node:events';
import {parseInput} from '../core.mjs';
test('local HTTP end-to-end workflow', {timeout:15000},async(t)=>{
  const data=mkdtempSync(join(tmpdir(),'cb-test-'));
  const child=spawn(process.execPath,['server.mjs'],{env:{...process.env,CB_DATA:data,CB_PORT:'0'},stdio:['ignore','pipe','pipe']});
  try{
    const [out]=await Promise.race([once(child.stdout,'data'),once(child,'exit').then(([code])=>{throw Error('Local server exited before startup: '+code)})]);const origin=String(out).match(/http:\/\/127\.0\.0\.1:\d+/)[0];
    let page;try{page=await(await fetch(origin)).text()}catch(e){if(e.cause?.code==='EACCES'){t.skip('当前运行沙箱阻止 loopback TCP；请在正常 Windows 环境重跑');return}throw e}
    assert(page.includes('ContextBridge'));const token=page.match(/name="cb-token" content="([^"]+)"/)[1];
    const headers={'X-ContextBridge-Token':token},call=(path,options={})=>fetch(origin+path,{...options,headers:{...headers,...options.headers}});
    assert.equal((await fetch(origin+'/api/list')).status,403);
    assert.equal((await call('/api/list',{headers:{Origin:'https://example.invalid'}})).status,403);
    const raw=[{id:'test',title:'测试 GPT',current_node:'m',mapping:{m:{parent:null,message:{author:{role:'user'},content:{parts:['测试迁移']},metadata:{attachments:[{name:'missing.txt'}]}}}}}];
    const stage=await(await call('/api/inspect?name=conversations.json',{method:'POST',body:JSON.stringify(raw)})).json();
    assert.equal(stage.items.length,1);
    const result=await(await call('/api/commit',{method:'POST',body:JSON.stringify({id:stage.id,account:'测试账号',indices:[0]})})).json();
    assert.equal(result.added,1);
    const list=await(await call('/api/list?q='+encodeURIComponent('迁移'))).json();assert.equal(list.count,1);
    const id=list.items[0].id;
    const c=await(await call('/api/conversation?id='+id)).json();assert.equal(c.active_leaf,'m');
    const h=await(await call('/api/handoff',{method:'POST',body:JSON.stringify({id,leaf:'m',goal:'继续',budget:1000})})).json();assert(h.text.includes('测试迁移'));
    assert.equal((await fetch(origin+'/api/assets')).status,403);
    const assets=await(await call('/api/assets')).json();assert.equal(assets.count,1);
    const item=assets.items[0],ref={conversation_id:item.conversation_id,message_id:item.message_id,block_index:item.block_index};
    const verified=await(await call('/api/assets/verify',{method:'POST',body:JSON.stringify({refs:[ref]})})).json();assert.equal(verified[0].state,'missing');
    const repair=await(await call('/api/assets/repair?'+new URLSearchParams({...ref,filename:'missing.txt',mime:'text/plain'}),{method:'POST',body:'fixture'})).json();assert(repair.id);
    const updated=await(await call('/api/assets')).json();assert.equal(updated.items[0].state,'manual');
    const newRef={...ref,conversation_id:repair.id};const plan=await(await call('/api/assets/plan',{method:'POST',body:JSON.stringify({refs:[newRef]})})).json();assert.equal(plan.files,1);
    assert.equal((await call('/api/assets/export',{method:'POST',body:JSON.stringify({refs:[newRef]})})).status,200);
    const b=Buffer.from(await(await call('/api/archive',{method:'POST',body:'{}'})).arrayBuffer());assert.equal(parseInput(b,'archive.cbf').records.length,2);
  }finally{if(child.exitCode===null&&child.signalCode===null){const exited=once(child,'exit');child.kill();await exited}rmSync(data,{recursive:true,force:true})}
});
