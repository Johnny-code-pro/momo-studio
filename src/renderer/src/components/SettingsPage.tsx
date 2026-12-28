import React, { useCallback, useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  BarChart3,
  Check,
  Cloud,
  Cpu,
  Download,
  ExternalLink,
  Globe,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
  Zap
} from 'lucide-react'
import { db } from '../../../db'
import { useAppStore } from '../../../store/useAppStore'
import type {
  FontScale,
  LocalGpuConfig,
  LocalHardwareInfo,
  LocalPortDiagnosticsReport,
  NetworkProxyConfig,
  PermissionMode,
  PortCheckResult,
  Provider,
  ProviderType,
  ProxyMode,
  ThemeMode,
  WebDavConfig
} from '../../../types'
import {
  isEmbeddingOrRerankModel,
  PROVIDER_PRESETS,
  type ProviderPreset
} from '../../../utils/providerPresets'
import {
  aggregateTokenUsage,
  formatCnyCost,
  formatTokenCount,
  type TokenUsageSummary
} from '../../../utils/tokenStats'
import { ConfirmDialog } from './ConfirmDialog'
import { PERMISSION_MODE_META } from './TitleBar'

interface StatusNotice {
  kind: 'success' | 'error' | 'info'
  text: string
  detail?: string
}

function createProviderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `prov_${crypto.randomUUID()}`
  }
  return `prov_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
}

export function SettingsPage(): React.JSX.Element {
  const {
    providers,
    systemPaths,
    theme,
    fontScale,
    permissionMode,
    appVersion,
    updateConfig,
    updateStatus,
    webdavConfig,
    proxyConfig,
    localGpuConfig,
    saveProvider,
    deleteProvider,
    setTheme,
    setFontScale,
    setPermissionMode,
    saveUpdateConfig,
    saveWebDavConfig,
    saveProxyConfig,
    saveLocalGpuConfig,
    buildBackupJson,
    restoreBackupJson,
    checkForUpdates,
    downloadUpdate,
    installUpdateNow,
    setActiveView
  } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      systemPaths: s.systemPaths,
      theme: s.theme,
      fontScale: s.fontScale,
      permissionMode: s.permissionMode,
      appVersion: s.appVersion,
      updateConfig: s.updateConfig,
      updateStatus: s.updateStatus,
      webdavConfig: s.webdavConfig,
      proxyConfig: s.proxyConfig,
      localGpuConfig: s.localGpuConfig,
      saveProvider: s.saveProvider,
      deleteProvider: s.deleteProvider,
      setTheme: s.setTheme,
      setFontScale: s.setFontScale,
      setPermissionMode: s.setPermissionMode,
      saveUpdateConfig: s.saveUpdateConfig,
      saveWebDavConfig: s.saveWebDavConfig,
      saveProxyConfig: s.saveProxyConfig,
      saveLocalGpuConfig: s.saveLocalGpuConfig,
      buildBackupJson: s.buildBackupJson,
      restoreBackupJson: s.restoreBackupJson,
      checkForUpdates: s.checkForUpdates,
      downloadUpdate: s.downloadUpdate,
      installUpdateNow: s.installUpdateNow,
      setActiveView: s.setActiveView
    }))
  )

  const [tab, setTab] = useState<
    'providers' | 'gpu' | 'usage' | 'permission' | 'backup' | 'general'
  >('providers')
  const [selectedId, setSelectedId] = useState<string>(providers[0]?.id ?? '')
  const [showPresetMarket, setShowPresetMarket] = useState(false)
  const [webdavDraft, setWebdavDraft] = useState<WebDavConfig>(webdavConfig)
  const [backupNotice, setBackupNotice] = useState<StatusNotice | null>(null)
  const [backupBusy, setBackupBusy] = useState(false)

  const [name, setName] = useState('')
  const [type, setType] = useState<ProviderType>('openai-compatible')
  const [baseURL, setBaseURL] = useState('')
  const [apiKey, setApiKey] = useState('')
  const [models, setModels] = useState<string[]>([])
  const [showKey, setShowKey] = useState(false)
  const [manualModel, setManualModel] = useState('')

  const [testing, setTesting] = useState(false)
  const [fetchingModels, setFetchingModels] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState<StatusNotice | null>(null)
  const [confirmFullAutoOpen, setConfirmFullAutoOpen] = useState(false)
  const [confirmDeleteProviderOpen, setConfirmDeleteProviderOpen] = useState(false)
  const [pendingRestorePayload, setPendingRestorePayload] = useState<{
    source: string
    rawJson: string
  } | null>(null)

  const [feedUrlDraft, setFeedUrlDraft] = useState(updateConfig.feedUrl)
  const [autoCheckDraft, setAutoCheckDraft] = useState(updateConfig.autoCheck)
  const [updateSavedTip, setUpdateSavedTip] = useState('')
  const [minimizeToTrayDraft, setMinimizeToTrayDraft] = useState(true)
  const [globalShortcutDraft, setGlobalShortcutDraft] = useState('Alt+Space')
  const [selectionEnabledDraft, setSelectionEnabledDraft] = useState(true)
  const [selectionShortcutDraft, setSelectionShortcutDraft] = useState('Alt+Q')
  const [desktopTip, setDesktopTip] = useState('')
  const [desktopErr, setDesktopErr] = useState('')

  const [proxyDraft, setProxyDraft] = useState<NetworkProxyConfig>(proxyConfig)
  const [proxyTesting, setProxyTesting] = useState(false)
  const [proxyNotice, setProxyNotice] = useState<StatusNotice | null>(null)
  const [portScanning, setPortScanning] = useState(false)
  const [portReport, setPortReport] = useState<LocalPortDiagnosticsReport | null>(null)
  const [customPortInput, setCustomPortInput] = useState('3000')
  const [customPortResult, setCustomPortResult] = useState<PortCheckResult | null>(null)
  const [customPortChecking, setCustomPortChecking] = useState(false)

  const [usageSummary, setUsageSummary] = useState<TokenUsageSummary | null>(null)
  const [usageLoading, setUsageLoading] = useState(false)

  const [hwInfo, setHwInfo] = useState<LocalHardwareInfo | null>(null)
  const [hwLoading, setHwLoading] = useState(false)
  const [gpuDraft, setGpuDraft] = useState<LocalGpuConfig>(localGpuConfig)
  const [gpuNotice, setGpuNotice] = useState<StatusNotice | null>(null)
  const [pullingModel, setPullingModel] = useState<string | null>(null)

  const selectedProvider = providers.find((p) => p.id === selectedId) ?? null

  const refreshHardware = useCallback(async (force = false): Promise<void> => {
    setHwLoading(true)
    try {
      const info = await window.api.getLocalHardwareInfo(force)
      setHwInfo(info)
    } finally {
      setHwLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'gpu') {
      void refreshHardware(false)
    }
  }, [tab, refreshHardware])

  useEffect(() => {
    setGpuDraft(localGpuConfig)
  }, [localGpuConfig])

  const refreshUsageStats = useCallback(async (): Promise<void> => {
    setUsageLoading(true)
    try {
      const allMessages = await db.messages.toArray()
      setUsageSummary(aggregateTokenUsage(allMessages))
    } finally {
      setUsageLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'usage') {
      void refreshUsageStats()
    }
  }, [tab, refreshUsageStats])

  useEffect(() => {
    setProxyDraft(proxyConfig)
  }, [proxyConfig])

  useEffect(() => {
    setFeedUrlDraft(updateConfig.feedUrl)
    setAutoCheckDraft(updateConfig.autoCheck)
  }, [updateConfig])

  useEffect(() => {
    setWebdavDraft(webdavConfig)
  }, [webdavConfig])

  useEffect(() => {
    void window.api.getDesktopBehaviorConfig().then((cfg) => {
      setMinimizeToTrayDraft(cfg.minimizeToTray)
      setGlobalShortcutDraft(cfg.globalShortcut)
      setSelectionEnabledDraft(cfg.selectionEnabled !== false)
      setSelectionShortcutDraft(cfg.selectionShortcut || 'Alt+Q')
    })
  }, [])

  useEffect(() => {
    if (!selectedId && providers.length > 0) {
      setSelectedId(providers[0].id)
    } else if (selectedId && !providers.some((p) => p.id === selectedId) && providers.length > 0) {
      setSelectedId(providers[0].id)
    }
  }, [providers, selectedId])

  useEffect(() => {
    if (!selectedProvider) return
    setName(selectedProvider.name)
    setType(selectedProvider.type)
    setBaseURL(selectedProvider.baseURL)
    setApiKey(selectedProvider.apiKey)
    setModels(selectedProvider.models)
    setShowKey(false)
    setNotice(null)
  }, [selectedProvider])

  const buildDraftProvider = (): Provider => ({
    id: selectedProvider?.id ?? createProviderId(),
    name: name.trim() || '未命名服务商',
    type,
    baseURL: baseURL.trim(),
    apiKey: apiKey.trim(),
    models
  })

  const handleAddFromPreset = async (preset: ProviderPreset): Promise<void> => {
    const newProvider: Provider = {
      id: createProviderId(),
      name: preset.name,
      type: preset.type,
      baseURL: preset.baseURL,
      apiKey: '',
      models: [...preset.models]
    }
    await saveProvider(newProvider)
    setSelectedId(newProvider.id)
    setShowPresetMarket(false)
    setNotice({
      kind: 'info',
      text: `已一键添加「${preset.name}」（${preset.hint}），填入 API Key 后即可使用。`
    })
  }

  const handleSave = async (): Promise<void> => {
    setSaving(true)
    try {
      const draft = buildDraftProvider()
      await saveProvider(draft)
      setSelectedId(draft.id)
      setNotice({ kind: 'success', text: '配置已安全保存至主进程 electron-store。' })
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (): Promise<void> => {
    if (!selectedProvider) return
    if (providers.length <= 1) {
      setNotice({ kind: 'error', text: '至少保留一个模型服务商配置。' })
      return
    }
    setConfirmDeleteProviderOpen(true)
  }

  const handleConfirmDeleteProvider = async (): Promise<void> => {
    if (!selectedProvider) return
    const targetName = selectedProvider.name
    setConfirmDeleteProviderOpen(false)
    await deleteProvider(selectedProvider.id)
    setNotice({ kind: 'info', text: `已删除服务商「${targetName}」。` })
  }

  const handleTestConnection = async (): Promise<void> => {
    setTesting(true)
    setNotice(null)
    try {
      const result = await window.api.testConnection({
        baseURL: baseURL.trim(),
        apiKey: apiKey.trim(),
        type
      })
      if (result.ok) {
        setNotice({ kind: 'success', text: result.message })
      } else {
        setNotice({
          kind: 'error',
          text: result.status
            ? `连接失败（HTTP ${result.status}，耗时 ${result.latencyMs}ms）`
            : `连接失败（耗时 ${result.latencyMs}ms）`,
          detail: result.rawError || result.message
        })
      }
    } finally {
      setTesting(false)
    }
  }

  const handleFetchModels = async (): Promise<void> => {
    setFetchingModels(true)
    setNotice(null)
    try {
      const result = await window.api.fetchModels({
        baseURL: baseURL.trim(),
        apiKey: apiKey.trim(),
        type
      })
      if (result.ok) {
        const fetchedAll = result.models
        const fetchedChat = fetchedAll.filter((m) => !isEmbeddingOrRerankModel(m))
        const filteredEmbedCount = fetchedAll.length - fetchedChat.length
        const fetchedSet = new Set(fetchedAll)
        const staleModels = models.filter((m) => !fetchedSet.has(m))

        // 以接口真实返回为准同步，不再静默保留接口已不提供的失效 ID
        const syncedModels = fetchedChat.length > 0 ? fetchedChat : fetchedAll
        setModels(syncedModels)
        const draft: Provider = { ...buildDraftProvider(), models: syncedModels }
        await saveProvider(draft)

        const notes: string[] = [`已同步接口返回的 ${syncedModels.length} 个对话模型并保存`]
        if (filteredEmbedCount > 0) {
          notes.push(`已自动过滤 ${filteredEmbedCount} 个向量/重排模型（可在知识库设置中填写）`)
        }
        if (staleModels.length > 0) {
          notes.push(`已移除 ${staleModels.length} 个接口未提供的旧模型：${staleModels.join(', ')}`)
        }
        setNotice({
          kind: staleModels.length > 0 ? 'info' : 'success',
          text: notes.join('；')
        })
      } else {
        setNotice({
          kind: 'error',
          text: result.status
            ? `获取模型列表失败（HTTP ${result.status}）`
            : '获取模型列表失败',
          detail: result.rawError || result.message
        })
      }
    } finally {
      setFetchingModels(false)
    }
  }

  const handleAddManualModel = async (): Promise<void> => {
    const id = manualModel.trim()
    if (!id) return
    if (isEmbeddingOrRerankModel(id)) {
      setNotice({
        kind: 'error',
        text: `「${id}」属于向量/重排模型，不支持对话补全，请前往「知识库」页面的 Embedding 配置中填写。`
      })
      return
    }
    const nextModels = Array.from(new Set([...models, id]))
    setModels(nextModels)
    setManualModel('')
    if (selectedProvider) {
      await saveProvider({ ...buildDraftProvider(), models: nextModels })
    }
  }

  const handleRemoveModel = async (modelToRemove: string): Promise<void> => {
    const nextModels = models.filter((m) => m !== modelToRemove)
    setModels(nextModels)
    if (selectedProvider) {
      await saveProvider({ ...buildDraftProvider(), models: nextModels })
    }
  }

  const handleSaveUpdateConfig = async (): Promise<void> => {
    await saveUpdateConfig({ feedUrl: feedUrlDraft, autoCheck: autoCheckDraft })
    setUpdateSavedTip('更新配置已保存')
    window.setTimeout(() => setUpdateSavedTip(''), 2200)
  }

  const handleSaveDesktopBehavior = async (): Promise<void> => {
    setDesktopTip('')
    setDesktopErr('')
    const res = await window.api.saveDesktopBehaviorConfig({
      minimizeToTray: minimizeToTrayDraft,
      globalShortcut: globalShortcutDraft.trim(),
      selectionEnabled: selectionEnabledDraft,
      selectionShortcut: selectionShortcutDraft.trim()
    })
    if (!res.shortcutOk && res.shortcutError) {
      setDesktopErr(res.shortcutError)
    } else {
      setDesktopTip('托盘、主窗口与全局划词快捷键已即时生效 ✓')
      window.setTimeout(() => setDesktopTip(''), 2600)
    }
  }

  const handleSaveProxy = async (): Promise<void> => {
    setProxyNotice(null)
    await saveProxyConfig(proxyDraft)
    setProxyNotice({
      kind: 'success',
      text:
        proxyDraft.mode === 'custom'
          ? `自定义代理已生效：${proxyDraft.url.trim() || '（未填地址将按直连处理）'}`
          : proxyDraft.mode === 'direct'
            ? '已切换为全局直连模式（绕过系统代理）'
            : '已切换为跟随系统代理模式'
    })
  }

  const handleTestProxy = async (): Promise<void> => {
    setProxyTesting(true)
    setProxyNotice(null)
    try {
      const res = await window.api.testProxy(proxyDraft)
      setProxyNotice({
        kind: res.ok ? 'success' : 'error',
        text: res.ok
          ? `${res.message}（延迟 ${res.latencyMs}ms）`
          : `代理连通失败（${res.latencyMs}ms）：${res.message}`
      })
    } finally {
      setProxyTesting(false)
    }
  }

  const handleScanLocalPorts = async (): Promise<void> => {
    setPortScanning(true)
    try {
      const report = await window.api.scanLocalPorts()
      setPortReport(report)
    } finally {
      setPortScanning(false)
    }
  }

  const handleCheckCustomPort = async (): Promise<void> => {
    const portNum = Number(customPortInput.trim())
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setCustomPortResult({
        host: '127.0.0.1',
        port: 0,
        inUse: false,
        bindable: false,
        latencyMs: 0,
        message: '请输入 1 ~ 65535 之间的有效整数端口号。'
      })
      return
    }
    setCustomPortChecking(true)
    try {
      const res = await window.api.checkLocalPort(portNum, '127.0.0.1')
      setCustomPortResult(res)
    } finally {
      setCustomPortChecking(false)
    }
  }

  const handleSaveGpuConfig = async (): Promise<void> => {
    setGpuNotice(null)
    await saveLocalGpuConfig(gpuDraft)
    setGpuNotice({
      kind: 'success',
      text: '本地显卡算力策略已保存并即时生效。'
    })
  }

  const handlePullOllamaModel = async (modelName: string): Promise<void> => {
    setPullingModel(modelName)
    setGpuNotice({ kind: 'info', text: `正在通知本机 Ollama 拉取模型「${modelName}」，请稍候...` })
    try {
      const res = await window.api.pullOllamaModel(modelName)
      setGpuNotice({ kind: res.ok ? 'success' : 'error', text: res.message })
      if (res.ok) {
        await refreshHardware(true)
      }
    } finally {
      setPullingModel(null)
    }
  }

  const handleExportLocalBackup = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      const json = await buildBackupJson()
      const saved = await window.api.exportJsonBackup(json)
      if (saved) {
        setBackupNotice({ kind: 'success', text: `本地备份已导出至：${saved}` })
      }
    } finally {
      setBackupBusy(false)
    }
  }

  const handleImportLocalBackup = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      const raw = await window.api.importJsonBackup()
      if (!raw) return
      setPendingRestorePayload({ source: '本地 JSON 备份文件', rawJson: raw })
    } finally {
      setBackupBusy(false)
    }
  }

  const handleSaveWebDav = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      await saveWebDavConfig(webdavDraft)
      setBackupNotice({ kind: 'success', text: 'WebDAV 配置已保存。' })
    } finally {
      setBackupBusy(false)
    }
  }

  const handleTestWebDav = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      // P2-5：测试连接绝不覆盖磁盘上已保存的 WebDAV 配置与密码
      const res = await window.api.testWebDav(webdavDraft)
      setBackupNotice({ kind: res.ok ? 'success' : 'error', text: res.message })
    } finally {
      setBackupBusy(false)
    }
  }

  const handlePushWebDav = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      const json = await buildBackupJson()
      const res = await window.api.pushWebDavBackup(webdavDraft, json)
      setBackupNotice({ kind: res.ok ? 'success' : 'error', text: res.message })
    } finally {
      setBackupBusy(false)
    }
  }

  const handlePullWebDav = async (): Promise<void> => {
    setBackupBusy(true)
    setBackupNotice(null)
    try {
      // P2-5：拉取备份前不擅自覆写原 WebDAV 配置；拉取到数据后弹出确认再覆盖/合并本地库
      const res = await window.api.pullWebDavBackup(webdavDraft)
      if (!res.ok || !res.data) {
        setBackupNotice({ kind: 'error', text: res.message })
        return
      }
      setPendingRestorePayload({ source: `WebDAV 云端（${webdavDraft.remotePath}）`, rawJson: res.data })
    } finally {
      setBackupBusy(false)
    }
  }

  const handleConfirmRestoreBackup = async (): Promise<void> => {
    const payload = pendingRestorePayload
    setPendingRestorePayload(null)
    if (!payload) return
    setBackupBusy(true)
    try {
      const restored = await restoreBackupJson(payload.rawJson)
      setBackupNotice({ kind: restored.ok ? 'success' : 'error', text: restored.message })
    } finally {
      setBackupBusy(false)
    }
  }

  return (
    <div className="flex h-full w-full bg-transparent">
      {/* 左侧栏 */}
      <aside className="apple-glass-sidebar flex w-64 shrink-0 flex-col">
        <div className="border-b border-black/[0.06] p-2.5 dark:border-white/[0.07]">
          <div className="apple-segmented grid grid-cols-2 gap-1 rounded-xl p-1">
            <button
              type="button"
              onClick={() => setTab('providers')}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'providers'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              模型服务商
            </button>
            <button
              type="button"
              onClick={() => setTab('permission')}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'permission'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              权限与安全
            </button>
            <button
              type="button"
              onClick={() => setTab('backup')}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'backup'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              备份与同步
            </button>
            <button
              type="button"
              onClick={() => setTab('general')}
              className={`rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'general'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              外观与网络
            </button>
            <button
              type="button"
              onClick={() => setTab('usage')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'usage'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              <BarChart3 className="h-3.5 w-3.5" />
              用量与费用
            </button>
            <button
              type="button"
              onClick={() => setTab('gpu')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-medium transition ${
                tab === 'gpu'
                  ? 'apple-btn-primary'
                  : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
              }`}
            >
              <Cpu className="h-3.5 w-3.5" />
              显卡与算力
            </button>
          </div>
        </div>

        {tab === 'providers' ? (
          <>
            <div className="flex items-center justify-between border-b border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.07]">
              <span className="text-xs font-semibold text-[#6E6E73] dark:text-[#98989D]">
                已添加 ({providers.length})
              </span>
              <button
                type="button"
                onClick={() => setShowPresetMarket((v) => !v)}
                className="apple-btn-primary rounded-lg px-2.5 py-1 text-xs font-medium transition"
              >
                {showPresetMarket ? '关闭预设' : '+ 主流服务商'}
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-2 space-y-1">
              {providers.map((p) => {
                const active = p.id === selectedId && !showPresetMarket
                const configured = p.type === 'ollama' || p.apiKey.trim().length > 0
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setShowPresetMarket(false)
                      setSelectedId(p.id)
                    }}
                    className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition ${
                      active
                        ? 'bg-[#007AFF]/12 text-[#007AFF] ring-1 ring-[#007AFF]/25 dark:bg-[#0A84FF]/20 dark:text-[#64D2FF] dark:ring-[#0A84FF]/35'
                        : 'text-[#3A3A3C] hover:bg-black/[0.045] dark:text-[#E5E5EA] dark:hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-medium">{p.name}</div>
                      <div className="truncate text-[11px] text-[#86868B] dark:text-[#98989D]">
                        {p.models.length} 个模型 ·{' '}
                        {p.type === 'ollama'
                          ? 'Ollama'
                          : p.type === 'anthropic'
                            ? 'Anthropic 原生'
                            : p.type === 'gemini'
                              ? 'Gemini 原生'
                              : 'OpenAI 兼容'}
                      </div>
                    </div>
                    <span
                      title={configured ? '已配置' : '未填 Key'}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        configured ? 'bg-emerald-500' : 'bg-black/20 dark:bg-white/20'
                      }`}
                    />
                  </button>
                )
              })}
            </div>
          </>
        ) : (
          <div className="flex-1 p-4 text-xs text-[#6E6E73] dark:text-[#98989D] space-y-2">
            <div className="font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              MoMo Studio v{appVersion}
            </div>
            <p className="leading-relaxed">
              极简苹果毛玻璃设计 · 支持浅色/深色双外观、全局快捷键与基于 electron-updater 的一键更新。
            </p>
          </div>
        )}

        <div className="border-t border-black/[0.06] p-3 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className="w-full rounded-xl border border-black/[0.08] bg-white/60 px-3 py-2 text-xs font-medium text-[#3A3A3C] transition hover:bg-white/95 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
          >
            ← 返回对话界面
          </button>
        </div>
      </aside>

      {/* 右侧内容区 */}
      <main className="apple-glass-canvas flex-1 overflow-y-auto p-6">
        {tab === 'gpu' ? (
          <div className="mx-auto max-w-3xl space-y-5">
            {gpuNotice && (
              <div
                className={`rounded-2xl border px-4 py-3 text-xs ${
                  gpuNotice.kind === 'success'
                    ? 'border-emerald-300/60 bg-emerald-50/90 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : gpuNotice.kind === 'error'
                      ? 'border-red-300/60 bg-red-50/90 text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300'
                      : 'border-[#007AFF]/25 bg-[#007AFF]/8 text-[#0051A8] dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]'
                }`}
              >
                {gpuNotice.text}
              </div>
            )}

            {/* 硬件实时监控卡片 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/12 text-emerald-600 dark:bg-emerald-500/20 dark:text-emerald-300">
                    <Cpu className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                      本机显卡与硬件算力监控
                    </h2>
                    <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                      实时探测本机独立显卡、可用显存、CUDA 加速与本地 Ollama GPU 推理状态。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={hwLoading}
                  onClick={() => void refreshHardware(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/65 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${hwLoading ? 'animate-spin' : ''}`} />
                  刷新检测
                </button>
              </div>

              {hwInfo?.primaryGpu ? (
                <div className="rounded-2xl border border-black/[0.06] bg-white/65 p-4 space-y-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                      <span className="text-[14.5px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {hwInfo.primaryGpu.name}
                      </span>
                      {hwInfo.primaryGpu.cudaAvailable && (
                        <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-emerald-700 dark:text-emerald-300">
                          CUDA / NVENC 就绪
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 font-mono text-xs text-[#6E6E73] dark:text-[#98989D]">
                      {hwInfo.primaryGpu.utilizationPct !== undefined && (
                        <span>负载 {hwInfo.primaryGpu.utilizationPct}%</span>
                      )}
                      {hwInfo.primaryGpu.temperatureC !== undefined && (
                        <span>温度 {hwInfo.primaryGpu.temperatureC}°C</span>
                      )}
                      {hwInfo.primaryGpu.driverVersion && (
                        <span>驱动 {hwInfo.primaryGpu.driverVersion}</span>
                      )}
                    </div>
                  </div>

                  {hwInfo.primaryGpu.vramTotalMB > 0 && (() => {
                    const totalGB = hwInfo.primaryGpu!.vramTotalMB / 1024
                    const usedGB = (hwInfo.primaryGpu!.vramUsedMB ?? 0) / 1024
                    const freeGB =
                      hwInfo.primaryGpu!.vramFreeMB !== undefined
                        ? hwInfo.primaryGpu!.vramFreeMB / 1024
                        : Math.max(0, totalGB - usedGB)
                    const pct = Math.min(100, Math.round((usedGB / totalGB) * 100))
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-[#515154] dark:text-[#AEAEB2]">显存使用情况</span>
                          <span className="font-mono font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                            已用 {usedGB.toFixed(1)} GB / 共 {totalGB.toFixed(1)} GB（空闲{' '}
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {freeGB.toFixed(1)} GB
                            </span>
                            ）
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#007AFF] to-emerald-500 transition-all"
                            style={{ width: `${Math.max(3, pct)}%` }}
                          />
                        </div>
                      </div>
                    )
                  })()}

                  <div className="grid grid-cols-3 gap-2 border-t border-black/[0.06] pt-2.5 text-[11.5px] text-[#6E6E73] dark:border-white/[0.07] dark:text-[#98989D]">
                    <div className="truncate" title={hwInfo.cpuModel}>
                      CPU：{hwInfo.cpuCores} 核
                    </div>
                    <div>
                      内存：可用 {hwInfo.systemRamFreeGB} / {hwInfo.systemRamTotalGB} GB
                    </div>
                    <div>
                      界面 GPU 加速：
                      <span
                        className={
                          hwInfo.electronGpuAccelerated
                            ? 'font-medium text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600'
                        }
                      >
                        {hwInfo.electronGpuAccelerated ? '已开启' : '软件渲染'}
                      </span>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-black/[0.1] p-6 text-center text-xs text-[#86868B] dark:border-white/[0.1]">
                  {hwLoading ? '正在探测本机硬件...' : '未检测到独立显卡，当前可使用 CPU 或云端 API 推理。'}
                </div>
              )}

              <div className="rounded-xl border border-[#007AFF]/20 bg-[#007AFF]/[0.06] px-4 py-3 text-xs leading-relaxed text-[#1D1D1F] dark:border-[#0A84FF]/25 dark:bg-[#0A84FF]/[0.12] dark:text-[#E5E5EA]">
                <strong>技术边界说明：</strong>本机显卡无法直接加速远端云服务商（如 DeepSeek / OpenAI）的云端算力，但可以在以下 4 处<strong>真实补足模型缺口与增强 Agent 执行力</strong>：
                ① 通过本地 Ollama 在你的显卡上零成本跑 7B–8B 思考/写代码模型；② 用显卡免费秒级向量化本地知识库；③ 云端 API 欠费/断网/限流时自动切换本机显卡兜底；④ 让 Agent 感知本机 RTX/CUDA 显卡，在写 Python/视频/数据处理脚本时主动调用 GPU 加速。
              </div>
            </section>

            {/* 显卡算力策略开关 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-3.5">
              <div className="flex items-center gap-2">
                <Zap className="h-4.5 w-4.5 text-[#007AFF] dark:text-[#64D2FF]" />
                <h3 className="text-[15px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  本地显卡协同与兜底策略
                </h3>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-white/55 px-3.5 py-2.5 text-xs text-[#1D1D1F] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#F5F5F7]">
                <div>
                  <div className="font-medium">Ollama 本地推理强制 GPU 全层卸载（num_gpu: 99）</div>
                  <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    自动指示 Ollama 将模型全部计算层加载到独立显卡显存，避免误跑在 CPU 上卡顿。
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={gpuDraft.ollamaFullGpu}
                  onChange={(e) => setGpuDraft({ ...gpuDraft, ollamaFullGpu: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#007AFF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-white/55 px-3.5 py-2.5 text-xs text-[#1D1D1F] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#F5F5F7]">
                <div>
                  <div className="font-medium">向 Agent 注入本机显卡与 CUDA/NVENC 硬件感知</div>
                  <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    对话时告知 Agent 本机具体显卡型号与空闲显存，编写本地脚本时优先利用 GPU 算力。
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={gpuDraft.injectGpuContext}
                  onChange={(e) => setGpuDraft({ ...gpuDraft, injectGpuContext: e.target.checked })}
                  className="h-4 w-4 shrink-0 accent-[#007AFF]"
                />
              </label>

              <div className="rounded-xl border border-black/[0.07] bg-white/55 px-3.5 py-2.5 space-y-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
                <label className="flex cursor-pointer items-center justify-between text-xs text-[#1D1D1F] dark:text-[#F5F5F7]">
                  <div>
                    <div className="font-medium">云端 API 不可用时自动切换本机显卡模型兜底</div>
                    <div className="mt-0.5 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                      当云端模型余额不足、触发限流或断网报错时，无缝由本机 Ollama GPU 模型接管回答。
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={gpuDraft.fallbackEnabled}
                    onChange={(e) =>
                      setGpuDraft({ ...gpuDraft, fallbackEnabled: e.target.checked })
                    }
                    className="h-4 w-4 shrink-0 accent-[#007AFF]"
                  />
                </label>

                {gpuDraft.fallbackEnabled && (
                  <div className="flex items-center gap-2 pt-1">
                    <span className="shrink-0 text-xs text-[#515154] dark:text-[#AEAEB2]">
                      兜底本地模型：
                    </span>
                    <select
                      value={gpuDraft.fallbackModel}
                      onChange={(e) => setGpuDraft({ ...gpuDraft, fallbackModel: e.target.value })}
                      className="apple-input flex-1 rounded-xl px-3 py-1.5 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7]"
                    >
                      <option value="">自动选择第一个已安装的本地对话模型</option>
                      {(hwInfo?.ollamaModels ?? [])
                        .filter((m) => !isEmbeddingOrRerankModel(m))
                        .map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                    </select>
                  </div>
                )}
              </div>

              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => void handleSaveGpuConfig()}
                  className="apple-btn-primary rounded-xl px-4 py-2 text-xs font-medium transition"
                >
                  保存算力策略
                </button>
              </div>
            </section>

            {/* Ollama 本地显卡推理引擎 & 显存精准推荐 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    本机 GPU 推理引擎（Ollama）& 显存精准推荐
                  </h3>
                  <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
                    {hwInfo?.ollamaRunning
                      ? `Ollama 运行中（已安装 ${hwInfo.ollamaModels.length} 个本地模型）`
                      : hwInfo?.ollamaInstalled
                        ? '已检测到 Ollama，但后台服务尚未启动，请启动 Ollama 应用。'
                        : '尚未安装 Ollama。安装后即可直接用你的独立显卡零成本运行下方推荐模型。'}
                  </p>
                </div>
                {!hwInfo?.ollamaRunning && (
                  <button
                    type="button"
                    onClick={() =>
                      void window.api.openExternalUrl('https://ollama.com/download/windows')
                    }
                    className="apple-btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium transition"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    下载 Ollama (Windows)
                  </button>
                )}
              </div>

              {hwInfo && hwInfo.ollamaRunningModels.length > 0 && (
                <div className="rounded-xl border border-emerald-300/60 bg-emerald-50/75 px-3.5 py-2.5 text-xs text-emerald-900 dark:border-emerald-500/25 dark:bg-emerald-950/35 dark:text-emerald-200">
                  <div className="font-semibold">当前已加载到显存中的模型：</div>
                  <div className="mt-1 flex flex-wrap gap-2">
                    {hwInfo.ollamaRunningModels.map((rm) => (
                      <span
                        key={rm.name}
                        className="rounded-full bg-white/80 px-2.5 py-0.5 font-mono text-[11px] dark:bg-black/30"
                      >
                        {rm.name} · GPU 占比 {rm.gpuRatioPct}% ({(rm.vramMB / 1024).toFixed(1)} GB VRAM)
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {(hwInfo?.recommendations ?? []).map((rec) => {
                  const installed = Boolean(
                    hwInfo?.ollamaModels.some(
                      (m) => m === rec.model || m.startsWith(`${rec.model}:`)
                    )
                  )
                  const isPulling = pullingModel === rec.model
                  return (
                    <div
                      key={rec.model}
                      className="flex flex-col justify-between rounded-2xl border border-black/[0.06] bg-white/60 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {rec.model}
                          </span>
                          <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-[#6E6E73] dark:bg-white/[0.09] dark:text-[#AEAEB2]">
                            {rec.sizeHint}
                          </span>
                        </div>
                        <div className="mt-1 text-xs font-medium text-[#007AFF] dark:text-[#64D2FF]">
                          {rec.label}
                        </div>
                        <p className="mt-1 text-[11.5px] leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                          {rec.reason}
                        </p>
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-black/[0.05] pt-2.5 dark:border-white/[0.06]">
                        <code className="truncate font-mono text-[10.5px] text-[#86868B] select-text">
                          ollama pull {rec.model}
                        </code>
                        {installed ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-500/12 px-2 py-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                            <Check className="h-3 w-3" />
                            已安装
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={!hwInfo?.ollamaRunning || pullingModel !== null}
                            onClick={() => void handlePullOllamaModel(rec.model)}
                            className="shrink-0 rounded-lg border border-[#007AFF]/25 bg-[#007AFF]/10 px-2.5 py-1 text-[11px] font-medium text-[#007AFF] transition hover:bg-[#007AFF]/18 disabled:opacity-45 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]"
                          >
                            {isPulling ? '拉取中...' : '一键拉取'}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </section>
          </div>
        ) : tab === 'usage' ? (
          <div className="mx-auto max-w-3xl space-y-5">
            <section className="apple-glass-card rounded-2xl p-6 space-y-5">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                    <BarChart3 className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                      Token 用量与费用估算看板
                    </h2>
                    <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                      完全基于本地对话记录实时汇总，零云端上报。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={usageLoading}
                  onClick={() => void refreshUsageStats()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/65 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${usageLoading ? 'animate-spin' : ''}`} />
                  刷新统计
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3.5">
                <div className="rounded-2xl border border-black/[0.06] bg-white/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="text-xs text-[#6E6E73] dark:text-[#98989D]">今日消耗</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {formatTokenCount(usageSummary?.todayTokens ?? 0)}
                  </div>
                  <div className="mt-1 text-xs font-medium text-[#007AFF] dark:text-[#64D2FF]">
                    估算 {formatCnyCost(usageSummary?.todayCostCny ?? 0)}
                  </div>
                </div>
                <div className="rounded-2xl border border-black/[0.06] bg-white/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="text-xs text-[#6E6E73] dark:text-[#98989D]">近 7 天消耗</div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {formatTokenCount(usageSummary?.sevenDayTokens ?? 0)}
                  </div>
                  <div className="mt-1 text-xs font-medium text-[#007AFF] dark:text-[#64D2FF]">
                    估算 {formatCnyCost(usageSummary?.sevenDayCostCny ?? 0)}
                  </div>
                </div>
                <div className="rounded-2xl border border-black/[0.06] bg-white/60 p-4 dark:border-white/[0.08] dark:bg-white/[0.04]">
                  <div className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                    历史总计（{usageSummary?.totalMessages ?? 0} 条回复）
                  </div>
                  <div className="mt-1.5 font-mono text-xl font-bold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {formatTokenCount(usageSummary?.allTimeTokens ?? 0)}
                  </div>
                  <div className="mt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    估算 {formatCnyCost(usageSummary?.allTimeCostCny ?? 0)}
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-black/[0.07] dark:border-white/[0.08]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-black/[0.03] text-[#6E6E73] dark:bg-white/[0.04] dark:text-[#98989D]">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">模型 ID</th>
                      <th className="px-3 py-2.5 font-medium text-right">回复次数</th>
                      <th className="px-3 py-2.5 font-medium text-right">输入</th>
                      <th className="px-3 py-2.5 font-medium text-right">输出</th>
                      <th className="px-3 py-2.5 font-medium text-right">总计</th>
                      <th className="px-4 py-2.5 font-medium text-right">估算费用</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
                    {!usageSummary || usageSummary.byModel.length === 0 ? (
                      <tr>
                        <td
                          colSpan={6}
                          className="px-4 py-8 text-center text-[#86868B] dark:text-[#98989D]"
                        >
                          暂无带 Token 统计的回复记录，发送几条对话后这里将自动生成分模型报表。
                        </td>
                      </tr>
                    ) : (
                      usageSummary.byModel.map((row) => (
                        <tr
                          key={row.modelId}
                          className="transition hover:bg-white/50 dark:hover:bg-white/[0.03]"
                        >
                          <td className="px-4 py-2.5 font-mono font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {row.modelId}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#515154] dark:text-[#AEAEB2]">
                            {row.messages}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#515154] dark:text-[#AEAEB2]">
                            {formatTokenCount(row.promptTokens)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono text-[#515154] dark:text-[#AEAEB2]">
                            {formatTokenCount(row.completionTokens)}
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {formatTokenCount(row.totalTokens)}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-medium text-[#007AFF] dark:text-[#64D2FF]">
                            {formatCnyCost(row.costCny)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <p className="text-[11.5px] leading-relaxed text-[#86868B] dark:text-[#98989D]">
                说明：优先采用服务商流式响应真实上报的 usage（OpenAI / Anthropic / Gemini 均已支持）；少数中转站不返回 usage 时自动基于字数透明估算。费用按公开主流模型参考汇率估算，实际扣费以各服务商控制台账单为准。
              </p>
            </section>
          </div>
        ) : tab === 'permission' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Agent 执行权限等级（审核 / 自动 / 全自动）
                  </h2>
                  <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                    由主进程统一裁决执行权限，随时也可在窗口最右上角一键切换。
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                {(['review', 'auto', 'full-auto'] as PermissionMode[]).map((mode) => {
                  const meta = PERMISSION_MODE_META[mode]
                  const Icon = meta.icon
                  const active = permissionMode === mode
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        if (mode === 'full-auto' && permissionMode !== 'full-auto') {
                          setConfirmFullAutoOpen(true)
                          return
                        }
                        void setPermissionMode(mode)
                      }}
                      className={`flex w-full items-start gap-3.5 rounded-2xl border p-4 text-left transition ${
                        active
                          ? 'border-[#007AFF]/50 bg-[#007AFF]/8 ring-1 ring-[#007AFF]/30 dark:border-[#0A84FF]/55 dark:bg-[#0A84FF]/14'
                          : 'border-black/[0.08] bg-white/45 hover:bg-white/75 dark:border-white/[0.09] dark:bg-white/[0.03] dark:hover:bg-white/[0.07]'
                      }`}
                    >
                      <div
                        className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${meta.badgeClass}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[14px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {meta.label}
                          </span>
                          {active && (
                            <span className="apple-btn-primary inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium">
                              <Check className="h-3 w-3" />
                              当前生效
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-[#515154] dark:text-[#AEAEB2]">
                          {meta.desc}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="rounded-xl border border-amber-300/70 bg-amber-50/85 p-3.5 text-xs text-amber-900 dark:border-amber-500/25 dark:bg-amber-950/35 dark:text-amber-200">
                <strong>底线安全保护：</strong>无论切换到哪种模式，检测到格式化磁盘、删除 Windows 系统目录、关机等灾难级破坏命令时，主进程均会强制弹出二次确认，绝不静默执行。
              </div>
            </section>
          </div>
        ) : tab === 'backup' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {backupNotice && (
              <div
                className={`rounded-2xl border px-4 py-3 text-xs ${
                  backupNotice.kind === 'success'
                    ? 'border-emerald-300/60 bg-emerald-50/90 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-red-300/60 bg-red-50/90 text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {backupNotice.text}
              </div>
            )}

            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                本地数据导出与无损恢复
              </h2>
              <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                一键导出全部助手、话题、聊天记录、知识库元数据与 Skills 为 JSON 文件（不含 API Key，安全分享与迁移）。
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleExportLocalBackup()}
                  className="apple-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出本地 JSON 备份
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleImportLocalBackup()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/65 px-4 py-2 text-xs font-semibold text-[#1D1D1F] transition hover:bg-white disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  从 JSON 文件恢复合并
                </button>
              </div>
            </section>

            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                  <Cloud className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    WebDAV 云端多端同步（坚果云 / Nextcloud / Alist）
                  </h2>
                  <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                    配置后可一键将本地数据推送到云盘，或在另一台电脑拉取合并。
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    WebDAV 服务器地址
                  </label>
                  <input
                    type="text"
                    value={webdavDraft.url}
                    onChange={(e) => setWebdavDraft({ ...webdavDraft, url: e.target.value })}
                    placeholder="https://dav.jianguoyun.com/dav"
                    className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                      用户名
                    </label>
                    <input
                      type="text"
                      value={webdavDraft.username}
                      onChange={(e) => setWebdavDraft({ ...webdavDraft, username: e.target.value })}
                      className="apple-input w-full rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                      应用密码
                    </label>
                    <input
                      type="password"
                      value={webdavDraft.password}
                      onChange={(e) => setWebdavDraft({ ...webdavDraft, password: e.target.value })}
                      className="apple-input w-full rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    远端备份路径
                  </label>
                  <input
                    type="text"
                    value={webdavDraft.remotePath}
                    onChange={(e) => setWebdavDraft({ ...webdavDraft, remotePath: e.target.value })}
                    placeholder="/MoMoStudio/backup.json"
                    className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleSaveWebDav()}
                  className="rounded-xl bg-[#1D1D1F] px-3.5 py-2 text-xs font-medium text-white transition hover:bg-[#3A3A3C] dark:bg-[#F5F5F7] dark:text-[#1D1D1F] dark:hover:bg-white"
                >
                  保存 WebDAV 配置
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleTestWebDav()}
                  className="rounded-xl border border-black/[0.08] bg-white/65 px-3.5 py-2 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                >
                  测试连接
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handlePushWebDav()}
                  className="apple-btn-primary rounded-xl px-3.5 py-2 text-xs font-semibold transition"
                >
                  上传备份到云端
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handlePullWebDav()}
                  className="rounded-xl border border-[#007AFF]/25 bg-[#007AFF]/10 px-3.5 py-2 text-xs font-semibold text-[#007AFF] transition hover:bg-[#007AFF]/18 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF] dark:hover:bg-[#0A84FF]/25"
                >
                  从云端拉取恢复
                </button>
              </div>
            </section>
          </div>
        ) : tab === 'general' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {/* 外观主题与字号大小 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-5">
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  界面外观与字号
                </h2>
                <p className="mt-0.5 text-[13px] text-[#6E6E73] dark:text-[#98989D]">
                  根据你的显示器分辨率调整全局文字大小与浅色/深色玻璃外观。
                </p>
              </div>
              <div className="apple-segmented grid grid-cols-3 gap-1.5 rounded-2xl p-1.5">
                {(
                  [
                    { key: 'light', label: '浅色玻璃' },
                    { key: 'dark', label: '深邃暗黑' },
                    { key: 'system', label: '跟随系统' }
                  ] as Array<{ key: ThemeMode; label: string }>
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTheme(item.key)}
                    className={`rounded-xl px-4 py-2.5 text-[13.5px] font-medium transition ${
                      theme === item.key
                        ? 'apple-btn-primary'
                        : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="border-t border-black/[0.06] pt-4 dark:border-white/[0.07]">
                <div className="mb-2.5 text-[13px] font-medium text-[#515154] dark:text-[#D1D1D6]">
                  全局文字字号（Apple SF / PingFang 排版）
                </div>
                <div className="apple-segmented grid grid-cols-3 gap-1.5 rounded-2xl p-1.5">
                  {(
                    [
                      { key: 'standard', label: '标准（15px）' },
                      { key: 'comfortable', label: '舒适（16px · 推荐）' },
                      { key: 'large', label: '大号（17px）' }
                    ] as Array<{ key: FontScale; label: string }>
                  ).map((item) => (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() => setFontScale(item.key)}
                      className={`rounded-xl px-3 py-2 text-[13px] font-medium transition ${
                        fontScale === item.key
                          ? 'apple-btn-primary'
                          : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* 应用内网络代理（HTTP / HTTPS / SOCKS5） */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                  <Globe className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    网络代理设置（HTTP / HTTPS / SOCKS5）
                  </h2>
                  <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
                    直连 OpenAI / Claude / Google Gemini 官方接口必备。本机 localhost 与 127.0.0.1（Ollama）永远自动直连。
                  </p>
                </div>
              </div>

              <div className="apple-segmented grid grid-cols-3 gap-1.5 rounded-2xl p-1.5">
                {(
                  [
                    { key: 'system', label: '跟随系统代理' },
                    { key: 'direct', label: '全局直连' },
                    { key: 'custom', label: '自定义代理' }
                  ] as Array<{ key: ProxyMode; label: string }>
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setProxyDraft({ ...proxyDraft, mode: item.key })}
                    className={`rounded-xl px-3 py-2 text-xs font-medium transition ${
                      proxyDraft.mode === item.key
                        ? 'apple-btn-primary'
                        : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              {proxyDraft.mode === 'custom' && (
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    代理服务器地址（支持 http://、https://、socks5://）
                  </label>
                  <input
                    type="text"
                    value={proxyDraft.url}
                    onChange={(e) => setProxyDraft({ ...proxyDraft, url: e.target.value })}
                    placeholder="例如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7890"
                    className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleSaveProxy()}
                  className="apple-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium transition"
                >
                  保存并立即生效
                </button>
                <button
                  type="button"
                  disabled={proxyTesting}
                  onClick={() => void handleTestProxy()}
                  className="rounded-xl border border-black/[0.08] bg-white/65 px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                >
                  {proxyTesting ? '测试连通中...' : '测试代理连通性'}
                </button>
                <button
                  type="button"
                  disabled={portScanning}
                  onClick={() => void handleScanLocalPorts()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/65 px-3.5 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${portScanning ? 'animate-spin' : ''}`} />
                  {portScanning ? '扫描端口中...' : '扫描本机代理与服务端口'}
                </button>
              </div>

              {proxyNotice && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    proxyNotice.kind === 'success'
                      ? 'border-emerald-300/60 bg-emerald-50/90 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-300'
                      : 'border-red-300/60 bg-red-50/90 text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {proxyNotice.text}
                </div>
              )}

              {/* 本机端口体检（自动发现代理端口 + Ollama/LM Studio + 自定义端口检测） */}
              <div className="border-t border-black/[0.06] pt-4 space-y-3 dark:border-white/[0.07]">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    本机端口冲突与服务体检
                    {portReport && (
                      <span className="ml-2 font-mono text-[11px] font-normal text-[#86868B]">
                        当前监听 {portReport.listeningCount} 个 TCP 端口
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      value={customPortInput}
                      onChange={(e) => setCustomPortInput(e.target.value)}
                      placeholder="端口号如 3000"
                      className="apple-input w-24 rounded-lg px-2.5 py-1 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                    />
                    <button
                      type="button"
                      disabled={customPortChecking}
                      onClick={() => void handleCheckCustomPort()}
                      className="rounded-lg border border-black/[0.08] bg-white/75 px-2.5 py-1 text-xs font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]"
                    >
                      {customPortChecking ? '检测中...' : '检测端口'}
                    </button>
                  </div>
                </div>

                {customPortResult && (
                  <div
                    className={`rounded-xl border px-3 py-2 text-xs ${
                      customPortResult.bindable
                        ? 'border-emerald-300/60 bg-emerald-50/80 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/35 dark:text-emerald-300'
                        : 'border-amber-300/60 bg-amber-50/80 text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-300'
                    }`}
                  >
                    {customPortResult.message}
                  </div>
                )}

                {portReport && (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {portReport.services
                      .filter((s) => s.active || s.category === 'ai-engine')
                      .map((svc) => (
                        <div
                          key={`${svc.category}-${svc.port}`}
                          className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.06] bg-white/65 px-3 py-2 text-xs dark:border-white/[0.08] dark:bg-white/[0.035]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span
                                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                  svc.active ? 'bg-emerald-500' : 'bg-zinc-300 dark:bg-zinc-600'
                                }`}
                              />
                              <span className="truncate font-medium text-[#1D1D1F] dark:text-[#F5F5F7]">
                                {svc.label}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#86868B]">
                              :{svc.port}
                              {svc.active
                                ? ` · 运行中${svc.processName ? ` (${svc.processName})` : ''}`
                                : ' · 未监听'}
                            </div>
                          </div>
                          {svc.active && svc.category === 'proxy' && svc.suggestedUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                setProxyDraft({ mode: 'custom', url: svc.suggestedUrl! })
                              }
                              className="shrink-0 rounded-lg border border-black/[0.1] bg-white px-2 py-1 text-[11px] font-medium text-[#111113] transition hover:bg-zinc-100 dark:border-white/[0.12] dark:bg-white/[0.08] dark:text-[#F4F4F6] dark:hover:bg-white/[0.15]"
                            >
                              填入代理
                            </button>
                          )}
                        </div>
                      ))}
                    {portReport.services.every((s) => !s.active) && (
                      <div className="col-span-full rounded-xl border border-black/[0.06] bg-white/55 px-3 py-2 text-xs text-[#6E6E73] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#98989D]">
                        未发现正在监听的常见本地代理或本地引擎端口。
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>

            {/* 系统托盘、全局快捷键与全局划词助手 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-3.5">
              <div>
                <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  系统托盘常驻 · 全局快捷键 & 全局划词助手
                </h2>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  在任意浏览器、Word、PDF 或代码编辑器中选中文字后按下划词快捷键，即刻弹出极简苹果玻璃浮窗翻译 / 解释 / 总结。
                </p>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-white/55 px-3.5 py-2.5 text-xs text-[#1D1D1F] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#F5F5F7]">
                <span>点击关闭按钮时最小化到系统托盘（右键托盘图标可彻底退出或切换权限）</span>
                <input
                  type="checkbox"
                  checked={minimizeToTrayDraft}
                  onChange={(e) => setMinimizeToTrayDraft(e.target.checked)}
                  className="h-4 w-4 accent-[#007AFF]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-black/[0.07] bg-white/55 px-3.5 py-2.5 text-xs text-[#1D1D1F] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#F5F5F7]">
                <span>启用全局划词助手悬浮窗（随时跨软件划词翻译、解释、总结要点）</span>
                <input
                  type="checkbox"
                  checked={selectionEnabledDraft}
                  onChange={(e) => setSelectionEnabledDraft(e.target.checked)}
                  className="h-4 w-4 accent-[#007AFF]"
                />
              </label>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    呼出主窗口快捷键
                  </label>
                  <input
                    type="text"
                    value={globalShortcutDraft}
                    onChange={(e) => setGlobalShortcutDraft(e.target.value)}
                    placeholder="Alt+Space"
                    className="apple-input w-full rounded-xl px-3 py-1.5 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    全局划词助手快捷键
                  </label>
                  <input
                    type="text"
                    value={selectionShortcutDraft}
                    onChange={(e) => setSelectionShortcutDraft(e.target.value)}
                    placeholder="Alt+Q"
                    className="apple-input w-full rounded-xl px-3 py-1.5 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSaveDesktopBehavior()}
                  className="apple-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium transition"
                >
                  保存并立即生效
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void window.api.openSelectionPopup(
                      'MoMo Studio v0.6.0 支持跨软件全局划词翻译、精准解释、总结要点与润色改写，并可一键发送到主对话继续深入处理。'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#007AFF]/25 bg-[#007AFF]/10 px-3.5 py-1.5 text-xs font-medium text-[#007AFF] transition hover:bg-[#007AFF]/18 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]"
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  立即体验划词浮窗
                </button>
                {desktopTip && <span className="text-xs text-emerald-500">{desktopTip}</span>}
                {desktopErr && <span className="text-xs text-red-500">{desktopErr}</span>}
              </div>
            </section>

            {/* 自动更新系统 */}
            <section className="apple-glass-card rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    版本与在线推送更新（electron-updater）
                  </h2>
                  <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                    当前客户端版本：<span className="font-mono font-semibold">v{appVersion}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void checkForUpdates()}
                  disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
                  className="apple-btn-primary rounded-xl px-4 py-2 text-xs font-medium transition disabled:opacity-50"
                >
                  {updateStatus.state === 'checking' ? '检查中...' : '检查更新'}
                </button>
              </div>

              {updateStatus.state !== 'idle' && (
                <div
                  className={`rounded-xl border px-4 py-3 text-xs space-y-2 ${
                    updateStatus.state === 'error'
                      ? 'border-red-300/60 bg-red-50/90 text-red-700 dark:border-red-500/30 dark:bg-red-950/50 dark:text-red-300'
                      : updateStatus.state === 'downloaded' || updateStatus.state === 'available'
                        ? 'border-emerald-300/60 bg-emerald-50/90 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/50 dark:text-emerald-300'
                        : 'border-[#007AFF]/25 bg-[#007AFF]/8 text-[#0051A8] dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]'
                  }`}
                >
                  <div className="font-medium">{updateStatus.message}</div>
                  {updateStatus.state === 'downloading' && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/70 dark:bg-black/30">
                      <div
                        className="h-full bg-[#007AFF] transition-all dark:bg-[#0A84FF]"
                        style={{ width: `${updateStatus.percent ?? 0}%` }}
                      />
                    </div>
                  )}
                  {updateStatus.state === 'available' && (
                    <button
                      type="button"
                      onClick={() => void downloadUpdate()}
                      className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      下载新版本 v{updateStatus.version}
                    </button>
                  )}
                  {updateStatus.state === 'downloaded' && (
                    <button
                      type="button"
                      onClick={() => void installUpdateNow()}
                      className="rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      立即重启并安装 v{updateStatus.version}
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2.5 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    更新源地址（Feed URL，指向存放 latest.yml 与安装包的目录，如 OSS / COS / GitHub Releases）
                  </label>
                  <input
                    type="text"
                    value={feedUrlDraft}
                    onChange={(e) => setFeedUrlDraft(e.target.value)}
                    placeholder="https://studio.momostation.asia/releases/"
                    className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[#515154] dark:text-[#D1D1D6]">
                    <input
                      type="checkbox"
                      checked={autoCheckDraft}
                      onChange={(e) => setAutoCheckDraft(e.target.checked)}
                      className="h-3.5 w-3.5 accent-[#007AFF]"
                    />
                    启动 MoMo Studio 时后台自动检查更新
                  </label>
                  <div className="flex items-center gap-2">
                    {updateSavedTip && (
                      <span className="text-xs text-emerald-600 dark:text-emerald-400">
                        {updateSavedTip}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveUpdateConfig()}
                      className="rounded-xl border border-black/[0.08] bg-white/65 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                    >
                      保存更新源
                    </button>
                  </div>
                </div>
              </div>
            </section>
          </div>
        ) : showPresetMarket ? (
          /* 17 家主流 AI 服务商一键添加广场 */
          <div className="mx-auto max-w-3xl space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[18px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  一键接入主流 AI 服务商（{PROVIDER_PRESETS.length} 家预设）
                </h2>
                <p className="text-xs text-[#6E6E73] dark:text-[#98989D]">
                  点击任意卡片即可自动填好 Base URL、协议类型与常用模型，只需粘贴 API Key 就能对话。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPresetMarket(false)}
                className="rounded-xl border border-black/[0.08] bg-white/65 px-3 py-1.5 text-xs font-medium text-[#3A3A3C] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
              >
                返回编辑
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {PROVIDER_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  onClick={() => void handleAddFromPreset(preset)}
                  className="apple-glass-card flex flex-col items-start rounded-2xl p-4 text-left transition duration-200 hover:-translate-y-0.5 hover:border-[#007AFF]/45 hover:shadow-lg"
                >
                  <div className="flex w-full items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: preset.badgeColor }}
                      />
                      <span className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                        {preset.name}
                      </span>
                    </div>
                    <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#AEAEB2]">
                      {preset.type === 'anthropic'
                        ? 'Anthropic'
                        : preset.type === 'gemini'
                          ? 'Gemini 原生'
                          : preset.type === 'ollama'
                            ? 'Local'
                            : 'OpenAI'}
                    </span>
                  </div>
                  <div className="mt-1.5 w-full truncate font-mono text-[11px] text-[#86868B]">
                    {preset.baseURL}
                  </div>
                  <div className="mt-1 text-xs text-[#6E6E73] dark:text-[#98989D]">
                    {preset.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : !selectedProvider ? (
          <div className="flex h-full items-center justify-center text-sm text-[#86868B]">
            请从左侧选择一个服务商，或点击「+ 主流服务商」一键添加。
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-[19px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {selectedProvider.name}
                </h2>
                <p className="text-[12.5px] text-[#6E6E73] dark:text-[#98989D]">
                  {systemPaths.dpapiEncrypted
                    ? 'API Key 已通过系统级加密（Windows DPAPI）保存在本机，所有模型请求均在主进程安全发起。'
                    : '当前为开发运行态（系统加密未激活），API Key 保存于本机主进程配置；打包正式版将自动启用 Windows DPAPI 加密。'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="rounded-xl border border-red-300/70 bg-red-50/70 px-3 py-1.5 text-xs font-medium text-[#FF3B30] transition hover:bg-red-100/80 dark:border-red-500/30 dark:bg-red-950/35 dark:text-red-400 dark:hover:bg-red-950/60"
              >
                删除服务商
              </button>
            </div>

            {notice && (
              <div
                className={`rounded-2xl border px-4 py-3 text-sm select-text ${
                  notice.kind === 'success'
                    ? 'border-emerald-300/60 bg-emerald-50/90 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/45 dark:text-emerald-300'
                    : notice.kind === 'error'
                      ? 'border-red-300/60 bg-red-50/90 text-red-800 dark:border-red-500/30 dark:bg-red-950/45 dark:text-red-300'
                      : 'border-[#007AFF]/25 bg-[#007AFF]/8 text-[#0051A8] dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]'
                }`}
              >
                <div className="font-medium">{notice.text}</div>
                {notice.detail && (
                  <pre className="mt-1.5 whitespace-pre-wrap break-all rounded-lg bg-white/70 p-2 font-mono text-xs text-red-700 dark:bg-black/30 dark:text-red-300">
                    {notice.detail}
                  </pre>
                )}
              </div>
            )}

            <div className="apple-glass-card rounded-2xl p-5 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    服务商名称
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    协议类型
                  </label>
                  <select
                    value={type}
                    onChange={(e) => {
                      const nextType = e.target.value as ProviderType
                      setType(nextType)
                      if (nextType === 'ollama' && !baseURL.includes('11434')) {
                        setBaseURL('http://localhost:11434/v1')
                      } else if (nextType === 'anthropic' && !baseURL.includes('anthropic')) {
                        setBaseURL('https://api.anthropic.com')
                      } else if (nextType === 'gemini' && !baseURL.includes('generativelanguage')) {
                        setBaseURL('https://generativelanguage.googleapis.com/v1beta')
                      }
                    }}
                    className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7]"
                  >
                    <option value="openai-compatible">OpenAI 兼容服务（国内/海外通用）</option>
                    <option value="anthropic">Anthropic 原生（Claude /v1/messages）</option>
                    <option value="gemini">Google Gemini 原生（/v1beta）</option>
                    <option value="ollama">Ollama / 本地免 Key 服务</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  Base URL
                </label>
                <input
                  type="text"
                  value={baseURL}
                  onChange={(e) => setBaseURL(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="apple-input w-full rounded-xl px-3 py-2 font-mono text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  API Key {type === 'ollama' ? '（本地免填）' : ''}
                </label>
                <div className="flex gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={type === 'ollama' ? '可选' : 'sk-...'}
                    className="apple-input flex-1 rounded-xl px-3 py-2 font-mono text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="rounded-xl border border-black/[0.08] bg-white/65 px-3 py-2 text-xs font-medium text-[#3A3A3C] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
                  >
                    {showKey ? '隐藏' : '显示'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="apple-btn-primary rounded-xl px-4 py-2 text-[13.5px] font-medium transition disabled:opacity-50"
                >
                  {saving ? '保存中...' : '保存配置'}
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTestConnection()}
                  className="rounded-xl border border-black/[0.08] bg-white/65 px-4 py-2 text-[13.5px] font-medium text-[#1D1D1F] transition hover:bg-white disabled:opacity-50 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                >
                  {testing ? '测试中...' : '测试连接'}
                </button>
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  className="rounded-xl border border-[#007AFF]/25 bg-[#007AFF]/10 px-4 py-2 text-[13.5px] font-medium text-[#007AFF] transition hover:bg-[#007AFF]/18 disabled:opacity-50 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF] dark:hover:bg-[#0A84FF]/25"
                >
                  {fetchingModels ? '获取中...' : '获取模型列表'}
                </button>
              </div>
            </div>

            <div className="apple-glass-card rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  可用模型列表（{models.length}）
                </h3>
                <span className="text-xs text-[#86868B]">可自动拉取，也可手动添加自定义模型 ID</span>
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={manualModel}
                  onChange={(e) => setManualModel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault()
                      void handleAddManualModel()
                    }
                  }}
                  placeholder="手动输入对话模型 ID，如 deepseek-chat / ep-xxxx"
                  className="apple-input flex-1 rounded-xl px-3 py-1.5 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                />
                <button
                  type="button"
                  onClick={() => void handleAddManualModel()}
                  className="apple-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium transition"
                >
                  + 添加模型
                </button>
              </div>

              {models.length === 0 ? (
                <div className="rounded-xl border border-dashed border-black/[0.1] py-6 text-center text-xs text-[#86868B] dark:border-white/[0.1]">
                  暂无模型。请点击上方「获取模型列表」或手动输入模型 ID。
                </div>
              ) : (
                <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto pt-1">
                  {models.map((m) => (
                    <span
                      key={m}
                      className="inline-flex items-center gap-1.5 rounded-full border border-black/[0.08] bg-white/65 px-3 py-1 font-mono text-xs text-[#1D1D1F] dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#F5F5F7]"
                    >
                      <span>{m}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveModel(m)}
                        className="text-[#86868B] transition hover:text-[#FF3B30]"
                        title="移除模型"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={confirmFullAutoOpen}
        title="确认切换到全自动模式"
        description={
          '开启「全自动模式」后，AI 助手将在不逐次弹窗确认的情况下：\n• 自动读写工作区及跨目录文件、生成 PPT/Word/Excel\n• 自动执行常规终端命令（仅拦截格式化/系统核心目录等极端破坏指令）\n\n确认切换到全自动模式吗？'
        }
        confirmLabel="确认开启全自动"
        danger
        onConfirm={() => {
          setConfirmFullAutoOpen(false)
          void setPermissionMode('full-auto')
        }}
        onCancel={() => setConfirmFullAutoOpen(false)}
      />

      <ConfirmDialog
        open={confirmDeleteProviderOpen}
        title="删除模型服务商"
        description={`确认删除服务商「${selectedProvider?.name || ''}」及其 API Key 与模型列表吗？绑定该服务商的助手将自动切换到其他可用服务商。`}
        confirmLabel="确认删除"
        danger
        onConfirm={() => void handleConfirmDeleteProvider()}
        onCancel={() => setConfirmDeleteProviderOpen(false)}
      />

      <ConfirmDialog
        open={Boolean(pendingRestorePayload)}
        title="确认恢复备份数据"
        description={`已读取来自「${pendingRestorePayload?.source || ''}」的备份文件。\n恢复操作将合并并覆盖同 ID 的本地助手、话题、消息与技能配置，确定继续吗？`}
        confirmLabel="确认恢复合并"
        danger
        onConfirm={() => void handleConfirmRestoreBackup()}
        onCancel={() => setPendingRestorePayload(null)}
      />
    </div>
  )
}
