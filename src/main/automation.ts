import crypto from 'node:crypto'
import type {
  AutomationRunLog,
  AutomationTask,
  RemoteRelayConfig,
  RemoteRelayStatus
} from '../types'
import { runHeadlessAgentTask } from './agentRunner'
import { sendWeChatNotification } from './notifications'
import { proxiedFetch } from './proxy'
import {
  appendAutomationLog,
  getAutomationTasks,
  getNotificationConfig,
  getRemoteRelayConfig,
  saveAutomationTask
} from './store'
import { assertSafePublicHttpUrl } from './urlSafety'

// ==================== 纯 Node 轻量 Cron 计算引擎 ====================

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const result = new Set<number>()
  const parts = field.trim().split(',')
  for (const rawPart of parts) {
    const part = rawPart.trim()
    if (!part) return null
    const [rangeExpr, stepExpr] = part.split('/')
    const step = stepExpr !== undefined ? Number(stepExpr) : 1
    if (!Number.isInteger(step) || step <= 0) return null

    if (rangeExpr === '*') {
      for (let v = min; v <= max; v += step) result.add(v)
      continue
    }
    if (rangeExpr.includes('-')) {
      const [sStr, eStr] = rangeExpr.split('-')
      const s = Number(sStr)
      const e = Number(eStr)
      if (!Number.isInteger(s) || !Number.isInteger(e) || s < min || e > max || s > e) return null
      for (let v = s; v <= e; v += step) result.add(v)
      continue
    }
    const single = Number(rangeExpr)
    if (!Number.isInteger(single) || single < min || single > max) return null
    result.add(single)
  }
  return result.size > 0 ? result : null
}

/** 计算下一触发时间戳（毫秒），支持 daily("HH:MM")、interval("分钟数") 与标准 5 段 cron */
export function computeNextRunAt(
  kind: AutomationTask['scheduleKind'],
  expr: string,
  fromMs = Date.now()
): number | undefined {
  const trimmed = (expr || '').trim()
  if (!trimmed) return undefined

  if (kind === 'interval') {
    const minutes = Math.max(5, Math.min(10_080, Number(trimmed) || 60))
    return fromMs + minutes * 60_000
  }

  if (kind === 'daily') {
    const m = /^(\d{1,2}):(\d{2})$/.exec(trimmed)
    if (!m) return undefined
    const hour = Number(m[1])
    const minute = Number(m[2])
    if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined
    const candidate = new Date(fromMs)
    candidate.setSeconds(0, 0)
    candidate.setHours(hour, minute, 0, 0)
    if (candidate.getTime() <= fromMs + 1000) {
      candidate.setDate(candidate.getDate() + 1)
    }
    return candidate.getTime()
  }

  // 标准 5 段 Cron：min hour dom month dow
  const fields = trimmed.split(/\s+/)
  if (fields.length !== 5) return undefined
  const mins = parseCronField(fields[0], 0, 59)
  const hours = parseCronField(fields[1], 0, 23)
  const doms = parseCronField(fields[2], 1, 31)
  const months = parseCronField(fields[3], 1, 12)
  const dows = parseCronField(fields[4], 0, 7)
  if (!mins || !hours || !doms || !months || !dows) return undefined
  if (dows.has(7)) dows.add(0)

  const probe = new Date(fromMs)
  probe.setSeconds(0, 0)
  probe.setMinutes(probe.getMinutes() + 1)

  // 向前最多扫描 31 天（44640 分钟），耗时 < 2ms
  for (let i = 0; i < 44_640; i++) {
    if (
      months.has(probe.getMonth() + 1) &&
      doms.has(probe.getDate()) &&
      dows.has(probe.getDay()) &&
      hours.has(probe.getHours()) &&
      mins.has(probe.getMinutes())
    ) {
      return probe.getTime()
    }
    probe.setMinutes(probe.getMinutes() + 1)
  }
  return undefined
}

// ==================== 定时调度器与远程微信中继引擎 ====================

