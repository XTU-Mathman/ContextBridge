import {captureVisibleConversation} from './capture.js';
const $=id=>document.getElementById(id);
let result=null,activeScan=null;
function status(s,error=false){$('status').textContent=s;$('status').className=error?'error':''}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type!=='contextbridge-scan-progress'||!activeScan||message.id!==activeScan.id||sender.tab?.id!==activeScan.tabId)return;
  $('progress').value=message.percent;$('progressText').textContent='已读取 '+message.messages+' 条 · 第 '+message.steps+' 次采集 · 滚动位置 '+message.percent+'%';
  sendResponse({ok:true,cancel:activeScan.cancel});
});
async function collect(scan=false){
  $('capture').disabled=$('scan').disabled=true;$('preview').hidden=true;result=null;status(scan?'正在定位会话顶部，请保持此弹窗打开…':'正在读取当前页面…');
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const u=new URL(tab?.url||'about:blank');
    if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname))throw Error('请先打开 ChatGPT 历史会话。');
    activeScan=scan?{id:crypto.randomUUID(),tabId:tab.id,cancel:false}:null;
    $('scanProgress').hidden=!scan;$('progress').value=0;$('progressText').textContent='正在准备扫描…';$('cancelScan').disabled=false;
    const [injection]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:captureVisibleConversation,args:[{scan,id:activeScan?.id||''}]});
    const data=injection?.result;
    if(data?.error)throw Error(data.error);
    if(!data||!Array.isArray(data.messages)||!data.messages.length)throw Error('没有获取到有效会话。请刷新页面后重试。');
    if(new Blob([JSON.stringify(data)]).size>32*1024*1024)throw Error('当前可见会话超过 32 MB，暂不支持导出。');
    result=data;$('title').textContent=data.title;$('messages').textContent=data.messages.length;$('attachments').textContent=data.messages.reduce((a,m)=>a+m.attachments.length,0);
    $('warnings').textContent=data.warnings.join('\n');$('excerpt').textContent=data.messages.slice(-3).map(m=>(m.role==='user'?'你':'GPT')+'：'+m.text.slice(0,400)).join('\n\n');$('preview').hidden=false;
    status(scan?(data.scan?.status==='reached_end'?'已扫描至首尾，请核对数量后保存。':'已取得部分扫描结果，请检查缺失提示后保存。'):'读取成功。长会话建议使用自动扫描。');
  }catch(e){status(e.message||'读取失败。',true)}finally{$('capture').disabled=$('scan').disabled=false;$('scanProgress').hidden=true;activeScan=null}
}
$('capture').onclick=()=>collect(false);
$('scan').onclick=()=>collect(true);
$('cancelScan').onclick=()=>{if(activeScan){activeScan.cancel=true;$('cancelScan').disabled=true;status('正在停止扫描并恢复原滚动位置…')}};
$('save').onclick=()=>{
  if(!result)return;
  const blob=new Blob([JSON.stringify(result,null,2)],{type:'application/json;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ContextBridge-GPT-'+result.conversation_id+'.json';a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);status('已请求下载。请检查浏览器下载记录，然后导入语桥。');
};
$('copy').onclick=async()=>{if(!result)return;try{await navigator.clipboard.writeText(JSON.stringify(result,null,2));status('已复制迁移 JSON。')}catch{status('浏览器未允许剪贴板，请使用下载方式。',true)}};
