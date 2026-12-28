import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  Languages,
  Loader2,
  MessageSquarePlus,
  Sparkles,
  Square,
  Wand2,
  X
} from 'lucide-react'
import type { Provider } from '../../../types'
import { formatFriendlyError } from '../../../utils/errorMessages'
import { isEmbeddingOrRerankModel } from '../../../utils/providerPresets'
import appIconUrl from '../assets/app-icon.png'
import glassBgDarkUrl from '../assets/glass-bg-dark.jpg'
import glassBgLightUrl from '../assets/glass-bg-light.jpg'

interface QuickAction {
  id: string
  label: string
  promptPrefix: string
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    id: 'zh',
    label: '翻译中文',
    promptPrefix: '请将以下内容精准、自然地翻译为简体中文，只输出译文：'
  },
  {
    id: 'en',
    label: '翻译英文',
    promptPrefix: 'Please translate the following text into natural, idiomatic English. Output only the translation:'
  },
  {
    id: 'explain',
    label: '精准解释',
    promptPrefix: '请用清晰简洁的中文解释以下内容的含义、背景与关键点：'
  },
  {
    id: 'summarize',
    label: '总结要点',
    promptPrefix: '请将以下内容提炼为 3~5 条简明核心要点（使用列表）：'
  },
  {
    id: 'polish',
    label: '润色改写',
    promptPrefix: '请帮我润色改写以下文字，使其更专业、流畅、精炼，保持原意不变：'
  }
]

