import { ipcMain } from 'electron'
import type {
  AutomationTask,
  NotificationChannelConfig,
  RemoteRelayConfig
} from '../../types'
import {
  closeAgentBrowserWindow,
  getAgentBrowserState,
  toggleAgentBrowserWindow
} from '../agentBrowser'
import {
  computeNextRunAt,
  executeAutomationTask,
  getRemoteRelayStatus,
  restartRemoteRelayClient
} from '../automation'
import { sendWeChatNotification } from '../notifications'
import { listManagedProcesses, stopManagedProcess } from '../processManager'
import {
  clearAutomationLogs,
  deleteAutomationTask,
  generateRemotePairToken,
  getAutomationLogs,
  getAutomationTasks,
  getNotificationConfig,
  getRemoteRelayConfig,
  saveAutomationTask,
  saveNotificationConfig,
  saveRemoteRelayConfig
} from '../store'

export function registerAutomationIpcHandlers(): void {
  // 后台进程管理
  ipcMain.handle('process:list', () => listManagedProcesses())
  ipcMain.handle('process:stop', (_event, processId: string) => stopManagedProcess(processId))

  // 内置可控浏览器
  ipcMain.handle('browser:getState', () => getAgentBrowserState())
  ipcMain.handle('browser:toggleWindow', (_event, visible: boolean) =>
    toggleAgentBrowserWindow(Boolean(visible))
  )
  ipcMain.handle('browser:closeWindow', () => closeAgentBrowserWindow())

  // 定时自动化任务
  ipcMain.handle('automation:listTasks', () => getAutomationTasks())
  ipcMain.handle('automation:saveTask', (_event, task: AutomationTask) => {
    const nextRunAt = task.enabled
      ? computeNextRunAt(task.scheduleKind, task.scheduleExpr, Date.now())
      : undefined
    return saveAutomationTask({ ...task, nextRunAt })
  })
  ipcMain.handle('automation:deleteTask', (_event, id: string) => deleteAutomationTask(id))
  ipcMain.handle('automation:runTaskNow', async (_event, id: string) => {
    const task = getAutomationTasks().find((t) => t.id === id)
    if (!task) {
      throw new Error('未找到对应的定时任务')
    }
    return await executeAutomationTask(task, 'manual')
  })
  ipcMain.handle('automation:listLogs', () => getAutomationLogs())
  ipcMain.handle('automation:clearLogs', () => clearAutomationLogs())

  // 微信 / IM 推送通知
  ipcMain.handle('notification:getConfig', () => getNotificationConfig())
  ipcMain.handle('notification:saveConfig', (_event, config: NotificationChannelConfig) =>
    saveNotificationConfig(config)
  )
  ipcMain.handle('notification:test', (_event, config: NotificationChannelConfig) =>
    sendWeChatNotification(
      config,
      '测试通知 · 通道连接正常',
      '你好！这是来自 **MoMo Studio v0.8.0** 的测试推送。后续定时任务与远程派活结果都会自动送达这里。'
    )
  )

  // 微信内专属远程派活中继
  ipcMain.handle('remote:getConfig', () => getRemoteRelayConfig())
  ipcMain.handle('remote:saveConfig', (_event, config: RemoteRelayConfig) => {
    const saved = saveRemoteRelayConfig(config)
    restartRemoteRelayClient()
    return saved
  })
  ipcMain.handle('remote:regenerateToken', () => {
    const cur = getRemoteRelayConfig()
    const saved = saveRemoteRelayConfig({
      ...cur,
      pairToken: generateRemotePairToken()
    })
    restartRemoteRelayClient()
    return saved
  })
  ipcMain.handle('remote:getStatus', () => getRemoteRelayStatus())
  ipcMain.handle('remote:reconnect', () => restartRemoteRelayClient())
}
