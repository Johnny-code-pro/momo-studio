import React, { useEffect, useMemo, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { ArrowLeftRight, Check, Copy, History, Languages, Loader2, Square, Trash2 } from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'

const LANGUAGES = [
  '自动检测',
  '简体中文',
  'English',
  '日本語',
  '한국어',
  'Français',
  'Deutsch',
  'Español',
  'Русский'
]

export function TranslatePage(): React.JSX.Element {
  const { providers, translateHistory, addTranslateHistory, deleteTranslateHistory } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      translateHistory: s.translateHistory,
      addTranslateHistory: s.addTranslateHistory,
      deleteTranslateHistory: s.deleteTranslateHistory
    }))
  )

  const readyOptions = useMemo(() => {
    const opts: Array<{ value: string; label: string; providerId: string; modelId: string }> = []
    for (const p of providers) {
      if (p.type !== 'ollama' && !p.apiKey.trim()) continue
      for (const m of p.models) {
        opts.push({ value: `${p.id}::${m}`, label: `${p.name} / ${m}`, providerId: p.id, modelId: m })
      }
    }
    return opts
  }, [providers])

  const [selectedModelKey, setSelectedModelKey] = useState(readyOptions[0]?.value ?? '')
  const [sourceLang, setSourceLang] = useState('自动检测')
  const [targetLang, setTargetLang] = useState('English')
  const [sourceText, setSourceText] = useState('')
  const [translatedText, setTranslatedText] = useState('')
  const [isTranslating, setIsTranslating] = useState(false)
  const [errorText, setErrorText] = useState('')
  const [copied, setCopied] = useState(false)
  const activeReqRef = useRef<string | null>(null)
  const unsubRef = useRef<(() => void) | null>(null)

  useEffect(() => {
    if (!selectedModelKey && readyOptions.length > 0) {
      setSelectedModelKey(readyOptions[0].value)
    }
  }, [readyOptions, selectedModelKey])

  useEffect(() => {
    return () => {
      if (unsubRef.current) unsubRef.current()
      if (activeReqRef.current) void window.api.chatAbort(activeReqRef.current)
    }
  }, [])

  const handleSwap = (): void => {
    if (sourceLang === '自动检测') {
      setSourceLang(targetLang)
      setTargetLang('简体中文')
    } else {
      const prevSrc = sourceLang
      setSourceLang(targetLang)
      setTargetLang(prevSrc)
    }
    if (translatedText) {
      setSourceText(translatedText)
      setTranslatedText('')
    }
  }

  const handleStop = async (): Promise<void> => {
    if (unsubRef.current) {
      unsubRef.current()
      unsubRef.current = null
    }
    if (activeReqRef.current) {
      await window.api.chatAbort(activeReqRef.current)
      activeReqRef.current = null
    }
    setIsTranslating(false)
  }

  const handleTranslate = async (): Promise<void> => {
    const text = sourceText.trim()
    if (!text) return
    const opt = readyOptions.find((o) => o.value === selectedModelKey) ?? readyOptions[0]
    if (!opt) {
      setErrorText('请先在「设置」中配置至少一个可用模型服务商和 API Key。')
      return
    }

    await handleStop()
    setErrorText('')
    setTranslatedText('')
    setIsTranslating(true)

    const reqId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    activeReqRef.current = reqId
    let acc = ''
    let flushTimer: ReturnType<typeof setTimeout> | null = null
    const scheduleFlush = (): void => {
      if (flushTimer !== null) return
      flushTimer = setTimeout(() => {
        flushTimer = null
        setTranslatedText(acc)
      }, 65)
    }

    const unsubRaw = window.api.onChatChunk(reqId, (evt) => {
      if (evt.type === 'delta') {
        acc += evt.content
        scheduleFlush()
      } else if (evt.type === 'done' || evt.type === 'stopped') {
        if (flushTimer !== null) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        unsubRaw()
        unsubRef.current = null
        activeReqRef.current = null
        setTranslatedText(acc)
        setIsTranslating(false)
        if (acc.trim()) {
          void addTranslateHistory({
            sourceLang,
            targetLang,
            sourceText: text,
            translatedText: acc.trim(),
            modelId: opt.modelId
          })
        }
      } else if (evt.type === 'error') {
        if (flushTimer !== null) {
          clearTimeout(flushTimer)
          flushTimer = null
        }
        unsubRaw()
        unsubRef.current = null
        activeReqRef.current = null
        setTranslatedText(acc)
        setIsTranslating(false)
        setErrorText(evt.error)
      }
    })
    unsubRef.current = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      unsubRaw()
    }

    const systemPrompt = `你是专业级多语种翻译引擎。请将用户提供的文本从「${sourceLang}」精准、自然、地道地翻译成「${targetLang}」。只输出译文本身，不要添加任何解释、前缀或引号。保留原有段落与 Markdown 格式。`

    await window.api.chatStream(reqId, {
      providerId: opt.providerId,
      modelId: opt.modelId,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: text }
      ],
      temperature: 0.2,
      topP: 1,
      toolsEnabled: false,
      allowShell: false,
      webSearchEnabled: false
    })
  }

  const handleCopy = async (): Promise<void> => {
    if (!translatedText) return
    await navigator.clipboard.writeText(translatedText).catch(() => {})
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1600)
  }

  return (
    <div className="flex h-full overflow-hidden bg-[#F6F7FB] dark:bg-[#0B0F1A]">
      <div className="flex flex-1 flex-col overflow-hidden p-6">
        {/* 顶栏 */}
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 text-white shadow-sm">
              <Languages className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-slate-900 dark:text-white">AI 实时翻译工作台</h1>
              <p className="text-[11px] text-slate-400">
                双栏流式精译 · 支持多语种互译与历史归档
              </p>
            </div>
          </div>

          <select
            value={selectedModelKey}
            onChange={(e) => setSelectedModelKey(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-700 shadow-sm focus:border-indigo-500 focus:outline-none dark:border-white/10 dark:bg-[#13192B] dark:text-slate-200"
          >
            {readyOptions.length === 0 ? (
              <option value="">暂无可用模型（请先配置 API Key）</option>
            ) : (
              readyOptions.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))
            )}
          </select>
        </div>

        {/* 语言栏 */}
        <div className="mb-4 flex items-center gap-3 rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-sm dark:border-white/[0.07] dark:bg-[#121829]">
          <select
            value={sourceLang}
            onChange={(e) => setSourceLang(e.target.value)}
            className="flex-1 rounded-xl bg-slate-100/80 px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none dark:bg-white/[0.05] dark:text-slate-100"
          >
            {LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleSwap}
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 text-slate-500 transition hover:border-indigo-400 hover:text-indigo-600 dark:border-white/10 dark:text-slate-300"
            title="互换源语言与目标语言"
          >
            <ArrowLeftRight className="h-4 w-4" />
          </button>

          <select
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            className="flex-1 rounded-xl bg-slate-100/80 px-3 py-2 text-xs font-medium text-slate-800 focus:outline-none dark:bg-white/[0.05] dark:text-slate-100"
          >
            {LANGUAGES.filter((l) => l !== '自动检测').map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </div>

        {/* 双栏编辑区 */}
        <div className="grid flex-1 min-h-0 grid-cols-1 gap-4 md:grid-cols-2">
          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-white/[0.07] dark:bg-[#121829]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs text-slate-400 dark:border-white/[0.06]">
              <span>原文 ({sourceText.length} 字)</span>
              {sourceText && (
                <button
                  type="button"
                  onClick={() => setSourceText('')}
                  className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  清空
                </button>
              )}
            </div>
            <textarea
              value={sourceText}
              onChange={(e) => setSourceText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleTranslate()
                }
              }}
              placeholder="在此输入或粘贴需要翻译的内容（Ctrl + Enter 快捷翻译）..."
              className="flex-1 resize-none bg-transparent p-4 text-sm leading-relaxed text-slate-800 placeholder-slate-400 focus:outline-none dark:text-slate-100 select-text"
            />
            <div className="flex items-center justify-end border-t border-slate-100 px-4 py-2.5 dark:border-white/[0.06]">
              {isTranslating ? (
                <button
                  type="button"
                  onClick={() => void handleStop()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  停止翻译
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleTranslate()}
                  disabled={!sourceText.trim()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-40"
                >
                  <Languages className="h-3.5 w-3.5" />
                  开始翻译
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-sm dark:border-white/[0.07] dark:bg-[#121829]">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs text-slate-400 dark:border-white/[0.06]">
              <span className="flex items-center gap-1.5">
                译文
                {isTranslating && <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-500" />}
              </span>
              {translatedText && (
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-500/15"
                >
                  {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? '已复制' : '复制译文'}
                </button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto whitespace-pre-wrap p-4 text-sm leading-relaxed text-slate-800 select-text dark:text-slate-100">
              {errorText ? (
                <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                  {errorText}
                </div>
              ) : translatedText ? (
                translatedText
              ) : (
                <span className="text-slate-400">译文将在此处流式呈现...</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 右侧历史记录栏 */}
      <aside className="hidden w-72 shrink-0 flex-col border-l border-slate-200/80 bg-white/80 dark:border-white/[0.06] dark:bg-[#0F1422] xl:flex">
        <div className="flex items-center gap-2 border-b border-slate-200/80 px-4 py-3.5 text-xs font-semibold text-slate-600 dark:border-white/[0.06] dark:text-slate-300">
          <History className="h-4 w-4 text-indigo-500" />
          翻译历史 ({translateHistory.length})
        </div>
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {translateHistory.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400">暂无翻译历史</div>
          ) : (
            translateHistory.map((item) => (
              <div
                key={item.id}
                onClick={() => {
                  setSourceLang(item.sourceLang)
                  setTargetLang(item.targetLang)
                  setSourceText(item.sourceText)
                  setTranslatedText(item.translatedText)
                }}
                className="group cursor-pointer rounded-xl border border-slate-200/70 bg-slate-50/70 p-3 transition hover:border-indigo-400/60 dark:border-white/[0.06] dark:bg-white/[0.03]"
              >
                <div className="flex items-center justify-between text-[10px] text-slate-400">
                  <span>
                    {item.sourceLang} → {item.targetLang}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      void deleteTranslateHistory(item.id)
                    }}
                    className="hidden rounded p-0.5 text-slate-400 hover:text-red-500 group-hover:block"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <div className="mt-1 line-clamp-2 text-xs font-medium text-slate-700 dark:text-slate-200">
                  {item.sourceText}
                </div>
                <div className="mt-1 line-clamp-2 text-[11px] text-slate-500 dark:text-slate-400">
                  {item.translatedText}
                </div>
              </div>
            ))
          )}
        </div>
      </aside>
    </div>
  )
}
