import { app, BrowserWindow, dialog, Menu, shell } from 'electron'
import fs from 'node:fs'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import { closeAgentBrowserWindow } from './agentBrowser'
import {
  setAutomationUpdateListener,
  startAutomationEngine,
  stopAutomationEngine
} from './automation'
import { initRuntimeEnvironmentProbe } from './envContext'
import { registerAllIpcHandlers } from './ipc'
import { abortAllActiveStreams } from './ipc/chat'
import { bindSelectionAssistant, bindTrayController } from './ipc/extras'
import { disconnectAllMcpServers } from './mcp'
import { stopAllManagedProcesses } from './processManager'
import { applyElectronProxyConfig } from './proxy'
import {
  createSelectionAssistantController,
  type SelectionAssistantController
} from './selectionAssistant'
import {
  getDesktopBehaviorConfig,
  getPermissionMode,
  getProxyConfig,
  setPermissionMode,
  watchPermissionModeFile
} from './store'
import { setupTrayAndShortcut, type TrayController } from './tray'
import { initAutoUpdater } from './updater'

// 统一应用名称为 MoMo Studio，并无损迁移旧目录里的 Provider 与 IndexedDB 数据
function migrateLegacyUserData(): void {
  const appData = app.getPath('appData')
  const targetDir = join(appData, 'MoMo Studio')
  app.setName('MoMo Studio')
  app.setPath('userData', targetDir)

  const targetConfig = join(targetDir, 'ai-studio-config.json')
  if (fs.existsSync(targetConfig)) return

  const legacyCandidates = [
    join(appData, 'ai-studio-desktop'),
    join(appData, 'momo-studio')
  ]
  for (const legacyDir of legacyCandidates) {
    if (legacyDir !== targetDir && fs.existsSync(legacyDir)) {
      try {
        fs.mkdirSync(targetDir, { recursive: true })
        fs.cpSync(legacyDir, targetDir, { recursive: true, force: false, errorOnExist: false })
        break
      } catch {
        // 忽略单个锁定文件错误
      }
    }
  }
}

migrateLegacyUserData()

// 主进程异常落盘日志，避免未捕获异常导致静默闪退
function appendMainCrashLog(tag: string, err: unknown): void {
  try {
    const logsDir = join(app.getPath('userData'), 'logs')
    fs.mkdirSync(logsDir, { recursive: true })
    const detail = err instanceof Error ? err.stack || err.message : String(err)
    fs.appendFileSync(
      join(logsDir, 'main.log'),
      `[${new Date().toISOString()}] [${tag}] ${detail}\n`,
      'utf-8'
    )
  } catch {
    // ignore log write failures
  }
}

process.on('uncaughtException', (err) => {
  appendMainCrashLog('uncaughtException', err)
})

process.on('unhandledRejection', (reason) => {
  appendMainCrashLog('unhandledRejection', reason)
})

// 生产级单实例锁：防止托盘常驻时用户再次双击启动出第二个进程争抢数据库和快捷键
const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

let mainWindow: BrowserWindow | null = null
let trayController: TrayController | null = null
let selectionController: SelectionAssistantController | null = null
let pendingSelectionPrompt: string | null = null
let isQuitting = false

function showOrCreateMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
    return
  }
  createMainWindow()
}

function broadcastPermissionMode(mode: ReturnType<typeof getPermissionMode>): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      win.webContents.send('app:permissionModeChanged', mode)
    }
  }
}

