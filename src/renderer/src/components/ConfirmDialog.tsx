import React, { useEffect, useState } from 'react'
import { AlertTriangle, X } from 'lucide-react'

export interface ConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  danger?: boolean
  /** 要求用户输入完全一致的文本后才解锁确认按钮（用于删除助手等高危操作） */
  requireInputText?: string
  requireInputLabel?: string
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  danger = false,
  requireInputText,
  requireInputLabel,
  onConfirm,
  onCancel
}: ConfirmDialogProps): React.JSX.Element | null {
  const [typed, setTyped] = useState('')

  useEffect(() => {
    if (open) setTyped('')
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onCancel])

  if (!open) return null

  const canConfirm = !requireInputText || typed.trim() === requireInputText.trim()

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1E1E22]">
        <div className="flex items-start justify-between gap-3 border-b border-zinc-100 px-5 py-4 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${
                danger
                  ? 'bg-red-50 text-red-600 dark:bg-red-500/15 dark:text-red-400'
                  : 'bg-amber-50 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400'
              }`}
            >
              <AlertTriangle className="h-4.5 w-4.5" />
            </div>
            <h3 className="text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">{title}</h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/10"
            title="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 px-5 py-4">
          <p className="text-[13.5px] leading-relaxed text-zinc-600 whitespace-pre-wrap dark:text-zinc-300">
            {description}
          </p>

          {requireInputText && (
            <div>
              <label className="mb-1.5 block text-[12.5px] text-zinc-500 dark:text-zinc-400">
                {requireInputLabel || `请输入「${requireInputText}」以确认操作：`}
              </label>
              <input
                autoFocus
                type="text"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={requireInputText}
                className="w-full rounded-xl border border-zinc-300 bg-zinc-50 px-3 py-2 text-[13.5px] text-zinc-900 focus:border-red-500 focus:bg-white focus:outline-none dark:border-white/15 dark:bg-[#141417] dark:text-zinc-100 select-text"
              />
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-zinc-100 bg-zinc-50/70 px-5 py-3 dark:border-white/[0.06] dark:bg-white/[0.02]">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-zinc-200 bg-white px-4 py-1.5 text-[13px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-white/10 dark:bg-[#27272B] dark:text-zinc-200 dark:hover:bg-white/10"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={() => {
              if (canConfirm) onConfirm()
            }}
            className={`rounded-xl px-4 py-1.5 text-[13px] font-medium text-white transition disabled:cursor-not-allowed disabled:opacity-40 ${
              danger
                ? 'bg-red-600 hover:bg-red-700'
                : 'bg-zinc-900 hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
