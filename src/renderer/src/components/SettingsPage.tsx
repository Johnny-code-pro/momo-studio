import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { Check, Cloud, Download, ShieldCheck, Upload } from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type {
  FontScale,
  PermissionMode,
  Provider,
  ProviderType,
  ThemeMode,
  WebDavConfig
} from '../../../types'
import {
  isEmbeddingOrRerankModel,
  PROVIDER_PRESETS,
  type ProviderPreset
} from '../../../utils/providerPresets'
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
    saveProvider,
    deleteProvider,
    setTheme,
    setFontScale,
    setPermissionMode,
    saveUpdateConfig,
    saveWebDavConfig,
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
      saveProvider: s.saveProvider,
      deleteProvider: s.deleteProvider,
      setTheme: s.setTheme,
      setFontScale: s.setFontScale,
      setPermissionMode: s.setPermissionMode,
      saveUpdateConfig: s.saveUpdateConfig,
      saveWebDavConfig: s.saveWebDavConfig,
      buildBackupJson: s.buildBackupJson,
      restoreBackupJson: s.restoreBackupJson,
      checkForUpdates: s.checkForUpdates,
      downloadUpdate: s.downloadUpdate,
      installUpdateNow: s.installUpdateNow,
      setActiveView: s.setActiveView
    }))
  )

  const [tab, setTab] = useState<'providers' | 'permission' | 'backup' | 'general'>('providers')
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
  const [desktopTip, setDesktopTip] = useState('')
  const [desktopErr, setDesktopErr] = useState('')

  const selectedProvider = providers.find((p) => p.id === selectedId) ?? null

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
      globalShortcut: globalShortcutDraft.trim()
    })
    if (!res.shortcutOk && res.shortcutError) {
      setDesktopErr(res.shortcutError)
    } else {
      setDesktopTip('托盘与全局快捷键已即时生效 ✓')
      window.setTimeout(() => setDesktopTip(''), 2400)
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
    <div className="flex h-full w-full bg-[#F6F7FB] dark:bg-[#0B0F1A]">
      {/* 左侧栏 */}
      <aside className="flex w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white dark:border-white/[0.06] dark:bg-[#0F1422]">
        <div className="grid grid-cols-2 gap-1 border-b border-slate-200/80 p-2 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setTab('providers')}
            className={`rounded-lg py-1.5 text-xs font-medium transition ${
              tab === 'providers'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            模型服务商
          </button>
          <button
            type="button"
            onClick={() => setTab('permission')}
            className={`rounded-lg py-1.5 text-xs font-medium transition ${
              tab === 'permission'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            权限与安全
          </button>
          <button
            type="button"
            onClick={() => setTab('backup')}
            className={`rounded-lg py-1.5 text-xs font-medium transition ${
              tab === 'backup'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            备份与同步
          </button>
          <button
            type="button"
            onClick={() => setTab('general')}
            className={`rounded-lg py-1.5 text-xs font-medium transition ${
              tab === 'general'
                ? 'bg-indigo-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-white/[0.06]'
            }`}
          >
            外观与更新
          </button>
        </div>

        {tab === 'providers' ? (
          <>
            <div className="flex items-center justify-between border-b border-slate-100 px-3.5 py-2.5 dark:border-slate-800">
              <span className="text-xs font-semibold text-slate-500">
                已添加 ({providers.length})
              </span>
              <button
                type="button"
                onClick={() => setShowPresetMarket((v) => !v)}
                className="rounded-md bg-blue-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-blue-700"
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
                    className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left transition ${
                      active
                        ? 'bg-blue-50 text-blue-700 ring-1 ring-blue-200 dark:bg-blue-950/60 dark:text-blue-300 dark:ring-blue-800'
                        : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{p.name}</div>
                      <div className="truncate text-xs text-slate-400">
                        {p.models.length} 个模型 ·{' '}
                        {p.type === 'ollama'
                          ? 'Ollama'
                          : p.type === 'anthropic'
                            ? 'Anthropic 原生'
                            : 'OpenAI 兼容'}
                      </div>
                    </div>
                    <span
                      title={configured ? '已配置' : '未填 Key'}
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        configured ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'
                      }`}
                    />
                  </button>
                )
              })}
            </div>
          </>
        ) : (
          <div className="flex-1 p-4 text-xs text-slate-500 space-y-2">
            <div className="font-semibold text-slate-800 dark:text-slate-200">
              MoMo Studio v{appVersion}
            </div>
            <p>支持亮/暗双主题切换与基于 electron-updater 的一键静默推送更新。</p>
          </div>
        )}

        <div className="border-t border-slate-200 p-3 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            ← 返回对话界面
          </button>
        </div>
      </aside>

      {/* 右侧内容区 */}
      <main className="flex-1 overflow-y-auto p-6">
        {tab === 'permission' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    Agent 执行权限等级（审核 / 自动 / 全自动）
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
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
                          ? 'border-indigo-500 bg-indigo-50/70 ring-1 ring-indigo-500/40 dark:border-indigo-400 dark:bg-indigo-500/15'
                          : 'border-slate-200 hover:border-slate-300 dark:border-white/10 dark:hover:bg-white/[0.03]'
                      }`}
                    >
                      <div
                        className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${meta.badgeClass}`}
                      >
                        <Icon className="h-5 w-5" />
                      </div>
                      <div className="flex-1">
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-bold text-slate-900 dark:text-white">
                            {meta.label}
                          </span>
                          {active && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-medium text-white">
                              <Check className="h-3 w-3" />
                              当前生效
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-xs leading-relaxed text-slate-600 dark:text-slate-300">
                          {meta.desc}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="rounded-xl border border-amber-200/80 bg-amber-50/70 p-3.5 text-xs text-amber-800 dark:border-amber-500/25 dark:bg-amber-950/30 dark:text-amber-200">
                <strong>底线安全保护：</strong>无论切换到哪种模式，检测到格式化磁盘、删除 Windows 系统目录、关机等灾难级破坏命令时，主进程均会强制弹出二次确认，绝不静默执行。
              </div>
            </section>
          </div>
        ) : tab === 'backup' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {backupNotice && (
              <div
                className={`rounded-xl border px-4 py-3 text-xs ${
                  backupNotice.kind === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-300'
                    : 'border-red-200 bg-red-50 text-red-700 dark:border-red-500/30 dark:bg-red-950/40 dark:text-red-300'
                }`}
              >
                {backupNotice.text}
              </div>
            )}

            <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                本地数据导出与无损恢复
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                一键导出全部助手、话题、聊天记录、知识库元数据与 Skills 为 JSON 文件（不含 API Key，安全分享与迁移）。
              </p>
              <div className="flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleExportLocalBackup()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  导出本地 JSON 备份
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleImportLocalBackup()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-white/10 dark:bg-white/[0.05] dark:text-slate-200"
                >
                  <Upload className="h-3.5 w-3.5" />
                  从 JSON 文件恢复合并
                </button>
              </div>
            </section>

            <section className="rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="flex items-center gap-2">
                <Cloud className="h-5 w-5 text-sky-500" />
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    WebDAV 云端多端同步（坚果云 / Nextcloud / Alist）
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    配置后可一键将本地数据推送到云盘，或在另一台电脑拉取合并。
                  </p>
                </div>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    WebDAV 服务器地址
                  </label>
                  <input
                    type="text"
                    value={webdavDraft.url}
                    onChange={(e) => setWebdavDraft({ ...webdavDraft, url: e.target.value })}
                    placeholder="https://dav.jianguoyun.com/dav"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      用户名
                    </label>
                    <input
                      type="text"
                      value={webdavDraft.username}
                      onChange={(e) => setWebdavDraft({ ...webdavDraft, username: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      应用密码
                    </label>
                    <input
                      type="password"
                      value={webdavDraft.password}
                      onChange={(e) => setWebdavDraft({ ...webdavDraft, password: e.target.value })}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    远端备份路径
                  </label>
                  <input
                    type="text"
                    value={webdavDraft.remotePath}
                    onChange={(e) => setWebdavDraft({ ...webdavDraft, remotePath: e.target.value })}
                    placeholder="/MoMoStudio/backup.json"
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleSaveWebDav()}
                  className="rounded-xl bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  保存 WebDAV 配置
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handleTestWebDav()}
                  className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-white/10 dark:text-slate-200"
                >
                  测试连接
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handlePushWebDav()}
                  className="rounded-xl bg-sky-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-700"
                >
                  上传备份到云端
                </button>
                <button
                  type="button"
                  disabled={backupBusy}
                  onClick={() => void handlePullWebDav()}
                  className="rounded-xl border border-sky-300 bg-sky-50 px-3.5 py-2 text-xs font-semibold text-sky-700 hover:bg-sky-100 dark:border-sky-500/40 dark:bg-sky-500/15 dark:text-sky-300"
                >
                  从云端拉取恢复
                </button>
              </div>
            </section>
          </div>
        ) : tab === 'general' ? (
          <div className="mx-auto max-w-2xl space-y-5">
            {/* 外观主题与字号大小 */}
            <section className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm space-y-5 dark:border-white/[0.08] dark:bg-[#1C1C1F]">
              <div>
                <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                  界面外观与字号
                </h2>
                <p className="mt-0.5 text-[13px] text-zinc-500 dark:text-zinc-400">
                  根据你的显示器分辨率调整全局文字大小与浅色/深色外观。
                </p>
              </div>
              <div className="grid grid-cols-3 gap-3">
                {(
                  [
                    { key: 'light', label: '浅色模式' },
                    { key: 'dark', label: '深邃暗黑' },
                    { key: 'system', label: '跟随系统' }
                  ] as Array<{ key: ThemeMode; label: string }>
                ).map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setTheme(item.key)}
                    className={`rounded-xl border px-4 py-3 text-sm font-medium transition ${
                      theme === item.key
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/[0.05]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <div className="border-t border-zinc-100 pt-4 dark:border-white/[0.07]">
                <div className="mb-2.5 text-[13.5px] font-medium text-zinc-700 dark:text-zinc-300">
                  全局文字字号
                </div>
                <div className="grid grid-cols-3 gap-3">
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
                      className={`rounded-xl border px-3 py-2.5 text-[13.5px] font-medium transition ${
                        fontScale === item.key
                          ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                          : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-300 dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </div>
            </section>

            {/* 系统托盘与全局快捷键 */}
            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-3.5 dark:border-white/[0.07] dark:bg-[#121829]">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  系统托盘常驻 & 全局快捷键呼出
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  开启后关闭窗口会缩小到右下角托盘不退进程，随时按全局快捷键秒呼出 MoMo Studio。
                </p>
              </div>

              <label className="flex cursor-pointer items-center justify-between rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-700 dark:border-white/[0.07] dark:bg-white/[0.03] dark:text-slate-200">
                <span>点击关闭按钮时最小化到系统托盘（右键托盘图标可彻底退出或切换权限）</span>
                <input
                  type="checkbox"
                  checked={minimizeToTrayDraft}
                  onChange={(e) => setMinimizeToTrayDraft(e.target.checked)}
                  className="h-4 w-4 accent-indigo-600"
                />
              </label>

              <div className="flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  全局呼出快捷键：
                </span>
                <input
                  type="text"
                  value={globalShortcutDraft}
                  onChange={(e) => setGlobalShortcutDraft(e.target.value)}
                  placeholder="例如 Alt+Space 或 CommandOrControl+Shift+M"
                  className="w-60 rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveDesktopBehavior()}
                  className="rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
                >
                  保存并立即生效
                </button>
                {desktopTip && <span className="text-xs text-emerald-500">{desktopTip}</span>}
                {desktopErr && <span className="text-xs text-red-500">{desktopErr}</span>}
              </div>
            </section>

            {/* 自动更新系统 */}
            <section className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    版本与在线推送更新（electron-updater）
                  </h2>
                  <p className="text-xs text-slate-500">
                    当前客户端版本：<span className="font-mono font-semibold">v{appVersion}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void checkForUpdates()}
                  disabled={updateStatus.state === 'checking' || updateStatus.state === 'downloading'}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {updateStatus.state === 'checking' ? '检查中...' : '检查更新'}
                </button>
              </div>

              {updateStatus.state !== 'idle' && (
                <div
                  className={`rounded-lg border px-4 py-3 text-xs space-y-2 ${
                    updateStatus.state === 'error'
                      ? 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                      : updateStatus.state === 'downloaded' || updateStatus.state === 'available'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                        : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                  }`}
                >
                  <div className="font-medium">{updateStatus.message}</div>
                  {updateStatus.state === 'downloading' && (
                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/70">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${updateStatus.percent ?? 0}%` }}
                      />
                    </div>
                  )}
                  {updateStatus.state === 'available' && (
                    <button
                      type="button"
                      onClick={() => void downloadUpdate()}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      下载新版本 v{updateStatus.version}
                    </button>
                  )}
                  {updateStatus.state === 'downloaded' && (
                    <button
                      type="button"
                      onClick={() => void installUpdateNow()}
                      className="rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                    >
                      立即重启并安装 v{updateStatus.version}
                    </button>
                  )}
                </div>
              )}

              <div className="space-y-2.5 border-t border-slate-100 pt-3 dark:border-slate-800">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    更新源地址（Feed URL，指向存放 latest.yml 与安装包的目录，如 OSS / COS / GitHub Releases）
                  </label>
                  <input
                    type="text"
                    value={feedUrlDraft}
                    onChange={(e) => setFeedUrlDraft(e.target.value)}
                    placeholder="https://releases.yourdomain.com/momo-studio/"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-xs focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 select-text"
                  />
                </div>
                <div className="flex items-center justify-between">
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                    <input
                      type="checkbox"
                      checked={autoCheckDraft}
                      onChange={(e) => setAutoCheckDraft(e.target.checked)}
                      className="h-3.5 w-3.5 accent-blue-600"
                    />
                    启动 MoMo Studio 时后台自动检查更新
                  </label>
                  <div className="flex items-center gap-2">
                    {updateSavedTip && (
                      <span className="text-xs text-emerald-600">{updateSavedTip}</span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleSaveUpdateConfig()}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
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
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  一键接入主流 AI 服务商（{PROVIDER_PRESETS.length} 家预设）
                </h2>
                <p className="text-xs text-slate-500">
                  点击任意卡片即可自动填好 Base URL、协议类型与常用模型，只需粘贴 API Key 就能对话。
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowPresetMarket(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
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
                  className="flex flex-col items-start rounded-xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-400 hover:shadow-md dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500"
                >
                  <div className="flex w-full items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: preset.badgeColor }}
                      />
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        {preset.name}
                      </span>
                    </div>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 dark:bg-slate-800 dark:text-slate-400">
                      {preset.type === 'anthropic'
                        ? 'Anthropic'
                        : preset.type === 'ollama'
                          ? 'Local'
                          : 'OpenAI'}
                    </span>
                  </div>
                  <div className="mt-1.5 w-full truncate font-mono text-[11px] text-slate-400">
                    {preset.baseURL}
                  </div>
                  <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">
                    {preset.hint}
                  </div>
                </button>
              ))}
            </div>
          </div>
        ) : !selectedProvider ? (
          <div className="flex h-full items-center justify-center text-sm text-slate-500">
            请从左侧选择一个服务商，或点击「+ 主流服务商」一键添加。
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {selectedProvider.name}
                </h2>
                <p className="text-[13px] text-zinc-500 dark:text-zinc-400">
                  {systemPaths.dpapiEncrypted
                    ? 'API Key 已通过系统级加密（Windows DPAPI）保存在本机，所有模型请求均在主进程安全发起。'
                    : '当前为开发运行态（系统加密未激活），API Key 保存于本机主进程配置；打包正式版将自动启用 Windows DPAPI 加密。'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleDelete()}
                className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-800 dark:hover:bg-red-950/60"
              >
                删除服务商
              </button>
            </div>

            {notice && (
              <div
                className={`rounded-lg border px-4 py-3 text-sm select-text ${
                  notice.kind === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300'
                    : notice.kind === 'error'
                      ? 'border-red-200 bg-red-50 text-red-800 dark:border-red-800 dark:bg-red-950/60 dark:text-red-300'
                      : 'border-blue-200 bg-blue-50 text-blue-800 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300'
                }`}
              >
                <div className="font-medium">{notice.text}</div>
                {notice.detail && (
                  <pre className="mt-1.5 whitespace-pre-wrap break-all rounded bg-white/70 p-2 font-mono text-xs text-red-700 dark:bg-slate-900 dark:text-red-300">
                    {notice.detail}
                  </pre>
                )}
              </div>
            )}

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-4 dark:border-slate-800 dark:bg-slate-900">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    服务商名称
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 select-text"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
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
                      }
                    }}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                  >
                    <option value="openai-compatible">OpenAI 兼容服务（国内/海外通用）</option>
                    <option value="anthropic">Anthropic 原生（Claude /v1/messages）</option>
                    <option value="ollama">Ollama / 本地免 Key 服务</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Base URL
                </label>
                <input
                  type="text"
                  value={baseURL}
                  onChange={(e) => setBaseURL(e.target.value)}
                  placeholder="https://api.openai.com/v1"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 select-text"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  API Key {type === 'ollama' ? '（本地免填）' : ''}
                </label>
                <div className="flex gap-2">
                  <input
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={type === 'ollama' ? '可选' : 'sk-...'}
                    className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 select-text"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey((v) => !v)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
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
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {saving ? '保存中...' : '保存配置'}
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTestConnection()}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                >
                  {testing ? '测试中...' : '测试连接'}
                </button>
                <button
                  type="button"
                  disabled={fetchingModels}
                  onClick={() => void handleFetchModels()}
                  className="rounded-lg border border-blue-200 bg-blue-50 px-4 py-2 text-sm font-medium text-blue-700 hover:bg-blue-100 disabled:opacity-50 dark:border-blue-800 dark:bg-blue-950/60 dark:text-blue-300"
                >
                  {fetchingModels ? '获取中...' : '获取模型列表'}
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm space-y-3 dark:border-slate-800 dark:bg-slate-900">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  可用模型列表（{models.length}）
                </h3>
                <span className="text-xs text-slate-400">可自动拉取，也可手动添加自定义模型 ID</span>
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
                  className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-blue-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100 select-text"
                />
                <button
                  type="button"
                  onClick={() => void handleAddManualModel()}
                  className="rounded-lg bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-900 dark:bg-blue-600"
                >
                  + 添加模型
                </button>
              </div>

              {models.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-slate-400 dark:border-slate-700">
                  暂无模型。请点击上方「获取模型列表」或手动输入模型 ID。
                </div>
              ) : (
                <div className="flex max-h-56 flex-wrap gap-2 overflow-y-auto pt-1">
                  {models.map((m) => (
                    <span
                      key={m}
                      className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-100 px-3 py-1 font-mono text-xs text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                    >
                      <span>{m}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveModel(m)}
                        className="text-slate-400 hover:text-red-600"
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
