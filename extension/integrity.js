// Evidence counts only; never estimate server-side coverage from observed messages.
export function auditCapture(c){
  const result={messages:0,user:0,assistant:0,unstable_ids:0,duplicate_ids:0,empty_messages:0,attachments:0,original:0,manual:0,preview:0,missing:0,links:0,gaps:0,scan_status:'unknown',reason:'unknown',verified_server_history:false,missing_items:[]};
  if(!c||!Array.isArray(c.messages))return result;
  result.scan_status=c.scan?.status||c.scan_status||'unknown';result.reason=c.scan?.reason||c.scan_reason||'unknown';result.gaps_known=Number.isInteger(c.scan?.gaps)||Number.isInteger(c.scan_gaps);result.gaps=c.scan?.gaps??c.scan_gaps??0;
  const ids=new Set();
  for(const m of c.messages){
    const blocks=m.blocks;
    if(blocks&&!blocks.length)continue;
    result.messages++;if(m.role==='user'||m.role==='assistant')result[m.role]++;
    if(String(m.id).startsWith('visible-'))result.unstable_ids++;
    if(ids.has(m.id))result.duplicate_ids++;ids.add(m.id);
    const attachments=blocks?blocks.filter(b=>b.type==='asset'||b.type==='unavailable'):(m.attachments||[]);
    result.links+=blocks?blocks.filter(b=>b.type==='link').length:(m.links||[]).length;
    if(!blocks&&!String(m.text||'').trim()&&!attachments.length&&!(m.links||[]).length)result.empty_messages++;
    for(const a of attachments){
      result.attachments++;
      const available=(a.sha256||a.data)&&['original','preview','manual'].includes(a.availability);
      if(available)result[a.availability]++;
      else result.missing++;
      if((!available||a.availability==='preview')&&result.missing_items.length<500)result.missing_items.push({message_id:m.id,name:String(a.name||a.kind||'未知附件').slice(0,250),state:available?'preview_only':'missing'});
    }
  }
  result.missing_items_truncated=result.missing+result.preview>result.missing_items.length;
  return result;
}
export function integrityReport(job,tasks=job.tasks){
  const state={pending:0,running:0,complete:0,partial:0,failed:0,interrupted:0},counts={messages:0,attachments:0,original:0,manual:0,preview:0,missing:0,links:0,unstable_ids:0,gaps:0};
  let audited=0,unknownGaps=0;
  for(const t of tasks){if(Object.hasOwn(state,t.status))state[t.status]++;if(t.audit){audited++;if(!t.audit.gaps_known)unknownGaps++;for(const k of Object.keys(counts))counts[k]+=Number(t.audit[k])||0}}
  return {format:'contextbridge.integrity/1',created_at:new Date().toISOString(),scope:'仅已发现目录及实际采集记录，服务器历史总量未知',discovery:job.discovery||null,discovered:job.tasks.length,reported:tasks.length,audited,unaudited:tasks.length-audited,unknown_gap_records:unknownGaps,state,counts,verified_server_history:false,tasks:tasks.map(t=>({id:t.id,title:t.title,project:t.project||null,selected:!!t.selected,status:t.status,messages:t.messages||0,attempts:t.attempts||0,diagnostic:t.diagnostic||'',audit:t.audit||null}))};
}
export function reportMarkdown(r){
  const safe=s=>String(s??'').replace(/[\r\n]+/g,' ').replace(/\|/g,'\\|');
  return ['# 语桥迁移完整性报告','',r.scope,'',`已发现 ${r.discovered}；本报告 ${r.reported} 条；已审计 ${r.audited} 条；未审计 ${r.unaudited} 条。`,'',`到达扫描首尾 ${r.state.complete}；部分 ${r.state.partial}；失败 ${r.state.failed}；待扫描 ${r.state.pending}；中断 ${r.state.interrupted}。`,'',`可见消息 ${r.counts.messages}；附件 ${r.counts.attachments}；原文件 ${r.counts.original}；手动文件 ${r.counts.manual}；仅预览 ${r.counts.preview}；缺失 ${r.counts.missing}；已检测断层 ${r.counts.gaps}；断层统计未知 ${r.unknown_gap_records} 条。`,'','以上不是服务端完整性百分比。未展开项目、未加载分支、不可访问记录及未识别资产可能不在统计中。','', '| 会话 | 项目 | 状态 | 消息 | 缺失 | 仅预览 | 诊断 |','|---|---|---|---:|---:|---:|---|',...r.tasks.map(t=>`| ${safe(t.title)} | ${safe(t.project?.name||t.project?.id||'未识别项目')} | ${safe(t.status)} | ${t.messages} | ${t.audit?.missing??'未知'} | ${t.audit?.preview??'未知'} | ${safe(t.diagnostic)} |`),'','## 待补充资产','',...r.tasks.flatMap(t=>(t.audit?.missing_items||[]).map(a=>`- ${safe(t.title)} / ${safe(a.message_id)} / ${safe(a.name)}：${a.state==='preview_only'?'仅预览，需原件':'缺失'}`))].join('\n');
}
