# ContextBridge 语桥 · V0.2.0 Preview

当前版本仅支持 **ChatGPT → ChatGPT**。无需第三方 SDK、API Key、登录或联网。

## 新增：无需官方导出的一键采集

### 安装浏览器扩展（Edge 或 Chrome）

1. 解压完整 ZIP，找到其中的 extension 目录（必须是包含 manifest.json 的目录）。
2. Edge 地址栏输入 edge://extensions/；Chrome 输入 chrome://extensions/。
3. 开启「开发人员模式」，点击「加载解压缩的扩展程序」，选择 extension 目录。
4. 在扩展工具栏中固定「ContextBridge 语桥」。登录原 GPT 账号并打开想迁移的会话。
5. 点击语桥图标 →「读取当前会话」。先滚动会话以加载需要的历史，核对采集预览、消息数量和缺失提醒。
6. 「下载迁移 JSON」后，在语桥中选择「导入历史」；或者「复制迁移 JSON」，在导入窗口展开「从扩展粘贴 JSON」并解析。
7. 选择原账号别名、确认导入，再生成 GPT 交接 Markdown，手动上传到目标 GPT 会话。

扩展为未上架的开发者预览版本，需要浏览器允许加载解压缩扩展。企业策略可能禁止该操作。扩展只在用户点击后使用 activeTab / scripting 权限，不索取密码、Cookie、令牌，不读取后台标签页，不调用 GPT 私有接口，不自动点击任何会话或上传消息。下载与复制仍需用户确认。仅识别 ChatGPT 已保存的 /c/ 会话；未保存的对话、不可访问账号及未加载内容不能恢复。

网页采集会维护一条可见顺序的分支，原始消息时间、完整树和未加载内容未知。代码、表格、KaTeX/MathML 中存在 TeX 注释的公式尽可能转为 Markdown 文本，链接仅保留显示文字，文件及图片只保存占位。导入时采用 web: 来源 ID，与官方导出版本分开保存；相同内容重复采集可去重，内容变化保存新版本。收集时间存在下载 JSON 中，但不计入记录哈希；本地档案记录导入时间。每个账号务必使用独立别名。

## Windows 启动

1. 解压整个压缩包，保留目录结构。
2. 安装 Node.js 24 或更新版本（已经安装则不需要重复安装）。
3. 双击 `start.cmd`，浏览器会打开本地界面。请保持命令窗口运行，关闭窗口即可停止。
4. 在 ChatGPT 设置的数据控制页面申请导出数据；下载 ZIP 后，在语桥中选择文件并预览。
5. 选择待迁移的会话和账号别名，确认导入。不同源账号务必使用不同别名。
6. 搜索并选择会话及分支，进入迁移中心，输入目标与字符预算，生成预览，复制或下载 Markdown，手动发送到新的 GPT 会话。

官方说明：https://help.openai.com/en/articles/9106926-transfer-exported-conversations-between-chatgpt-accounts

## 当前实现

- 本地 SQLite 持久化，默认目录 `%LOCALAPPDATA%\ContextBridge\vault.sqlite`；环境变量 CB_DATA 可更改目录。
- 扩展生成的 contextbridge.capture/1 JSON、ChatGPT conversations.json、ZIP 多文件（conversations-数字.json / conversations_数字.json）、本版本 CBF。
- 消息树、分支、账号别名、同源内容哈希去重、保留修订版本、中文和英文子串搜索。
- 仅保存可见用户/GPT 文本；缺失的非文本内容、附件有占位，其他角色内容不提取。
- 安全 ZIP 解析、路径验证、大小限制、CRC 校验；事务导入、批次记录与诊断。
- CBF 预览子集备份（保留全部版本与账号别名），校验后可重新导入。完整备份不等于原始 GPT 账号数据导出。
- 交接使用最近完整消息的确定性截取，不调用 AI、不自动上传。字符预算不是 token，超过预算的旧消息会省略并标注。
- 本机 127.0.0.1 随机端口、请求 token、Host/Origin 校验、禁止远程资源、文本安全渲染。

## 与原方案的差异 / 未完成

本版因现有环境缺少 Rust/Tauri 工具链，采用 Node.js 24 自带 SQLite 和本地浏览器界面，不是原生安装包。尚未验证真实授权导出样本，仅合成样本；大文件暂设 128 MB 上传与解压总量、64 MB 单文件、5000 条目限制。解析为内存批处理，尚无流式大档案及性能验证。搜索目前使用子串扫描（FTS5 表存索引文本），尚非优化后的全文检索。仅中文主题，应用中的消息正文仍以安全纯文本显示；扩展可提取部分 Markdown 表格、代码和 TeX，但不在阅读器渲染。CBF 是预览配置，非完整通用 CBF 规范；不包含实际附件、原始 ZIP、账号元数据、批次日志、项目/记忆或其他 Agent。无数据库加密、逐字段脱敏或删除 UI，请保护本机档案。未提供原生 GPT 历史还原、第三方 Agent、自动发送、智能总结与 MCP。

## 开发测试

`npm test` / `node --test tests/*.test.mjs`。测试只使用合成数据。

当前交付环境：13 项测试通过（合成 DOM 提取、格式、去重、备份恢复等），HTTP 端到端测试因沙箱阻止 loopback TCP 跳过，无界面 Chromium 真实 DOM fixture 因环境限制跳过。可在用户机器执行 npm test 与 npm run test:browser。未安装扩展验证真实 GPT 网页，也未进行浏览器实机 UI 验收。