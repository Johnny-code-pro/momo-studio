import { create } from 'zustand'
import { db, ensureBuiltinSkillsSeeded, recoverInterruptedStreams } from '../db'
import type {
  AgentPlan,
  Assistant,
  ChatAttachment,
  ChatChunkEvent,
  EmbeddingConfig,
  FontScale,
  ImportedSkillPayload,
  KnowledgeBase,
  KnowledgeChunk,
  KnowledgeFile,
  LocalGpuConfig,
  McpServerConfig,
  Message,
  MessageVersion,
  NetworkProxyConfig,
  PermissionMode,
  Provider,
  RagSource,
  RerankConfig,
  Skill,
  SystemPaths,
  ThemeMode,
  TokenUsage,
  ToolApprovalDecision,
  ToolApprovalRequest,
  ToolCallRecord,
  Topic,
  TranslateHistoryItem,
  UpdateConfig,
  UpdateStatusEvent,
  WebDavConfig,
  WebSearchSource
} from '../types'
import type { MarketAssistantTemplate } from '../utils/assistantMarket'
import { buildContextMessages, DEFAULT_TOPIC_TITLE, deriveTopicTitle } from '../utils/context'
import { isEmbeddingOrRerankModel } from '../utils/providerPresets'
import { normalizeReasoningEffort } from '../utils/reasoning'
import { buildSkillsContextBlock, extractSlashSkill } from '../utils/skills'

const LAST_STATE_STORAGE_KEY = 'ai_studio_last_selection_v1'
const THEME_STORAGE_KEY = 'momo_studio_theme_v1'
const FONT_SCALE_STORAGE_KEY = 'momo_studio_font_scale_v1'
const DEFAULT_ASSISTANT_BOOTSTRAPPED_KEY = 'momo_studio_default_agent_v3_ready'

let unsubUpdateStatus: (() => void) | null = null
let unsubPermissionMode: (() => void) | null = null

export type AppView =
  | 'chat'
  | 'market'
  | 'translate'
  | 'paint'
  | 'knowledge'
  | 'mcp'
  | 'skills'
  | 'automation'
  | 'files'
  | 'settings'

interface SavedSelection {
  assistantId?: string
  topicId?: string
}

function readLastSelection(): SavedSelection {
  try {
    const raw = localStorage.getItem(LAST_STATE_STORAGE_KEY)
    if (!raw) return {}
    return JSON.parse(raw) as SavedSelection
  } catch {
    return {}
  }
}

function saveLastSelection(selection: SavedSelection): void {
  try {
    localStorage.setItem(LAST_STATE_STORAGE_KEY, JSON.stringify(selection))
  } catch {
    // ignore storage errors
  }
}

function readTheme(): ThemeMode {
  try {
    const val = localStorage.getItem(THEME_STORAGE_KEY)
    if (val === 'light' || val === 'dark' || val === 'system') return val
  } catch {
    // ignore
  }
  return 'light'
}

function readFontScale(): FontScale {
  try {
    const val = localStorage.getItem(FONT_SCALE_STORAGE_KEY)
    if (val === 'standard' || val === 'comfortable' || val === 'large') return val
  } catch {
    // ignore
  }
  return 'comfortable'
}

export function applyFontScaleToDocument(scale: FontScale): void {
  try {
    localStorage.setItem(FONT_SCALE_STORAGE_KEY, scale)
  } catch {
    // ignore
  }
  const px = scale === 'large' ? '17px' : scale === 'standard' ? '15px' : '16px'
  document.documentElement.style.fontSize = px
}

export function applyThemeToDocument(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // ignore
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  const isDark = theme === 'dark' || (theme === 'system' && prefersDark)
  document.documentElement.classList.toggle('dark', isDark)
  if (typeof window !== 'undefined' && window.api?.setTitleBarTheme) {
    void window.api.setTitleBarTheme(isDark)
  }
}

function sortTopics(topics: Topic[]): Topic[] {
  return [...topics].sort((a, b) => {
    const pinDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0)
    if (pinDiff !== 0) return pinDiff
    return b.updatedAt - a.updatedAt
  })
}

async function loadTopicCountsByAssistant(): Promise<Record<string, number>> {
  const allTopics = await db.topics.toArray()
  const counts: Record<string, number> = {}
  for (const t of allTopics) {
    counts[t.assistantId] = (counts[t.assistantId] ?? 0) + 1
  }
  return counts
}

function isProviderReady(provider: Provider | undefined): boolean {
  if (!provider) return false
  if (provider.type === 'ollama') return provider.baseURL.trim().length > 0
  return provider.apiKey.trim().length > 0 && provider.baseURL.trim().length > 0
}

function pickBestReadyProvider(providers: Provider[], preferredId?: string): Provider | undefined {
  if (preferredId) {
    const preferred = providers.find((p) => p.id === preferredId)
    if (isProviderReady(preferred)) return preferred
  }
  return (
    providers.find((p) => p.type !== 'ollama' && isProviderReady(p)) ??
    providers.find((p) => isProviderReady(p) && p.models.length > 0) ??
    providers.find((p) => isProviderReady(p))
  )
}

function pickFirstChatModel(models: string[], fallback = ''): string {
  return models.find((m) => !isEmbeddingOrRerankModel(m)) ?? fallback
}

function toMessageVersion(msg: Message): MessageVersion {
  return {
    content: msg.content,
    ...(msg.reasoning ? { reasoning: msg.reasoning } : {}),
    modelId: msg.modelId,
    status: msg.status,
    ...(msg.errorText ? { errorText: msg.errorText } : {}),
    ...(msg.toolEvents && msg.toolEvents.length > 0 ? { toolEvents: msg.toolEvents } : {}),
    ...(msg.ragSources && msg.ragSources.length > 0 ? { ragSources: msg.ragSources } : {}),
    ...(msg.webSources && msg.webSources.length > 0 ? { webSources: msg.webSources } : {}),
    ...(msg.usage ? { usage: msg.usage } : {}),
    ...(msg.reasoningApplied ? { reasoningApplied: msg.reasoningApplied } : {}),
    ...(msg.plan ? { plan: msg.plan } : {}),
    createdAt: msg.createdAt
  }
}

async function autoHealAssistantBindings(
  assistants: Assistant[],
  providers: Provider[],
  preferredProviderId?: string
): Promise<Assistant[]> {
  const best = pickBestReadyProvider(providers, preferredProviderId)
  if (!best) return assistants

  let changed = false
  const healed: Assistant[] = []
  for (const asst of assistants) {
    const bound = providers.find((p) => p.id === asst.providerId)
    const boundReady = isProviderReady(bound)
    const needsProviderFix = !bound || (!boundReady && best.id !== bound.id)
    const targetProvider = needsProviderFix ? best : bound!
    const currentIsInvalidChatModel =
      !asst.modelId.trim() || isEmbeddingOrRerankModel(asst.modelId)
    const needsModelFix =
      currentIsInvalidChatModel || (needsProviderFix && targetProvider.models.length > 0)

    if (needsProviderFix || needsModelFix) {
      const chatModels = targetProvider.models.filter((m) => !isEmbeddingOrRerankModel(m))
      const nextModel =
        !currentIsInvalidChatModel && chatModels.includes(asst.modelId)
          ? asst.modelId
          : pickFirstChatModel(targetProvider.models, currentIsInvalidChatModel ? '' : asst.modelId)
      const updated: Assistant = {
        ...asst,
        providerId: targetProvider.id,
        modelId: nextModel
      }
      await db.assistants.put(updated)
      healed.push(updated)
      changed = true
    } else {
      healed.push(asst)
    }
  }
  return changed ? healed : assistants
}

