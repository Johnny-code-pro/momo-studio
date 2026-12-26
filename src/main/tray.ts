import { BrowserWindow, Menu, Tray, globalShortcut, nativeImage } from 'electron'
import type { MenuItemConstructorOptions } from 'electron'
import { join } from 'path'
import type { PermissionMode } from '../types'

export interface TrayController {
  updateShortcut: (accelerator: string) => { ok: boolean; error?: string }
  updateMenu: () => void
  destroy: () => void
}

export interface TraySetupArgs {
  getWindow: () => BrowserWindow | null
  onShowOrCreate: () => void
  onQuit: () => void
  getPermissionMode: () => PermissionMode
  setPermissionMode: (mode: PermissionMode) => void
  initialShortcut: string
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
    onQuit,
    getPermissionMode,
    setPermissionMode,
    initialShortcut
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

  const updateShortcut = (accelerator: string): { ok: boolean; error?: string } => {
    globalShortcut.unregisterAll()
    const acc = accelerator.trim()
    if (!acc) return { ok: true }
    try {
      const registered = globalShortcut.register(acc, toggleWindow)
      if (!registered) {
        return { ok: false, error: `快捷键已被其他程序占用或格式无效：${acc}` }
      }
      return { ok: true }
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err)
      return { ok: false, error: `快捷键已被其他程序占用或格式无效：${acc}（${detail}）` }
    }
  }

  if (initialShortcut.trim()) {
    updateShortcut(initialShortcut)
  }

  const destroy = (): void => {
    globalShortcut.unregisterAll()
    if (tray && !tray.isDestroyed()) {
      tray.destroy()
    }
    tray = null
  }

  return { updateShortcut, updateMenu, destroy }
}
