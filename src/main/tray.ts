import { BrowserWindow, Menu, Tray, globalShortcut, nativeImage } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { join } from 'path'
import type { PermissionMode } from '../types'

export interface TrayController {
  updateShortcuts: (
    mainAccelerator: string,
    selectionEnabled: boolean,
    selectionAccelerator: string
  ) => {
    ok: boolean
    error?: string
    selectionOk: boolean
    selectionError?: string
  }
  updateMenu: () => void
  destroy: () => void
}

export interface TraySetupArgs {
  getWindow: () => BrowserWindow | null
  onShowOrCreate: () => void
  onTriggerSelection: () => void
  onQuit: () => void
  getPermissionMode: () => PermissionMode
  setPermissionMode: (mode: PermissionMode) => void
  initialShortcut: string
  initialSelectionEnabled: boolean
  initialSelectionShortcut: string
}

const PERMISSION_OPTIONS: Array<{ label: string; mode: PermissionMode }> = [
  { label: '审核模式', mode: 'review' },
  { label: '自动模式', mode: 'auto' },
  { label: '全自动模式', mode: 'full-auto' }
]

export function setupTrayAndShortcut(args: TraySetupArgs): TrayController {
  const {
    getWindow,
    onShowOrCreate,
    onTriggerSelection,
    onQuit,
    getPermissionMode,
    setPermissionMode,
    initialShortcut,
    initialSelectionEnabled,
    initialSelectionShortcut
  } = args

  const toggleWindow = (): void => {
    const win = getWindow()
    if (win && !win.isDestroyed() && win.isVisible() && win.isFocused()) {
      win.hide()
    } else {
      onShowOrCreate()
    }
  }

  let tray: Tray | null = null
  const iconPath = join(__dirname, '../../resources/icon.png')
  const sourceIcon = nativeImage.createFromPath(iconPath)
  const icon = sourceIcon.isEmpty()
    ? nativeImage.createEmpty()
    : sourceIcon.resize({ width: 16, height: 16 })
  try {
    tray = new Tray(icon)
    tray.setToolTip('MoMo Studio')
    tray.on('click', toggleWindow)
  } catch {
    tray = null
  }

  const updateMenu = (): void => {
    if (!tray || tray.isDestroyed()) return
    const currentMode = getPermissionMode()
    const template: MenuItemConstructorOptions[] = [
      { label: '显示 / 隐藏 MoMo Studio', click: toggleWindow },
      { label: '呼出全局划词助手', click: onTriggerSelection },
      { type: 'separator' },
      {
        label: 'Agent 权限等级',
        submenu: PERMISSION_OPTIONS.map(({ label, mode }) => ({
          label,
          type: 'radio' as const,
          checked: currentMode === mode,
          click: () => {
            setPermissionMode(mode)
            updateMenu()
          }
        }))
      },
      { type: 'separator' },
      { label: '退出 MoMo Studio', click: onQuit }
    ]
    tray.setContextMenu(Menu.buildFromTemplate(template))
  }

  updateMenu()

  const updateShortcuts = (
    mainAccelerator: string,
    selectionEnabled: boolean,
    selectionAccelerator: string
  ): {
    ok: boolean
    error?: string
    selectionOk: boolean
    selectionError?: string
  } => {
    globalShortcut.unregisterAll()
    let ok = true
    let error: string | undefined
    let selectionOk = true
    let selectionError: string | undefined

    const mainAcc = mainAccelerator.trim()
    if (mainAcc) {
      try {
        const registered = globalShortcut.register(mainAcc, toggleWindow)
        if (!registered) {
          ok = false
          error = `主窗口快捷键已被其他程序占用或格式无效：${mainAcc}`
        }
      } catch (err) {
        ok = false
        const detail = err instanceof Error ? err.message : String(err)
        error = `主窗口快捷键格式无效：${mainAcc}（${detail}）`
      }
    }

    const selAcc = selectionAccelerator.trim()
    if (selectionEnabled && selAcc) {
      if (selAcc.toLowerCase() === mainAcc.toLowerCase()) {
        selectionOk = false
        selectionError = '划词助手快捷键不能与主窗口呼出快捷键相同'
      } else {
        try {
          const registered = globalShortcut.register(selAcc, onTriggerSelection)
          if (!registered) {
            selectionOk = false
            selectionError = `划词助手快捷键已被占用或格式无效：${selAcc}`
          }
        } catch (err) {
          selectionOk = false
          const detail = err instanceof Error ? err.message : String(err)
          selectionError = `划词助手快捷键格式无效：${selAcc}（${detail}）`
        }
      }
    }

    return { ok, error, selectionOk, selectionError }
  }

  updateShortcuts(initialShortcut, initialSelectionEnabled, initialSelectionShortcut)

  const destroy = (): void => {
    globalShortcut.unregisterAll()
    if (tray && !tray.isDestroyed()) {
      tray.destroy()
    }
    tray = null
  }

  return { updateShortcuts, updateMenu, destroy }
}
