import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  Check,
  Clock,
  Compass,
  Copy,
  ExternalLink,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Send,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Wifi,
  WifiOff
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'
import type {
  AgentBrowserState,
  AutomationRunLog,
  AutomationTask,
  ManagedProcessInfo,
  NotificationChannelConfig,
  RemoteRelayConfig,
  RemoteRelayStatus,
  ScheduleKind,
  WeChatPushChannel
} from '../../../types'
import { isEmbeddingOrRerankModel } from '../../../utils/providerPresets'
import { AutomationListSkeleton } from './PageSkeleton'

type TabId = 'cron' | 'wechat-remote' | 'wechat-push' | 'runtime'

function ToggleSwitch({
  checked,
  disabled,
  label,
  onChange
}: {
  checked: boolean
  disabled?: boolean
  label: string
  onChange: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
      className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-[#111113] dark:bg-[#F4F4F6]' : 'bg-black/[0.14] dark:bg-white/[0.16]'
      }`}
    >
      <span
        className={`inline-block h-4.5 w-4.5 transform rounded-full bg-white shadow-sm transition-transform dark:bg-[#09090B] ${
          checked ? 'translate-x-[22px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  )
}

const CHANNEL_OPTIONS: Array<{
  value: WeChatPushChannel
  label: string
  hint: string
  placeholder: string
}> = [
  {
    value: 'serverchan',
    label: 'Server酱（个人微信直推 · 推荐）',
    hint: '微信扫码登录 sct.ftqq.com 即可获取 SendKey，10 秒接通个人微信服务号消息，0 封号风险。',
    placeholder: 'SCTxxxxxxxxxxxxxxxxxxxxxxxx'
  },
  {
    value: 'pushplus',
    label: 'PushPlus（个人微信直推）',
    hint: '微信扫码登录 pushplus.plus 获取 Token，支持 Markdown 格式消息推送到微信。',
    placeholder: '填入 PushPlus Token'
  },
  {
    value: 'wecom',
    label: '企业微信群机器人 Webhook',
    hint: '在企业微信群添加机器人，复制 Webhook 地址粘贴到下方即可（支持配合微信插件在个人微信查收）。',
    placeholder: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=...'
  },
  {
    value: 'feishu',
    label: '飞书自定义机器人 Webhook',
    hint: '在飞书群添加自定义机器人，粘贴 Webhook URL。',
    placeholder: 'https://open.feishu.cn/open-apis/bot/v2/hook/...'
  },
  {
    value: 'dingtalk',
    label: '钉钉自定义机器人 Webhook',
    hint: '在钉钉群添加自定义机器人，粘贴 Webhook URL。',
    placeholder: 'https://oapi.dingtalk.com/robot/send?access_token=...'
  },
  {
    value: 'webhook',
    label: '通用 JSON Webhook',
    hint: '向任意公网 HTTPS 接口 POST JSON（{ source, title, content, timestamp }）。',
    placeholder: 'https://example.com/webhook'
  },
  {
    value: 'none',
    label: '关闭推送',
    hint: '仅在桌面端留存任务执行日志与系统弹窗通知。',
    placeholder: ''
  }
]

function formatTime(ts?: number): string {
  if (!ts) return '—'
  return new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

export function AutomationPage(): React.JSX.Element {
  const { providers, assistants, currentAssistantId } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      assistants: s.assistants,
      currentAssistantId: s.currentAssistantId
    }))
  )

  const defaultBinding = useMemo(() => {
    const active = assistants.find((a) => a.id === currentAssistantId) ?? assistants[0]
    if (active && active.providerId && active.modelId) {
      return {
        providerId: active.providerId,
        modelId: active.modelId,
        workspacePaths: active.workspacePaths ?? (active.workspacePath ? [active.workspacePath] : [])
      }
    }
    const firstProv = providers.find((p) => p.models.some((m) => !isEmbeddingOrRerankModel(m)))
    const firstModel = firstProv?.models.find((m) => !isEmbeddingOrRerankModel(m)) ?? ''
    return {
      providerId: firstProv?.id ?? '',
      modelId: firstModel,
      workspacePaths: [] as string[]
    }
  }, [assistants, currentAssistantId, providers])

  const [tab, setTab] = useState<TabId>('cron')
  const [initialLoading, setInitialLoading] = useState(true)
  const [tasks, setTasks] = useState<AutomationTask[]>([])
  const [logs, setLogs] = useState<AutomationRunLog[]>([])
  const [processes, setProcesses] = useState<ManagedProcessInfo[]>([])
  const [browserState, setBrowserState] = useState<AgentBrowserState | null>(null)
  const [notifCfg, setNotifCfg] = useState<NotificationChannelConfig>({
    channel: 'none',
    secretOrUrl: '',
    titlePrefix: 'MoMo Studio',
    notifyOnTaskComplete: true
  })
  const [relayCfg, setRelayCfg] = useState<RemoteRelayConfig>({
    enabled: false,
    serverUrl: 'https://studio.momostation.asia',
    pairToken: '',
    providerId: defaultBinding.providerId,
    modelId: defaultBinding.modelId,
    workspacePaths: defaultBinding.workspacePaths,
    toolsEnabled: true,
    webSearchEnabled: true,
    browserEnabled: true,
    pushResultToWeChat: true
  })
  const [relayStatus, setRelayStatus] = useState<RemoteRelayStatus | null>(null)

  // 新建/编辑定时任务表单
  const [showTaskForm, setShowTaskForm] = useState(false)
  const [draftName, setDraftName] = useState('')
  const [draftKind, setDraftKind] = useState<ScheduleKind>('daily')
  const [draftExpr, setDraftExpr] = useState('08:30')
  const [draftPrompt, setDraftPrompt] = useState('')
  const [draftProviderModel, setDraftProviderModel] = useState(
    defaultBinding.providerId && defaultBinding.modelId
      ? `${defaultBinding.providerId}::${defaultBinding.modelId}`
      : ''
  )
  const [draftTools, setDraftTools] = useState(true)
  const [draftWeb, setDraftWeb] = useState(true)
  const [draftBrowser, setDraftBrowser] = useState(false)
  const [draftPush, setDraftPush] = useState(true)

  const [runningId, setRunningId] = useState<string | null>(null)
  const [notifSaving, setNotifSaving] = useState(false)
  const [notifTestMsg, setNotifTestMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [relaySaving, setRelaySaving] = useState(false)
  const [copiedMobileUrl, setCopiedMobileUrl] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const showToast = useCallback((msg: string) => {
    setToast(msg)
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2600)
  }, [])

  const loadAll = useCallback(async () => {
    const [tList, lList, nCfg, rCfg, rStat, pList, bState] = await Promise.all([
      window.api.listAutomationTasks(),
      window.api.listAutomationLogs(),
      window.api.getNotificationConfig(),
      window.api.getRemoteRelayConfig(),
      window.api.getRemoteRelayStatus(),
      window.api.listProcesses(),
      window.api.getBrowserState()
    ])
    setTasks(tList)
    setLogs(lList)
    setNotifCfg(nCfg)
    setRelayCfg({
      ...rCfg,
      providerId: rCfg.providerId || defaultBinding.providerId,
      modelId: rCfg.modelId || defaultBinding.modelId,
      workspacePaths:
        rCfg.workspacePaths.length > 0 ? rCfg.workspacePaths : defaultBinding.workspacePaths
    })
    setRelayStatus(rStat)
    setProcesses(pList)
    setBrowserState(bState)
    setInitialLoading(false)
  }, [defaultBinding])

  useEffect(() => {
    void loadAll()
    const unsub = window.api.onAutomationUpdated(() => {
      void loadAll()
    })
    return () => unsub()
  }, [loadAll])

  const modelOptions = useMemo(() => {
    const items: Array<{ key: string; label: string }> = []
    for (const p of providers) {
      for (const m of p.models) {
        if (!isEmbeddingOrRerankModel(m)) {
          items.push({ key: `${p.id}::${m}`, label: `${m} · ${p.name}` })
        }
      }
    }
    return items
  }, [providers])

  const handleCreateTask = async (): Promise<void> => {
    if (!draftName.trim() || !draftPrompt.trim()) {
      showToast('请填写任务名称与执行指令')
      return
    }
    const [provId, modId] = (draftProviderModel || `${defaultBinding.providerId}::${defaultBinding.modelId}`).split('::')
    if (!provId || !modId) {
      showToast('请先在设置中配置可用模型服务商')
      return
    }
    const now = Date.now()
    const newTask: AutomationTask = {
      id: `cron_${now}_${Math.random().toString(36).slice(2, 6)}`,
      name: draftName.trim(),
      enabled: true,
      scheduleKind: draftKind,
      scheduleExpr: draftExpr.trim() || (draftKind === 'daily' ? '08:30' : draftKind === 'interval' ? '60' : '30 8 * * *'),
      prompt: draftPrompt.trim(),
      providerId: provId,
      modelId: modId,
      workspacePaths: defaultBinding.workspacePaths,
      toolsEnabled: draftTools,
      webSearchEnabled: draftWeb,
      browserEnabled: draftBrowser,
      pushToWeChat: draftPush,
      lastStatus: 'idle',
      createdAt: now,
      updatedAt: now
    }
    const next = await window.api.saveAutomationTask(newTask)
    setTasks(next)
    setShowTaskForm(false)
    setDraftName('')
    setDraftPrompt('')
    showToast('定时任务已创建并加入后台调度')
  }

  const handleToggleTask = async (task: AutomationTask): Promise<void> => {
    const next = await window.api.saveAutomationTask({ ...task, enabled: !task.enabled })
    setTasks(next)
  }

  const handleRunTaskNow = async (task: AutomationTask): Promise<void> => {
    setRunningId(task.id)
    try {
      await window.api.runAutomationTaskNow(task.id)
      await loadAll()
      showToast(`「${task.name}」执行完毕`)
    } catch (err) {
      showToast(`执行失败：${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setRunningId(null)
    }
  }

  const handleSaveNotification = async (): Promise<void> => {
    setNotifSaving(true)
    try {
      const saved = await window.api.saveNotificationConfig(notifCfg)
      setNotifCfg(saved)
      showToast('微信推送配置已加密保存')
    } finally {
      setNotifSaving(false)
    }
  }

  const handleTestNotification = async (): Promise<void> => {
    setNotifTestMsg(null)
    setNotifSaving(true)
    try {
      const res = await window.api.testNotification(notifCfg)
      setNotifTestMsg({ ok: res.ok, text: res.message })
    } finally {
      setNotifSaving(false)
    }
  }

  const handleSaveRelay = async (override?: Partial<RemoteRelayConfig>): Promise<void> => {
    setRelaySaving(true)
    try {
      const merged = { ...relayCfg, ...override }
      const saved = await window.api.saveRemoteRelayConfig(merged)
      setRelayCfg(saved)
      window.setTimeout(() => {
        void window.api.getRemoteRelayStatus().then(setRelayStatus)
      }, 600)
      showToast(saved.enabled ? '微信远程派活已开启，正在连接中继' : '已保存并断开远程连接')
    } finally {
      setRelaySaving(false)
    }
  }

  const handleCopyMobileUrl = async (): Promise<void> => {
    if (!relayStatus?.mobileUrl) return
    try {
      await navigator.clipboard.writeText(relayStatus.mobileUrl)
      setCopiedMobileUrl(true)
      window.setTimeout(() => setCopiedMobileUrl(false), 1800)
    } catch {
      // ignore
    }
  }

  const selectedChannelMeta =
    CHANNEL_OPTIONS.find((c) => c.value === notifCfg.channel) ?? CHANNEL_OPTIONS[0]

  return (
    <div className="apple-glass-canvas view-enter flex h-full w-full flex-col overflow-hidden">
      <div className="mx-auto flex h-full w-full max-w-5xl flex-col px-6 py-6">
        {/* 顶栏 */}
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-[20px] font-semibold tracking-tight text-zinc-950 dark:text-zinc-50">
            自动化
          </h1>
          <div className="flex items-center gap-2">
            {relayStatus && (relayStatus.connected || relayStatus.lastError || relayStatus.connecting) && (
              <span
                className={`inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12px] font-medium ${
                  relayStatus.lastError
                    ? 'border-amber-300/70 bg-amber-50 text-amber-800 dark:border-amber-500/30 dark:bg-amber-950/40 dark:text-amber-200'
                    : 'border-black/[0.08] bg-white/75 text-zinc-600 dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-300'
                }`}
              >
                {relayStatus.connected ? (
                  <>
                    <Wifi className="h-3.5 w-3.5 text-zinc-500 dark:text-zinc-400" />
                    微信远程在线
                  </>
                ) : (
                  <>
                    <WifiOff className="h-3.5 w-3.5" />
                    {relayStatus.connecting ? '连接中...' : '中继连接异常'}
                  </>
                )}
              </span>
            )}
            <button
              type="button"
              onClick={() => void loadAll()}
              className="inline-flex h-8 min-w-[74px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.09] bg-white/80 px-3 text-[12.5px] font-medium text-zinc-700 transition hover:bg-white dark:border-white/10 dark:bg-white/[0.06] dark:text-zinc-200"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>刷新</span>
            </button>
          </div>
        </div>

        {/* 极简分段导航：栏目写名称 */}
        <div className="mb-5 inline-flex w-fit items-center gap-1 rounded-2xl border border-black/[0.07] bg-black/[0.035] p-1 dark:border-white/[0.08] dark:bg-white/[0.04]">
          {(
            [
              { id: 'cron', label: '定时任务', icon: Clock },
              { id: 'wechat-remote', label: '微信远程', icon: Smartphone },
              { id: 'wechat-push', label: '微信推送', icon: Bell },
              { id: 'runtime', label: '运行状态', icon: Terminal }
            ] as const
          ).map((item) => {
            const Icon = item.icon
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-[13px] font-medium transition ${
                  active
                    ? 'bg-white text-zinc-950 shadow-sm dark:bg-[#26262B] dark:text-zinc-50'
                    : 'text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        {/* 内容区 */}
        <div className="min-h-0 flex-1 overflow-y-auto pr-1 space-y-4">
          {/* 1. 定时任务 */}
          {tab === 'cron' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-[13px] text-zinc-500 dark:text-zinc-400">
                  最小化到托盘后仍在后台准时运行
                </span>
                <button
                  type="button"
                  onClick={() => setShowTaskForm((v) => !v)}
                  className="inline-flex h-9 min-w-[104px] items-center justify-center gap-1.5 rounded-xl bg-zinc-900 px-3.5 text-[13px] font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
                >
                  <Plus className="h-4 w-4" />
                  <span>{showTaskForm ? '收起表单' : '新建任务'}</span>
                </button>
              </div>

              {showTaskForm && (
                <div className="apple-glass-card rounded-2xl p-5 space-y-4">
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                        任务名称
                      </label>
                      <input
                        type="text"
                        value={draftName}
                        onChange={(e) => setDraftName(e.target.value)}
                        placeholder="例如：每日 AI 行业早报 / 定时整理桌面文件"
                        className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                        执行模型
                      </label>
                      <select
                        value={draftProviderModel}
                        onChange={(e) => setDraftProviderModel(e.target.value)}
                        className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                      >
                        <option value="">跟随当前助手模型</option>
                        {modelOptions.map((opt) => (
                          <option key={opt.key} value={opt.key}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                        调度方式
                      </label>
                      <select
                        value={draftKind}
                        onChange={(e) => {
                          const k = e.target.value as ScheduleKind
                          setDraftKind(k)
                          if (k === 'daily') setDraftExpr('08:30')
                          else if (k === 'interval') setDraftExpr('60')
                          else setDraftExpr('30 8 * * 1-5')
                        }}
                        className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                      >
                        <option value="daily">每天定时（HH:MM）</option>
                        <option value="interval">每隔 N 分钟</option>
                        <option value="cron">标准 5 段 Cron 表达式</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                        {draftKind === 'daily'
                          ? '触发时间（24 小时制，如 08:30）'
                          : draftKind === 'interval'
                            ? '间隔分钟数（最小 5 分钟）'
                            : 'Cron（分 时 日 月 周，如 30 8 * * 1-5）'}
                      </label>
                      <input
                        type="text"
                        value={draftExpr}
                        onChange={(e) => setDraftExpr(e.target.value)}
                        className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 font-mono text-[13.5px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                      交给 Agent 的完整指令
                    </label>
                    <textarea
                      rows={3}
                      value={draftPrompt}
                      onChange={(e) => setDraftPrompt(e.target.value)}
                      placeholder="例如：联网搜索今天最重要的 5 条 AI 开源与大模型动态，整理成简洁要点并附来源链接。"
                      className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-5 text-[13px] text-zinc-700 dark:text-zinc-300">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftTools}
                        onChange={(e) => setDraftTools(e.target.checked)}
                        className="accent-zinc-900 dark:accent-zinc-100"
                      />
                      允许本地文件/文档工具
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftWeb}
                        onChange={(e) => setDraftWeb(e.target.checked)}
                        className="accent-zinc-900 dark:accent-zinc-100"
                      />
                      开启联网搜索
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftBrowser}
                        onChange={(e) => setDraftBrowser(e.target.checked)}
                        className="accent-zinc-900 dark:accent-zinc-100"
                      />
                      开启内置浏览器
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={draftPush}
                        onChange={(e) => setDraftPush(e.target.checked)}
                        className="accent-zinc-900 dark:accent-zinc-100"
                      />
                      完成后推送到微信
                    </label>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowTaskForm(false)}
                      className="rounded-xl px-3.5 py-2 text-[13px] text-zinc-500 hover:bg-black/[0.04]"
                    >
                      取消
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleCreateTask()}
                      className="rounded-xl bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
                    >
                      保存并启用
                    </button>
                  </div>
                </div>
              )}

              {initialLoading ? (
                <AutomationListSkeleton rows={3} />
              ) : tasks.length === 0 ? (
                <div className="apple-glass-card rounded-2xl px-6 py-12 text-center">
                  <Clock className="mx-auto mb-3 h-7 w-7 text-zinc-400" />
                  <div className="text-[14.5px] font-medium text-zinc-800 dark:text-zinc-200">
                    暂无定时任务
                  </div>
                  <p className="mt-1 text-[13px] text-zinc-500">
                    点击右上角「新建任务」设置每天或按间隔自动执行。
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {tasks.map((task) => (
                    <div
                      key={task.id}
                      role="button"
                      tabIndex={0}
                      onClick={() => void handleToggleTask(task)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault()
                          void handleToggleTask(task)
                        }
                      }}
                      className="apple-glass-card flex cursor-pointer flex-col justify-between gap-3 rounded-2xl p-4 transition hover:bg-white/90 sm:flex-row sm:items-center dark:hover:bg-white/[0.06]"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-semibold text-zinc-900 dark:text-zinc-100">
                            {task.name}
                          </span>
                          <span className="rounded-md bg-black/[0.05] px-2 py-0.5 font-mono text-[11.5px] text-zinc-600 dark:bg-white/[0.08] dark:text-zinc-300">
                            {task.scheduleKind === 'daily'
                              ? `每天 ${task.scheduleExpr}`
                              : task.scheduleKind === 'interval'
                                ? `每 ${task.scheduleExpr} 分钟`
                                : `Cron: ${task.scheduleExpr}`}
                          </span>
                          <span className="font-mono text-[11.5px] text-zinc-400">
                            {task.modelId}
                          </span>
                          {task.lastStatus === 'error' && (
                            <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:bg-red-500/20 dark:text-red-300">
                              上次失败
                            </span>
                          )}
                        </div>
                        <p className="mt-1 line-clamp-2 text-[13px] text-zinc-600 dark:text-zinc-400">
                          {task.prompt}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[12px] text-zinc-400">
                          <span>下次触发：{task.enabled ? formatTime(task.nextRunAt) : '已暂停'}</span>
                          <span>上次执行：{formatTime(task.lastRunAt)}</span>
                          {task.lastSummary && (
                            <span className="max-w-xs truncate text-zinc-500 dark:text-zinc-400">
                              {task.lastSummary}
                            </span>
                          )}
                        </div>
                      </div>
                      <div
                        className="flex shrink-0 items-center gap-2.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={runningId === task.id}
                          onClick={() => void handleRunTaskNow(task)}
                          className="inline-flex h-8 min-w-[88px] items-center justify-center gap-1 rounded-xl border border-black/[0.09] bg-white px-3 text-[12.5px] font-medium text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-200"
                        >
                          {runningId === task.id ? (
                            <>
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              <span>运行中</span>
                            </>
                          ) : (
                            <>
                              <Play className="h-3.5 w-3.5" />
                              <span>立即运行</span>
                            </>
                          )}
                        </button>
                        <ToggleSwitch
                          checked={task.enabled}
                          label={task.enabled ? '暂停任务' : '启用任务'}
                          onChange={() => void handleToggleTask(task)}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void window.api.deleteAutomationTask(task.id).then(setTasks)
                          }
                          className="rounded-xl p-2 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/40"
                          title="删除任务"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* 2. 微信内专属远程派活 */}
          {tab === 'wechat-remote' && (
            <div className="space-y-4">
              <div className="apple-glass-card rounded-2xl p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-[15.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                      微信远程派活
                    </h2>
                    <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
                      将专属链接发到微信「文件传输助手」或收藏置顶，打开即可遥控电脑干活。
                    </p>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <span className="text-[13px] text-zinc-600 dark:text-zinc-300">远程接单</span>
                    <ToggleSwitch
                      checked={relayCfg.enabled}
                      disabled={relaySaving}
                      label="切换微信远程接单"
                      onChange={() => void handleSaveRelay({ enabled: !relayCfg.enabled })}
                    />
                  </div>
                </div>

                {relayStatus && (
                  <div className="rounded-xl border border-black/[0.07] bg-black/[0.025] p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                    <div className="mb-2 flex items-center justify-between">
                      <span className="text-[12.5px] font-medium text-zinc-700 dark:text-zinc-300">
                        微信专属派活链接（密钥保存在 URL #锚点中，绝不落盘服务器日志）
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void window.api.regenerateRemotePairToken().then((saved) => {
                            setRelayCfg(saved)
                            void window.api.getRemoteRelayStatus().then(setRelayStatus)
                            showToast('已生成全新配对密钥，旧链接立即作废')
                          })
                        }
                        className="text-[12px] text-zinc-500 underline underline-offset-2 hover:text-zinc-900 dark:hover:text-zinc-100"
                      >
                        重置密钥
                      </button>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={relayStatus.mobileUrl}
                        className="min-w-0 flex-1 rounded-lg border border-black/[0.08] bg-white px-3 py-2 font-mono text-[12px] text-zinc-700 dark:border-white/10 dark:bg-[#16161A] dark:text-zinc-300"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyMobileUrl()}
                        className="inline-flex h-9 min-w-[104px] shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-900 px-3.5 text-[12.5px] font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
                      >
                        {copiedMobileUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                        <span>{copiedMobileUrl ? '已复制' : '复制链接'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void window.api.openExternalUrl(relayStatus.mobileUrl)}
                        className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-black/[0.1] bg-white px-3 text-[12.5px] text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-200"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>打开</span>
                      </button>
                    </div>
                    {relayStatus.lastError && (
                      <div className="mt-2 text-[12px] text-amber-600 dark:text-amber-400">
                        最近连接状态：{relayStatus.lastError}
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                      中继服务器地址
                    </label>
                    <input
                      type="text"
                      value={relayCfg.serverUrl}
                      onChange={(e) => setRelayCfg({ ...relayCfg, serverUrl: e.target.value })}
                      className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 font-mono text-[13px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                      远程任务默认执行模型
                    </label>
                    <select
                      value={
                        relayCfg.providerId && relayCfg.modelId
                          ? `${relayCfg.providerId}::${relayCfg.modelId}`
                          : ''
                      }
                      onChange={(e) => {
                        const [pId, mId] = e.target.value.split('::')
                        if (pId && mId) setRelayCfg({ ...relayCfg, providerId: pId, modelId: mId })
                      }}
                      className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                    >
                      <option value="">请选择模型</option>
                      {modelOptions.map((opt) => (
                        <option key={opt.key} value={opt.key}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-5 text-[13px] text-zinc-700 dark:text-zinc-300">
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={relayCfg.toolsEnabled}
                      onChange={(e) => setRelayCfg({ ...relayCfg, toolsEnabled: e.target.checked })}
                      className="accent-zinc-900 dark:accent-zinc-100"
                    />
                    允许工作区文件/办公工具（自动拦截删除与高危命令）
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={relayCfg.webSearchEnabled}
                      onChange={(e) =>
                        setRelayCfg({ ...relayCfg, webSearchEnabled: e.target.checked })
                      }
                      className="accent-zinc-900 dark:accent-zinc-100"
                    />
                    允许联网搜索
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={relayCfg.browserEnabled}
                      onChange={(e) =>
                        setRelayCfg({ ...relayCfg, browserEnabled: e.target.checked })
                      }
                      className="accent-zinc-900 dark:accent-zinc-100"
                    />
                    允许内置浏览器
                  </label>
                  <label className="inline-flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={relayCfg.pushResultToWeChat}
                      onChange={(e) =>
                        setRelayCfg({ ...relayCfg, pushResultToWeChat: e.target.checked })
                      }
                      className="accent-zinc-900 dark:accent-zinc-100"
                    />
                    结果同步推送到微信消息
                  </label>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => void window.api.reconnectRemoteRelay().then(setRelayStatus)}
                    className="rounded-xl border border-black/[0.1] px-3.5 py-2 text-[13px] text-zinc-700 hover:bg-black/[0.04] dark:border-white/10 dark:text-zinc-200"
                  >
                    立即重连
                  </button>
                  <button
                    type="button"
                    disabled={relaySaving}
                    onClick={() => void handleSaveRelay()}
                    className="rounded-xl bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
                  >
                    保存远程配置
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 3. 微信推送通知 */}
          {tab === 'wechat-push' && (
            <div className="apple-glass-card rounded-2xl p-5 space-y-4">
              <div>
                <h2 className="text-[15.5px] font-semibold text-zinc-900 dark:text-zinc-100">
                  微信结果推送通道
                </h2>
                <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">
                  配置后，定时任务与微信远程任务完成时会立刻向你的手机微信发送摘要报告（所有密钥均经 Windows DPAPI 加密存储）。
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                    推送通道
                  </label>
                  <select
                    value={notifCfg.channel}
                    onChange={(e) =>
                      setNotifCfg({
                        ...notifCfg,
                        channel: e.target.value as WeChatPushChannel
                      })
                    }
                    className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                  >
                    {CHANNEL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                    消息标题前缀
                  </label>
                  <input
                    type="text"
                    value={notifCfg.titlePrefix || ''}
                    onChange={(e) => setNotifCfg({ ...notifCfg, titlePrefix: e.target.value })}
                    placeholder="MoMo Studio"
                    className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 text-[13.5px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                  />
                </div>
              </div>

              {notifCfg.channel !== 'none' && (
                <div>
                  <label className="mb-1 block text-[12.5px] font-medium text-zinc-600 dark:text-zinc-300">
                    SendKey / Token / Webhook URL
                  </label>
                  <input
                    type="password"
                    value={notifCfg.secretOrUrl}
                    onChange={(e) => setNotifCfg({ ...notifCfg, secretOrUrl: e.target.value })}
                    placeholder={selectedChannelMeta.placeholder}
                    className="w-full rounded-xl border border-black/[0.1] bg-white px-3 py-2 font-mono text-[13px] text-zinc-900 dark:border-white/10 dark:bg-[#19191D] dark:text-zinc-100"
                  />
                  <p className="mt-1.5 text-[12px] text-zinc-500">{selectedChannelMeta.hint}</p>
                </div>
              )}

              {notifTestMsg && (
                <div
                  className={`rounded-xl px-3.5 py-2.5 text-[13px] ${
                    notifTestMsg.ok
                      ? 'bg-black/[0.04] text-zinc-700 dark:bg-white/[0.06] dark:text-zinc-200'
                      : 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300'
                  }`}
                >
                  {notifTestMsg.text}
                </div>
              )}

              <div className="flex justify-end gap-2">
                {notifCfg.channel !== 'none' && (
                  <button
                    type="button"
                    disabled={notifSaving}
                    onClick={() => void handleTestNotification()}
                    className="inline-flex h-9 min-w-[104px] items-center justify-center gap-1.5 rounded-xl border border-black/[0.1] px-3.5 text-[13px] font-medium text-zinc-700 hover:bg-black/[0.04] disabled:opacity-50 dark:border-white/10 dark:text-zinc-200"
                  >
                    <Send className="h-3.5 w-3.5" />
                    <span>测试推送</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={notifSaving}
                  onClick={() => void handleSaveNotification()}
                  className="h-9 min-w-[88px] rounded-xl bg-zinc-900 px-4 text-[13px] font-medium text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  保存配置
                </button>
              </div>
            </div>
          )}

          {/* 4. 后台进程、内置浏览器与执行日志 */}
          {tab === 'runtime' && (
            <div className="space-y-4">
              {/* 内置浏览器状态 */}
              <div className="apple-glass-card flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4">
                <div className="flex items-center gap-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-black/[0.05] text-zinc-800 dark:bg-white/[0.08] dark:text-zinc-100">
                    <Compass className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                      内置可控 Agent 浏览器
                    </div>
                    <div className="text-[12.5px] text-zinc-500">
                      {browserState?.open
                        ? `${browserState.title || '已打开'} · ${browserState.url || ''}`
                        : '未启动（对话开启「浏览器」开关后自动按需启动，可弹出窗口手动登录网站）'}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void window.api
                        .toggleBrowserWindow(!browserState?.visible)
                        .then(setBrowserState)
                    }
                    className="rounded-xl border border-black/[0.1] bg-white px-3 py-1.5 text-[12.5px] font-medium text-zinc-800 hover:bg-zinc-50 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-200"
                  >
                    {browserState?.visible ? '隐藏窗口（后台运行）' : '弹出实时窗口'}
                  </button>
                  {browserState?.open && (
                    <button
                      type="button"
                      onClick={() => void window.api.closeBrowserWindow().then(setBrowserState)}
                      className="rounded-xl px-3 py-1.5 text-[12.5px] text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      关闭会话
                    </button>
                  )}
                </div>
              </div>

              {/* 托管后台进程 */}
              <div className="apple-glass-card rounded-2xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                    托管后台进程（start_process）
                  </h3>
                  <span className="text-[12px] text-zinc-400">
                    退出软件时自动释放全部子进程与端口
                  </span>
                </div>
                {processes.length === 0 ? (
                  <div className="py-4 text-center text-[13px] text-zinc-400">
                    当前没有托管的后台开发服务进程
                  </div>
                ) : (
                  <div className="space-y-2">
                    {processes.map((proc) => (
                      <div
                        key={proc.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-black/[0.06] bg-white/70 px-3.5 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.03]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[12.5px] font-medium text-zinc-900 dark:text-zinc-100">
                              {proc.command}
                            </span>
                            <span
                              className={`rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                proc.status === 'error'
                                  ? 'bg-red-50 text-red-600 dark:bg-red-500/20 dark:text-red-300'
                                  : 'bg-black/[0.05] text-zinc-600 dark:bg-white/10 dark:text-zinc-300'
                              }`}
                            >
                              {proc.status}
                            </span>
                            {proc.detectedPorts.length > 0 && (
                              <span className="font-mono text-[11px] text-zinc-500">
                                端口: {proc.detectedPorts.join(', ')}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11.5px] text-zinc-400">
                            {proc.id} · PID {proc.pid ?? '-'} · {proc.cwd}
                          </div>
                        </div>
                        {proc.status === 'running' && (
                          <button
                            type="button"
                            onClick={() =>
                              void window.api.stopProcess(proc.id).then(() => loadAll())
                            }
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-[12px] font-medium text-red-600 hover:bg-red-100 dark:bg-red-950/40 dark:text-red-300"
                          >
                            <Square className="h-3 w-3" />
                            终止
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* 自动化与微信远程执行日志 */}
              <div className="apple-glass-card rounded-2xl p-4">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                    最近执行记录（{logs.length}）
                  </h3>
                  {logs.length > 0 && (
                    <button
                      type="button"
                      onClick={() => void window.api.clearAutomationLogs().then(() => setLogs([]))}
                      className="text-[12px] text-zinc-400 hover:text-red-500"
                    >
                      清空日志
                    </button>
                  )}
                </div>
                {logs.length === 0 ? (
                  <div className="py-6 text-center text-[13px] text-zinc-400">暂无执行记录</div>
                ) : (
                  <div className="space-y-2.5">
                    {logs.map((log) => (
                      <details
                        key={log.id}
                        className="rounded-xl border border-black/[0.06] bg-white/70 px-3.5 py-2.5 dark:border-white/[0.07] dark:bg-white/[0.03]"
                      >
                        <summary className="flex cursor-pointer items-center justify-between gap-2 text-[13px]">
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="font-medium text-zinc-900 dark:text-zinc-100">
                              {log.taskName}
                            </span>
                            <span className="rounded bg-black/[0.05] px-1.5 py-0.5 text-[11px] text-zinc-500 dark:bg-white/[0.08]">
                              {log.source === 'remote-wechat'
                                ? '微信远程'
                                : log.source === 'cron'
                                  ? '定时触发'
                                  : '手动触发'}
                            </span>
                            {log.status === 'error' && (
                              <span className="rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-600 dark:bg-red-500/20 dark:text-red-300">
                                失败
                              </span>
                            )}
                            {log.pushed && (
                              <span className="text-[11px] text-zinc-400">· 已推微信</span>
                            )}
                          </div>
                          <span className="shrink-0 font-mono text-[11.5px] text-zinc-400">
                            {formatTime(log.startedAt)}
                          </span>
                        </summary>
                        <div className="mt-2.5 space-y-2 border-t border-black/[0.06] pt-2.5 text-[12.5px] dark:border-white/[0.06]">
                          <div className="text-zinc-500">指令：{log.prompt}</div>
                          <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-zinc-50 p-3 font-mono text-[12px] text-zinc-700 select-text dark:bg-[#141418] dark:text-zinc-300">
                            {log.output}
                          </pre>
                        </div>
                      </details>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      {toast && (
        <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-zinc-900 px-4 py-2.5 text-[13px] font-medium text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900">
          {toast}
        </div>
      )}
    </div>
  )
}
