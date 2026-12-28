# MoMo Studio 项目宪法（所有任务必须遵守）

## 项目目标
做一个本地优先（Local-first）的桌面 AI 助手客户端（MoMo Studio，类 CherryStudio），支持多模型服务商、多助手（独立 System Prompt）、多话题会话、流式输出、本地工具调用、轻量本地知识库 RAG、MCP 与 Skills。

## 当前开发进度
- ✅ **Phase 1**：最小可用对话闭环（Electron + electron-vite + React 18 + TS strict + Tailwind + Zustand + Dexie + electron-store + 官方 openai SDK；流式输出、停止中止、重生成、Markdown 代码高亮复制、持久化）
- ✅ **Phase 2**：本地工作区工具调用（主进程安全工具集、高风险操作弹窗确认、路径/符号链接防越界、Windows 子进程树强杀）
- ✅ **Phase 3**：轻量本地知识库 RAG（`.txt/.md/.pdf` 切片、`{baseURL}/embeddings` 余弦检索 + 纯本地 BM25 自动降级、Dexie v3 无损迁移、来源折叠卡片）
- ✅ **Phase 4**：生态与商业化基础设施（17 家主流服务商预设、Anthropic 原生协议、DeepSeek 深度思考折叠块、标准 MCP 客户端、Skills 技能系统 + Dexie v4、`electron-updater` 自动更新与分发手册、亮暗双主题）
- ✅ **Agent 执行力增强（最新）**：
  - 主进程启动异步探测并缓存 `python/py`、`node`、`git`；对话动态注入 OS/Shell、多工作区路径与前 2 层目录树（≤100 条）
  - 支持助手绑定多工作区文件夹（Dexie v5 无损迁移，默认 `contextCount=40` 上限 100，`MAX_TOOL_ROUNDS=25`）
  - 只读工具（`list_dir`/`read_file`/`search_files`/`read_document`/`update_memory`）工作区内免弹窗；越界路径默认拒绝并支持单次显式弹窗放行
  - 补齐 `search_files`、`read_document`（纯 JS `pdf-parse` + `mammoth` + `xlsx`，≤8000 字）与增强 `run_command`（`cwd`/60s 超时/stdout&stderr 各 8000 字/非 0 退出码回传自纠）
  - 跨会话长期记忆：每助手独立 `MEMORY.md`（≤3000 字自动注入）+ 免确认 `update_memory` 全文覆写
  - 多轮工具调用透传 DeepSeek `reasoning_content`

- ✅ **v0.3.0（CherryStudio 复刻 + UI 视觉重塑 + 权限等级 + PPT/Excel 原生执行力）**：
  - **三档权限等级系统**：主进程权威控制 `审核模式 (review)` / `自动模式 (auto)` / `全自动模式 (full-auto)`，顶部标题栏与设置页随时一键切换；无论何种模式均保留灾难级系统破坏指令拦截与系统核心目录保护
  - **原生办公产出工具**：新增零依赖纯 JS `create_ppt`（`pptxgenjs`，5 套配色主题 + 7 种 16:9 版式，支持 `desktop/` 友好路径直存桌面）、`create_excel`、`web_search` 与 `fetch_url`；对话内自动渲染「打开文件 / 所在位置」产出卡片
  - **Cherry Studio 核心功能矩阵**：自定义无边框高颜值标题栏、全局命令面板（`Ctrl+K`）、助手市场（12+ 专家模板一键添加）、AI 实时翻译工作台（Dexie v6 无损新增 `translateHistory`）、AI 绘画工作室、文件与产出物中心、双模型同屏对比、多模态图片/文档附件上传、实时联网搜索开关、清除上下文分隔线、消息编辑重发、话题置顶、KaTeX 数学公式、Mermaid 图表与 HTML/SVG 实时预览、本地 JSON 与 WebDAV 备份同步
  - **UI 全面升级**：CherryStudio × Linear 玻璃拟态视觉系统、`lucide-react` 统一图标体系、可折叠双页签侧栏与悬浮多工具输入栏