let schedulerTimer: ReturnType<typeof setInterval> | null = null
const runningTaskIds = new Set<string>()
let updateListener: (() => void) | null = null

export function setAutomationUpdateListener(fn: (() => void) | null): void {
  updateListener = fn
}

function notifyUi(): void {
  try {
    updateListener?.()
  } catch {
    // ignore
  }
}

function showDesktopNotification(title: string, body: string): void {
  if (!process.versions?.electron) return
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      Notification?: {
        isSupported?: () => boolean
        new (opts: { title: string; body: string }): { show: () => void }
      }
    }
    if (electron.Notification?.isSupported?.()) {
      new electron.Notification({
        title: title.slice(0, 64),
        body: body.replace(/\s+/g, ' ').slice(0, 140)
      }).show()
    }
  } catch {
    // ignore
  }
}

export async function executeAutomationTask(
  task: AutomationTask,
  source: 'cron' | 'manual'
): Promise<AutomationRunLog> {
  const logId = `run_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`
  const startedAt = Date.now()

  runningTaskIds.add(task.id)
  saveAutomationTask({
    ...task,
    lastRunAt: startedAt,
    lastStatus: 'running',
    nextRunAt: computeNextRunAt(task.scheduleKind, task.scheduleExpr, startedAt)
  })
  notifyUi()

  let log: AutomationRunLog = {
    id: logId,
    taskId: task.id,
    taskName: task.name,
    source,
    prompt: task.prompt,
    status: 'running',
    output: '',
    pushed: false,
    startedAt
  }

  try {
    const res = await runHeadlessAgentTask({
      prompt: task.prompt,
      providerId: task.providerId,
      modelId: task.modelId,
      assistantId: task.assistantId,
      workspacePaths: task.workspacePaths,
      toolsEnabled: task.toolsEnabled,
      webSearchEnabled: task.webSearchEnabled,
      browserEnabled: task.browserEnabled
    })

    const finalText = res.ok ? res.output : `执行失败：${res.error || '未知错误'}`
    let pushed = false
    let pushMessage: string | undefined

    const notifCfg = getNotificationConfig()
    if (task.pushToWeChat && notifCfg.channel !== 'none' && notifCfg.secretOrUrl.trim()) {
      const pushRes = await sendWeChatNotification(
        notifCfg,
        `${task.name}（${res.ok ? '成功' : '失败'}）`,
        finalText
      )
      pushed = pushRes.ok
      pushMessage = pushRes.message
    }

    log = {
      ...log,
      status: res.ok ? 'success' : 'error',
      output: finalText.slice(0, 12_000),
      pushed,
      pushMessage,
      endedAt: Date.now()
    }

    saveAutomationTask({
      ...task,
      lastRunAt: startedAt,
      lastStatus: res.ok ? 'success' : 'error',
      lastSummary: finalText.replace(/\s+/g, ' ').slice(0, 140),
      nextRunAt: computeNextRunAt(task.scheduleKind, task.scheduleExpr, Date.now())
    })
    appendAutomationLog(log)
    showDesktopNotification(`定时任务：${task.name}`, finalText)
    notifyUi()
    return log
  } finally {
    runningTaskIds.delete(task.id)
  }
}

async function tickScheduler(): Promise<void> {
  const now = Date.now()
  const tasks = getAutomationTasks()
  for (const task of tasks) {
    if (!task.enabled || runningTaskIds.has(task.id)) continue
    if (!task.nextRunAt) {
      const computed = computeNextRunAt(task.scheduleKind, task.scheduleExpr, now)
      if (computed) {
        saveAutomationTask({ ...task, nextRunAt: computed })
      }
      continue
    }
    if (now >= task.nextRunAt) {
      void executeAutomationTask(task, 'cron')
    }
  }
}

// ==================== 微信专属远程派活中继客户端（出站 HTTPS SSE） ====================

