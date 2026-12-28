import React, { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Rocket, Search, ShieldCheck, Zap } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { type AppView, useAppStore } from '../../../store/useAppStore'
import type { PermissionMode } from '../../../types'
import appIconUrl from '../assets/app-icon.png'
import { ConfirmDialog } from './ConfirmDialog'

const VIEW_TITLES: Record<AppView, string> = {
  chat: '对话',
  market: '助手广场',
  translate: '翻译',
  paint: '绘图',
  knowledge: '知识库',
  mcp: '扩展工具',
  skills: '技能',
  automation: '自动化',
  files: '文件',
  settings: '设置'
}

export const PERMISSION_MODE_META: Record<
  PermissionMode,
  {
    label: string
    shortLabel: string
    desc: string
    badgeClass: string
    icon: React.ComponentType<{ className?: string }>
  }
> = {
  review: {
    label: '审核模式',
    shortLabel: '审核模式',
    desc: '读取免打扰；写入文件、生成文档、执行命令前先由你确认',
    badgeClass:
      'border-black/[0.08] bg-white/80 text-[#3A3A40] hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#D4D4DC] dark:hover:bg-white/[0.09]',
    icon: ShieldCheck
  },
  auto: {
    label: '自动模式',
    shortLabel: '自动模式',
    desc: '工作区和桌面内读写、制作文档、常规命令自动执行，危险删除仍会提醒',
    badgeClass:
      'border-black/[0.14] bg-[#111113]/[0.06] text-[#111113] hover:bg-[#111113]/[0.1] dark:border-white/[0.16] dark:bg-white/[0.1] dark:text-[#F4F4F6] dark:hover:bg-white/[0.15]',
    icon: Zap
  },
  'full-auto': {
    label: '全自动模式',
    shortLabel: '全自动',
    desc: '跨目录读写、脚本、文档生成全程自动执行；仅高危系统破坏操作拦截',
    badgeClass:
      'border-amber-600/25 bg-amber-500/[0.09] text-amber-800 hover:bg-amber-500/[0.14] dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-300',
    icon: Rocket
  }
}

export function TitleBar(): React.JSX.Element {
  const { activeView, appVersion, permissionMode, setPermissionMode, setCommandPaletteOpen } =
    useAppStore(
      useShallow((s) => ({
        activeView: s.activeView,
        appVersion: s.appVersion,
        permissionMode: s.permissionMode,
        setPermissionMode: s.setPermissionMode,
        setCommandPaletteOpen: s.setCommandPaletteOpen
      }))
    )
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmFullAutoOpen, setConfirmFullAutoOpen] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!menuOpen) return
    const handleOutside = (e: MouseEvent): void => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false)
      }
    }
    window.addEventListener('mousedown', handleOutside)
    return () => window.removeEventListener('mousedown', handleOutside)
  }, [menuOpen])

  const currentMeta = PERMISSION_MODE_META[permissionMode]
  const CurrentIcon = currentMeta.icon

  return (
    <header className="titlebar-drag apple-glass-titlebar relative z-40 flex h-[42px] shrink-0 items-center justify-between px-3.5">
      {/* 左侧简洁品牌与当前位置 */}
      <div className="flex items-center gap-2">
        <img
          src={appIconUrl}
          alt="MoMo Studio"
          className="h-[22px] w-[22px] rounded-[6px] shadow-sm"
        />
        <span className="text-[13.5px] font-medium tracking-[-0.02em] text-[#111113] dark:text-[#F4F4F6]">
          MoMo Studio
        </span>
        <span
          title={`MoMo Studio v${appVersion}`}
          className="font-mono text-[11px] text-[#8E8E96]"
        >
          v{appVersion}
        </span>
        <span className="text-black/15 dark:text-white/15">/</span>
        <span className="text-[12.5px] text-[#636369] dark:text-[#9A9AA3]">
          {VIEW_TITLES[activeView]}
        </span>
      </div>

      {/* 中间 Spotlight 风格毛玻璃搜索入口 */}
      <button
        type="button"
        onClick={() => setCommandPaletteOpen(true)}
        className="titlebar-no-drag hidden w-72 items-center justify-between rounded-full border border-black/[0.08] bg-white/65 px-3.5 py-1 text-[12.5px] text-zinc-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition hover:bg-white/90 hover:text-zinc-700 dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-zinc-400 dark:shadow-none dark:hover:bg-white/[0.12] sm:flex"
      >
        <span className="flex items-center gap-2">
          <Search className="h-3.5 w-3.5" />
          <span>搜索对话或功能...</span>
        </span>
        <kbd className="rounded-md border border-black/[0.08] bg-white/75 px-1.5 py-0.5 font-mono text-[10.5px] text-zinc-500 dark:border-white/10 dark:bg-white/[0.08] dark:text-zinc-400">
          Ctrl K
        </kbd>
      </button>

      {/* 右侧权限模式切换（预留 Windows 原生窗口按钮空间） */}
      <div ref={menuRef} className="titlebar-no-drag relative mr-[138px] flex items-center">
        <button
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium transition ${currentMeta.badgeClass}`}
          title="切换执行权限模式"
        >
          <CurrentIcon className="h-3.5 w-3.5" />
          <span>{currentMeta.shortLabel}</span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>

        {menuOpen && (
          <div className="apple-glass-popover absolute right-0 top-full mt-2 w-80 overflow-hidden rounded-2xl p-1.5">
            <div className="px-2.5 py-1.5 text-[11.5px] font-semibold uppercase tracking-wide text-zinc-400">
              执行权限模式
            </div>
            {(['review', 'auto', 'full-auto'] as PermissionMode[]).map((mode) => {
              const meta = PERMISSION_MODE_META[mode]
              const Icon = meta.icon
              const active = permissionMode === mode
              return (
                <button
                  key={mode}
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    if (mode === 'full-auto' && permissionMode !== 'full-auto') {
                      setConfirmFullAutoOpen(true)
                      return
                    }
                    void setPermissionMode(mode)
                  }}
                  className={`flex w-full items-start gap-2.5 rounded-xl p-2.5 text-left transition ${
                    active
                      ? 'bg-black/[0.055] dark:bg-white/[0.09]'
                      : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <Icon
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      active
                        ? 'text-[#111113] dark:text-[#F4F4F6]'
                        : 'text-[#8E8E96]'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13.5px] font-medium text-[#111113] dark:text-[#F4F4F6]">
                        {meta.label}
                      </span>
                      {active && (
                        <Check className="h-4 w-4 text-[#111113] dark:text-[#F4F4F6]" />
                      )}
                    </div>
                    <p className="mt-0.5 text-[12.5px] leading-relaxed text-zinc-500 dark:text-zinc-400">
                      {meta.desc}
                    </p>
                  </div>
                </button>
              )
            })}
          </div>
        )}
      </div>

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
    </header>
  )
}
