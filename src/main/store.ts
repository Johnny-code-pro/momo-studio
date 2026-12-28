import crypto from 'node:crypto'
import fs from 'node:fs'
import Store from 'electron-store'
import type {
  AutomationRunLog,
  AutomationTask,
  DesktopBehaviorConfig,
  EmbeddingConfig,
  LocalGpuConfig,
  McpServerConfig,
  NetworkProxyConfig,
  NotificationChannelConfig,
  PermissionMode,
  Provider,
  RemoteRelayConfig,
  RerankConfig,
  UpdateConfig,
  WebDavConfig
} from '../types'

interface MainStoreSchema {
  providers: Provider[]
  embeddingConfig: EmbeddingConfig
  rerankConfig: RerankConfig
  proxyConfig: NetworkProxyConfig
  mcpServers: McpServerConfig[]
  updateConfig: UpdateConfig
  permissionMode: PermissionMode
  webdavConfig: WebDavConfig
  desktopBehavior: DesktopBehaviorConfig
  localGpuConfig: LocalGpuConfig
  notificationConfig: NotificationChannelConfig
  remoteRelayConfig: RemoteRelayConfig
  automationTasks: AutomationTask[]
  automationLogs: AutomationRunLog[]
}

const ENC_PREFIX = 'enc:v1:'

function getSafeStorage(): {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
} | null {
  if (!process.versions?.electron) return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      safeStorage?: {
        isEncryptionAvailable: () => boolean
        encryptString: (plainText: string) => Buffer
        decryptString: (encrypted: Buffer) => string
      }
    }
    if (electron?.safeStorage?.isEncryptionAvailable?.()) {
      return electron.safeStorage
    }
  } catch {
    // 非 Electron 测试环境降级
  }
  return null
}

function encryptSecret(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith(ENC_PREFIX)) return trimmed
  const ss = getSafeStorage()
  if (!ss) return trimmed
  try {
    return `${ENC_PREFIX}${ss.encryptString(trimmed).toString('base64')}`
  } catch {
    return trimmed
  }
}

function decryptSecret(stored: string): string {
  if (!stored || typeof stored !== 'string') return ''
  if (!stored.startsWith(ENC_PREFIX)) return stored
  const ss = getSafeStorage()
  if (!ss) return ''
  try {
    return ss.decryptString(Buffer.from(stored.slice(ENC_PREFIX.length), 'base64'))
  } catch {
    return ''
  }
}

export function isDpapiEncryptionAvailable(): boolean {
  return getSafeStorage() !== null
}

function encryptSecretMap(map: Record<string, string> | undefined): Record<string, string> {
  if (!map || typeof map !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    out[k] = typeof v === 'string' && v.trim() ? encryptSecret(v) : ''
  }
  return out
}

function decryptSecretMap(map: Record<string, string> | undefined): Record<string, string> {
  if (!map || typeof map !== 'object') return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(map)) {
    out[k] = typeof v === 'string' ? decryptSecret(v) : ''
  }
  return out
}

const DEFAULT_PROVIDERS: Provider[] = [
  {
    id: 'provider-openai-compatible',
    name: 'OpenAI 兼容服务',
    type: 'openai-compatible',
    baseURL: 'https://api.openai.com/v1',
    apiKey: '',
    models: ['gpt-4o-mini']
  },
  {
    id: 'provider-ollama',
    name: 'Ollama 本地',
    type: 'ollama',
    baseURL: 'http://localhost:11434/v1',
    apiKey: '',
    models: []
  }
]

const DEFAULT_EMBEDDING_CONFIG: EmbeddingConfig = {
  providerId: '',
  model: 'text-embedding-3-small'
}

const DEFAULT_RERANK_CONFIG: RerankConfig = {
  enabled: false,
  providerId: '',
  model: 'BAAI/bge-reranker-v2-m3'
}

const DEFAULT_PROXY_CONFIG: NetworkProxyConfig = {
  mode: 'system',
  url: ''
}

export const OFFICIAL_UPDATE_FEED_URL = 'https://studio.momostation.asia/releases/'