- ✅ **v0.4.0（商业化上线加固、全链路性能优化与 18 项全面自检修复）**：
  - **上线安全与稳定性加固**：`requestSingleInstanceLock` 单实例锁、OS 原生 DPAPI `safeStorage` 加密落盘 API Key/WebDAV/MCP 凭证、严格 CSP、高危可执行后缀打开拦截、Markdown 外链拦截与 `will-navigate` 防护、`dynamicFetch` 独立无痕隔离分区、React `<ErrorBoundary>`、主进程 `render-process-gone`/`child-process-gone` 崩溃恢复与日志 `%APPDATA%\MoMo Studio\logs\main.log`、多服务商参数自适应重试与中文友好错误映射
  - **全链路性能优化**：首屏同步 JS 压降至 ~714–745 KB；8 个次级页面、`ModelCompareModal`、`MarkdownRenderer` 与 `KaTeX` 全部按需懒加载；`lowlight` 剔除 155 种冷门代码高亮语法；主进程重型办公库动态按需导入；`ChatView` 拆离 `ChatMessageFeed` + `ChatComposer`、流式 65ms 节流与 O(1) Markdown 块级记忆化渲染、Mermaid 450ms 防抖与 `bootstrap()` 全并行启动

- ✅ **v0.5.0（Apple Liquid Glass 极简苹果毛玻璃设计 + 苹果字体排版）**：
  - **简约苹果毛玻璃设计 & 苹果字体排版**：集成定制生成的浅色/深色极简苹果流动光晕壁纸（41 KB / 55 KB 静态轻资产）与 macOS Squircle 液态玻璃图标（`resources/icon.ico` / `icon.png` / `app-icon.png`）；全站统一 SF Pro Display / SF Pro Text / PingFang SC / SF Mono 苹果字体与光学字距，结构层采用 GPU 友好的 `.apple-glass-*` 半透明毛玻璃材质（`backdrop-filter` 严禁用于流式消息气泡，保障 60fps 吐字性能），配色统一为克制苹果系统蓝（`#007AFF` / `#0A84FF`），支持 15/16/17px 全局字号切换与 780px 居中阅读流

- ✅ **v0.6.0（应用内代理 + 原生 Gemini + RAG v2 Rerank/网页入库 + 全局划词助手 + Token 费用看板 & 代码 Diff 预览）**：
  - **零新增重型依赖纯 Node 网络代理 & Google Gemini 原生协议**：主进程实现 HTTP/HTTPS CONNECT 与 RFC 1928 SOCKS5 代理隧道（`src/main/proxy.ts`），同步 Electron 会话，自动跳过 `localhost/127.0.0.1`；原生支持 Google Gemini `/v1beta` 流式对话、多模态、`part.thought` 深度思考、Function Calling 与真实 `usageMetadata`（`src/main/geminiClient.ts`）
  - **知识库 RAG v2**：文件导入扩展至 `.pdf / .docx / .xlsx / .xls / .csv / .md / .txt`；新增「粘贴网页 URL 一键抓取切片入库」；新增 `{baseURL}/rerank` 重排精排模型配置（3 倍粗排召回 + 失败自动无缝降级）
  - **系统级全局划词助手（默认 `Alt+Q`）**：任意软件选中文字按下快捷键即呼出置顶 Apple Liquid Glass 悬浮窗，支持一键翻译中/英、精准解释、总结要点、润色改写与「发送到主对话」
  - **Token 用量费用看板 & 代码修改 Diff 预览卡片**：全协议采集真实 usage（缺省透明估算）并落盘展示，设置页提供今日 / 近 7 天 / 累计及分模型费用报表；`edit_file` / `write_file` 在执行前弹窗与执行后记录中均展示红绿行级代码 Diff 预览
  - **官方自动更新默认内置与一键发布脚本**：默认预置 `https://studio.momostation.asia/releases/` 更新源，新增 `scripts/release-publish.ps1` 一键编译、测试、打包并同步官网与更新源

- ✅ **v0.7.0（端口检测引擎 + Codex 级原子编码工具 + 思考强度/显卡算力中心 + 极简单色视觉重构与全链路安全加固）**：
  - **全链路本机端口检测与体检（`src/main/portTools.ts`）**：支持 IPv4/IPv6 双栈占用检测、真实 `bind()` 识别 Windows Hyper-V 保留端口 (`EACCES`)、占用进程 PID/名称反查、空闲端口分配、本机 HTTP 健康探测；已接入代理连接前检测、本地 MCP 端口预检与设置页一键端口扫描面板
  - **Codex / WorkBuddy 级编码执行增强**：新增原子批量修改 `multi_edit_file`（带红绿行级 Diff 预览）、修改前自动快照与 `revert_last_edit` 一键回滚、只读 `git_inspect`、免弹窗端口工具（`check_port` / `find_free_port` / `list_listening_ports`），并在动态环境中自动感知工作区 `AGENTS.md` / `CLAUDE.md` / `.cursorrules`
  - **可视化思考强度与本机显卡算力中心**：四档思考强度（关/低/中/高）全协议映射与生效回执；本机 GPU/显存实测（`src/main/hardware.ts`）、Ollama `num_gpu=99`、云端故障本地显卡兜底；左侧栏升级为两层父子时间分组结构
  - **极简单色视觉与全链路安全加固**：桌面端与官网全面采用 Inter + Noto Sans SC 极简单色排版与苹果弹簧微动效；全链路 SSRF 防护（`src/main/urlSafety.ts`）、更新源强制 HTTPS、HTML/SVG 离线 CSP、划词窗导航白名单与 Nginx 全响应头加固