let relayAbort: AbortController | null = null
let relayReconnectTimer: ReturnType<typeof setTimeout> | null = null
let relayState: {
  connected: boolean
  connecting: boolean
  lastHeartbeatAt?: number
  lastError?: string
  activeRemoteTaskId?: string
} = {
  connected: false,
  connecting: false
}

export function buildRemoteMobileUrl(cfg: RemoteRelayConfig): string {
  const base = (cfg.serverUrl || 'https://studio.momostation.asia').trim().replace(/\/+$/, '')
  if (!cfg.pairToken.trim()) return `${base}/remote/`
  // 使用 URL fragment (#token=...) 携带配对密钥，不会进入服务端访问日志与 HTTP Referer
  return `${base}/remote/#token=${encodeURIComponent(cfg.pairToken.trim())}`
}

export function getRemoteRelayStatus(): RemoteRelayStatus {
  const cfg = getRemoteRelayConfig()
  return {
    connected: relayState.connected,
    connecting: relayState.connecting,
    lastHeartbeatAt: relayState.lastHeartbeatAt,
    lastError: relayState.lastError,
    mobileUrl: buildRemoteMobileUrl(cfg),
    activeRemoteTaskId: relayState.activeRemoteTaskId
  }
}

async function postRelayEvent(
  cfg: RemoteRelayConfig,
  payload: Record<string, unknown>
): Promise<void> {
  const base = cfg.serverUrl.trim().replace(/\/+$/, '')
  const url = `${base}/api/remote/desktop/event`
  await assertSafePublicHttpUrl(url)
  await proxiedFetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.pairToken.trim()}`
    },
    body: JSON.stringify(payload)
  }).catch(() => {})
}

async function handleIncomingRemoteTask(
  cfg: RemoteRelayConfig,
  taskId: string,
  prompt: string
): Promise<void> {
  if (!taskId || !prompt.trim()) return
  relayState.activeRemoteTaskId = taskId
  notifyUi()

  const startedAt = Date.now()
  await postRelayEvent(cfg, {
    taskId,
    type: 'progress',
    message: '电脑端 MoMo Studio 已接单，正在分析任务...'
  })

  const res = await runHeadlessAgentTask({
    prompt: prompt.trim(),
    providerId: cfg.providerId,
    modelId: cfg.modelId,
    workspacePaths: cfg.workspacePaths,
    toolsEnabled: cfg.toolsEnabled,
    webSearchEnabled: cfg.webSearchEnabled,
    browserEnabled: cfg.browserEnabled,
    onProgress: (ev) => {
      void postRelayEvent(cfg, {
        taskId,
        type: 'progress',
        message: ev.message
      })
    }
  })

  const finalOutput = res.ok ? res.output : `执行失败：${res.error || '未知错误'}`
  await postRelayEvent(cfg, {
    taskId,
    type: res.ok ? 'done' : 'error',
    output: finalOutput.slice(0, 16_000)
  })

  let pushed = false
  let pushMessage: string | undefined
  const notifCfg = getNotificationConfig()
  if (cfg.pushResultToWeChat && notifCfg.channel !== 'none' && notifCfg.secretOrUrl.trim()) {
    const pr = await sendWeChatNotification(
      notifCfg,
      `微信远程任务完成`,
      `**指令**：${prompt.trim().slice(0, 200)}\n\n${finalOutput}`
    )
    pushed = pr.ok
    pushMessage = pr.message
  }

  appendAutomationLog({
    id: `remote_${taskId}`,
    taskId: 'remote-wechat',
    taskName: '微信远程派活',
    source: 'remote-wechat',
    prompt: prompt.trim(),
    status: res.ok ? 'success' : 'error',
    output: finalOutput.slice(0, 12_000),
    pushed,
    pushMessage,
    startedAt,
    endedAt: Date.now()
  })

  showDesktopNotification('收到微信远程任务（已完成）', prompt.trim())
  if (relayState.activeRemoteTaskId === taskId) {
    relayState.activeRemoteTaskId = undefined
  }
  notifyUi()
}

export function stopRemoteRelayClient(): void {
  if (relayReconnectTimer) {
    clearTimeout(relayReconnectTimer)
    relayReconnectTimer = null
  }
  if (relayAbort) {
    relayAbort.abort()
    relayAbort = null
  }
  relayState = {
    connected: false,
    connecting: false,
    lastHeartbeatAt: relayState.lastHeartbeatAt
  }
  notifyUi()
}

export function restartRemoteRelayClient(): RemoteRelayStatus {
  stopRemoteRelayClient()
  const cfg = getRemoteRelayConfig()
  if (!cfg.enabled || !cfg.pairToken.trim() || !cfg.serverUrl.trim()) {
    return getRemoteRelayStatus()
  }

  let backoffMs = 3000

  const connectLoop = async (): Promise<void> => {
    const latestCfg = getRemoteRelayConfig()
    if (!latestCfg.enabled || !latestCfg.pairToken.trim()) {
      stopRemoteRelayClient()
      return
    }

    const controller = new AbortController()
    relayAbort = controller
    relayState.connecting = true
    relayState.lastError = undefined
    notifyUi()

    try {
      const base = latestCfg.serverUrl.trim().replace(/\/+$/, '')
      const streamUrl = `${base}/api/remote/desktop/stream`
      await assertSafePublicHttpUrl(streamUrl)

      const resp = await proxiedFetch(streamUrl, {
        method: 'GET',
        headers: {
          Accept: 'text/event-stream',
          Authorization: `Bearer ${latestCfg.pairToken.trim()}`,
          'X-MoMo-Client': 'MoMo-Studio-Desktop'
        },
        signal: controller.signal
      })

      if (!resp.ok || !resp.body) {
        throw new Error(`中继连接被拒绝（HTTP ${resp.status}）`)
      }

      relayState.connected = true
      relayState.connecting = false
      relayState.lastHeartbeatAt = Date.now()
      relayState.lastError = undefined
      backoffMs = 3000
      notifyUi()

      const reader = resp.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (!controller.signal.aborted) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })

        let sep = buffer.indexOf('\n\n')
        while (sep >= 0) {
          const rawEvent = buffer.slice(0, sep)
          buffer = buffer.slice(sep + 2)
          sep = buffer.indexOf('\n\n')

          const dataLines = rawEvent
            .split(/\r?\n/)
            .filter((l) => l.startsWith('data:'))
            .map((l) => l.slice(5).trim())
          if (dataLines.length === 0) continue

          try {
            const payload = JSON.parse(dataLines.join('\n')) as {
              type?: string
              taskId?: string
              prompt?: string
            }
            relayState.lastHeartbeatAt = Date.now()
            if (payload.type === 'task' && payload.taskId && payload.prompt) {
              void handleIncomingRemoteTask(getRemoteRelayConfig(), payload.taskId, payload.prompt)
            }
          } catch {
            // ignore malformed sse frame
          }
        }
      }
    } catch (err) {
      if (!controller.signal.aborted) {
        relayState.lastError = err instanceof Error ? err.message : String(err)
      }
    } finally {
      relayState.connected = false
      relayState.connecting = false
      notifyUi()
      if (!controller.signal.aborted && getRemoteRelayConfig().enabled) {
        const delay = backoffMs
        backoffMs = Math.min(30_000, Math.round(backoffMs * 1.6))
        relayReconnectTimer = setTimeout(() => {
          void connectLoop()
        }, delay)
      }
    }
  }

  void connectLoop()
  return getRemoteRelayStatus()
}

export function startAutomationEngine(): void {
  if (!schedulerTimer) {
    schedulerTimer = setInterval(() => {
      void tickScheduler()
    }, 20_000)
    void tickScheduler()
  }
  const cfg = getRemoteRelayConfig()
  if (cfg.enabled && cfg.pairToken.trim()) {
    restartRemoteRelayClient()
  }
}

export function stopAutomationEngine(): void {
  if (schedulerTimer) {
    clearInterval(schedulerTimer)
    schedulerTimer = null
  }
  stopRemoteRelayClient()
}
