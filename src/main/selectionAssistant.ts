import { BrowserWindow, clipboard, screen, shell } from 'electron'
import { execFile } from 'node:child_process'
import { join } from 'path'
import { pathToFileURL } from 'node:url'
import type { SelectionPopupPayload } from '../types'

export interface SelectionAssistantController {
  triggerCaptureAndOpen: (sampleText?: string) => Promise<boolean>
  hide: () => void
  destroy: () => void
}

/**
 * Windows 无原生 C++ 依赖取词：先松开 Alt 键（防止 Alt+Q 残留导致 Ctrl+Alt+C），再发送 Ctrl+C 捕获选中文本
 */
function simulateCopyOnWindows(): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve()
  const psScript = [
    '$sig = \'[DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);\';',
    '$u = Add-Type -MemberDefinition $sig -Name "Win32Kbd" -Namespace "MoMo" -PassThru;',
    '$u::keybd_event(0x12, 0, 2, [UIntPtr]::Zero);', // Alt up
    '$u::keybd_event(0xA4, 0, 2, [UIntPtr]::Zero);', // LAlt up
    '$u::keybd_event(0xA5, 0, 2, [UIntPtr]::Zero);', // RAlt up
    'Start-Sleep -Milliseconds 35;',
    '$u::keybd_event(0x11, 0, 0, [UIntPtr]::Zero);', // Ctrl down
    '$u::keybd_event(0x43, 0, 0, [UIntPtr]::Zero);', // C down
    'Start-Sleep -Milliseconds 25;',
    '$u::keybd_event(0x43, 0, 2, [UIntPtr]::Zero);', // C up
    '$u::keybd_event(0x11, 0, 2, [UIntPtr]::Zero);'  // Ctrl up
  ].join(' ')

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      { windowsHide: true, timeout: 3000 },
      () => resolve()
    )
  })
}

async function captureSelectedText(): Promise<string> {
  const prevText = clipboard.readText() || ''
  const hadPlainTextOnly =
    clipboard.availableFormats().length === 0 ||
    clipboard.availableFormats().every((f) => f.startsWith('text/'))

  const sentinel = `__MOMO_SEL_${Date.now()}__`
  if (hadPlainTextOnly) {
    clipboard.writeText(sentinel)
  }

  await simulateCopyOnWindows()
  await new Promise((r) => setTimeout(r, 120))

  const after = clipboard.readText() || ''
  if (hadPlainTextOnly && after === sentinel) {
    // 未选中任何新文本，恢复原剪贴板并回退展示原文本（如有）
    clipboard.writeText(prevText)
    return prevText.trim().slice(0, 6000)
  }

  const captured = after.trim()
  if (hadPlainTextOnly && prevText && captured !== prevText) {
    // 稍微延迟恢复用户原剪贴板，避免干扰当前取词体验
    setTimeout(() => {
      try {
        if (clipboard.readText() === after) {
          clipboard.writeText(prevText)
        }
      } catch {
        // ignore
      }
    }, 300)
  }
  return (captured || prevText.trim()).slice(0, 6000)
}

export function createSelectionAssistantController(): SelectionAssistantController {
  let popupWin: BrowserWindow | null = null
  let isReady = false
  let pendingPayload: SelectionPopupPayload | null = null

  const positionNearCursor = (win: BrowserWindow): void => {
    const cursor = screen.getCursorScreenPoint()
    const display = screen.getDisplayNearestPoint(cursor)
    const { x: waX, y: waY, width: waW, height: waH } = display.workArea
    const [w, h] = win.getSize()

    let nextX = Math.round(cursor.x - w / 2)
    let nextY = Math.round(cursor.y + 18)

    if (nextX + w > waX + waW - 12) nextX = waX + waW - w - 12
    if (nextX < waX + 12) nextX = waX + 12
    if (nextY + h > waY + waH - 12) nextY = Math.max(waY + 12, cursor.y - h - 18)
    if (nextY < waY + 12) nextY = waY + 12

    win.setPosition(nextX, nextY, false)
  }

  const ensureWindow = (): BrowserWindow => {
    if (popupWin && !popupWin.isDestroyed()) return popupWin

    isReady = false
    popupWin = new BrowserWindow({
      width: 520,
      height: 460,
      minWidth: 420,
      minHeight: 340,
      show: false,
      frame: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      resizable: true,
      title: 'MoMo 划词助手',
      icon: join(__dirname, '../../resources/icon.png'),
      backgroundColor: '#14151a',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    popupWin.webContents.setWindowOpenHandler(({ url }) => {
      if (/^(https?:|mailto:)/i.test(url)) {
        void shell.openExternal(url)
      }
      return { action: 'deny' }
    })

    // 安全守卫：拦截任何试图把划词浮窗导航到外部网页的行为，防止预加载桥暴露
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

    popupWin.webContents.on('will-navigate', (navEvent, targetUrl) => {
      const lower = targetUrl.toLowerCase()
      const isSelfDev = allowedDevOrigin && lower.startsWith(allowedDevOrigin)
      const isSelfProd =
        lower === allowedEntryFileUrl ||
        lower.startsWith(`${allowedEntryFileUrl}#`) ||
        lower.startsWith(`${allowedEntryFileUrl}?`)
      if (isSelfDev || isSelfProd) return
      navEvent.preventDefault()
      if (/^(https?:|mailto:)/i.test(targetUrl)) {
        void shell.openExternal(targetUrl)
      }
    })

    popupWin.webContents.on('did-finish-load', () => {
      isReady = true
      if (pendingPayload && popupWin && !popupWin.isDestroyed()) {
        popupWin.webContents.send('selection:payload', pendingPayload)
      }
    })

    popupWin.on('close', (e) => {
      if (popupWin && !popupWin.isDestroyed()) {
        e.preventDefault()
        popupWin.hide()
      }
    })

    popupWin.on('closed', () => {
      popupWin = null
      isReady = false
    })

    if (process.env['ELECTRON_RENDERER_URL']) {
      void popupWin.loadURL(`${process.env['ELECTRON_RENDERER_URL']}#selection-popup`)
    } else {
      void popupWin.loadFile(join(__dirname, '../renderer/index.html'), {
        hash: 'selection-popup'
      })
    }

    return popupWin
  }

  const triggerCaptureAndOpen = async (sampleText?: string): Promise<boolean> => {
    const text =
      typeof sampleText === 'string' && sampleText.trim()
        ? sampleText.trim()
        : await captureSelectedText()

    const payload: SelectionPopupPayload = {
      text,
      capturedAt: Date.now()
    }
    pendingPayload = payload

    const win = ensureWindow()
    positionNearCursor(win)
    win.show()
    win.focus()

    if (isReady && !win.isDestroyed()) {
      win.webContents.send('selection:payload', payload)
    }
    return true
  }

  const hide = (): void => {
    if (popupWin && !popupWin.isDestroyed()) {
      popupWin.hide()
    }
  }

  const destroy = (): void => {
    if (popupWin && !popupWin.isDestroyed()) {
      popupWin.removeAllListeners('close')
      popupWin.destroy()
    }
    popupWin = null
    isReady = false
  }

  return { triggerCaptureAndOpen, hide, destroy }
}