function createId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`
}

interface StreamRuntime {
  reqId: string
  topicId: string
  messageId: string
  modelId: string
  unsubscribe: () => void
  content: string
  reasoning: string
  toolEvents: ToolCallRecord[]
  ragSources?: RagSource[]
  webSources?: WebSearchSource[]
  usage?: TokenUsage
  reasoningApplied?: string
  plan?: AgentPlan
  /** 重新生成或续写时的历史版本列表 */
  baseVersions?: MessageVersion[]
  /** 若为续写模式，更新指定版本索引而非追加新版本 */
  continueVersionIndex?: number
  rafId: number | null
  flushTimer: ReturnType<typeof setTimeout> | null
  settled: boolean
}

let activeStream: StreamRuntime | null = null

export interface AppState {
  initialized: boolean
  appVersion: string
  theme: ThemeMode
  fontScale: FontScale
  permissionMode: PermissionMode
  systemPaths: SystemPaths
  activeView: AppView
  isCommandPaletteOpen: boolean
  isSidebarCollapsed: boolean
  providers: Provider[]
  embeddingConfig: EmbeddingConfig
  rerankConfig: RerankConfig
  proxyConfig: NetworkProxyConfig
  localGpuConfig: LocalGpuConfig
  mcpServers: McpServerConfig[]
  skills: Skill[]
  updateConfig: UpdateConfig
  updateStatus: UpdateStatusEvent
  webdavConfig: WebDavConfig
  assistants: Assistant[]
  topics: Topic[]
  topicCountsByAssistant: Record<string, number>
  messages: Message[]
  knowledgeBases: KnowledgeBase[]
  kbFiles: KnowledgeFile[]
  translateHistory: TranslateHistoryItem[]
  currentAssistantId: string | null
  currentTopicId: string | null
  streamingMessageId: string | null
  streamingTopicId: string | null
  pendingApproval: ToolApprovalRequest | null
  editingAssistantId: string | null
  isAssistantModalOpen: boolean

  bootstrap: () => Promise<void>
  setTheme: (theme: ThemeMode) => void
  setFontScale: (scale: FontScale) => void
  setPermissionMode: (mode: PermissionMode) => Promise<void>
  setActiveView: (view: AppView) => void
  setCommandPaletteOpen: (open: boolean) => void
  toggleSidebarCollapsed: () => void
  openAssistantModal: (assistantId?: string | null) => void
  closeAssistantModal: () => void

  saveProvider: (provider: Provider) => Promise<void>
  deleteProvider: (id: string) => Promise<void>
  saveEmbeddingConfig: (config: EmbeddingConfig) => Promise<void>
  saveRerankConfig: (config: RerankConfig) => Promise<void>
  saveProxyConfig: (config: NetworkProxyConfig) => Promise<void>
  saveLocalGpuConfig: (config: LocalGpuConfig) => Promise<void>

  saveMcpServer: (server: McpServerConfig) => Promise<void>
  deleteMcpServer: (id: string) => Promise<void>
  refreshMcpServers: () => Promise<void>

  saveSkill: (
    input: Omit<Skill, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }
  ) => Promise<Skill>
  deleteSkill: (id: string) => Promise<void>
  importSkillsPayload: (items: ImportedSkillPayload[]) => Promise<number>

  saveUpdateConfig: (config: UpdateConfig) => Promise<void>
  checkForUpdates: () => Promise<void>
  downloadUpdate: () => Promise<void>
  installUpdateNow: () => Promise<void>

  saveWebDavConfig: (config: WebDavConfig) => Promise<void>
  buildBackupJson: () => Promise<string>
  restoreBackupJson: (rawJson: string) => Promise<{ ok: boolean; message: string }>

  createAssistant: (input: Omit<Assistant, 'id'>) => Promise<Assistant>
  addAssistantFromMarket: (tpl: MarketAssistantTemplate) => Promise<Assistant>
  updateAssistant: (assistant: Assistant) => Promise<void>
  deleteAssistant: (id: string) => Promise<void>
  selectAssistant: (assistantId: string) => Promise<void>

  createTopic: (assistantId?: string) => Promise<Topic | null>
  renameTopic: (topicId: string, title: string) => Promise<void>
  togglePinTopic: (topicId: string) => Promise<void>
  deleteTopic: (topicId: string) => Promise<{ topic: Topic; messages: Message[] } | null>
  restoreDeletedTopic: (snapshot: { topic: Topic; messages: Message[] }) => Promise<void>
  selectTopic: (topicId: string) => Promise<void>
  clearCurrentTopicMessages: () => Promise<void>
  insertContextDivider: () => Promise<void>
  deleteMessage: (messageId: string) => Promise<Message | null>
  restoreDeletedMessage: (message: Message) => Promise<void>
  editAndResendMessage: (messageId: string, newContent: string) => Promise<void>
  exportCurrentTopicMarkdown: () => Promise<string | null>

  createKnowledgeBase: (name: string, description?: string) => Promise<KnowledgeBase>
  deleteKnowledgeBase: (kbId: string) => Promise<void>
  importFilesToKB: (kbId: string, filePaths: string[]) => Promise<string[]>
  importUrlToKB: (kbId: string, url: string) => Promise<string[]>
  deleteFileFromKB: (fileId: string) => Promise<void>

  addTranslateHistory: (item: Omit<TranslateHistoryItem, 'id' | 'createdAt'>) => Promise<void>
  deleteTranslateHistory: (id: string) => Promise<void>

  sendMessage: (
    content: string,
    attachments?: ChatAttachment[],
    options?: { webSearchEnabled?: boolean }
  ) => Promise<void>
  stopStreaming: () => Promise<void>
  respondToolApproval: (decision: ToolApprovalDecision) => Promise<void>
  regenerateLastReply: () => Promise<void>
  continueLastReply: () => Promise<void>
  switchMessageVersion: (messageId: string, versionIndex: number) => Promise<void>
}

export const useAppStore = create<AppState>((set, get) => ({
  initialized: false,
  appVersion: '0.6.0',
  theme: readTheme(),
  fontScale: readFontScale(),
  permissionMode: 'review',
  systemPaths: {
    desktop: '',
    documents: '',
    home: '',
    userData: '',
    defaultWorkspace: '',
    dpapiEncrypted: false
  },
  activeView: 'chat',
  isCommandPaletteOpen: false,
  isSidebarCollapsed: false,
  providers: [],
  embeddingConfig: { providerId: '', model: 'text-embedding-3-small' },
  rerankConfig: { enabled: false, providerId: '', model: 'BAAI/bge-reranker-v2-m3' },
  proxyConfig: { mode: 'system', url: '' },
  localGpuConfig: {
    ollamaFullGpu: true,
    injectGpuContext: true,
    fallbackEnabled: false,
    fallbackModel: ''
  },
  mcpServers: [],
  skills: [],
  updateConfig: { feedUrl: 'https://studio.momostation.asia/releases/', autoCheck: false },
  updateStatus: { state: 'idle' },
  webdavConfig: { url: '', username: '', password: '', remotePath: '/MoMoStudio/backup.json' },
  assistants: [],
  topics: [],
  topicCountsByAssistant: {},
  messages: [],
  knowledgeBases: [],
  kbFiles: [],
  translateHistory: [],
  currentAssistantId: null,
  currentTopicId: null,
  streamingMessageId: null,
  streamingTopicId: null,
  pendingApproval: null,
  editingAssistantId: null,
  isAssistantModalOpen: false,

  bootstrap: async () => {
    const initialTheme = readTheme()
    const initialFontScale = readFontScale()
    applyThemeToDocument(initialTheme)
    applyFontScaleToDocument(initialFontScale)

    // 全并行启动引导：IPC 配置拉取与 IndexedDB 多表读取并发执行，消除串行瀑布等待
    const [
      providers,
      embeddingConfig,
      rerankConfig,
      proxyConfig,
      localGpuConfig,
      mcpServers,
      updateConfig,
      appVersion,
      permissionMode,
      systemPaths,
      webdavConfig,
      initialAssistants,
      knowledgeBases,
      kbFiles,
      skills,
      translateHistory
    ] = await Promise.all([
      window.api.listProviders(),
      window.api.getEmbeddingConfig(),
      window.api.getRerankConfig(),
      window.api.getProxyConfig(),
      window.api.getLocalGpuConfig(),
      window.api.listMcpServers(),
      window.api.getUpdateConfig(),
      window.api.getAppVersion(),
      window.api.getPermissionMode(),
      window.api.getSystemPaths(),
      window.api.getWebDavConfig(),
      recoverInterruptedStreams().then(() => db.assistants.toArray()),
      db.knowledgeBases.orderBy('createdAt').reverse().toArray(),
      db.kbFiles.orderBy('createdAt').reverse().toArray(),
      ensureBuiltinSkillsSeeded().then(() => db.skills.orderBy('createdAt').reverse().toArray()),
      db.translateHistory.orderBy('createdAt').reverse().limit(50).toArray()
    ])

    if (unsubUpdateStatus) unsubUpdateStatus()
    unsubUpdateStatus = window.api.onUpdateStatus((status) => {
      set({ updateStatus: status })
    })

    if (unsubPermissionMode) unsubPermissionMode()
    unsubPermissionMode = window.api.onPermissionModeChanged((mode) => {
      set({ permissionMode: mode })
    })

    let assistants = initialAssistants

    const defaultWorkspaceDir = systemPaths.defaultWorkspace || systemPaths.desktop || ''

    if (assistants.length === 0) {
      const defaultProvider = pickBestReadyProvider(providers) ?? providers[0]
      const defaultAssistant: Assistant = {
        id: createId('asst'),
        name: 'MoMo 全能助手',
        avatar: '🚀',
        systemPrompt:
          '你是 MoMo Studio 内置的全能智能 Agent，既擅长清晰专业的问答分析，也能直接动手使用本地工具（制作精美 PPT、生成 Excel、读写工作区文件、联网搜索）。',
        providerId: defaultProvider?.id ?? '',
        modelId: pickFirstChatModel(defaultProvider?.models ?? []),
        temperature: 0.7,
        topP: 1,
        contextCount: 40,
        toolsEnabled: true,
        workspacePath: defaultWorkspaceDir,
        workspacePaths: defaultWorkspaceDir ? [defaultWorkspaceDir] : [],
        allowShell: false,
        webSearchEnabled: false,
        kbEnabled: false,
        kbIds: [],
        kbTopK: 5,
        mcpServerIds: [],
        skillIds: []
      }
      await db.assistants.put(defaultAssistant)
      assistants = [defaultAssistant]
      try {
        localStorage.setItem(DEFAULT_ASSISTANT_BOOTSTRAPPED_KEY, '1')
      } catch {
        // ignore
      }
    } else {
      assistants = await autoHealAssistantBindings(assistants, providers)
      // 一次性升级体验：若旧版默认「MoMo 通用助手」从未配置过工具与工作区，为其绑定独立隔离工作区（默认不开 Shell）
      const alreadyUpgraded = localStorage.getItem(DEFAULT_ASSISTANT_BOOTSTRAPPED_KEY)
      if (!alreadyUpgraded && defaultWorkspaceDir) {
        const defaultTarget = assistants.find(
          (a) =>
            (a.name === 'MoMo 通用助手' || a.name === '默认助手') &&
            !a.toolsEnabled &&
            (!a.workspacePaths || a.workspacePaths.length === 0) &&
            !a.workspacePath
        )
        if (defaultTarget) {
          const upgraded: Assistant = {
            ...defaultTarget,
            toolsEnabled: true,
            allowShell: false,
            workspacePath: defaultWorkspaceDir,
            workspacePaths: [defaultWorkspaceDir]
          }
          await db.assistants.put(upgraded)
          assistants = assistants.map((a) => (a.id === upgraded.id ? upgraded : a))
        }
        try {
          localStorage.setItem(DEFAULT_ASSISTANT_BOOTSTRAPPED_KEY, '1')
        } catch {
          // ignore
        }
      }
    }

    const last = readLastSelection()
    const selectedAssistant =
      assistants.find((a) => a.id === last.assistantId) ?? assistants[0]

    let topics = sortTopics(
      await db.topics.where('assistantId').equals(selectedAssistant.id).toArray()
    )

    if (topics.length === 0) {
      const now = Date.now()
      const firstTopic: Topic = {
        id: createId('topic'),
        assistantId: selectedAssistant.id,
        title: DEFAULT_TOPIC_TITLE,
        createdAt: now,
        updatedAt: now
      }
      await db.topics.put(firstTopic)
      topics = [firstTopic]
    }

    const selectedTopic = topics.find((t) => t.id === last.topicId) ?? topics[0]
    const [messages, topicCountsByAssistant] = await Promise.all([
      db.messages.where('topicId').equals(selectedTopic.id).sortBy('createdAt'),
      loadTopicCountsByAssistant()
    ])

    saveLastSelection({
      assistantId: selectedAssistant.id,
      topicId: selectedTopic.id
    })

    set({
      initialized: true,
      appVersion,
      theme: initialTheme,
      permissionMode,
      systemPaths,
      webdavConfig,
      providers,
      embeddingConfig,
      rerankConfig,
      proxyConfig,
      localGpuConfig,
      mcpServers,
      updateConfig,
      assistants,
      knowledgeBases,
      kbFiles,
      skills,
      translateHistory,
      topics,
      topicCountsByAssistant,
      messages,
      currentAssistantId: selectedAssistant.id,
      currentTopicId: selectedTopic.id
    })
  },

  setTheme: (theme) => {
    applyThemeToDocument(theme)
    set({ theme })
  },

  setFontScale: (fontScale) => {
    applyFontScaleToDocument(fontScale)
    set({ fontScale })
  },

  setPermissionMode: async (mode) => {
    const saved = await window.api.setPermissionMode(mode)
    set({ permissionMode: saved })
  },

  setActiveView: (view) => set({ activeView: view }),

  setCommandPaletteOpen: (open) => set({ isCommandPaletteOpen: open }),

  toggleSidebarCollapsed: () => set((s) => ({ isSidebarCollapsed: !s.isSidebarCollapsed })),

  openAssistantModal: (assistantId = null) =>
    set({
      editingAssistantId: assistantId,
      isAssistantModalOpen: true
    }),

  closeAssistantModal: () =>
    set({
      editingAssistantId: null,
      isAssistantModalOpen: false
    }),

  saveProvider: async (provider) => {
    const nextProviders = await window.api.saveProvider(provider)
    const healedAssistants = await autoHealAssistantBindings(
      get().assistants,
      nextProviders,
      provider.id
    )
    set({ providers: nextProviders, assistants: healedAssistants })
  },

  deleteProvider: async (id) => {
    const nextProviders = await window.api.deleteProvider(id)
    const healedAssistants = await autoHealAssistantBindings(get().assistants, nextProviders)
    set({ providers: nextProviders, assistants: healedAssistants })
  },

  saveEmbeddingConfig: async (config) => {
    const saved = await window.api.saveEmbeddingConfig(config)
    set({ embeddingConfig: saved })
  },

  saveRerankConfig: async (config) => {
    const saved = await window.api.saveRerankConfig(config)
    set({ rerankConfig: saved })
  },

  saveProxyConfig: async (config) => {
    const saved = await window.api.saveProxyConfig(config)
    set({ proxyConfig: saved })
  },

  saveLocalGpuConfig: async (config) => {
    const saved = await window.api.saveLocalGpuConfig(config)
    set({ localGpuConfig: saved })
  },

  saveMcpServer: async (server) => {
    const next = await window.api.saveMcpServer(server)
    set({ mcpServers: next })
  },

  deleteMcpServer: async (id) => {
    const next = await window.api.deleteMcpServer(id)
    await db.assistants.toCollection().modify((a: Assistant) => {
      if (Array.isArray(a.mcpServerIds) && a.mcpServerIds.includes(id)) {
        a.mcpServerIds = a.mcpServerIds.filter((x) => x !== id)
      }
    })
    const assistants = await db.assistants.toArray()
    set({ mcpServers: next, assistants })
  },

  refreshMcpServers: async () => {
    const next = await window.api.listMcpServers()
    set({ mcpServers: next })
  },

  saveSkill: async (input) => {
    const now = Date.now()
    const existing = input.id ? get().skills.find((s) => s.id === input.id) : undefined
    const skill: Skill = {
      id: existing?.id ?? createId('skill'),
      name: input.name.trim().replace(/\s+/g, '-') || 'custom-skill',
      description: input.description.trim(),
      content: input.content.trim(),
      sourcePath: input.sourcePath ?? existing?.sourcePath,
      builtin: existing?.builtin ?? false,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    }
    await db.skills.put(skill)
    const skills = await db.skills.orderBy('createdAt').reverse().toArray()
    set({ skills })
    return skill
  },

  deleteSkill: async (id) => {
    await db.transaction('rw', db.skills, db.assistants, async () => {
      await db.skills.delete(id)
      await db.assistants.toCollection().modify((a: Assistant) => {
        if (Array.isArray(a.skillIds) && a.skillIds.includes(id)) {
          a.skillIds = a.skillIds.filter((x) => x !== id)
        }
      })
    })
    const [skills, assistants] = await Promise.all([
      db.skills.orderBy('createdAt').reverse().toArray(),
      db.assistants.toArray()
    ])
    set({ skills, assistants })
  },

  importSkillsPayload: async (items) => {
    if (items.length === 0) return 0
    const existing = await db.skills.toArray()
    const byName = new Map(existing.map((s) => [s.name.toLowerCase(), s]))
    const now = Date.now()

    const toPut: Skill[] = items.map((item) => {
      const normalizedName = item.name.trim().replace(/\s+/g, '-') || 'imported-skill'
      const prev = byName.get(normalizedName.toLowerCase())
      return {
        id: prev?.id ?? createId('skill'),
        name: normalizedName,
        description: item.description.trim(),
        content: item.content.trim(),
        ...(item.keywords && item.keywords.length > 0 ? { keywords: item.keywords } : {}),
        sourcePath: item.sourcePath,
        builtin: false,
        createdAt: prev?.createdAt ?? now,
        updatedAt: now
      }
    })

    await db.skills.bulkPut(toPut)
    const skills = await db.skills.orderBy('createdAt').reverse().toArray()
    set({ skills })
    return toPut.length
  },

  saveUpdateConfig: async (config) => {
    const saved = await window.api.saveUpdateConfig(config)
    set({ updateConfig: saved })
  },

  checkForUpdates: async () => {
    const status = await window.api.checkForUpdates()
    set({ updateStatus: status })
  },

  downloadUpdate: async () => {
    await window.api.downloadUpdate()
  },

  installUpdateNow: async () => {
    await window.api.installUpdateNow()
  },

  saveWebDavConfig: async (config) => {
    const saved = await window.api.saveWebDavConfig(config)
    set({ webdavConfig: saved })
  },

  buildBackupJson: async () => {
    const [assistants, topics, messages, knowledgeBases, kbFiles, skills, translateHistory] =
      await Promise.all([
        db.assistants.toArray(),
        db.topics.toArray(),
        db.messages.toArray(),
        db.knowledgeBases.toArray(),
        db.kbFiles.toArray(),
        db.skills.toArray(),
        db.translateHistory.toArray()
      ])
    const payload = {
      schema: 'momo-studio-backup-v1',
      exportedAt: Date.now(),
      appVersion: get().appVersion,
      data: {
        assistants,
        topics,
        messages,
        knowledgeBases,
        kbFiles,
        skills,
        translateHistory
      }
    }
    return JSON.stringify(payload, null, 2)
  },

  restoreBackupJson: async (rawJson) => {
    try {
      const parsed = JSON.parse(rawJson) as {
        schema?: string
        data?: {
          assistants?: unknown[]
          topics?: unknown[]
          messages?: unknown[]
          knowledgeBases?: unknown[]
          kbFiles?: unknown[]
          skills?: unknown[]
          translateHistory?: unknown[]
        }
      }
      if (!parsed || !parsed.data || !Array.isArray(parsed.data.assistants)) {
        return { ok: false, message: '无效的 MoMo Studio 备份文件格式。' }
      }
      const isObjWithId = (x: unknown): x is { id: string } =>
        Boolean(x && typeof x === 'object' && typeof (x as { id?: unknown }).id === 'string' && (x as { id: string }).id.trim())

      const validAssistants = parsed.data.assistants.filter(
        (x): x is Assistant => isObjWithId(x) && typeof (x as Assistant).name === 'string'
      )
      const validTopics = (parsed.data.topics ?? []).filter(
        (x): x is Topic =>
          isObjWithId(x) &&
          typeof (x as Topic).assistantId === 'string' &&
          typeof (x as Topic).title === 'string'
      )
      const validMessages = (parsed.data.messages ?? []).filter(
        (x): x is Message =>
          isObjWithId(x) &&
          typeof (x as Message).topicId === 'string' &&
          typeof (x as Message).content === 'string'
      )
      const validKbs = (parsed.data.knowledgeBases ?? []).filter(
        (x): x is KnowledgeBase => isObjWithId(x) && typeof (x as KnowledgeBase).name === 'string'
      )
      const validKbFiles = (parsed.data.kbFiles ?? []).filter(
        (x): x is KnowledgeFile => isObjWithId(x) && typeof (x as KnowledgeFile).kbId === 'string'
      )
      const validSkills = (parsed.data.skills ?? []).filter(
        (x): x is Skill => isObjWithId(x) && typeof (x as Skill).name === 'string'
      )
      const validTranslate = (parsed.data.translateHistory ?? []).filter(
        (x): x is TranslateHistoryItem =>
          isObjWithId(x) && typeof (x as TranslateHistoryItem).sourceText === 'string'
      )

      if (validAssistants.length === 0) {
        return { ok: false, message: '备份文件中未包含有效的助手记录，已中止恢复。' }
      }

      await db.transaction(
        'rw',
        [
          db.assistants,
          db.topics,
          db.messages,
          db.knowledgeBases,
          db.kbFiles,
          db.skills,
          db.translateHistory
        ],
        async () => {
          if (validAssistants.length) await db.assistants.bulkPut(validAssistants)
          if (validTopics.length) await db.topics.bulkPut(validTopics)
          if (validMessages.length) await db.messages.bulkPut(validMessages)
          if (validKbs.length) await db.knowledgeBases.bulkPut(validKbs)
          if (validKbFiles.length) await db.kbFiles.bulkPut(validKbFiles)
          if (validSkills.length) await db.skills.bulkPut(validSkills)
          if (validTranslate.length) await db.translateHistory.bulkPut(validTranslate)
        }
      )
      await get().bootstrap()
      return {
        ok: true,
        message: `已无损合并恢复 ${validAssistants.length} 个助手、${validTopics.length} 个话题与 ${validMessages.length} 条消息。`
      }
    } catch (err) {
      return {
        ok: false,
        message: `恢复失败：${err instanceof Error ? err.message : String(err)}`
      }
    }
  },

  createAssistant: async (input) => {
    const defaultWsDir = get().systemPaths.defaultWorkspace || get().systemPaths.desktop || ''
    const mergedWs = Array.from(
      new Set(
        [
          ...(Array.isArray(input.workspacePaths) ? input.workspacePaths : []),
          ...(input.workspacePath ? [input.workspacePath] : []),
          ...(input.toolsEnabled && defaultWsDir ? [defaultWsDir] : [])
        ]
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
      )
    )
    const assistant: Assistant = {
      ...input,
      id: createId('asst'),
      name: input.name.trim() || '新助手',
      avatar: input.avatar.trim() || '✨',
      temperature: Number.isFinite(input.temperature) ? input.temperature : 0.7,
      topP: Number.isFinite(input.topP) ? input.topP : 1,
      contextCount: Math.max(
        1,
        Math.min(100, Math.floor(Number.isFinite(input.contextCount) ? input.contextCount : 40))
      ),
      reasoningEffort: normalizeReasoningEffort(input.reasoningEffort),
      toolsEnabled: Boolean(input.toolsEnabled),
      workspacePaths: mergedWs,
      workspacePath: mergedWs[0] ?? '',
      allowShell: Boolean(input.allowShell),
      webSearchEnabled: Boolean(input.webSearchEnabled),
      kbEnabled: Boolean(input.kbEnabled),
      kbIds: Array.isArray(input.kbIds) ? Array.from(new Set(input.kbIds)) : [],
      kbTopK: Math.max(
        1,
        Math.min(20, Math.floor(Number.isFinite(input.kbTopK) ? (input.kbTopK as number) : 5))
      ),
      mcpServerIds: Array.isArray(input.mcpServerIds) ? Array.from(new Set(input.mcpServerIds)) : [],
      skillIds: Array.isArray(input.skillIds) ? Array.from(new Set(input.skillIds)) : []
    }
    await db.assistants.put(assistant)

    const now = Date.now()
    const initialTopic: Topic = {
      id: createId('topic'),
      assistantId: assistant.id,
      title: DEFAULT_TOPIC_TITLE,
      createdAt: now,
      updatedAt: now
    }
    await db.topics.put(initialTopic)

    const assistants = [...get().assistants, assistant]
    saveLastSelection({ assistantId: assistant.id, topicId: initialTopic.id })

    set({
      assistants,
      currentAssistantId: assistant.id,
      topics: [initialTopic],
      topicCountsByAssistant: { ...get().topicCountsByAssistant, [assistant.id]: 1 },
      currentTopicId: initialTopic.id,
      messages: [],
      activeView: 'chat'
    })
    return assistant
  },

  addAssistantFromMarket: async (tpl) => {
    const state = get()
    const readyProvider = pickBestReadyProvider(state.providers) ?? state.providers[0]
    const defaultWsDir = state.systemPaths.defaultWorkspace || state.systemPaths.desktop || ''
    return await get().createAssistant({
      name: tpl.name,
      avatar: tpl.avatar,
      systemPrompt: tpl.systemPrompt,
      providerId: readyProvider?.id ?? '',
      modelId: pickFirstChatModel(readyProvider?.models ?? []),
      temperature: tpl.temperature,
      topP: 1,
      contextCount: 40,
      toolsEnabled: tpl.toolsEnabled,
      workspacePath: tpl.toolsEnabled ? defaultWsDir : '',
      workspacePaths: tpl.toolsEnabled && defaultWsDir ? [defaultWsDir] : [],
      allowShell: tpl.allowShell,
      webSearchEnabled: tpl.id === 'tpl-researcher',
      kbEnabled: false,
      kbIds: [],
      kbTopK: 5,
      mcpServerIds: [],
      skillIds: []
    })
  },

  updateAssistant: async (assistant) => {
    const mergedWs = Array.from(
      new Set(
        [
          ...(Array.isArray(assistant.workspacePaths) ? assistant.workspacePaths : []),
          ...(assistant.workspacePath ? [assistant.workspacePath] : [])
        ]
          .map((p) => p.trim())
          .filter((p) => p.length > 0)
      )
    )
    const sanitized: Assistant = {
      ...assistant,
      name: assistant.name.trim() || '未命名助手',
      avatar: assistant.avatar.trim() || '🤖',
      temperature: Number.isFinite(assistant.temperature) ? assistant.temperature : 0.7,
      topP: Number.isFinite(assistant.topP) ? assistant.topP : 1,
      contextCount: Math.max(
        1,
        Math.min(
          100,
          Math.floor(Number.isFinite(assistant.contextCount) ? assistant.contextCount : 40)
        )
      ),
      reasoningEffort: normalizeReasoningEffort(assistant.reasoningEffort),
      toolsEnabled: Boolean(assistant.toolsEnabled),
      workspacePaths: mergedWs,
      workspacePath: mergedWs[0] ?? '',
      allowShell: Boolean(assistant.allowShell),
      webSearchEnabled: Boolean(assistant.webSearchEnabled),
      kbEnabled: Boolean(assistant.kbEnabled),
      kbIds: Array.isArray(assistant.kbIds) ? Array.from(new Set(assistant.kbIds)) : [],
      kbTopK: Math.max(
        1,
        Math.min(20, Math.floor(Number.isFinite(assistant.kbTopK) ? (assistant.kbTopK as number) : 5))
      ),
      mcpServerIds: Array.isArray(assistant.mcpServerIds)
        ? Array.from(new Set(assistant.mcpServerIds))
        : [],
      skillIds: Array.isArray(assistant.skillIds) ? Array.from(new Set(assistant.skillIds)) : []
    }
    await db.assistants.put(sanitized)
    set({
      assistants: get().assistants.map((a) => (a.id === sanitized.id ? sanitized : a))
    })
  },

  deleteAssistant: async (id) => {
    const state = get()
    if (state.assistants.length <= 1) return

    const assistantTopics = await db.topics.where('assistantId').equals(id).toArray()
    const topicIds = assistantTopics.map((t) => t.id)

    if (activeStream && topicIds.includes(activeStream.topicId)) {
      await get().stopStreaming()
    }

    await db.transaction('rw', db.assistants, db.topics, db.messages, async () => {
      for (const tid of topicIds) {
        await db.messages.where('topicId').equals(tid).delete()
      }
      await db.topics.where('assistantId').equals(id).delete()
      await db.assistants.delete(id)
    })

    const remaining = state.assistants.filter((a) => a.id !== id)
    const nextCounts = { ...state.topicCountsByAssistant }
    delete nextCounts[id]
    if (state.currentAssistantId === id) {
      set({ assistants: remaining, topicCountsByAssistant: nextCounts })
      await get().selectAssistant(remaining[0].id)
    } else {
      set({ assistants: remaining, topicCountsByAssistant: nextCounts })
    }
  },

  selectAssistant: async (assistantId) => {
    let topics = sortTopics(await db.topics.where('assistantId').equals(assistantId).toArray())

    if (topics.length === 0) {
      const now = Date.now()
      const freshTopic: Topic = {
        id: createId('topic'),
        assistantId,
        title: DEFAULT_TOPIC_TITLE,
        createdAt: now,
        updatedAt: now
      }
      await db.topics.put(freshTopic)
      topics = [freshTopic]
    }

    const firstTopic = topics[0]
    const messages = await db.messages
      .where('topicId')
      .equals(firstTopic.id)
      .sortBy('createdAt')

    saveLastSelection({ assistantId, topicId: firstTopic.id })

    set({
      currentAssistantId: assistantId,
      topics,
      topicCountsByAssistant: { ...get().topicCountsByAssistant, [assistantId]: topics.length },
      currentTopicId: firstTopic.id,
      messages,
      activeView: 'chat'
    })
  },

  createTopic: async (assistantId) => {
    const targetAssistantId = assistantId ?? get().currentAssistantId
    if (!targetAssistantId) return null

    const now = Date.now()
    const topic: Topic = {
      id: createId('topic'),
      assistantId: targetAssistantId,
      title: DEFAULT_TOPIC_TITLE,
      createdAt: now,
      updatedAt: now
    }
    await db.topics.put(topic)

    const topics = sortTopics([
      topic,
      ...get().topics.filter((t) => t.assistantId === targetAssistantId)
    ])
    saveLastSelection({ assistantId: targetAssistantId, topicId: topic.id })

    set({
      topics,
      topicCountsByAssistant: {
        ...get().topicCountsByAssistant,
        [targetAssistantId]: topics.length
      },
      currentTopicId: topic.id,
      messages: [],
      activeView: 'chat'
    })
    return topic
  },

  renameTopic: async (topicId, title) => {
    const cleaned = title.trim() || DEFAULT_TOPIC_TITLE
    await db.topics.update(topicId, { title: cleaned })
    set({
      topics: get().topics.map((t) => (t.id === topicId ? { ...t, title: cleaned } : t))
    })
  },

  togglePinTopic: async (topicId) => {
    const target = get().topics.find((t) => t.id === topicId)
    if (!target) return
    const nextPinned = !target.pinned
    await db.topics.update(topicId, { pinned: nextPinned })
    set({
      topics: sortTopics(
        get().topics.map((t) => (t.id === topicId ? { ...t, pinned: nextPinned } : t))
      )
    })
  },

  deleteTopic: async (topicId) => {
    const state = get()
    const targetTopic = state.topics.find((t) => t.id === topicId)
    if (!targetTopic) return null
    const deletedMessages = await db.messages.where('topicId').equals(topicId).sortBy('createdAt')

    if (activeStream && activeStream.topicId === topicId) {
      await get().stopStreaming()
    }

    await db.transaction('rw', db.topics, db.messages, async () => {
      await db.messages.where('topicId').equals(topicId).delete()
      await db.topics.delete(topicId)
    })

    const remaining = state.topics.filter((t) => t.id !== topicId)
    if (remaining.length === 0 && state.currentAssistantId) {
      const now = Date.now()
      const replacement: Topic = {
        id: createId('topic'),
        assistantId: state.currentAssistantId,
        title: DEFAULT_TOPIC_TITLE,
        createdAt: now,
        updatedAt: now
      }
      await db.topics.put(replacement)
      saveLastSelection({
        assistantId: state.currentAssistantId,
        topicId: replacement.id
      })
      set({
        topics: [replacement],
        topicCountsByAssistant: {
          ...get().topicCountsByAssistant,
          [state.currentAssistantId]: 1
        },
        currentTopicId: replacement.id,
        messages: []
      })
      return { topic: targetTopic, messages: deletedMessages }
    }

    const updatedCounts = {
      ...get().topicCountsByAssistant,
      [targetTopic.assistantId]: remaining.length
    }
    if (state.currentTopicId === topicId && remaining.length > 0) {
      const nextTopic = remaining[0]
      const messages = await db.messages
        .where('topicId')
        .equals(nextTopic.id)
        .sortBy('createdAt')
      saveLastSelection({
        assistantId: state.currentAssistantId ?? undefined,
        topicId: nextTopic.id
      })
      set({
        topics: remaining,
        topicCountsByAssistant: updatedCounts,
        currentTopicId: nextTopic.id,
        messages
      })
    } else {
      set({ topics: remaining, topicCountsByAssistant: updatedCounts })
    }
    return { topic: targetTopic, messages: deletedMessages }
  },

  restoreDeletedTopic: async ({ topic, messages }) => {
    await db.transaction('rw', db.topics, db.messages, async () => {
      await db.topics.put(topic)
      if (messages.length > 0) {
        await db.messages.bulkPut(messages)
      }
    })
    const state = get()
    if (state.currentAssistantId === topic.assistantId) {
      const nextTopics = sortTopics([
        ...state.topics.filter((t) => t.id !== topic.id),
        topic
      ])
      saveLastSelection({ assistantId: topic.assistantId, topicId: topic.id })
      set({
        topics: nextTopics,
        topicCountsByAssistant: {
          ...state.topicCountsByAssistant,
          [topic.assistantId]: nextTopics.length
        },
        currentTopicId: topic.id,
        messages: [...messages].sort((a, b) => a.createdAt - b.createdAt)
      })
    }
  },

  selectTopic: async (topicId) => {
    const topic = get().topics.find((t) => t.id === topicId)
    if (!topic) return
    const messages = await db.messages.where('topicId').equals(topicId).sortBy('createdAt')
    saveLastSelection({
      assistantId: topic.assistantId,
      topicId: topic.id
    })
    set({
      currentTopicId: topicId,
      messages,
      activeView: 'chat'
    })
  },

  clearCurrentTopicMessages: async () => {
    const topicId = get().currentTopicId
    if (!topicId) return
    if (activeStream?.topicId === topicId) {
      await get().stopStreaming()
    }
    await db.messages.where('topicId').equals(topicId).delete()
    set({ messages: [] })
  },

  insertContextDivider: async () => {
    const state = get()
    const topicId = state.currentTopicId
    if (!topicId || state.messages.length === 0) return
    const last = state.messages[state.messages.length - 1]
    if (last?.isDivider) return

    const dividerMsg: Message = {
      id: createId('div'),
      topicId,
      role: 'system',
      content: '已清除上下文（以上历史仅本地保留展示，不再发送给模型）',
      modelId: '',
      status: 'done',
      isDivider: true,
      createdAt: Date.now()
    }
    await db.messages.put(dividerMsg)
    set({ messages: [...state.messages, dividerMsg] })
  },

  deleteMessage: async (messageId) => {
    const existing =
      get().messages.find((m) => m.id === messageId) ?? (await db.messages.get(messageId)) ?? null
    if (!existing) return null
    if (activeStream?.messageId === messageId) {
      await get().stopStreaming()
    }
    await db.messages.delete(messageId)
    set({
      messages: get().messages.filter((m) => m.id !== messageId)
    })
    return existing
  },

  restoreDeletedMessage: async (message) => {
    await db.messages.put(message)
    const state = get()
    if (state.currentTopicId === message.topicId) {
      const next = [...state.messages.filter((m) => m.id !== message.id), message].sort(
        (a, b) => a.createdAt - b.createdAt
      )
      set({ messages: next })
    }
  },

  editAndResendMessage: async (messageId, newContent) => {
    const trimmed = newContent.trim()
    if (!trimmed) return
    const state = get()
    const topicId = state.currentTopicId
    const assistant = state.assistants.find((a) => a.id === state.currentAssistantId)
    if (!topicId || !assistant) return

    if (activeStream) {
      await get().stopStreaming()
    }

    const topicMessages = await db.messages.where('topicId').equals(topicId).sortBy('createdAt')
    const idx = topicMessages.findIndex((m) => m.id === messageId)
    if (idx < 0) return

    const target = topicMessages[idx]
    const toDelete = topicMessages.slice(idx + 1).map((m) => m.id)

    await db.transaction('rw', db.messages, async () => {
      await db.messages.update(messageId, { content: trimmed })
      if (toDelete.length > 0) {
        await db.messages.bulkDelete(toDelete)
      }
    })

    const nextHistory = [...topicMessages.slice(0, idx), { ...target, content: trimmed }]
    set({ messages: nextHistory })

    const { triggeredSkill, cleanedMessage } = extractSlashSkill(trimmed, state.skills)
    await startAssistantStream({
      assistant,
      topicId,
      historyMessages: nextHistory,
      latestUserQuery: cleanedMessage,
      allSkills: state.skills,
      extraSkill: triggeredSkill,
      webSearchEnabled: Boolean(assistant.webSearchEnabled),
      set
    })
  },

  exportCurrentTopicMarkdown: async () => {
    const state = get()
    const topic = state.topics.find((t) => t.id === state.currentTopicId)
    const assistant = state.assistants.find((a) => a.id === state.currentAssistantId)
    if (!topic || state.messages.length === 0) return null

    const lines: string[] = [
      `# ${topic.title}`,
      '',
      `> 导出自 MoMo Studio · 助手：${assistant?.name || '助手'} · 导出时间：${new Date().toLocaleString()}`,
      ''
    ]
    for (const msg of state.messages) {
      if (msg.isDivider) {
        lines.push('---', '')
        continue
      }
      const who =
        msg.role === 'user' ? '## 用户' : `## ${assistant?.name || '助手'} (${msg.modelId || ''})`
      lines.push(who, '')
      if (msg.reasoning) {
        lines.push('<details><summary>深度思考过程</summary>', '', msg.reasoning, '', '</details>', '')
      }
      lines.push(msg.content || '(空)', '')
    }

    return await window.api.exportMarkdownFile(topic.title, lines.join('\n'))
  },

  createKnowledgeBase: async (name, description = '') => {
    const now = Date.now()
    const kb: KnowledgeBase = {
      id: createId('kb'),
      name: name.trim() || '未命名知识库',
      description: description.trim(),
      createdAt: now,
      updatedAt: now
    }
    await db.knowledgeBases.put(kb)
    set({ knowledgeBases: [kb, ...get().knowledgeBases] })
    return kb
  },

  deleteKnowledgeBase: async (kbId) => {
    await db.transaction('rw', db.knowledgeBases, db.kbFiles, db.chunks, db.assistants, async () => {
      await db.chunks.where('kbId').equals(kbId).delete()
      await db.kbFiles.where('kbId').equals(kbId).delete()
      await db.knowledgeBases.delete(kbId)
      await db.assistants.toCollection().modify((a: Assistant) => {
        if (Array.isArray(a.kbIds) && a.kbIds.includes(kbId)) {
          a.kbIds = a.kbIds.filter((id) => id !== kbId)
        }
      })
    })

    const nextAssistants = await db.assistants.toArray()
    set({
      knowledgeBases: get().knowledgeBases.filter((k) => k.id !== kbId),
      kbFiles: get().kbFiles.filter((f) => f.kbId !== kbId),
      assistants: nextAssistants
    })
  },

  importFilesToKB: async (kbId, filePaths) => {
    const warnings: string[] = []
    for (const filePath of filePaths) {
      const fileName = filePath.split(/[/\\]/).pop() || filePath
      const fileId = createId('kbf')
      const placeholder: KnowledgeFile = {
        id: fileId,
        kbId,
        fileName,
        filePath,
        chunkCount: 0,
        status: 'parsing',
        createdAt: Date.now()
      }
      await db.kbFiles.put(placeholder)
      set({ kbFiles: [placeholder, ...get().kbFiles] })

      const parsed = await window.api.parseAndEmbedFile(filePath)
      if (!parsed.ok) {
        const failed: KnowledgeFile = {
          ...placeholder,
          status: 'error',
          errorText: parsed.error || '文件解析失败'
        }
        await db.kbFiles.put(failed)
        set({
          kbFiles: get().kbFiles.map((f) => (f.id === fileId ? failed : f))
        })
        continue
      }

      if (parsed.warning) {
        warnings.push(`${parsed.fileName}：${parsed.warning}`)
      }

      const chunkRecords: KnowledgeChunk[] = parsed.chunks.map((c) => ({
        id: `${fileId}_c_${c.chunkIndex}`,
        kbId,
        sourceFile: parsed.fileName,
        chunkIndex: c.chunkIndex,
        text: c.text,
        ...(c.vector ? { vector: c.vector } : {})
      }))

      await db.transaction('rw', db.chunks, db.kbFiles, db.knowledgeBases, async () => {
        const oldFiles = await db.kbFiles
          .where('kbId')
          .equals(kbId)
          .filter((f) => f.id !== fileId && f.fileName === parsed.fileName)
          .toArray()
        for (const old of oldFiles) {
          await db.kbFiles.delete(old.id)
        }
        await db.chunks.where('[kbId+sourceFile]').equals([kbId, parsed.fileName]).delete()
        await db.chunks.bulkPut(chunkRecords)

        const doneFile: KnowledgeFile = {
          ...placeholder,
          fileName: parsed.fileName,
          chunkCount: chunkRecords.length,
          status: parsed.mode === 'vector' ? 'ready' : 'keyword-only',
          embeddingModel: parsed.embeddingModel,
          errorText: parsed.warning
        }
        await db.kbFiles.put(doneFile)
        await db.knowledgeBases.update(kbId, { updatedAt: Date.now() })
      })

      const refreshedFiles = await db.kbFiles.orderBy('createdAt').reverse().toArray()
      const refreshedKbs = await db.knowledgeBases.orderBy('createdAt').reverse().toArray()
      set({ kbFiles: refreshedFiles, knowledgeBases: refreshedKbs })
    }
    return warnings
  },

  importUrlToKB: async (kbId, rawUrl) => {
    const url = rawUrl.trim()
    if (!url) return ['请输入有效的网页链接（http:// 或 https://）']

    const warnings: string[] = []
    const fileId = createId('kbu')
    const placeholder: KnowledgeFile = {
      id: fileId,
      kbId,
      fileName: url,
      filePath: url,
      chunkCount: 0,
      status: 'parsing',
      createdAt: Date.now()
    }
    await db.kbFiles.put(placeholder)
    set({ kbFiles: [placeholder, ...get().kbFiles] })

    const parsed = await window.api.parseAndEmbedUrl(url)
    if (!parsed.ok) {
      const failed: KnowledgeFile = {
        ...placeholder,
        status: 'error',
        errorText: parsed.error || '网页抓取解析失败'
      }
      await db.kbFiles.put(failed)
      set({
        kbFiles: get().kbFiles.map((f) => (f.id === fileId ? failed : f))
      })
      warnings.push(failed.errorText || '网页导入失败')
      return warnings
    }

    if (parsed.warning) {
      warnings.push(`${parsed.fileName}：${parsed.warning}`)
    }

    const chunkRecords: KnowledgeChunk[] = parsed.chunks.map((c) => ({
      id: `${fileId}_c_${c.chunkIndex}`,
      kbId,
      sourceFile: parsed.fileName,
      chunkIndex: c.chunkIndex,
      text: c.text,
      ...(c.vector ? { vector: c.vector } : {})
    }))

    await db.transaction('rw', db.chunks, db.kbFiles, db.knowledgeBases, async () => {
      const oldFiles = await db.kbFiles
        .where('kbId')
        .equals(kbId)
        .filter((f) => f.id !== fileId && f.fileName === parsed.fileName)
        .toArray()
      for (const old of oldFiles) {
        await db.kbFiles.delete(old.id)
      }
      await db.chunks.where('[kbId+sourceFile]').equals([kbId, parsed.fileName]).delete()
      await db.chunks.bulkPut(chunkRecords)

      const doneFile: KnowledgeFile = {
        ...placeholder,
        fileName: parsed.fileName,
        chunkCount: chunkRecords.length,
        status: parsed.mode === 'vector' ? 'ready' : 'keyword-only',
        embeddingModel: parsed.embeddingModel,
        errorText: parsed.warning
      }
      await db.kbFiles.put(doneFile)
      await db.knowledgeBases.update(kbId, { updatedAt: Date.now() })
    })

    const refreshedFiles = await db.kbFiles.orderBy('createdAt').reverse().toArray()
    const refreshedKbs = await db.knowledgeBases.orderBy('createdAt').reverse().toArray()
    set({ kbFiles: refreshedFiles, knowledgeBases: refreshedKbs })
    return warnings
  },

  deleteFileFromKB: async (fileId) => {
    const file = get().kbFiles.find((f) => f.id === fileId)
    if (!file) return
    await db.transaction('rw', db.chunks, db.kbFiles, async () => {
      await db.chunks.where('[kbId+sourceFile]').equals([file.kbId, file.fileName]).delete()
      await db.kbFiles.delete(fileId)
    })
    set({ kbFiles: get().kbFiles.filter((f) => f.id !== fileId) })
  },

  addTranslateHistory: async (item) => {
    const record: TranslateHistoryItem = {
      ...item,
      id: createId('tr'),
      createdAt: Date.now()
    }
    await db.translateHistory.put(record)
    set({ translateHistory: [record, ...get().translateHistory].slice(0, 50) })
  },

  deleteTranslateHistory: async (id) => {
    await db.translateHistory.delete(id)
    set({ translateHistory: get().translateHistory.filter((i) => i.id !== id) })
  },

  sendMessage: async (rawContent, attachments = [], options) => {
    const content = rawContent.trim()
    if (!content && attachments.length === 0) return

    if (activeStream) {
      await get().stopStreaming()
    }

    const state = get()
    const assistant = state.assistants.find((a) => a.id === state.currentAssistantId)
    if (!assistant) return

    const { triggeredSkill, cleanedMessage } = extractSlashSkill(content, state.skills)

    let topicId = state.currentTopicId
    let topic = state.topics.find((t) => t.id === topicId)
    if (!topic) {
      const created = await get().createTopic(assistant.id)
      if (!created) return
      topic = created
      topicId = created.id
    }

    const now = Date.now()
    const userMessage: Message = {
      id: createId('msg'),
      topicId: topic.id,
      role: 'user',
      content: content || (attachments.length > 0 ? `已上传 ${attachments.length} 个附件` : ''),
      modelId: assistant.modelId,
      status: 'done',
      ...(attachments.length > 0 ? { attachments } : {}),
      createdAt: now
    }

    const titleSeed = cleanedMessage || attachments[0]?.name || ''
    const nextTitle =
      topic.title === DEFAULT_TOPIC_TITLE ? deriveTopicTitle(titleSeed) : topic.title

    const isCurrentTopic = get().currentTopicId === topic.id
    const optimisticMessages = isCurrentTopic ? [...get().messages, userMessage] : null

    const updatedTopics = sortTopics(
      get().topics.map((t) => (t.id === topic.id ? { ...t, title: nextTitle, updatedAt: now } : t))
    )

    // 乐观更新 UI：按下发送键 0ms 立即上屏，并行落盘 IndexedDB
    set({
      topics: updatedTopics,
      ...(optimisticMessages ? { messages: optimisticMessages } : {})
    })

    const [, , existingTopicMessages] = await Promise.all([
      db.messages.put(userMessage),
      db.topics.update(topic.id, {
        title: nextTitle,
        updatedAt: now
      }),
      optimisticMessages
        ? Promise.resolve(optimisticMessages)
        : db.messages.where('topicId').equals(topic.id).sortBy('createdAt')
    ])

    await startAssistantStream({
      assistant,
      topicId: topic.id,
      historyMessages: existingTopicMessages,
      latestUserQuery: cleanedMessage,
      allSkills: state.skills,
      extraSkill: triggeredSkill,
      webSearchEnabled:
        options?.webSearchEnabled !== undefined
          ? options.webSearchEnabled
          : Boolean(assistant.webSearchEnabled),
      set
    })
  },

  stopStreaming: async () => {
    const runtime = activeStream
    if (!runtime) return

    runtime.settled = true
    if (runtime.flushTimer !== null) {
      clearTimeout(runtime.flushTimer)
      runtime.flushTimer = null
    }
    if (runtime.rafId !== null) {
      cancelAnimationFrame(runtime.rafId)
      runtime.rafId = null
    }
    runtime.unsubscribe()
    activeStream = null

    await window.api.chatAbort(runtime.reqId)

    const cleanedTools = runtime.toolEvents.map((te) =>
      te.status === 'running' ? { ...te, status: 'error' as const, result: '用户主动停止' } : te
    )

    const stoppedSnap: MessageVersion = {
      content: runtime.content,
      ...(runtime.reasoning ? { reasoning: runtime.reasoning } : {}),
      modelId: runtime.modelId,
      status: 'stopped',
      ...(cleanedTools.length > 0 ? { toolEvents: cleanedTools } : {}),
      ...(runtime.ragSources && runtime.ragSources.length > 0
        ? { ragSources: runtime.ragSources }
        : {}),
      ...(runtime.webSources && runtime.webSources.length > 0
        ? { webSources: runtime.webSources }
        : {}),
      ...(runtime.usage ? { usage: runtime.usage } : {}),
      ...(runtime.reasoningApplied ? { reasoningApplied: runtime.reasoningApplied } : {}),
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      createdAt: Date.now()
    }

    let versionPatch: Pick<Message, 'versions' | 'activeVersionIndex'> = {}
    if (runtime.baseVersions && runtime.baseVersions.length > 0) {
      if (runtime.continueVersionIndex !== undefined) {
        const nextVersions = runtime.baseVersions.map((v, idx) =>
          idx === runtime.continueVersionIndex ? stoppedSnap : v
        )
        versionPatch = {
          versions: nextVersions,
          activeVersionIndex: runtime.continueVersionIndex
        }
      } else {
        const nextVersions = [...runtime.baseVersions, stoppedSnap]
        versionPatch = {
          versions: nextVersions,
          activeVersionIndex: nextVersions.length - 1
        }
      }
    }

    const patch: Partial<Message> = {
      content: runtime.content,
      status: 'stopped',
      ...(runtime.reasoning ? { reasoning: runtime.reasoning } : {}),
      ...(cleanedTools.length > 0 ? { toolEvents: cleanedTools } : {}),
      ...(runtime.ragSources && runtime.ragSources.length > 0
        ? { ragSources: runtime.ragSources }
        : {}),
      ...(runtime.webSources && runtime.webSources.length > 0
        ? { webSources: runtime.webSources }
        : {}),
      ...(runtime.usage ? { usage: runtime.usage } : {}),
      ...(runtime.reasoningApplied ? { reasoningApplied: runtime.reasoningApplied } : {}),
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      ...versionPatch
    }

    await db.messages.update(runtime.messageId, patch)

    set((state) => ({
      streamingMessageId: null,
      streamingTopicId: null,
      pendingApproval: null,
      messages:
        state.currentTopicId === runtime.topicId
          ? state.messages.map((m) => (m.id === runtime.messageId ? { ...m, ...patch } : m))
          : state.messages
    }))
  },

  respondToolApproval: async (decision) => {
    const req = get().pendingApproval
    if (!req) return
    set({ pendingApproval: null })
    await window.api.respondToolApproval(req.approvalId, decision)
  },

  regenerateLastReply: async () => {
    const state = get()
    if (activeStream) {
      await get().stopStreaming()
    }

    const assistant = state.assistants.find((a) => a.id === state.currentAssistantId)
    const topicId = state.currentTopicId
    if (!assistant || !topicId) return

    const topicMessages = await db.messages.where('topicId').equals(topicId).sortBy('createdAt')
    if (topicMessages.length === 0) return

    const lastMsg = topicMessages[topicMessages.length - 1]
    const baseMessages = lastMsg.role === 'assistant' ? topicMessages.slice(0, -1) : topicMessages

    const lastUserMsg = [...baseMessages]
      .reverse()
      .find((m) => m.role === 'user' && (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0))
    if (!lastUserMsg) return

    const { triggeredSkill, cleanedMessage } = extractSlashSkill(lastUserMsg.content, state.skills)

    // 保留旧回复版本历史，支持在消息底部左右切换查看
    let existingTarget: Message | undefined
    let previousVersions: MessageVersion[] | undefined
    if (lastMsg.role === 'assistant') {
      previousVersions =
        lastMsg.versions && lastMsg.versions.length > 0
          ? [...lastMsg.versions]
          : [toMessageVersion(lastMsg)]
      existingTarget = lastMsg
    }

    await startAssistantStream({
      assistant,
      topicId,
      historyMessages: baseMessages,
      latestUserQuery: cleanedMessage,
      allSkills: state.skills,
      extraSkill: triggeredSkill,
      webSearchEnabled: Boolean(assistant.webSearchEnabled),
      existingTarget,
      previousVersions,
      set
    })
  },

  continueLastReply: async () => {
    const state = get()
    if (activeStream) {
      await get().stopStreaming()
    }

    const assistant = state.assistants.find((a) => a.id === state.currentAssistantId)
    const topicId = state.currentTopicId
    if (!assistant || !topicId) return

    const topicMessages = await db.messages.where('topicId').equals(topicId).sortBy('createdAt')
    if (topicMessages.length === 0) return

    const lastMsg = topicMessages[topicMessages.length - 1]
    if (lastMsg.role !== 'assistant' || !lastMsg.content.trim()) return

    const baseMessages = topicMessages.slice(0, -1)
    const lastUserMsg = [...baseMessages]
      .reverse()
      .find((m) => m.role === 'user' && (m.content.trim().length > 0 || (m.attachments?.length ?? 0) > 0))
    if (!lastUserMsg) return

    const { triggeredSkill, cleanedMessage } = extractSlashSkill(lastUserMsg.content, state.skills)

    await startAssistantStream({
      assistant,
      topicId,
      historyMessages: topicMessages,
      latestUserQuery: cleanedMessage,
      allSkills: state.skills,
      extraSkill: triggeredSkill,
      webSearchEnabled: Boolean(assistant.webSearchEnabled),
      existingTarget: lastMsg,
      continueMode: true,
      set
    })
  },

  switchMessageVersion: async (messageId, versionIndex) => {
    const target = get().messages.find((m) => m.id === messageId) ?? (await db.messages.get(messageId))
    if (!target || !target.versions || versionIndex < 0 || versionIndex >= target.versions.length) {
      return
    }
    const ver = target.versions[versionIndex]
    const patch: Partial<Message> = {
      content: ver.content,
      reasoning: ver.reasoning,
      modelId: ver.modelId,
      status: ver.status,
      errorText: ver.errorText,
      toolEvents: ver.toolEvents,
      ragSources: ver.ragSources,
      webSources: ver.webSources,
      usage: ver.usage,
      reasoningApplied: ver.reasoningApplied,
      plan: ver.plan,
      activeVersionIndex: versionIndex
    }
    await db.messages.update(messageId, patch)
    set((state) => ({
      messages: state.messages.map((m) => (m.id === messageId ? { ...m, ...patch } : m))
    }))
  }
}))