function applyStoredTheme(): void {
  try {
    const t = localStorage.getItem('momo_studio_theme_v1') || 'light'
    const isDark =
      t === 'dark' || (t === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
    document.documentElement.classList.toggle('dark', isDark)
  } catch {
    // ignore
  }
}

export function SelectionPopup(): React.JSX.Element {
  const [providers, setProviders] = useState<Provider[]>([])
  const [selectedModelKey, setSelectedModelKey] = useState('')
  const [sourceText, setSourceText] = useState('')
  const [outputText, setOutputText] = useState('')
  const [activeAction, setActiveAction] = useState<string>('')
  const [streaming, setStreaming] = useState(false)
  const [errorText, setErrorText] = useState('')
  const [copied, setCopied] = useState(false)

  const activeReqRef = useRef<string | null>(null)
  const unsubStreamRef = useRef<(() => void) | null>(null)

  const modelOptions = useMemo(() => {
    const list: Array<{ key: string; label: string; providerId: string; modelId: string }> = []
    for (const p of providers) {
      if (p.type !== 'ollama' && !p.apiKey.trim()) continue
      for (const m of p.models) {
        if (isEmbeddingOrRerankModel(m)) continue
        list.push({
          key: `${p.id}::${m}`,
          label: `${p.name} · ${m}`,
          providerId: p.id,
          modelId: m
        })
      }
    }
    return list
  }, [providers])

  useEffect(() => {
    applyStoredTheme()
    void window.api.listProviders().then((list) => {
      setProviders(list)
    })

    const unsubPayload = window.api.onSelectionPayload((payload) => {
      applyStoredTheme()
      setSourceText(payload.text || '')
      setOutputText('')
      setErrorText('')
      setActiveAction('')
      void window.api.listProviders().then(setProviders)
    })

    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        void stopStream()
        void window.api.closeSelectionPopup()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      unsubPayload()
      window.removeEventListener('keydown', onKeyDown)
      void stopStream()
    }
  }, [])

  useEffect(() => {
    const valid = modelOptions.some((o) => o.key === selectedModelKey)
    if ((!selectedModelKey || !valid) && modelOptions.length > 0) {
      setSelectedModelKey(modelOptions[0].key)
    }
  }, [modelOptions, selectedModelKey])

  const stopStream = async (): Promise<void> => {
    if (unsubStreamRef.current) {
      unsubStreamRef.current()
      unsubStreamRef.current = null
    }
    if (activeReqRef.current) {
      await window.api.chatAbort(activeReqRef.current).catch(() => {})
      activeReqRef.current = null
    }
    setStreaming(false)
  }

  const runAction = async (action: QuickAction): Promise<void> => {
    const text = sourceText.trim()
    if (!text) {
      setErrorText('请先选中文字或粘贴内容到上方输入框。')
      return
    }
    const opt = modelOptions.find((o) => o.key === selectedModelKey) ?? modelOptions[0]
    if (!opt) {
      setErrorText('请先在 MoMo Studio 设置中配置至少一个可用的模型服务商与 API Key。')
      return
    }

    await stopStream()
    setActiveAction(action.id)
    setOutputText('')
    setErrorText('')
    setStreaming(true)

    const reqId = `sel_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
    activeReqRef.current = reqId
    let acc = ''

    const unsub = window.api.onChatChunk(reqId, (evt) => {
      if (evt.type === 'delta') {
        acc += evt.content
        setOutputText(acc)
      } else if (evt.type === 'done' || evt.type === 'stopped') {
        unsub()
        unsubStreamRef.current = null
        activeReqRef.current = null
        setStreaming(false)
      } else if (evt.type === 'error') {
        unsub()
        unsubStreamRef.current = null
        activeReqRef.current = null
        setStreaming(false)
        const friendly = formatFriendlyError(evt.error)
        setErrorText(friendly.summary)
      }
    })
    unsubStreamRef.current = unsub

    await window.api.chatStream(reqId, {
      providerId: opt.providerId,
      modelId: opt.modelId,
      messages: [
        {
          role: 'system',
          content: '你是高效、精准的桌面划词助手，回答简明清晰，直接给出结果，避免客套废话。'
        },
        {
          role: 'user',
          content: `${action.promptPrefix}\n\n${text}`
        }
      ],
      temperature: 0.3,
      topP: 1,
      reasoningEffort: action.id === 'zh' || action.id === 'en' || action.id === 'polish' ? 'off' : 'low',
      toolsEnabled: false,
      allowShell: false,
      webSearchEnabled: false
    })
  }

  const handleCopyOutput = async (): Promise<void> => {
    if (!outputText.trim()) return
    await navigator.clipboard.writeText(outputText).catch(() => {})
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  const handleSendToMain = async (): Promise<void> => {
    const prompt = outputText.trim()
      ? `基于以下划词内容继续深入讨论：\n\n> ${sourceText.trim()}\n\n已有结果：\n${outputText.trim()}`
      : sourceText.trim()
    if (!prompt) return
    await stopStream()
    await window.api.sendSelectionToMainChat(prompt)
  }

  return (
    <div className="relative flex h-screen w-screen flex-col overflow-hidden bg-[#F5F6FA] text-[#1D1D1F] dark:bg-[#0D0E12] dark:text-[#F5F5F7]">
      <img
        src={glassBgLightUrl}
        alt=""
        className="pointer-events-none absolute inset-0 h-full w-full object-cover dark:hidden"
      />
      <img
        src={glassBgDarkUrl}
        alt=""
        className="pointer-events-none absolute inset-0 hidden h-full w-full object-cover dark:block"
      />

      <div className="apple-glass-modal relative z-10 flex h-full w-full flex-col overflow-hidden">
        {/* 顶部可拖拽毛玻璃条 */}
        <header className="titlebar-drag apple-glass-header flex h-10 shrink-0 items-center justify-between px-3">
          <div className="flex items-center gap-2">
            <img src={appIconUrl} alt="MoMo" className="h-5 w-5 rounded-md shadow-sm" />
            <span className="text-[12.5px] font-semibold tracking-tight">MoMo 划词助手</span>
          </div>

          <div className="titlebar-no-drag flex items-center gap-1.5">
            <select
              value={selectedModelKey}
              onChange={(e) => setSelectedModelKey(e.target.value)}
              className="apple-input max-w-[200px] rounded-lg px-2 py-0.5 font-mono text-[11px] text-[#1D1D1F] dark:text-[#F5F5F7]"
            >
              {modelOptions.length === 0 ? (
                <option value="">暂无可用模型</option>
              ) : (
                modelOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    {o.label}
                  </option>
                ))
              )}
            </select>
            <button
              type="button"
              onClick={() => {
                void stopStream()
                void window.api.closeSelectionPopup()
              }}
              title="关闭 (Esc)"
              className="rounded-lg p-1 text-[#86868B] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:hover:bg-white/[0.1] dark:hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </header>

        {/* 原文框 + 快捷动作胶囊 */}
        <div className="shrink-0 space-y-2.5 border-b border-black/[0.06] p-3 dark:border-white/[0.08]">
          <textarea
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            rows={3}
            placeholder="在任意软件中选中文字按快捷键（默认 Alt+Q）自动取词，或直接粘贴文本..."
            className="apple-input w-full resize-none rounded-xl px-3 py-2 text-[12.5px] leading-relaxed text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] select-text"
          />

          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_ACTIONS.map((act) => (
              <button
                key={act.id}
                type="button"
                disabled={streaming}
                onClick={() => void runAction(act)}
                className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-[11.5px] font-medium transition disabled:opacity-50 ${
                  activeAction === act.id
                    ? 'apple-btn-primary'
                    : 'border border-black/[0.08] bg-white/70 text-[#3A3A3C] hover:border-[#007AFF]/45 hover:text-[#007AFF] dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#E5E5EA] dark:hover:text-[#64D2FF]'
                }`}
              >
                {act.id === 'zh' || act.id === 'en' ? (
                  <Languages className="h-3 w-3" />
                ) : act.id === 'polish' ? (
                  <Wand2 className="h-3 w-3" />
                ) : (
                  <Sparkles className="h-3 w-3" />
                )}
                {act.label}
              </button>
            ))}

            {streaming && (
              <button
                type="button"
                onClick={() => void stopStream()}
                className="ml-auto inline-flex items-center gap-1 rounded-full bg-[#FF3B30] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#E02D23]"
              >
                <Square className="h-3 w-3 fill-current" />
                停止
              </button>
            )}
          </div>
        </div>

        {/* 流式结果区 */}
        <div className="flex-1 overflow-y-auto p-3.5 text-[13.5px] leading-relaxed select-text">
          {errorText ? (
            <div className="rounded-xl border border-red-300/70 bg-red-50/90 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-950/45 dark:text-red-300">
              {errorText}
            </div>
          ) : outputText ? (
            <div className="whitespace-pre-wrap break-words text-[#1D1D1F] dark:text-[#F5F5F7]">
              {outputText}
            </div>
          ) : streaming ? (
            <div className="flex items-center gap-2 text-xs text-[#86868B]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#007AFF]" />
              正在生成结果...
            </div>
          ) : (
            <div className="flex h-full items-center justify-center text-center text-xs text-[#86868B]">
              点击上方「翻译 / 解释 / 总结 / 润色」立即处理划词内容
            </div>
          )}
        </div>

        {/* 底部操作栏 */}
        <footer className="flex shrink-0 items-center justify-between border-t border-black/[0.06] bg-white/50 px-3 py-2 dark:border-white/[0.08] dark:bg-black/20">
          <span className="text-[11px] text-[#86868B]">按 Esc 快速隐藏浮窗</span>
          <div className="flex items-center gap-1.5">
            {outputText && (
              <button
                type="button"
                onClick={() => void handleCopyOutput()}
                className="inline-flex items-center gap-1 rounded-lg border border-black/[0.08] bg-white/75 px-2.5 py-1 text-[11.5px] font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.08] dark:text-[#F5F5F7]"
              >
                {copied ? (
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copied ? '已复制' : '复制结果'}
              </button>
            )}
            <button
              type="button"
              disabled={!sourceText.trim() && !outputText.trim()}
              onClick={() => void handleSendToMain()}
              className="apple-btn-primary inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11.5px] font-medium transition disabled:opacity-40"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              发送到主对话
            </button>
          </div>
        </footer>
      </div>
    </div>
  )
}