const DEFAULT_UPDATE_CONFIG: UpdateConfig = {
  feedUrl: OFFICIAL_UPDATE_FEED_URL,
  autoCheck: true
}

const DEFAULT_WEBDAV_CONFIG: WebDavConfig = {
  url: '',
  username: '',
  password: '',
  remotePath: '/MoMoStudio/backup.json'
}

const DEFAULT_DESKTOP_BEHAVIOR: DesktopBehaviorConfig = {
  minimizeToTray: true,
  globalShortcut: 'Alt+Space',
  selectionEnabled: true,
  selectionShortcut: 'Alt+Q'
}

const DEFAULT_LOCAL_GPU_CONFIG: LocalGpuConfig = {
  ollamaFullGpu: true,
  injectGpuContext: true,
  fallbackEnabled: false,
  fallbackModel: ''
}

const DEFAULT_NOTIFICATION_CONFIG: NotificationChannelConfig = {
  channel: 'none',
  secretOrUrl: '',
  titlePrefix: 'MoMo Studio',
  notifyOnTaskComplete: true
}

const DEFAULT_REMOTE_RELAY_CONFIG: RemoteRelayConfig = {
  enabled: false,
  serverUrl: 'https://studio.momostation.asia',
  pairToken: '',
  providerId: '',
  modelId: '',
  workspacePaths: [],
  toolsEnabled: true,
  webSearchEnabled: true,
  browserEnabled: true,
  pushResultToWeChat: true
}

const store = new Store<MainStoreSchema>({
  name: 'ai-studio-config',
  defaults: {
    providers: DEFAULT_PROVIDERS,
    embeddingConfig: DEFAULT_EMBEDDING_CONFIG,
    rerankConfig: DEFAULT_RERANK_CONFIG,
    proxyConfig: DEFAULT_PROXY_CONFIG,
    mcpServers: [],
    updateConfig: DEFAULT_UPDATE_CONFIG,
    permissionMode: 'review',
    webdavConfig: DEFAULT_WEBDAV_CONFIG,
    desktopBehavior: DEFAULT_DESKTOP_BEHAVIOR,
    localGpuConfig: DEFAULT_LOCAL_GPU_CONFIG,
    notificationConfig: DEFAULT_NOTIFICATION_CONFIG,
    remoteRelayConfig: DEFAULT_REMOTE_RELAY_CONFIG,
    automationTasks: [],
    automationLogs: []
  }
})

export function getLocalGpuConfig(): LocalGpuConfig {
  const cfg = store.get('localGpuConfig')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_LOCAL_GPU_CONFIG
  return {
    ollamaFullGpu: cfg.ollamaFullGpu !== false,
    injectGpuContext: cfg.injectGpuContext !== false,
    fallbackEnabled: Boolean(cfg.fallbackEnabled),
    fallbackModel: typeof cfg.fallbackModel === 'string' ? cfg.fallbackModel.trim() : ''
  }
}

export function saveLocalGpuConfig(config: LocalGpuConfig): LocalGpuConfig {
  const sanitized: LocalGpuConfig = {
    ollamaFullGpu: Boolean(config.ollamaFullGpu),
    injectGpuContext: Boolean(config.injectGpuContext),
    fallbackEnabled: Boolean(config.fallbackEnabled),
    fallbackModel: (config.fallbackModel || '').trim()
  }
  store.set('localGpuConfig', sanitized)
  return sanitized
}

export function getDesktopBehaviorConfig(): DesktopBehaviorConfig {
  const cfg = store.get('desktopBehavior')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_DESKTOP_BEHAVIOR
  return {
    minimizeToTray: cfg.minimizeToTray !== false,
    globalShortcut:
      typeof cfg.globalShortcut === 'string' ? cfg.globalShortcut.trim() : 'Alt+Space',
    selectionEnabled: cfg.selectionEnabled !== false,
    selectionShortcut:
      typeof cfg.selectionShortcut === 'string' ? cfg.selectionShortcut.trim() : 'Alt+Q'
  }
}

