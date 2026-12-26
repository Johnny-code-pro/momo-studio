export type ProviderType = 'openai-compatible' | 'ollama' | 'anthropic'
export type ThemeMode = 'light' | 'dark' | 'system'
export type FontScale = 'standard' | 'comfortable' | 'large'

/** Agent 安全权限模式：审核模式 / 自动模式 / 全自动模式 */
export type PermissionMode = 'review' | 'auto' | 'full-auto'

export interface Provider {
  id: string
  name: string
  type: ProviderType
  baseURL: string
  apiKey: string
  models: string[]
}

export interface EmbeddingConfig {
  providerId: string
  model: string
}

export interface WebDavConfig {
  url: string
  username: string
  password: string
  remotePath: string
}

export interface DesktopBehaviorConfig {
  minimizeToTray: boolean
  globalShortcut: string
}

export interface SystemPaths {
  desktop: string
  documents: string
  home: string
  userData: string
  /** 默认隔离的助手工作区目录（Documents/MoMo-Workspace） */
  defaultWorkspace: string
  /** 当前运行态是否实际启用了 OS 安全加密（Windows DPAPI） */
  dpapiEncrypted: boolean
}

export type McpTransportType = 'stdio' | 'sse' | 'streamable-http'

export interface McpToolSummary {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

export interface McpServerConfig {
  id: string
  name: string
  enabled: boolean
  transport: McpTransportType
  /** STDIO 模式命令，如 npx / node / python */
  command?: string
  /** STDIO 模式参数列表 */
  args?: string[]
  /** STDIO 模式环境变量（仅保存在主进程 electron-store） */
  env?: Record<string, string>
  /** SSE / Streamable HTTP 模式的远程服务 URL */
  url?: string
  /** HTTP 自定义请求头（仅保存在主进程 electron-store） */
  headers?: Record<string, string>
  /** 最近一次发现的工具缓存 */
  cachedTools?: McpToolSummary[]
  /** 最近一次连通性探测状态 */
  lastStatus?: 'ok' | 'empty' | 'error' | 'untested'
  /** 最近一次连接失败原因 */
  lastError?: string
}

export interface McpTestResult {
  ok: boolean
  tools: McpToolSummary[]
  message: string
  rawError?: string
}

export interface Skill {
  id: string
  name: string
  description: string
  content: string
  keywords?: string[]
  sourcePath?: string
  builtin?: boolean
  createdAt: number
  updatedAt: number
}

export interface UpdateConfig {
  feedUrl: string
  autoCheck: boolean
}

export interface UpdateStatusEvent {
  state: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  version?: string
  releaseNotes?: string
  percent?: number
  message?: string
}

export interface Assistant {
  id: string
  name: string
  avatar: string
  systemPrompt: string
  providerId: string
  modelId: string
  temperature: number
  topP: number
  contextCount: number
  /** 本地工作区工具调用 */
  toolsEnabled?: boolean
  /** 首个工作目录绝对路径（兼容保留） */
  workspacePath?: string
  /** 支持绑定多个授权工作区目录 */
  workspacePaths?: string[]
  /** 是否允许执行终端命令 run_command */
  allowShell?: boolean
  /** 是否默认开启联网搜索 */
  webSearchEnabled?: boolean
  /** 本地知识库 RAG 检索 */
  kbEnabled?: boolean
  kbIds?: string[]
  kbTopK?: number
  /** 绑定的 MCP 服务 ID 列表 */
  mcpServerIds?: string[]
  /** 挂载的 Skill ID 列表 */
  skillIds?: string[]
}

export interface Topic {
  id: string
  assistantId: string
  title: string
  pinned?: boolean
  createdAt: number
  updatedAt: number
}

export type MessageRole = 'user' | 'assistant' | 'system'
export type MessageStatus = 'streaming' | 'done' | 'error' | 'stopped'

export interface ToolCallRecord {
  id: string
  name: string
  arguments: string
  status: 'running' | 'done' | 'error'
  result?: string
}

export interface RagSource {
  chunkId: string
  kbId: string
  sourceFile: string
  chunkIndex: number
  score: number
  mode: 'vector' | 'bm25'
  excerpt: string
}

export interface WebSearchSource {
  title: string
  url: string
  snippet: string
}

export interface ChatAttachment {
  id: string
  name: string
  kind: 'image' | 'document'
  mimeType: string
  size: number
  /** 图片 base64 dataURL */
  dataUrl?: string
  /** 文档解析出的纯文本摘要 */
  textContent?: string
  filePath?: string
}

export interface MessageVersion {
  content: string
  reasoning?: string
  modelId: string
  status: MessageStatus
  errorText?: string
  toolEvents?: ToolCallRecord[]
  ragSources?: RagSource[]
  webSources?: WebSearchSource[]
  createdAt: number
}

export interface Message {
  id: string
  topicId: string
  role: MessageRole
  content: string
  modelId: string
  status: MessageStatus
  errorText?: string
  /** 上下文分隔线标记（清除上下文，不删除历史显示） */
  isDivider?: boolean
  /** 多模态图片与文档附件 */
  attachments?: ChatAttachment[]
  /** 本条助手回复期间触发的工具调用记录 */
  toolEvents?: ToolCallRecord[]
  /** 本条助手回复引用的知识库检索来源 */
  ragSources?: RagSource[]
  /** 本条助手回复引用的联网搜索来源 */
  webSources?: WebSearchSource[]
  /** 推理模型的深度思考过程 */
  reasoning?: string
  /** 重新生成时保留的历史版本列表（支持左右切换） */
  versions?: MessageVersion[]
  /** 当前展示的版本索引 */
  activeVersionIndex?: number
  createdAt: number
}

export interface TranslateHistoryItem {
  id: string
  sourceLang: string
  targetLang: string
  sourceText: string
  translatedText: string
  modelId: string
  createdAt: number
}

export interface GeneratedImageRecord {
  id: string
  prompt: string
  model: string
  size: string
  filePath: string
  dataUrl: string
  createdAt: number
}

export interface ImageGenerateInput {
  providerId: string
  model: string
  prompt: string
  size?: string
}

export interface ImageGenerateResult {
  ok: boolean
  record?: GeneratedImageRecord
  error?: string
}

export interface LocalFileEntry {
  name: string
  path: string
  size: number
  modifiedAt: number
  ext: string
  source: 'desktop' | 'workspace' | 'generated'
}

export interface KnowledgeBase {
  id: string
  name: string
  description?: string
  createdAt: number
  updatedAt: number
}

export type KnowledgeFileStatus = 'parsing' | 'ready' | 'keyword-only' | 'error'

export interface KnowledgeFile {
  id: string
  kbId: string
  fileName: string
  filePath: string
  chunkCount: number
  status: KnowledgeFileStatus
  errorText?: string
  embeddingModel?: string
  createdAt: number
}

/** 严格按 Phase 3 约束的 chunks 表结构：{ id, kbId, sourceFile, chunkIndex, text, vector? } */
export interface KnowledgeChunk {
  id: string
  kbId: string
  sourceFile: string
  chunkIndex: number
  text: string
  vector?: number[]
}

export interface ParseAndEmbedResult {
  ok: boolean
  fileName: string
  chunks: Array<{
    chunkIndex: number
    text: string
    vector?: number[]
  }>
  mode: 'vector' | 'keyword-only'
  embeddingModel?: string
  warning?: string
  error?: string
}

export interface RagRetrieveInput {
  query: string
  chunks: KnowledgeChunk[]
  topK: number
  maxContextChars?: number
}

export interface RagRetrieveResult {
  mode: 'vector' | 'bm25'
  sources: RagSource[]
  contextBlock: string
  warning?: string
}

export interface ChatMessageInput {
  role: 'system' | 'user' | 'assistant'
  content: string
  /** 可选多模态图片 dataURL 数组 */
  images?: string[]
}

export type ToolApprovalDecision = 'allow-once' | 'allow-session' | 'deny'
export type ToolApprovalKind = 'high-risk' | 'outside-workspace' | 'destructive'

export interface ToolApprovalRequest {
  approvalId: string
  reqId: string
  approvalKind: ToolApprovalKind
  toolCall: ToolCallRecord
  workspacePath: string
  outsideTargetPath?: string
  reason?: string
}

export interface ChatStreamParams {
  providerId: string
  modelId: string
  assistantId?: string
  topicId?: string
  messages: ChatMessageInput[]
  temperature: number
  topP: number
  toolsEnabled?: boolean
  workspacePath?: string
  workspacePaths?: string[]
  allowShell?: boolean
  webSearchEnabled?: boolean
  latestUserQuery?: string
  mcpServerIds?: string[]
}

export type ChatChunkEvent =
  | { type: 'delta'; content: string }
  | { type: 'reasoning'; content: string }
  | { type: 'web-sources'; sources: WebSearchSource[] }
  | { type: 'tool-approval-request'; request: ToolApprovalRequest }
  | { type: 'tool-call'; toolCall: ToolCallRecord }
  | { type: 'tool-result'; id: string; name: string; status: 'done' | 'error'; result: string }
  | { type: 'done' }
  | { type: 'stopped' }
  | { type: 'error'; error: string }

export interface ProviderEndpointInput {
  baseURL: string
  apiKey: string
  type: ProviderType
}

export interface FetchModelsResult {
  ok: boolean
  status?: number
  models: string[]
  message: string
  rawError?: string
}

export interface ProviderTestResult {
  ok: boolean
  status?: number
  latencyMs: number
  modelCount?: number
  message: string
  rawError?: string
}

export interface ImportedSkillPayload {
  name: string
  description: string
  content: string
  keywords?: string[]
  sourcePath: string
}

export interface WebDavActionResult {
  ok: boolean
  message: string
  data?: string
}

export interface ElectronAPI {
  getAppVersion: () => Promise<string>
  getSystemPaths: () => Promise<SystemPaths>
  getPermissionMode: () => Promise<PermissionMode>
  setPermissionMode: (mode: PermissionMode) => Promise<PermissionMode>
  onPermissionModeChanged: (callback: (mode: PermissionMode) => void) => () => void
  getPathForFile: (file: File) => string
  setTitleBarTheme: (isDark: boolean) => Promise<void>
  openExternalUrl: (url: string) => Promise<boolean>
  openLocalPath: (filePath: string) => Promise<{ ok: boolean; error?: string }>
  showItemInFolder: (filePath: string) => Promise<boolean>
  selectChatAttachments: () => Promise<ChatAttachment[]>
  parseChatAttachmentPaths: (filePaths: string[]) => Promise<ChatAttachment[]>
  getDesktopBehaviorConfig: () => Promise<DesktopBehaviorConfig>
  saveDesktopBehaviorConfig: (
    config: DesktopBehaviorConfig
  ) => Promise<{ config: DesktopBehaviorConfig; shortcutOk: boolean; shortcutError?: string }>
  listRecentFiles: (workspacePaths: string[]) => Promise<LocalFileEntry[]>
  generateImage: (input: ImageGenerateInput) => Promise<ImageGenerateResult>
  listGeneratedImages: () => Promise<GeneratedImageRecord[]>
  deleteGeneratedImage: (id: string) => Promise<boolean>
  listProviders: () => Promise<Provider[]>
  saveProvider: (provider: Provider) => Promise<Provider[]>
  deleteProvider: (id: string) => Promise<Provider[]>
  fetchModels: (input: ProviderEndpointInput) => Promise<FetchModelsResult>
  testConnection: (input: ProviderEndpointInput) => Promise<ProviderTestResult>
  selectDirectory: () => Promise<string | null>
  selectKnowledgeFiles: () => Promise<string[]>
  getEmbeddingConfig: () => Promise<EmbeddingConfig>
  saveEmbeddingConfig: (config: EmbeddingConfig) => Promise<EmbeddingConfig>
  parseAndEmbedFile: (filePath: string) => Promise<ParseAndEmbedResult>
  retrieveRag: (input: RagRetrieveInput) => Promise<RagRetrieveResult>
  listMcpServers: () => Promise<McpServerConfig[]>
  saveMcpServer: (server: McpServerConfig) => Promise<McpServerConfig[]>
  deleteMcpServer: (id: string) => Promise<McpServerConfig[]>
  testMcpServer: (server: McpServerConfig) => Promise<McpTestResult>
  importSkillFiles: () => Promise<ImportedSkillPayload[]>
  scanSkillDirectory: (dirPath?: string) => Promise<ImportedSkillPayload[]>
  exportMarkdownFile: (defaultFileName: string, content: string) => Promise<string | null>
  exportJsonBackup: (jsonContent: string) => Promise<string | null>
  importJsonBackup: () => Promise<string | null>
  getWebDavConfig: () => Promise<WebDavConfig>
  saveWebDavConfig: (config: WebDavConfig) => Promise<WebDavConfig>
  testWebDav: (config: WebDavConfig) => Promise<WebDavActionResult>
  pushWebDavBackup: (config: WebDavConfig, jsonContent: string) => Promise<WebDavActionResult>
  pullWebDavBackup: (config: WebDavConfig) => Promise<WebDavActionResult>
  getUpdateConfig: () => Promise<UpdateConfig>
  saveUpdateConfig: (config: UpdateConfig) => Promise<UpdateConfig>
  checkForUpdates: () => Promise<UpdateStatusEvent>
  downloadUpdate: () => Promise<void>
  installUpdateNow: () => Promise<void>
  onUpdateStatus: (callback: (event: UpdateStatusEvent) => void) => () => void
  chatStream: (reqId: string, params: ChatStreamParams) => Promise<void>
  chatAbort: (reqId: string) => Promise<boolean>
  respondToolApproval: (approvalId: string, decision: ToolApprovalDecision) => Promise<boolean>
  onChatChunk: (reqId: string, callback: (event: ChatChunkEvent) => void) => () => void
}

declare global {
  interface Window {
    api: ElectronAPI
  }
}