function createMainWindow(): void {
  Menu.setApplicationMenu(null)

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'MoMo Studio',
    icon: join(__dirname, '../../resources/icon.png'),
    backgroundColor: '#ffffff',
    titleBarStyle: 'hidden',
    ...(process.platform === 'win32'
      ? {
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#52525b',
            height: 40
          }
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.on('did-finish-load', () => {
    if (pendingSelectionPrompt && mainWindow && !mainWindow.isDestroyed()) {
      const queued = pendingSelectionPrompt
      pendingSelectionPrompt = null
      mainWindow.webContents.send('selection:injectPrompt', queued)
    }
  })

  mainWindow.on('close', (e) => {
    if (!isQuitting && getDesktopBehaviorConfig().minimizeToTray) {
      e.preventDefault()
      mainWindow?.hide()
    }
  })

  mainWindow.on('closed', () => {
    abortAllActiveStreams()
    mainWindow = null
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url)) {
      void shell.openExternal(url)
    }
    return { action: 'deny' }
  })

  // P0 安全守卫：拦截任何试图把主窗口导航到外部网页的行为，强制转交系统浏览器打开
  const allowedEntryFileUrl = pathToFileURL(join(__dirname, '../renderer/index.html')).href.toLowerCase()
  const allowedDevOrigin = (() => {
    const devUrl = process.env['ELECTRON_RENDERER_URL']
    if (!devUrl) return ''
    try {
      return new URL(devUrl).origin.toLowerCase()
    } catch {
      return ''
    }
  })()

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const lower = targetUrl.toLowerCase()
    const isSelfDev = allowedDevOrigin && lower.startsWith(allowedDevOrigin)
    const isSelfProd = lower === allowedEntryFileUrl || lower.startsWith(`${allowedEntryFileUrl}#`) || lower.startsWith(`${allowedEntryFileUrl}?`)
    if (isSelfDev || isSelfProd) {
      return
    }
    event.preventDefault()
    if (/^(https?:|mailto:)/i.test(targetUrl)) {
      void shell.openExternal(targetUrl)
    }
  })

  // P1-9 渲染进程崩溃与卡死兜底恢复 + 落盘崩溃日志
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    appendMainCrashLog(
      'render-process-gone',
      `reason=${details.reason}, exitCode=${details.exitCode}`
    )
    if (isQuitting || details.reason === 'clean-exit') return
    const win = mainWindow
    if (!win || win.isDestroyed()) return
    void dialog
      .showMessageBox(win, {
        type: 'error',
        title: 'MoMo Studio 界面异常恢复',
        message: '应用界面渲染进程意外终止',
        detail: `原因：${details.reason}（退出码：${details.exitCode}）。详细日志已写入 logs/main.log，可立即重新加载恢复会话现场。`,
        buttons: ['立即重新加载', '关闭窗口'],
        defaultId: 0,
        cancelId: 1
      })
      .then(({ response }) => {
        if (response === 0 && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reload()
        }
      })
  })

  mainWindow.on('unresponsive', () => {
    appendMainCrashLog('window-unresponsive', 'Main BrowserWindow became unresponsive')
    if (isQuitting || !mainWindow || mainWindow.isDestroyed()) return
    void dialog
      .showMessageBox(mainWindow, {
        type: 'warning',
        title: 'MoMo Studio 暂时无响应',
        message: '当前界面暂时无响应',
        detail: '可能正在处理大量数据或网络请求。您可以继续等待，或重新加载界面恢复。',
        buttons: ['继续等待', '重新加载界面'],
        defaultId: 0,
        cancelId: 0
      })
      .then(({ response }) => {
        if (response === 1 && mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.reload()
        }
      })
  })

  if (process.env['ELECTRON_RENDERER_URL']) {
    void mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

if (gotSingleInstanceLock) {
  app.on('second-instance', () => {
    showOrCreateMainWindow()
  })

  app.on('child-process-gone', (_event, details) => {
    appendMainCrashLog(
      'child-process-gone',
      `type=${details.type}, reason=${details.reason}, exitCode=${details.exitCode}, service=${details.serviceName || ''}`
    )
  })

  let stopPermissionWatch: (() => void) | null = null

  app.whenReady().then(() => {
    void applyElectronProxyConfig(getProxyConfig())
    registerAllIpcHandlers()
    createMainWindow()

    // 将非首屏必需的环境探测、系统托盘、划词助手和自动更新初始化延后到窗口创建之后，加速冷启动首屏渲染
    setImmediate(() => {
      initRuntimeEnvironmentProbe()

      selectionController = createSelectionAssistantController()
      bindSelectionAssistant(selectionController, (prompt: string) => {
        showOrCreateMainWindow()
        if (mainWindow && !mainWindow.isDestroyed()) {
          if (mainWindow.webContents.isLoading()) {
            pendingSelectionPrompt = prompt
          } else {
            mainWindow.webContents.send('selection:injectPrompt', prompt)
          }
        }
      })

      const behavior = getDesktopBehaviorConfig()
      trayController = setupTrayAndShortcut({
        getWindow: () => mainWindow,
        onShowOrCreate: showOrCreateMainWindow,
        onTriggerSelection: () => {
          void selectionController?.triggerCaptureAndOpen()
        },
        onQuit: () => {
          isQuitting = true
          app.quit()
        },
        getPermissionMode,
        setPermissionMode: (mode) => {
          const applyMode = (): void => {
            const saved = setPermissionMode(mode)
            broadcastPermissionMode(saved)
            trayController?.updateMenu()
          }
          if (mode === 'full-auto' && getPermissionMode() !== 'full-auto') {
            void dialog
              .showMessageBox({
                type: 'warning',
                title: '确认切换到全自动模式',
                message: '开启「全自动模式」存在较高权限风险',
                detail:
                  '开启后，AI 助手将无需逐次确认即可自动读写文件（含跨目录）、生成文档并执行终端命令（仅拦截格式化/系统核心目录等极端破坏指令）。确认开启吗？',
                buttons: ['取消', '确认开启全自动'],
                defaultId: 0,
                cancelId: 0
              })
              .then(({ response }) => {
                if (response === 1) {
                  applyMode()
                } else {
                  trayController?.updateMenu()
                }
              })
            return
          }
          applyMode()
        },
        initialShortcut: behavior.globalShortcut,
        initialSelectionEnabled: behavior.selectionEnabled !== false,
        initialSelectionShortcut: behavior.selectionShortcut ?? 'Alt+Q'
      })
      bindTrayController(trayController)

      // 监听外部对配置文件的修改，保持磁盘单一数据源，防止内存覆盖
      stopPermissionWatch = watchPermissionModeFile((mode) => {
        broadcastPermissionMode(mode)
        trayController?.updateMenu()
      })
    })

    setTimeout(() => {
      if (!isQuitting) {
        initAutoUpdater()
        setAutomationUpdateListener(() => {
          for (const win of BrowserWindow.getAllWindows()) {
            if (!win.isDestroyed()) {
              win.webContents.send('automation:updated')
            }
          }
        })
        startAutomationEngine()
      }
    }, 1500)

    app.on('activate', () => {
      showOrCreateMainWindow()
    })
  })

  app.on('before-quit', () => {
    isQuitting = true
    stopPermissionWatch?.()
    stopPermissionWatch = null
    selectionController?.destroy()
    selectionController = null
    bindSelectionAssistant(null, null)
    trayController?.destroy()
    bindTrayController(null)
    abortAllActiveStreams()
    stopAutomationEngine()
    stopAllManagedProcesses()
    closeAgentBrowserWindow()
    void disconnectAllMcpServers()
  })

  app.on('window-all-closed', () => {
    if (
      process.platform !== 'darwin' &&
      (!getDesktopBehaviorConfig().minimizeToTray || isQuitting)
    ) {
      app.quit()
    }
  })
}
