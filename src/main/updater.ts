import { app, BrowserWindow, ipcMain } from 'electron'
import { autoUpdater } from 'electron-updater'
import type { UpdateConfig, UpdateStatusEvent } from '../types'
import { getUpdateConfig, saveUpdateConfig } from './store'
import { validateUpdateFeedUrl } from './urlSafety'

let lastStatus: UpdateStatusEvent = { state: 'idle' }

function broadcastStatus(status: UpdateStatusEvent): void {
  lastStatus = status
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('updater:status', status)
    }
  }
}

function configureFeedUrl(feedUrl: string): void {
  const cleaned = validateUpdateFeedUrl(feedUrl, app.isPackaged)
  if (!cleaned) return
  autoUpdater.setFeedURL({
    provider: 'generic',
    url: cleaned
  })
}

export function initAutoUpdater(): void {
  autoUpdater.autoDownload = false
  autoUpdater.autoInstallOnAppQuit = true

  const cfg = getUpdateConfig()
  if (cfg.feedUrl) {
    try {
      configureFeedUrl(cfg.feedUrl)
    } catch {
      // ignore invalid initial URL until user triggers check
    }
  }

  autoUpdater.on('checking-for-update', () => {
    broadcastStatus({ state: 'checking', message: '正在检查新版本...' })
  })

  autoUpdater.on('update-available', (info) => {
    broadcastStatus({
      state: 'available',
      version: info.version,
      releaseNotes:
        typeof info.releaseNotes === 'string'
          ? info.releaseNotes
          : Array.isArray(info.releaseNotes)
            ? info.releaseNotes.map((n) => n.note || '').join('\n')
            : '',
      message: `发现新版本 v${info.version}`
    })
  })

  autoUpdater.on('update-not-available', (info) => {
    broadcastStatus({
      state: 'not-available',
      version: info.version,
      message: `当前已是最新版本（v${app.getVersion()}）`
    })
  })

  autoUpdater.on('download-progress', (progress) => {
    broadcastStatus({
      state: 'downloading',
      percent: Math.round(progress.percent),
      message: `正在下载更新：${Math.round(progress.percent)}%`
    })
  })

  autoUpdater.on('update-downloaded', (info) => {
    broadcastStatus({
      state: 'downloaded',
      version: info.version,
      percent: 100,
      message: `新版本 v${info.version} 已下载完成，点击「立即重启安装」完成升级`
    })
  })

  autoUpdater.on('error', (err) => {
    broadcastStatus({
      state: 'error',
      message: `检查/下载更新失败：${err.message}`
    })
  })

  if (cfg.autoCheck && app.isPackaged && cfg.feedUrl) {
    setTimeout(() => {
      void autoUpdater.checkForUpdates().catch(() => {})
    }, 5000)
  }
}

export function registerUpdaterIpcHandlers(): void {
  ipcMain.handle('app:getVersion', (): string => app.getVersion())

  ipcMain.handle('updater:getConfig', (): UpdateConfig => getUpdateConfig())

  ipcMain.handle('updater:saveConfig', (_event, config: UpdateConfig): UpdateConfig => {
    const saved = saveUpdateConfig(config)
    if (saved.feedUrl) {
      try {
        configureFeedUrl(saved.feedUrl)
      } catch {
        // URL 格式无效时不崩溃，待检查更新时给出可读提示
      }
    }
    return saved
  })

  ipcMain.handle('updater:check', async (): Promise<UpdateStatusEvent> => {
    const cfg = getUpdateConfig()
    if (!app.isPackaged) {
      const devEvent: UpdateStatusEvent = {
        state: 'not-available',
        version: app.getVersion(),
        message: `当前为开发/未安装运行态（v${app.getVersion()}）。正式安装包（MoMo Studio Setup.exe）安装后配置更新源 URL 即可自动在线升级。`
      }
      broadcastStatus(devEvent)
      return devEvent
    }

    if (!cfg.feedUrl) {
      const noUrlEvent: UpdateStatusEvent = {
        state: 'error',
        message: '尚未配置更新源 URL（如 GitHub Releases 或 OSS/COS 静态目录地址）'
      }
      broadcastStatus(noUrlEvent)
      return noUrlEvent
    }

    try {
      configureFeedUrl(cfg.feedUrl)
      await autoUpdater.checkForUpdates()
      return lastStatus
    } catch (err) {
      const ev: UpdateStatusEvent = {
        state: 'error',
        message: `检查更新失败：${err instanceof Error ? err.message : String(err)}`
      }
      broadcastStatus(ev)
      return ev
    }
  })

  ipcMain.handle('updater:download', async (): Promise<void> => {
    await autoUpdater.downloadUpdate()
  })

  ipcMain.handle('updater:installNow', (): void => {
    autoUpdater.quitAndInstall(false, true)
  })
}