export function saveDesktopBehaviorConfig(config: DesktopBehaviorConfig): DesktopBehaviorConfig {
  const sanitized: DesktopBehaviorConfig = {
    minimizeToTray: Boolean(config.minimizeToTray),
    globalShortcut: (config.globalShortcut || '').trim(),
    selectionEnabled: config.selectionEnabled !== false,
    selectionShortcut:
      typeof config.selectionShortcut === 'string' ? config.selectionShortcut.trim() : 'Alt+Q'
  }
  store.set('desktopBehavior', sanitized)
  return sanitized
}

export function getProxyConfig(): NetworkProxyConfig {
  const cfg = store.get('proxyConfig')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_PROXY_CONFIG
  const mode =
    cfg.mode === 'custom' || cfg.mode === 'direct' ? cfg.mode : 'system'
  const rawUrl = typeof cfg.url === 'string' ? decryptSecret(cfg.url) : ''
  return { mode, url: rawUrl.trim() }
}

export function saveProxyConfig(config: NetworkProxyConfig): NetworkProxyConfig {
  const mode =
    config.mode === 'custom' || config.mode === 'direct' ? config.mode : 'system'
  const plainUrl = (config.url || '').trim()
  store.set('proxyConfig', {
    mode,
    url: plainUrl ? encryptSecret(plainUrl) : ''
  })
  return { mode, url: plainUrl }
}

export function getRerankConfig(): RerankConfig {
  const cfg = store.get('rerankConfig')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_RERANK_CONFIG
  return {
    enabled: Boolean(cfg.enabled),
    providerId: typeof cfg.providerId === 'string' ? cfg.providerId : '',
    model:
      typeof cfg.model === 'string' && cfg.model.trim()
        ? cfg.model.trim()
        : 'BAAI/bge-reranker-v2-m3'
  }
}

export function saveRerankConfig(config: RerankConfig): RerankConfig {
  const sanitized: RerankConfig = {
    enabled: Boolean(config.enabled),
    providerId: (config.providerId || '').trim(),
    model: (config.model || '').trim() || 'BAAI/bge-reranker-v2-m3'
  }
  store.set('rerankConfig', sanitized)
  return sanitized
}

/** 单一数据源：始终直接从磁盘 JSON 读取最新 permissionMode，防止运行中内存值覆盖外部修改 */
export function getPermissionMode(): PermissionMode {
  try {
    const raw = fs.readFileSync(store.path, 'utf-8')
    const parsed = JSON.parse(raw) as { permissionMode?: unknown }
    if (
      parsed.permissionMode === 'review' ||
      parsed.permissionMode === 'auto' ||
      parsed.permissionMode === 'full-auto'
    ) {
      return parsed.permissionMode
    }
  } catch {
    // 配置文件尚未写入或读取失败时回退 electron-store 默认值
  }
  const mode = store.get('permissionMode')
  if (mode === 'review' || mode === 'auto' || mode === 'full-auto') return mode
  return 'review'
}

export function setPermissionMode(mode: PermissionMode): PermissionMode {
  const normalized: PermissionMode =
    mode === 'auto' || mode === 'full-auto' ? mode : 'review'
  store.set('permissionMode', normalized)
  return normalized
}

/** 监听磁盘配置文件外部变更，及时同步权限模式到渲染进程与托盘 */
export function watchPermissionModeFile(onChange: (mode: PermissionMode) => void): () => void {
  let lastMode = getPermissionMode()
  let timer: ReturnType<typeof setTimeout> | null = null
  let watcher: fs.FSWatcher | null = null
  try {
    watcher = fs.watch(store.path, () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => {
        const nextMode = getPermissionMode()
        if (nextMode !== lastMode) {
          lastMode = nextMode
          cachedProviders = null
          onChange(nextMode)
        }
      }, 150)
    })
  } catch {
    // 配置文件尚未创建时跳过 watch
  }
  return () => {
    if (timer) clearTimeout(timer)
    watcher?.close()
  }
}

export function getWebDavConfig(): WebDavConfig {
  const cfg = store.get('webdavConfig')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_WEBDAV_CONFIG
  return {
    url: typeof cfg.url === 'string' ? cfg.url.trim() : '',
    username: typeof cfg.username === 'string' ? cfg.username.trim() : '',
    password: typeof cfg.password === 'string' ? decryptSecret(cfg.password) : '',
    remotePath:
      typeof cfg.remotePath === 'string' && cfg.remotePath.trim()
        ? cfg.remotePath.trim()
        : '/MoMoStudio/backup.json'
  }
}

