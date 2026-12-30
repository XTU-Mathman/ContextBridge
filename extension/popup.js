import {captureVisibleConversation} from './capture.js';
import {makeBundle,encodeBase64} from './bundle.js';
import {createJob} from './batch-model.js';
import {scanDirectory} from './directory.js';
import {saveJob} from './batch-store.js';
const $=id=>document.getElementById(id);
let result=null,activeScan=null,activeDirectory=null;
function busy(b){for(const id of ['capture','scan','batch','directory'])$(id).disabled=b}
function status(s,error=false){$('status').textContent=s;$('status').className=error?'error':''}
chrome.runtime.onMessage.addListener((message,sender,sendResponse)=>{
  if(message?.type==='contextbridge-directory-progress'&&activeDirectory&&message.id===activeDirectory.id&&sender.tab?.id===activeDirectory.tabId){$('progressText').textContent='已发现 '+message.count+' 个会话 · '+message.steps+' 步';sendResponse({ok:true,cancel:activeDirectory.cancel});return}
  if(message?.type!=='contextbridge-scan-progress'||!activeScan||message.id!==activeScan.id||sender.tab?.id!==activeScan.tabId)return;
  $('progress').value=message.percent;$('progressText').textContent='已读取 '+message.messages+' 条 · 第 '+message.steps+' 次采集 · 滚动位置 '+message.percent+'%';
  sendResponse({ok:true,cancel:activeScan.cancel});
});
async function collect(scan=false){
  busy(true);$('preview').hidden=true;result=null;status(scan?'正在定位会话顶部，请保持此弹窗打开…':'正在读取当前页面…');
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
    const u=new URL(tab?.url||'about:blank');
    if(u.protocol!=='https:'||!['chatgpt.com','chat.openai.com'].includes(u.hostname))throw Error('请先打开 ChatGPT 历史会话。');
    activeScan=scan?{id:crypto.randomUUID(),tabId:tab.id,cancel:false}:null;
    $('scanProgress').hidden=!scan;$('progress').value=0;$('progressText').textContent='正在准备扫描…';$('cancelScan').disabled=false;
    const [injection]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:captureVisibleConversation,args:[{scan,id:activeScan?.id||'',assets:$('captureImages').checked,links:$('captureLinks').checked,downloads:$('captureFiles').checked}]});
    const data=injection?.result;
    if(data?.error)throw Error(data.error);
    if(!data||!Array.isArray(data.messages)||!data.messages.length)throw Error('没有获取到有效会话。请刷新页面后重试。');
    if(new Blob([JSON.stringify(data)]).size>32*1024*1024)throw Error('当前可见会话超过 32 MB，暂不支持导出。');
    result=data;$('title').textContent=data.title;$('messages').textContent=data.messages.length;renderAssets();
    $('warnings').textContent=data.warnings.join('\n');$('excerpt').textContent=data.messages.slice(-3).map(m=>(m.role==='user'?'你':'GPT')+'：'+m.text.slice(0,400)).join('\n\n');$('preview').hidden=false;
    status(scan?(data.scan?.status==='reached_end'?'已扫描至首尾，请核对数量后保存。':'已取得部分扫描结果，请检查缺失提示后保存。'):'读取成功。长会话建议使用自动扫描。');
  }catch(e){status(e.message||'读取失败。',true)}finally{busy(false);$('scanProgress').hidden=true;activeScan=null}
}
$('capture').onclick=()=>collect(false);
$('scan').onclick=()=>collect(true);
async function discover(scroll){
  busy(true);
  try{
    const [tab]=await chrome.tabs.query({active:true,currentWindow:true});let job=null;
    if(tab?.url&&/^https:\/\/(chatgpt\.com|chat\.openai\.com)\//.test(tab.url)){
      activeDirectory={id:crypto.randomUUID(),tabId:tab.id,cancel:false};
      $('scanProgress').hidden=!scroll;$('progress').value=0;$('progressText').textContent='正在检查侧栏…';$('cancelScan').disabled=false;
      status(scroll?'正在扫描侧栏，请保持弹窗打开。':'正在读取已加载目录。');
      const [injection]=await chrome.scripting.executeScript({target:{tabId:tab.id},func:scanDirectory,args:[{scroll,id:scroll?activeDirectory.id:''}]});
      const data=injection?.result;if(!data||data.discovery?.reason==='navigated')throw Error('目录采集未完成或页面已切换');
      job=createJob(data.candidates||[]);job.discovery=data.discovery;await saveJob(job);
    }
    await chrome.tabs.create({url:chrome.runtime.getURL('batch.html')+(job?'?job='+encodeURIComponent(job.id):'')});
  }catch(e){status(e.message,true)}finally{activeDirectory=null;$('scanProgress').hidden=true;busy(false)}
}
$('batch').onclick=()=>discover(false);
$('directory').onclick=()=>discover(true);
$('cancelScan').onclick=()=>{if(activeDirectory){activeDirectory.cancel=true;$('cancelScan').disabled=true;return}if(activeScan){activeScan.cancel=true;$('cancelScan').disabled=true;status('正在停止扫描并恢复原滚动位置…')}};
function renderAssets(){
  const all=result.messages.flatMap((m,mi)=>m.attachments.map((a,ai)=>({a,mi,ai})));
  const stored=all.filter(x=>x.a.data).length;$('attachments').textContent=stored+'/'+all.length;
  $('assetList').replaceChildren();$('assetTarget').replaceChildren(new Option('选择要补充的附件',''));
  for(const {a,mi,ai} of all){
    const line=document.createElement('div');line.className='asset-row';line.textContent='消息 '+(mi+1)+' · '+a.name+' · '+(a.data?(a.availability==='preview'?'图片预览':'已收录文件'):'缺失');$('assetList').append(line);
    $('assetTarget').append(new Option('消息 '+(mi+1)+'：'+a.name,mi+':'+ai));
  }
  for(let mi=0;mi<result.messages.length;mi++)$('assetTarget').append(new Option('追加文件 / 网页快照到消息 '+(mi+1),mi+':-1'));
  $('assetList').hidden=!all.length;$('assetTarget').disabled=!result.messages.length;$('addAsset').disabled=!result.messages.length;
  $('linkCount').textContent='网页链接 '+result.messages.reduce((n,m)=>n+(m.links?.length||0),0)+' 条';
}
$('addAsset').onclick=()=>{if(result&&$('assetTarget').value)$('assetFile').click();else status('请先选中需要补充的附件。',true)};
$('assetFile').onchange=async()=>{
  try{
    const f=$('assetFile').files[0];if(!f||!result)return;
    const [mi,ai]=$('assetTarget').value.split(':').map(Number),m=result.messages[mi],a=ai===-1?{kind:'file',name:f.name.slice(0,250)}:m?.attachments[ai];
    if(!m||!a)throw Error('请选择附件或消息');
    if(!f.size||f.size>16*1024*1024)throw Error('单个补充文件需在 16 MB 以内');
    const existing=result.messages.flatMap(m=>m.attachments).reduce((n,b)=>n+(b!==a&&b.data?b.data.length*3/4:0),0);
    if(existing+f.size>48*1024*1024)throw Error('附件总量超过 48 MB');
    a.data=encodeBase64(new Uint8Array(await f.arrayBuffer()));a.mime=/^[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,90}\/[a-zA-Z0-9][a-zA-Z0-9!#$&^_.+-]{0,90}$/.test(f.type)?f.type:'application/octet-stream';a.availability='manual';a.name=f.name.slice(0,250);if(ai===-1)m.attachments.push(a);renderAssets();status('已关联你选择的本地文件。');
  }catch(e){status(e.message,true)}finally{$('assetFile').value=''}
};
$('save').onclick=async()=>{
  if(!result)return;
  $('save').disabled=true;try{const blob=await makeBundle(result);
    const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='ContextBridge-GPT-'+result.conversation_id+'.zip';a.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);status('已请求下载完整迁移 ZIP。请检查浏览器下载记录，然后导入语桥。');
  }catch(e){status(e.message,true)}finally{$('save').disabled=false}
};
$('copy').onclick=async()=>{if(!result)return;try{const copy=structuredClone(result);for(const m of copy.messages)for(const a of m.attachments){delete a.data;delete a.mime;delete a.availability}await navigator.clipboard.writeText(JSON.stringify(copy,null,2));status('已复制仅文字及资产索引 JSON；实际文件需通过 ZIP 保存。')}catch{status('浏览器未允许剪贴板，请使用下载方式。',true)}};