- ✅ **v0.8.0（模型智力最大化引擎 + 任务规划板 + 后台进程管理 + 内置可控浏览器视觉验收 + 定时自动化与微信远程派活，当前版本）**：
  - **Agent 智力最大化 Harness（`src/main/agentHarness.ts`）**：工具参数 JSON 自动容错修复（救活中转站与轻量模型）、死循环检测与战术纠偏守卫、OpenAI/Anthropic/Gemini 三协议长链路历史工具输出智能折叠（保留最近轮次与产出线索）、只读工具批量并行提速、严格模型温度自动钳制与执行铁律提示词
  - **实时任务规划板 & 后台常驻进程管理（`src/main/processManager.ts`）**：新增 `update_plan` 实时进度清单卡片；新增 `start_process` / `read_process_output` / `stop_process` / `list_processes` 托管长驻开发服务并自动嗅探监听端口，退出软件自动清理子进程树
  - **零重型依赖内置可控浏览器（`src/main/agentBrowser.ts`）**：复用 Electron 原生 Chromium 沙箱，支持 `browser_open` / `browser_snapshot`（`[1][2]` 元素编号）/ `browser_click` / `browser_type` / `browser_scroll` / `browser_screenshot`（视觉模型截图自检闭环 + 一键弹出窗口手动登录/围观），允许本机预览并严防内网与 `file://` 越界
  - **本地定时自动化 + 微信直推 + 微信专属远程派活（`src/main/automation.ts` / `notifications.ts` / `agentRunner.ts`）**：纯 Node Cron 调度器（每天/间隔/5 段 Cron）、Server酱 / PushPlus / 企微 / 飞书 / 钉钉推送（DPAPI 加密）、以及零封号风险的微信内专属远程派活控制台（出站加密 HTTPS SSE 中继 `studio.momostation.asia/remote/`）

## 技术栈（未经用户同意不得更换或新增重型依赖）
- Electron + electron-vite + React 18 + TypeScript（strict 模式）
- 状态管理：Zustand（UI/运行时状态，严禁把 API Key 存进前端 persist）
- 本地数据：IndexedDB（Dexie v6）存助手/话题/消息/知识库与切片/技能/翻译历史；electron-store（结合 Windows DPAPI `safeStorage` 加密）存 API Key、WebDAV、MCP 与更新配置；userData/memories 存每助手 `MEMORY.md`
- UI：Tailwind CSS + 轻量组件，Markdown 用 react-markdown + remark-gfm + rehype-highlight
- 模型请求：主进程统一用官方 openai SDK（含 Anthropic 原生协议支持）
- 文档解析：主进程使用纯 JS `pdf-parse` + `mammoth` + `xlsx`（零 Python 依赖、零重型向量数据库）

## 架构硬约束
1. 进程边界：所有模型 API 请求（对话与 Embeddings）必须在【主进程】发起，严禁在渲染进程直接 fetch。
2. 流式通信：渲染进程调用 preload 暴露的 `window.api.chatStream(reqId, params)`，主进程通过 `webContents.send(\`chat-chunk:${reqId}\`, chunk)` 推送增量，结束时发 `done` / `error` / `stopped` 事件。必须支持 `AbortController` 中止生成与子进程树强杀。
3. IPC 安全：`contextIsolation: true`，`nodeIntegration: false`，`sandbox: true`，只通过 `contextBridge` 暴露白名单 API。
4. 上下文拼接：发给模型的 `messages = [当前助手 system prompt (+ 技能/RAG/记忆/动态环境)] + [该话题最近 contextCount 条非空消息]`（默认 40 条，上限 100）。
5. 数据模型字段向后兼容，升级 Dexie 版本绝不清空旧数据。