export function saveWebDavConfig(config: WebDavConfig): WebDavConfig {
  const sanitized: WebDavConfig = {
    url: (config.url || '').trim().replace(/\/+$/, ''),
    username: (config.username || '').trim(),
    password: encryptSecret(config.password || ''),
    remotePath: (config.remotePath || '/MoMoStudio/backup.json').trim()
  }
  store.set('webdavConfig', sanitized)
  return { ...sanitized, password: config.password || '' }
}

let cachedProviders: Provider[] | null = null

export function getProviders(): Provider[] {
  if (cachedProviders) {
    return cachedProviders.map((p) => ({ ...p, models: [...p.models] }))
  }
  const list = store.get('providers')
  if (!Array.isArray(list)) {
    store.set('providers', DEFAULT_PROVIDERS)
    cachedProviders = DEFAULT_PROVIDERS
    return DEFAULT_PROVIDERS.map((p) => ({ ...p, models: [...p.models] }))
  }
  cachedProviders = list.map((p) => ({
    ...p,
    apiKey: decryptSecret(p.apiKey)
  }))
  return cachedProviders.map((p) => ({ ...p, models: [...p.models] }))
}

export function getProviderById(id: string): Provider | undefined {
  return getProviders().find((p) => p.id === id)
}

export function saveProvider(provider: Provider): Provider[] {
  const storedRaw = store.get('providers')
  const list = Array.isArray(storedRaw) ? [...storedRaw] : [...DEFAULT_PROVIDERS]
  const idx = list.findIndex((p) => p.id === provider.id)
  const sanitizedType: Provider['type'] =
    provider.type === 'ollama'
      ? 'ollama'
      : provider.type === 'anthropic'
        ? 'anthropic'
        : provider.type === 'gemini'
          ? 'gemini'
          : 'openai-compatible'

  const sanitizedForDisk: Provider = {
    id: provider.id,
    name: provider.name.trim() || '未命名服务商',
    type: sanitizedType,
    baseURL: provider.baseURL.trim(),
    apiKey: encryptSecret(provider.apiKey),
    models: Array.from(
      new Set(
        (provider.models || [])
          .map((m) => m.trim())
          .filter((m) => m.length > 0)
      )
    )
  }

  if (idx >= 0) {
    list[idx] = sanitizedForDisk
  } else {
    list.push(sanitizedForDisk)
  }
  store.set('providers', list)
  cachedProviders = null
  return getProviders()
}

export function deleteProvider(id: string): Provider[] {
  const storedRaw = store.get('providers')
  const list = Array.isArray(storedRaw) ? storedRaw : []
  const next = list.filter((p) => p.id !== id)
  store.set('providers', next)
  cachedProviders = null
  return getProviders()
}

export function getEmbeddingConfig(): EmbeddingConfig {
  const cfg = store.get('embeddingConfig')
  if (!cfg || typeof cfg !== 'object') {
    store.set('embeddingConfig', DEFAULT_EMBEDDING_CONFIG)
    return DEFAULT_EMBEDDING_CONFIG
  }
  return {
    providerId: typeof cfg.providerId === 'string' ? cfg.providerId : '',
    model:
      typeof cfg.model === 'string' && cfg.model.trim()
        ? cfg.model.trim()
        : 'text-embedding-3-small'
  }
}

export function saveEmbeddingConfig(config: EmbeddingConfig): EmbeddingConfig {
  const sanitized: EmbeddingConfig = {
    providerId: (config.providerId || '').trim(),
    model: (config.model || '').trim() || 'text-embedding-3-small'
  }
  store.set('embeddingConfig', sanitized)
  return sanitized
}

export function getMcpServers(): McpServerConfig[] {
  const list = store.get('mcpServers')
  if (!Array.isArray(list)) return []
  return list.map((s) => ({
    ...s,
    env: decryptSecretMap(s.env),
    headers: decryptSecretMap(s.headers)
  }))
}

