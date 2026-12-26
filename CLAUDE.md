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

- ✅ **v0.4.0 商业化上线加固与全链路性能优化（当前版本）**：
  - **商业化克制 UI & 清晰字号**：去除渐变/发光/装饰性标签等 AI 模板感，采用纯白亮色 + 中性石墨暗色双主题、16px 默认舒适字号（支持 15/16/17px 切换）与 780px 居中阅读流
  - **上线安全与稳定性加固**：`requestSingleInstanceLock` 单实例锁、OS 原生 DPAPI `safeStorage` 加密落盘 API Key/WebDAV 密码、严格 CSP、高危可执行后缀打开拦截、`dynamicFetch` 独立无痕隔离分区、React `<ErrorBoundary>`、首次启动引导弹窗、主进程崩溃日志 `%APPDATA%\MoMo Studio\logs\main.log`、多服务商参数自适应重试（Temperature/top_p/tools）与 Electron `globalThis.fetch` 流式连接修复
  - **全链路性能优化**：
    - 首屏同步 JS 体积从 **2,112.9 KB** 降至 **713.8 KB**（**-66.2%**），入口 chunk 从 2,112.9 KB 降至 256.1 KB（-87.9%）；8 个次级页面、`ModelCompareModal`、`MarkdownRenderer` 与 `KaTeX` 全部按需懒加载；`lowlight` 剔除 155 种冷门代码高亮语法；渲染层图标 PNG 从 331.7 KB 压至 42.2 KB
    - 主进程重型库（`pptxgenjs`/`docx`/`xlsx`/`mammoth`）按需动态导入，窗口创建后再异步执行环境探测、托盘与自动更新初始化；`getProviders()` 增加内存缓存避免重复 DPAPI 解密；工作区目录树增加 15s TTL 缓存并并行 `readdir`；对话发送前 MCP/联网/记忆 `Promise.all` 并行解析；联网单引擎超时由 9s 降至 5s
    - 渲染层消除全站 Zustand 裸订阅重绘风暴；`ChatView` 彻底拆离 `ChatMessageFeed` 与 `ChatComposer`；流式吐字与双模型对比/翻译统一 65ms 节流（~15fps）与 1.5s IndexedDB 批刷；Markdown 引入 **O(1) 块级记忆化渲染**（已生成段落与代码块 100% 跳过重解析和高亮）；Mermaid 450ms 防抖；已完成消息启用 `content-visibility: auto` 与非劫持智能滚动；启动 `bootstrap()` 全并行加载与发消息 0ms 乐观上屏

## 技术栈（未经用户同意不得更换或新增重型依赖）
- Electron + electron-vite + React 18 + TypeScript（strict 模式）
- 状态管理：Zustand（UI/运行时状态，严禁把 API Key 存进前端 persist）
- 本地数据：IndexedDB（Dexie v5）存助手/话题/消息/知识库与切片/技能；electron-store 存 API Key、MCP 与更新配置；userData/memories 存每助手 `MEMORY.md`
- UI：Tailwind CSS + 轻量组件，Markdown 用 react-markdown + remark-gfm + rehype-highlight
- 模型请求：主进程统一用官方 openai SDK（含 Anthropic 原生协议支持）
- 文档解析：主进程使用纯 JS `pdf-parse` + `mammoth` + `xlsx`（零 Python 依赖、零重型向量数据库）

## 架构硬约束
1. 进程边界：所有模型 API 请求（对话与 Embeddings）必须在【主进程】发起，严禁在渲染进程直接 fetch。
2. 流式通信：渲染进程调用 preload 暴露的 `window.api.chatStream(reqId, params)`，主进程通过 `webContents.send(\`chat-chunk:${reqId}\`, chunk)` 推送增量，结束时发 `done` / `error` / `stopped` 事件。必须支持 `AbortController` 中止生成与子进程树强杀。
3. IPC 安全：`contextIsolation: true`，`nodeIntegration: false`，`sandbox: true`，只通过 `contextBridge` 暴露白名单 API。
4. 上下文拼接：发给模型的 `messages = [当前助手 system prompt (+ 技能/RAG/记忆/动态环境)] + [该话题最近 contextCount 条非空消息]`（默认 40 条，上限 100）。
5. 数据模型字段向后兼容，升级 Dexie 版本绝不清空旧数据。