async function startAssistantStream(args: {
  assistant: Assistant
  topicId: string
  historyMessages: Message[]
  latestUserQuery: string
  allSkills: Skill[]
  extraSkill?: Skill | null
  webSearchEnabled: boolean
  existingTarget?: Message
  previousVersions?: MessageVersion[]
  continueMode?: boolean
  set: (partial: Partial<AppState> | ((state: AppState) => Partial<AppState>)) => void
}): Promise<void> {
  const {
    assistant,
    topicId,
    historyMessages,
    latestUserQuery,
    allSkills,
    extraSkill,
    webSearchEnabled,
    existingTarget,
    previousVersions,
    continueMode = false,
    set
  } = args

  const activeSkills: Skill[] = []
  const seenSkillIds = new Set<string>()
  if (extraSkill) {
    activeSkills.push(extraSkill)
    seenSkillIds.add(extraSkill.id)
  }
  for (const sid of assistant.skillIds ?? []) {
    if (seenSkillIds.has(sid)) continue
    const found = allSkills.find((s) => s.id === sid)
    if (found) {
      activeSkills.push(found)
      seenSkillIds.add(sid)
    }
  }
  const skillsBlock = buildSkillsContextBlock(activeSkills)

  let ragContextBlock = ''
  let ragSources: RagSource[] | undefined = continueMode ? existingTarget?.ragSources : undefined

  if (
    !continueMode &&
    assistant.kbEnabled &&
    Array.isArray(assistant.kbIds) &&
    assistant.kbIds.length > 0
  ) {
    const boundChunks = await db.chunks.where('kbId').anyOf(assistant.kbIds).toArray()
    if (boundChunks.length > 0) {
      const ragResult = await window.api.retrieveRag({
        query: latestUserQuery,
        chunks: boundChunks,
        topK: assistant.kbTopK ?? 5,
        maxContextChars: 3000
      })
      ragContextBlock = ragResult.contextBlock
      if (ragResult.sources.length > 0) {
        ragSources = ragResult.sources
      }
    }
  }

  const promptSections = [assistant.systemPrompt.trim(), skillsBlock, ragContextBlock].filter(
    (s) => s.length > 0
  )
  const effectiveSystemPrompt = promptSections.join('\n\n')

  const isReplacingExisting = Boolean(existingTarget)
  const initialContent = continueMode && existingTarget ? existingTarget.content : ''
  const initialReasoning = continueMode && existingTarget?.reasoning ? existingTarget.reasoning : ''
  const initialTools = continueMode && existingTarget?.toolEvents ? [...existingTarget.toolEvents] : []
  const initialWeb = continueMode && existingTarget?.webSources ? [...existingTarget.webSources] : undefined

  const baseVersions = continueMode
    ? existingTarget?.versions
    : previousVersions
  const continueVersionIndex =
    continueMode && existingTarget?.versions && existingTarget.versions.length > 0
      ? Math.min(
          existingTarget.versions.length - 1,
          existingTarget.activeVersionIndex ?? existingTarget.versions.length - 1
        )
      : undefined

  const assistantMessage: Message = existingTarget
    ? {
        ...existingTarget,
        content: initialContent,
        reasoning: initialReasoning || undefined,
        toolEvents: initialTools.length > 0 ? initialTools : undefined,
        ragSources,
        webSources: initialWeb,
        modelId: assistant.modelId,
        status: 'streaming',
        errorText: undefined,
        ...(baseVersions ? { versions: baseVersions } : {}),
        ...(continueVersionIndex !== undefined
          ? { activeVersionIndex: continueVersionIndex }
          : baseVersions
            ? { activeVersionIndex: baseVersions.length }
            : {})
      }
    : {
        id: createId('msg'),
        topicId,
        role: 'assistant',
        content: '',
        modelId: assistant.modelId,
        status: 'streaming',
        ...(ragSources ? { ragSources } : {}),
        createdAt: Date.now()
      }

  await db.messages.put(assistantMessage)

  set((state) => ({
    streamingMessageId: assistantMessage.id,
    streamingTopicId: topicId,
    messages:
      state.currentTopicId === topicId
        ? isReplacingExisting
          ? state.messages.map((m) => (m.id === assistantMessage.id ? assistantMessage : m))
          : [...state.messages, assistantMessage]
        : state.messages
  }))

  const reqId = createId('req')
  const contextMessages = continueMode && existingTarget
    ? [
        ...buildContextMessages(
          effectiveSystemPrompt,
          historyMessages.slice(0, -1),
          assistant.contextCount
        ),
        { role: 'assistant' as const, content: existingTarget.content },
        {
          role: 'user' as const,
          content: '请紧接你上一条尚未说完的内容继续往下写，直接从中断处续接，不要重复前面已经输出的部分。'
        }
      ]
    : buildContextMessages(
        effectiveSystemPrompt,
        historyMessages,
        assistant.contextCount,
        assistantMessage.id
      )

  const runtime: StreamRuntime = {
    reqId,
    topicId,
    messageId: assistantMessage.id,
    modelId: assistant.modelId,
    unsubscribe: () => {},
    content: initialContent,
    reasoning: initialReasoning,
    toolEvents: initialTools,
    ragSources,
    webSources: initialWeb,
    baseVersions,
    continueVersionIndex,
    rafId: null,
    flushTimer: null,
    settled: false
  }

  const flushViewImmediate = (): void => {
    if (runtime.flushTimer !== null) {
      clearTimeout(runtime.flushTimer)
      runtime.flushTimer = null
    }
    if (runtime.rafId !== null) {
      cancelAnimationFrame(runtime.rafId)
      runtime.rafId = null
    }
    const snapshotTools = runtime.toolEvents.length > 0 ? [...runtime.toolEvents] : undefined
    const snapshotReasoning = runtime.reasoning || undefined
    const snapshotWeb =
      runtime.webSources && runtime.webSources.length > 0 ? [...runtime.webSources] : undefined
    set((state) => ({
      messages:
        state.currentTopicId === topicId
          ? state.messages.map((m) =>
              m.id === runtime.messageId
                ? {
                    ...m,
                    content: runtime.content,
                    reasoning: snapshotReasoning,
                    toolEvents: snapshotTools,
                    ...(runtime.reasoningApplied
                      ? { reasoningApplied: runtime.reasoningApplied }
                      : {}),
                    ...(runtime.plan ? { plan: runtime.plan } : {}),
                    ...(snapshotWeb ? { webSources: snapshotWeb } : {})
                  }
                : m
            )
          : state.messages
    }))
  }

  // 性能优化：65ms 节流合并流式增量（~15fps），避免 60fps 重复解析长文 Markdown AST 占满 CPU
  const scheduleViewFlush = (): void => {
    if (runtime.flushTimer !== null || runtime.rafId !== null) return
    runtime.flushTimer = setTimeout(() => {
      runtime.flushTimer = null
      if (runtime.settled) return
      runtime.rafId = requestAnimationFrame(() => {
        runtime.rafId = null
        if (!runtime.settled) {
          flushViewImmediate()
        }
      })
    }, 65)
  }

  const finalize = async (status: 'done' | 'stopped' | 'error', errorText?: string) => {
    if (runtime.settled) return
    runtime.settled = true
    if (runtime.flushTimer !== null) {
      clearTimeout(runtime.flushTimer)
      runtime.flushTimer = null
    }
    if (runtime.rafId !== null) {
      cancelAnimationFrame(runtime.rafId)
      runtime.rafId = null
    }
    runtime.unsubscribe()
    if (activeStream?.reqId === reqId) {
      activeStream = null
    }

    const finalSnap: MessageVersion = {
      content: runtime.content,
      ...(runtime.reasoning ? { reasoning: runtime.reasoning } : {}),
      modelId: runtime.modelId,
      status,
      ...(errorText ? { errorText } : {}),
      ...(runtime.toolEvents.length > 0 ? { toolEvents: [...runtime.toolEvents] } : {}),
      ...(runtime.ragSources && runtime.ragSources.length > 0
        ? { ragSources: runtime.ragSources }
        : {}),
      ...(runtime.webSources && runtime.webSources.length > 0
        ? { webSources: runtime.webSources }
        : {}),
      ...(runtime.usage ? { usage: runtime.usage } : {}),
      ...(runtime.reasoningApplied ? { reasoningApplied: runtime.reasoningApplied } : {}),
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      createdAt: Date.now()
    }

    let versionPatch: Pick<Message, 'versions' | 'activeVersionIndex'> = {}
    if (runtime.baseVersions && runtime.baseVersions.length > 0) {
      if (runtime.continueVersionIndex !== undefined) {
        const nextVersions = runtime.baseVersions.map((v, idx) =>
          idx === runtime.continueVersionIndex ? finalSnap : v
        )
        versionPatch = {
          versions: nextVersions,
          activeVersionIndex: runtime.continueVersionIndex
        }
      } else {
        const nextVersions = [...runtime.baseVersions, finalSnap]
        versionPatch = {
          versions: nextVersions,
          activeVersionIndex: nextVersions.length - 1
        }
      }
    }

    const patch: Partial<Message> = {
      content: runtime.content,
      status,
      ...(runtime.reasoning ? { reasoning: runtime.reasoning } : {}),
      ...(runtime.toolEvents.length > 0 ? { toolEvents: [...runtime.toolEvents] } : {}),
      ...(runtime.ragSources && runtime.ragSources.length > 0
        ? { ragSources: runtime.ragSources }
        : {}),
      ...(runtime.webSources && runtime.webSources.length > 0
        ? { webSources: runtime.webSources }
        : {}),
      ...(runtime.usage ? { usage: runtime.usage } : {}),
      ...(runtime.reasoningApplied ? { reasoningApplied: runtime.reasoningApplied } : {}),
      ...(runtime.plan ? { plan: runtime.plan } : {}),
      ...(errorText ? { errorText } : {}),
      ...versionPatch
    }
    await db.messages.update(runtime.messageId, patch)

    const updatedAt = Date.now()
    await db.topics.update(topicId, { updatedAt })

    set((state) => ({
      streamingMessageId:
        state.streamingMessageId === runtime.messageId ? null : state.streamingMessageId,
      streamingTopicId:
        state.streamingMessageId === runtime.messageId ? null : state.streamingTopicId,
      pendingApproval: state.pendingApproval?.reqId === reqId ? null : state.pendingApproval,
      topics: sortTopics(
        state.topics.map((t) => (t.id === topicId ? { ...t, updatedAt } : t))
      ),
      messages:
        state.currentTopicId === topicId
          ? state.messages.map((m) => (m.id === runtime.messageId ? { ...m, ...patch } : m))
          : state.messages
    }))
  }

  let lastDbFlushTime = 0
  const maybeFlushDb = (): void => {
    const now = Date.now()
    if (now - lastDbFlushTime > 1500) {
      lastDbFlushTime = now
      void db.messages.update(runtime.messageId, {
        content: runtime.content,
        ...(runtime.reasoning ? { reasoning: runtime.reasoning } : {}),
        ...(runtime.toolEvents.length > 0 ? { toolEvents: [...runtime.toolEvents] } : {})
      })
    }
  }

  runtime.unsubscribe = window.api.onChatChunk(reqId, (event: ChatChunkEvent) => {
    if (runtime.settled) return

    if (event.type === 'delta') {
      runtime.content += event.content
      scheduleViewFlush()
      maybeFlushDb()
      return
    }

    if (event.type === 'reasoning') {
      runtime.reasoning += event.content
      scheduleViewFlush()
      maybeFlushDb()
      return
    }

    if (event.type === 'web-sources') {
      runtime.webSources = event.sources
      flushViewImmediate()
      void db.messages.update(runtime.messageId, { webSources: event.sources })
      return
    }

    if (event.type === 'plan-update') {
      runtime.plan = event.plan
      flushViewImmediate()
      void db.messages.update(runtime.messageId, { plan: event.plan })
      return
    }

    if (event.type === 'tool-approval-request') {
      flushViewImmediate()
      set({ pendingApproval: event.request })
      return
    }

    if (event.type === 'tool-call') {
      runtime.toolEvents = [...runtime.toolEvents, event.toolCall]
      flushViewImmediate()
      void db.messages.update(runtime.messageId, { toolEvents: [...runtime.toolEvents] })
      return
    }

    if (event.type === 'tool-result') {
      runtime.toolEvents = runtime.toolEvents.map((te) =>
        te.id === event.id
          ? {
              ...te,
              status: event.status,
              result: event.result,
              ...(event.diffPreview ? { diffPreview: event.diffPreview } : {}),
              ...(event.screenshotDataUrl ? { screenshotDataUrl: event.screenshotDataUrl } : {})
            }
          : te
      )
      flushViewImmediate()
      void db.messages.update(runtime.messageId, { toolEvents: [...runtime.toolEvents] })
      return
    }

    if (event.type === 'usage') {
      runtime.usage = event.usage
      return
    }

    if (event.type === 'meta') {
      if (event.reasoningApplied) {
        runtime.reasoningApplied = event.reasoningApplied
        flushViewImmediate()
        void db.messages.update(runtime.messageId, { reasoningApplied: event.reasoningApplied })
      }
      return
    }

    if (event.type === 'done') {
      void finalize('done')
      return
    }

    if (event.type === 'stopped') {
      void finalize('stopped')
      return
    }

    if (event.type === 'error') {
      void finalize('error', event.error)
    }
  })

  activeStream = runtime

  const normalizedWorkspaces = Array.from(
    new Set(
      [
        ...(Array.isArray(assistant.workspacePaths) ? assistant.workspacePaths : []),
        ...(assistant.workspacePath ? [assistant.workspacePath] : [])
      ]
        .map((p) => p.trim())
        .filter((p) => p.length > 0)
    )
  )

  try {
    await window.api.chatStream(reqId, {
      providerId: assistant.providerId,
      modelId: assistant.modelId,
      assistantId: assistant.id,
      topicId,
      messages: contextMessages,
      temperature: assistant.temperature,
      topP: assistant.topP,
      reasoningEffort: normalizeReasoningEffort(assistant.reasoningEffort),
      toolsEnabled: Boolean(assistant.toolsEnabled),
      workspacePath: normalizedWorkspaces[0] ?? '',
      workspacePaths: normalizedWorkspaces,
      allowShell: Boolean(assistant.allowShell),
      webSearchEnabled,
      browserEnabled: Boolean(assistant.browserEnabled),
      latestUserQuery,
      mcpServerIds: assistant.mcpServerIds ?? []
    })
  } catch (err) {
    const errText = err instanceof Error ? err.message : String(err)
    await finalize('error', `IPC 通信失败：${errText}`)
  }
}
