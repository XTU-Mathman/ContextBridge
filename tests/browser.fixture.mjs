import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,existsSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {captureVisibleConversation} from '../extension/capture.js';
import {normalizeCapture} from '../core.mjs';
test('Chromium DOM fixture: visible roles, markdown, attachments, hidden nodes', {timeout:30000},t=>{
  const chrome=process.env.CB_CHROME||['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe','C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'].find(existsSync);
  if(!chrome){t.skip('未找到 Chromium 浏览器');return}
  const dir=mkdtempSync(join(tmpdir(),'cb-browser-'));
  try{
    const file=join(dir,'fixture.html');
    const html='<!doctype html><meta charset="utf-8"><title>Fixture - ChatGPT</title><main><article><div data-message-author-role="user" data-message-id="u1"><p>求解 <strong>方程</strong> <span class="katex"><math><semantics><annotation encoding="application/x-tex">x^2=1</annotation></semantics></math></span></p><div hidden>SECRET_HIDDEN</div><button>复制</button></div></article><article><div data-message-author-role="assistant" data-message-id="a1"><pre><code class="language-js">const n = 1;</code></pre><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>2</td></tr></table><img alt="图片附件"><a href="https://example.invalid/token?secret=123">文档链接</a><button data-testid="file-card">example.pdf</button></div></article><div data-message-author-role="assistant" hidden>HIDDEN_TURN</div></main><script>const locationForFixture={href:"https://chatgpt.com/c/test-conversation"};try{const result=(function(location){return ('+captureVisibleConversation.toString()+')()})(locationForFixture);document.body.innerHTML="<pre id=result></pre>";document.querySelector("#result").textContent=btoa(unescape(encodeURIComponent(JSON.stringify(result))));}catch(e){document.body.textContent="FIXTURE_ERROR:"+e.message}</script>';
    writeFileSync(file,html);
    const run=spawnSync(chrome,['--headless=new','--disable-gpu','--disable-extensions','--disable-background-networking','--no-first-run','--no-default-browser-check','--user-data-dir='+join(dir,'profile'),'--dump-dom',pathToFileURL(file).href],{encoding:'utf8',timeout:18000,windowsHide:true});
    if(run.error?.code==='EACCES'||run.error?.code==='EPERM'||run.error?.code==='ETIMEDOUT'||run.status!==0&&!run.stdout){t.skip('当前环境无法执行无界面 Chromium；请在用户机器运行 npm run test:browser');return}
    const m=run.stdout.match(/<pre id="result">([A-Za-z0-9+/=]+)<\/pre>/);assert(m,run.stdout.slice(-500));
    const data=JSON.parse(Buffer.from(m[1],'base64').toString('utf8'));assert.equal(data.messages.length,2);assert(data.messages[0].text.includes('**方程**'));assert(data.messages[0].text.includes('$x^2=1$'));assert(!data.messages[0].text.includes('SECRET_HIDDEN'));assert(!data.messages[0].text.includes('复制'));assert(data.messages[1].text.includes('const n = 1;'));assert(data.messages[1].text.includes('| A | B |'));assert(!data.messages[1].text.includes('secret=123'));assert.equal(normalizeCapture(data).missing,2);
  }finally{try{rmSync(dir,{recursive:true,force:true})}catch{}}
});