export function saveMcpServer(server: McpServerConfig): McpServerConfig[] {
  const storedRaw = store.get('mcpServers')
  const list = Array.isArray(storedRaw) ? [...storedRaw] : []
  const idx = list.findIndex((s) => s.id === server.id)
  const sanitizedForDisk: McpServerConfig = {
    id: server.id,
    name: server.name.trim() || '未命名 MCP 服务',
    enabled: Boolean(server.enabled),
    transport:
      server.transport === 'sse'
        ? 'sse'
        : server.transport === 'streamable-http'
          ? 'streamable-http'
          : 'stdio',
    command: (server.command || '').trim(),
    args: Array.isArray(server.args)
      ? server.args.map((a) => a.trim()).filter((a) => a.length > 0)
      : [],
    env: encryptSecretMap(server.env && typeof server.env === 'object' ? server.env : {}),
    url: (server.url || '').trim(),
    headers: encryptSecretMap(
      server.headers && typeof server.headers === 'object' ? server.headers : {}
    ),
    cachedTools: Array.isArray(server.cachedTools) ? server.cachedTools : [],
    ...(server.lastStatus ? { lastStatus: server.lastStatus } : {}),
    ...(server.lastError !== undefined ? { lastError: server.lastError } : {})
  }

  if (idx >= 0) {
    list[idx] = sanitizedForDisk
  } else {
    list.push(sanitizedForDisk)
  }
  store.set('mcpServers', list)
  return getMcpServers()
}

export function deleteMcpServer(id: string): McpServerConfig[] {
  const storedRaw = store.get('mcpServers')
  const list = Array.isArray(storedRaw) ? storedRaw : []
  const next = list.filter((s) => s.id !== id)
  store.set('mcpServers', next)
  return getMcpServers()
}

export function getUpdateConfig(): UpdateConfig {
  const cfg = store.get('updateConfig')
  if (!cfg || typeof cfg !== 'object') {
    return DEFAULT_UPDATE_CONFIG
  }
  const rawFeed = typeof cfg.feedUrl === 'string' ? cfg.feedUrl.trim() : ''
  return {
    feedUrl: rawFeed || OFFICIAL_UPDATE_FEED_URL,
    autoCheck: Boolean(cfg.autoCheck)
  }
}

export function saveUpdateConfig(config: UpdateConfig): UpdateConfig {
  const sanitized: UpdateConfig = {
    feedUrl: (config.feedUrl || '').trim(),
    autoCheck: Boolean(config.autoCheck)
  }
  store.set('updateConfig', sanitized)
  return sanitized
}

// ==================== v0.8.0 自动化、微信推送与远程派活配置（敏感字段 DPAPI 加密） ====================

export function getNotificationConfig(): NotificationChannelConfig {
  const cfg = store.get('notificationConfig')
  if (!cfg || typeof cfg !== 'object') return DEFAULT_NOTIFICATION_CONFIG
  const validChannels = new Set([
    'none',
    'serverchan',
    'pushplus',
    'wecom',
    'feishu',
    'dingtalk',
    'webhook'
  ])
  return {
    channel: validChannels.has(cfg.channel) ? cfg.channel : 'none',
    secretOrUrl: typeof cfg.secretOrUrl === 'string' ? decryptSecret(cfg.secretOrUrl) : '',
    titlePrefix: typeof cfg.titlePrefix === 'string' ? cfg.titlePrefix.trim() : 'MoMo Studio',
    notifyOnTaskComplete: cfg.notifyOnTaskComplete !== false
  }
}

export function saveNotificationConfig(
  config: NotificationChannelConfig
): NotificationChannelConfig {
  const plainSecret = (config.secretOrUrl || '').trim()
  const sanitized: NotificationChannelConfig = {
    channel: config.channel || 'none',
    secretOrUrl: plainSecret ? encryptSecret(plainSecret) : '',
    titlePrefix: (config.titlePrefix || 'MoMo Studio').trim(),
    notifyOnTaskComplete: Boolean(config.notifyOnTaskComplete)
  }
  store.set('notificationConfig', sanitized)
  return { ...sanitized, secretOrUrl: plainSecret }
}

export function generateRemotePairToken(): string {
  return crypto.randomBytes(24).toString('hex')
}

