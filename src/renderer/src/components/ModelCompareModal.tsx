import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Brain, Check, Columns2, Copy, Loader2, Send, Square, X } from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import { isEmbeddingOrRerankModel } from '../../../utils/providerPresets'
import { MarkdownRenderer } from './MarkdownRenderer'

interface CompareSlotState {
  modelKey: string
  content: string
  reasoning: string
  status: 'idle' | 'streaming' | 'done' | 'error'
  errorText: string
  elapsedMs: number
}

export function ModelCompareModal({
  open,
  onClose
}: {
  open: boolean
  onClose: () => void
}): React.JSX.Element | null {
  const providers = useAppStore((s) => s.providers)

  const options = useMemo(() => {
    const list: Array<{ value: string; label: string; providerId: string; modelId: string }> = []
    for (const p of providers) {
      if (p.type !== 'ollama' && !p.apiKey.trim()) continue
      for (const m of p.models) {
        if (isEmbeddingOrRerankModel(m)) continue
        list.push({ value: `${p.id}::${m}`, label: `${p.name} / ${m}`, providerId: p.id, modelId: m })
      }
    }
    return list
  }, [providers])

  const [prompt, setPrompt] = useState('')
  const [left, setLeft] = useState<CompareSlotState>({
    modelKey: options[0]?.value ?? '',
    content: '',
    reasoning: '',
    status: 'idle',
    errorText: '',
    elapsedMs: 0
  })
  const [right, setRight] = useState<CompareSlotState>({
    modelKey: options[1]?.value ?? options[0]?.value ?? '',
    content: '',
    reasoning: '',
    status: 'idle',
    errorText: '',
    elapsedMs: 0
  })
  const [copiedSide, setCopiedSide] = useState<'left' | 'right' | null>(null)
  const activeReqsRef = useRef<string[]>([])
  const unsubsRef = useRef<Array<() => void>>([])

  useEffect(() => {
    const validKeys = new Set(options.map((o) => o.value))
    if ((!left.modelKey || !validKeys.has(left.modelKey)) && options[0]) {
      setLeft((prev) => ({ ...prev, modelKey: options[0].value }))
    }
    if ((!right.modelKey || !validKeys.has(right.modelKey)) && options.length > 0) {
      setRight((prev) => ({ ...prev, modelKey: options[1]?.value ?? options[0].value }))
    }
  }, [options, left.modelKey, right.modelKey])

  const stopAll = async (): Promise<void> => {
    for (const u of unsubsRef.current) u()
    unsubsRef.current = []
    for (const reqId of activeReqsRef.current) {
      await window.api.chatAbort(reqId)
    }
    activeReqsRef.current = []
  }

  useEffect(() => {
    if (!open) {
      void stopAll()
    }
  }, [open])

  if (!open) return null

  const isRunning = left.status === 'streaming' || right.status === 'streaming'

  const runCompare = async (): Promise<void> => {
    const text = prompt.trim()
    if (!text) return
    await stopAll()

    const runSlot = (
      slotKey: string,
      setter: React.Dispatch<React.SetStateAction<CompareSlotState>>
    ): void => {
      const opt = options.find((o) => o.value === slotKey) ?? options[0]
      if (!opt) {
        setter((prev) => ({ ...prev, status: 'error', errorText: '未选择可用模型' }))
        return
      }
      const reqId = `cmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
      const startTs = Date.now()
      activeReqsRef.current.push(reqId)
      setter({
        modelKey: opt.value,
        content: '',
        reasoning: '',
        status: 'streaming',
        errorText: '',
        elapsedMs: 0
      })

      let acc = ''
      let accR = ''
      let flushTimer: ReturnType<typeof setTimeout> | null = null
      const flushNow = (): void => {
        if (flushTimer !== null) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        setter((prev) => ({ ...prev, content: acc, reasoning: accR, elapsedMs: Date.now() - startTs }))
      }
      const scheduleFlush = (): void => {
        if (flushTimer !== null) return
        flushTimer = setTimeout(flushNow, 65)
      }
      const unsubRaw = window.api.onChatChunk(reqId, (evt) => {
        if (evt.type === 'delta') {
          acc += evt.content
          scheduleFlush()
        } else if (evt.type === 'reasoning') {
          accR += evt.content
          scheduleFlush()
        } else if (evt.type === 'done' || evt.type === 'stopped') {
          if (flushTimer !== null) {
            clearTimeout(flushTimer)
            flushTimer = null
          }
          unsubRaw()
          setter((prev) => ({
            ...prev,
            content: acc,
            reasoning: accR,
            status: 'done',
            elapsedMs: Date.now() - startTs
          }))
        } else if (evt.type === 'error') {
          if (flushTimer !== null) {
            clearTimeout(flushTimer)
            flushTimer = null
          }
          unsubRaw()
          setter((prev) => ({
            ...prev,
            content: acc,
            reasoning: accR,
            status: 'error',
            errorText: evt.error,
            elapsedMs: Date.now() - startTs
          }))
        }
      })
      unsubsRef.current.push(() => {
        if (flushTimer !== null) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        unsubRaw()
      })

      void window.api.chatStream(reqId, {
        providerId: opt.providerId,
        modelId: opt.modelId,
        messages: [{ role: 'user', content: text }],
        temperature: 0.7,
        topP: 1,
        toolsEnabled: false,
        allowShell: false,
        webSearchEnabled: false
      })
    }

    runSlot(left.modelKey, setLeft)
    runSlot(right.modelKey, setRight)
  }

  const renderSlot = (
    side: 'left' | 'right',
    slot: CompareSlotState,
    setter: React.Dispatch<React.SetStateAction<CompareSlotState>>
  ): React.JSX.Element => (
    <div className="apple-glass-card flex min-h-0 flex-col overflow-hidden rounded-2xl">
      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.07]">
        <select
          value={slot.modelKey}
          onChange={(e) => setter((prev) => ({ ...prev, modelKey: e.target.value }))}
          className="apple-input max-w-[260px] rounded-xl px-2.5 py-1.5 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7]"
        >
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-2 text-[11px] text-[#86868B] dark:text-[#98989D]">
          {slot.status === 'streaming' && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-[#007AFF] dark:text-[#0A84FF]" />
          )}
          {slot.elapsedMs > 0 && <span className="font-mono">{(slot.elapsedMs / 1000).toFixed(1)}s</span>}
          {slot.content && (
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard.writeText(slot.content)
                setCopiedSide(side)
                window.setTimeout(() => setCopiedSide(null), 1500)
              }}
              className="rounded-lg p-1 transition hover:bg-black/[0.05] dark:hover:bg-white/[0.09]"
            >
              {copiedSide === side ? (
                <Check className="h-3.5 w-3.5 text-emerald-500" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {slot.reasoning && (
          <details className="rounded-xl border border-black/[0.07] bg-black/[0.025] text-xs dark:border-white/[0.08] dark:bg-white/[0.04]">
            <summary className="flex cursor-pointer items-center gap-1.5 px-3 py-2 font-medium text-[#515154] dark:text-[#AEAEB2]">
              <Brain className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#64D2FF]" />
              <span>思考过程（{slot.reasoning.length} 字）</span>
            </summary>
            <div className="max-h-48 overflow-y-auto border-t border-black/[0.06] px-3 py-2 text-[#6E6E73] whitespace-pre-wrap select-text dark:border-white/[0.07] dark:text-[#AEAEB2]">
              {slot.reasoning}
            </div>
          </details>
        )}
        {slot.status === 'error' ? (
          <div className="rounded-xl border border-red-200/80 bg-red-50/90 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-950/45 dark:text-red-300">
            {slot.errorText}
          </div>
        ) : slot.content ? (
          <MarkdownRenderer content={slot.content} />
        ) : slot.status === 'streaming' ? (
          <span className="text-xs text-[#86868B] dark:text-[#98989D]">正在并行推理生成...</span>
        ) : (
          <span className="text-xs text-[#86868B] dark:text-[#98989D]">
            输入问题后点击发送，双模型同时对比回复
          </span>
        )}
      </div>
    </div>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-5 backdrop-blur-md">
      <div className="apple-glass-modal flex h-[86vh] w-full max-w-6xl flex-col overflow-hidden rounded-3xl">
        <div className="apple-glass-header flex items-center justify-between px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
              <Columns2 className="h-4 w-4" />
            </div>
            <h2 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              双模型同屏对比
            </h2>
            <span className="rounded-full bg-[#007AFF]/10 px-2.5 py-0.5 text-[11px] font-medium text-[#007AFF] dark:bg-[#0A84FF]/18 dark:text-[#64D2FF]">
              Parallel Arena
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              void stopAll()
              onClose()
            }}
            className="rounded-xl p-1.5 text-[#86868B] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.1] dark:hover:text-[#F5F5F7]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 p-4 md:grid-cols-2">
          {renderSlot('left', left, setLeft)}
          {renderSlot('right', right, setRight)}
        </div>

        <div className="border-t border-black/[0.07] bg-white/45 p-4 backdrop-blur-xl dark:border-white/[0.08] dark:bg-black/20">
          <div className="apple-glass-composer flex items-end gap-3 rounded-2xl p-2.5">
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  if (!isRunning) void runCompare()
                }
              }}
              rows={2}
              placeholder="输入同一道题，让两个模型同时回答对比效果（Enter 发送）..."
              className="flex-1 resize-none bg-transparent px-1.5 text-[14px] text-[#1D1D1F] placeholder-[#86868B] focus:outline-none dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
            />
            {isRunning ? (
              <button
                type="button"
                onClick={() => void stopAll()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#FF3B30] px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-[#E02D23]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                全部停止
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void runCompare()}
                disabled={!prompt.trim() || options.length === 0}
                className="apple-btn-primary inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                同时发问
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
