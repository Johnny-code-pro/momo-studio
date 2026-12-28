# MoMo Studio

本地优先（Local-first）的 Windows 桌面 AI Agent 工作站。  
接上你自己的云端模型接口或本机 Ollama，在受控的本地工作区内读资料、改代码、跑命令、操作浏览器并直接产出文件，数据与密钥全部留在本机。

- **官网与下载**：https://studio.momostation.asia/
- **当前版本**：`v0.8.0`（Windows 10 / 11 x64）

---

## 核心特性

### 1. 多模型协议与本机显卡算力
- **原生多协议**：OpenAI 兼容接口（含中转站）、Anthropic Claude（`/v1/messages`）、Google Gemini（`/v1beta`）、本地 Ollama。
- **四档思考强度**：关闭 / 低 / 中 / 高可视化切换，主进程按协议映射并在回复旁标明实际生效方式。
- **本机 GPU 探测与离线兜底**：实测独立显卡与显存，支持 Ollama 全层 GPU 卸载（`num_gpu=99`）及云端接口故障时自动切换本地模型兜底。
- **内置网络代理**：零重型依赖纯 Node HTTP / HTTPS / SOCKS5 代理隧道，本机 Ollama 自动直连。

### 2. 工作区 Agent 与智力引擎
- **工具循环增强（Agent Harness）**：工具参数 JSON 自动容错修复、连续失败死循环纠偏、OpenAI/Anthropic/Gemini 三协议长链路历史输出智能折叠、安全只读工具并行执行、严格模型温度自动钳制。
- **文件与代码编辑**：`list_dir` / `read_file` / `search_files` / `read_document`（PDF / DOCX / XLSX）、`write_file` / `edit_file` / 原子批量编辑 `multi_edit_file`（行级 Diff 预览）与一键回滚 `revert_last_edit`、只读 `git_inspect`。
- **原生办公文档生成**：纯 JS 零 Python 依赖生成 `.pptx` / `.docx` / `.xlsx`。
- **任务规划板与后台进程**：`update_plan` 实时进度清单；`start_process` / `read_process_output` / `stop_process` 托管后台开发服务，联动 `check_port` / `find_free_port` 规避端口冲突（含 Windows Hyper-V 保留端口 `EACCES` 检测），退出应用自动清理子进程树。
- **跨会话记忆与项目规范**：每助手独立 `MEMORY.md` 长期记忆，并自动读取工作区 `AGENTS.md` / `CLAUDE.md` / `.cursorrules`。

### 3. 内置可控浏览器与视觉验收
- 复用 Electron 原生 Chromium 沙箱（零额外浏览器体积），提供 `browser_open` / `browser_snapshot`（提取 `[1][2]` 可交互元素编号）/ `browser_click` / `browser_type` / `browser_scroll` / `browser_screenshot`。
- 支持一键弹出实时浏览器窗口供手动登录或围观；截图直接展示在对话卡片中，并自动回传给视觉模型做页面自检。

### 4. 本地知识库（RAG v2）、MCP 与 Skills
- 支持导入 `.pdf` / `.docx` / `.xlsx` / `.csv` / `.md` / `.txt` 与网页 URL，支持 `{baseURL}/embeddings` + `{baseURL}/rerank` 精排；未配置向量接口时自动降级为纯本地 BM25 检索。
- 原生支持标准 MCP（STDIO / SSE / Streamable HTTP）与 `SKILL.md` 技能导入及 `/` 快捷触发。

### 5. 定时自动化与微信远程派活
- **本地 Cron 调度**：支持每天固定时间、固定分钟间隔与标准 5 段 Cron 表达式，托盘常驻后台准时执行。
- **微信结果推送**：支持 Server酱、PushPlus（直推个人微信服务号）、企业微信、飞书、钉钉与通用 Webhook。
- **微信内专属远程派活**：桌面端主动出站加密连至中继服务（无需公网 IP），在微信内打开专属链接即可向电脑下达任务并实时查看进度。

---

## 安全设计

| 层级 | 实现机制 |
| :--- | :--- |
| 进程隔离 | `contextIsolation: true`、`nodeIntegration: false`、`sandbox: true`，所有模型与工具调用均在主进程完成 |
| 凭据加密 | API Key、WebDAV 密码、MCP 敏感头、推送密钥与远程配对 Token 经 Windows DPAPI (`safeStorage`) 加密存储 |
| 权限边界 | 审核 / 自动 / 全自动三档主进程权威控制；工作区路径与符号链接防越界、系统关键目录与灾难指令强制拦截 |
| 网络防护 | 网页抓取、联网搜索、浏览器与 Webhook 均接入 SSRF 校验（拦截 `file://`、云元数据与内网段） |

---

## 技术栈

- **框架**：Electron 33 + `electron-vite` + React 18 + TypeScript (`strict`)
- **状态与存储**：Zustand + Dexie v6 (IndexedDB) + `electron-store` (DPAPI)
- **界面**：Tailwind CSS + `lucide-react` + `react-markdown` / `katex` / `mermaid` / `highlight.js`
- **模型与文档**：官方 `openai` SDK + 原生 Anthropic/Gemini 流式客户端 + `pdf-parse` / `mammoth` / `xlsx` / `pptxgenjs` / `docx` + `@modelcontextprotocol/sdk`

---

## 目录结构

```text
src/
├── main/
│   ├── index.ts            # Electron 主进程入口、窗口管理与生命周期
│   ├── store.ts            # DPAPI 加密配置持久化
│   ├── openaiClient.ts     # OpenAI / Ollama 兼容与参数自适应重试
│   ├── anthropicClient.ts  # Anthropic 原生协议流式客户端
│   ├── geminiClient.ts     # Google Gemini 原生协议流式客户端
│   ├── agentHarness.ts     # JSON 自修复、死循环守卫、长链路折叠与规划板
│   ├── tools.ts            # 工作区安全工具集与路径沙箱
│   ├── processManager.ts   # 托管后台进程与端口嗅探
│   ├── portTools.ts        # 双栈端口检测、EACCES 识别与 PID 反查
│   ├── agentBrowser.ts     # Electron 内置可控浏览器与视觉截图
│   ├── automation.ts       # 本地 Cron 调度与微信远程中继客户端
│   ├── notifications.ts    # Server酱 / PushPlus / 企微 / 飞书 / 钉钉推送
│   ├── rag.ts              # 文档切片、向量检索、Rerank 与 BM25 降级
│   └── ipc/                # 83 条白名单 IPC 处理器
├── preload/index.ts        # contextBridge 严格白名单桥接
├── renderer/src/           # React 界面与懒加载页面模块
├── store/useAppStore.ts    # Zustand 状态管理与流式调度
└── types/index.ts          # 共享 TypeScript 契约
tests/                      # 10 套核心、安全、IPC 对齐与执行力自动化测试
scripts/release-publish.ps1 # 一键编译、测试、打包与上线脚本
```

---

## 本地开发与构建

要求：Node.js 20+、Windows 10 / 11。

```bash
# 安装依赖
npm install

# 启动开发模式
npm run dev

# 类型检查与生产构建
npx tsc --noEmit
npm run build

# 打包 Windows NSIS 安装包（输出至 dist/）
npm run dist:win
```

### 运行自动化测试

```bash
npx tsx tests/core.test.ts
npx tsx tests/rag.test.ts
npx tsx tests/audit-fixes.test.ts
npx tsx tests/security-hardening.test.ts
npx tsx tests/codex-port-tools.test.ts
npx tsx tests/v8-harness-automation.test.ts
```