export function getRemoteRelayConfig(): RemoteRelayConfig {
  const cfg = store.get('remoteRelayConfig')
  if (!cfg || typeof cfg !== 'object') {
    const token = generateRemotePairToken()
    const initial: RemoteRelayConfig = {
      ...DEFAULT_REMOTE_RELAY_CONFIG,
      pairToken: token
    }
    saveRemoteRelayConfig(initial)
    return initial
  }
  let token = typeof cfg.pairToken === 'string' ? decryptSecret(cfg.pairToken).trim() : ''
  if (!token) {
    token = generateRemotePairToken()
    store.set('remoteRelayConfig', { ...cfg, pairToken: encryptSecret(token) })
  }
  return {
    enabled: Boolean(cfg.enabled),
    serverUrl:
      (typeof cfg.serverUrl === 'string' && cfg.serverUrl.trim()) ||
      'https://studio.momostation.asia',
    pairToken: token,
    providerId: typeof cfg.providerId === 'string' ? cfg.providerId.trim() : '',
    modelId: typeof cfg.modelId === 'string' ? cfg.modelId.trim() : '',
    workspacePaths: Array.isArray(cfg.workspacePaths)
      ? cfg.workspacePaths.filter((p): p is string => typeof p === 'string' && p.trim().length > 0)
      : [],
    toolsEnabled: cfg.toolsEnabled !== false,
    webSearchEnabled: cfg.webSearchEnabled !== false,
    browserEnabled: cfg.browserEnabled !== false,
    pushResultToWeChat: cfg.pushResultToWeChat !== false
  }
}

export function saveRemoteRelayConfig(config: RemoteRelayConfig): RemoteRelayConfig {
  const token = (config.pairToken || '').trim() || generateRemotePairToken()
  const sanitizedForDisk: RemoteRelayConfig = {
    enabled: Boolean(config.enabled),
    serverUrl: (config.serverUrl || 'https://studio.momostation.asia').trim().replace(/\/+$/, ''),
    pairToken: encryptSecret(token),
    providerId: (config.providerId || '').trim(),
    modelId: (config.modelId || '').trim(),
    workspacePaths: Array.isArray(config.workspacePaths)
      ? Array.from(new Set(config.workspacePaths.map((p) => p.trim()).filter(Boolean)))
      : [],
    toolsEnabled: config.toolsEnabled !== false,
    webSearchEnabled: config.webSearchEnabled !== false,
    browserEnabled: config.browserEnabled !== false,
    pushResultToWeChat: config.pushResultToWeChat !== false
  }
  store.set('remoteRelayConfig', sanitizedForDisk)
  return { ...sanitizedForDisk, pairToken: token }
}

export function getAutomationTasks(): AutomationTask[] {
  const list = store.get('automationTasks')
  return Array.isArray(list) ? list : []
}

export function saveAutomationTask(task: AutomationTask): AutomationTask[] {
  const list = [...getAutomationTasks()]
  const idx = list.findIndex((t) => t.id === task.id)
  const sanitized: AutomationTask = {
    ...task,
    name: (task.name || '未命名定时任务').trim(),
    scheduleExpr: (task.scheduleExpr || '').trim(),
    prompt: (task.prompt || '').trim(),
    updatedAt: Date.now(),
    createdAt: task.createdAt || Date.now()
  }
  if (idx >= 0) list[idx] = sanitized
  else list.unshift(sanitized)
  store.set('automationTasks', list)
  return list
}

export function deleteAutomationTask(id: string): AutomationTask[] {
  const next = getAutomationTasks().filter((t) => t.id !== id)
  store.set('automationTasks', next)
  return next
}

export function getAutomationLogs(): AutomationRunLog[] {
  const list = store.get('automationLogs')
  return Array.isArray(list) ? list : []
}

export function appendAutomationLog(log: AutomationRunLog): AutomationRunLog[] {
  const next = [log, ...getAutomationLogs().filter((l) => l.id !== log.id)].slice(0, 60)
  store.set('automationLogs', next)
  return next
}

export function clearAutomationLogs(): boolean {
  store.set('automationLogs', [])
  return true
}
