import React, {
  Suspense,
  forwardRef,
  lazy,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowUp,
  BookOpen,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Columns2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Globe,
  ListChecks,
  Loader2,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Paperclip,
  Pencil,
  Pin,
  Play,
  Plug,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Search,
  Settings2,
  SlidersHorizontal,
  Square,
  Store,
  Trash2,
  Upload,
  Wrench,
  X,
  XCircle
} from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type {
  AgentPlan,
  Assistant,
  ChatAttachment,
  Message,
  Topic,
  WebSearchSource
} from '../../../types'
import { formatFriendlyError } from '../../../utils/errorMessages'
import { isEmbeddingOrRerankModel } from '../../../utils/providerPresets'
import {
  describeReasoningProtocolMapping,
  getReasoningMeta,
  normalizeReasoningEffort,
  REASONING_EFFORT_OPTIONS
} from '../../../utils/reasoning'
import { estimateCostCny, formatCnyCost, formatTokenCount } from '../../../utils/tokenStats'
import { formatTopicTime, groupTopicsByTime } from '../../../utils/topicGrouping'
import { ConfirmDialog } from './ConfirmDialog'
import { RagSourcesCard } from './RagSourcesCard'
import { ToolEventList } from './ToolEventList'

const MarkdownRenderer = lazy(() =>
  import('./MarkdownRenderer').then((m) => ({ default: m.MarkdownRenderer }))
)

const ModelCompareModal = lazy(() =>
  import('./ModelCompareModal').then((m) => ({ default: m.ModelCompareModal }))
)

function ReasoningSignalBars({
  bars,
  active = true
}: {
  bars: 0 | 1 | 2 | 3
  active?: boolean
}): React.JSX.Element {
  const heights = ['h-1.5', 'h-2.5', 'h-3.5']
  return (
    <span className="inline-flex items-end gap-[2px]" aria-hidden="true">
      {heights.map((h, idx) => {
        const lit = idx < bars
        return (
          <span
            key={h}
            className={`w-[3px] rounded-full transition-colors ${h} ${
              lit
                ? active
                  ? 'bg-[#111113] dark:bg-[#F4F4F6]'
                  : 'bg-zinc-600 dark:bg-zinc-300'
                : 'bg-black/15 dark:bg-white/20'
            }`}
          />
        )
      })}
    </span>
  )
}

const AgentPlanCard = React.memo(function AgentPlanCard({
  plan
}: {
  plan?: AgentPlan
}): React.JSX.Element | null {
  const [collapsed, setCollapsed] = useState(false)
  if (!plan || !plan.steps || plan.steps.length === 0) return null
  const completedCount = plan.steps.filter((s) => s.status === 'completed').length
  const pct = Math.round((completedCount / plan.steps.length) * 100)

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-black/[0.08] bg-white/85 text-[13px] dark:border-white/[0.09] dark:bg-[#1E1E22]">
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition hover:bg-black/[0.025] dark:hover:bg-white/[0.04]"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ListChecks className="h-4 w-4 shrink-0 text-zinc-700 dark:text-zinc-200" />
          <span className="truncate font-semibold text-zinc-900 dark:text-zinc-100">
            任务规划 · {plan.goal}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="font-mono text-[11.5px] text-zinc-500 dark:text-zinc-400">
            {completedCount}/{plan.steps.length}
          </span>
          <div className="h-1.5 w-14 overflow-hidden rounded-full bg-black/[0.07] dark:bg-white/[0.1]">
            <div
              className="h-full rounded-full bg-zinc-900 transition-all duration-300 dark:bg-zinc-100"
              style={{ width: `${pct}%` }}
            />
          </div>
          <ChevronRight
            className={`h-3.5 w-3.5 text-zinc-400 transition-transform ${collapsed ? '' : 'rotate-90'}`}
          />
        </div>
      </button>
      {!collapsed && (
        <div className="space-y-1.5 border-t border-black/[0.06] px-3.5 py-2.5 dark:border-white/[0.06]">
          {plan.steps.map((step) => (
            <div key={step.id} className="flex items-start gap-2.5 text-[13px] leading-snug">
              {step.status === 'completed' ? (
                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : step.status === 'in_progress' ? (
                <Loader2 className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-zinc-900 dark:text-zinc-100" />
              ) : step.status === 'failed' ? (
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-500" />
              ) : (
                <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-300 dark:text-zinc-600" />
              )}
              <div className="min-w-0 flex-1">
                <span
                  className={
                    step.status === 'completed'
                      ? 'text-zinc-400 line-through dark:text-zinc-500'
                      : step.status === 'in_progress'
                        ? 'font-medium text-zinc-950 dark:text-zinc-50'
                        : 'text-zinc-700 dark:text-zinc-300'
                  }
                >
                  {step.title}
                </span>
                {step.note && (
                  <span className="ml-2 text-[11.5px] text-zinc-400 dark:text-zinc-500">
                    {step.note}
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
})

const ReasoningBlock = React.memo(function ReasoningBlock({
  reasoning,
  isStreaming
}: {
  reasoning?: string
  isStreaming: boolean
}): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(isStreaming)
  if (!reasoning || !reasoning.trim()) return null

  return (
    <div className="mb-3 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 text-[13.5px] dark:border-white/[0.08] dark:bg-[#232327]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-zinc-600 transition hover:bg-zinc-100/80 dark:text-zinc-300 dark:hover:bg-white/[0.04]"
      >
        <div className="flex items-center gap-2">
          <ChevronRight
            className={`h-4 w-4 text-zinc-400 transition-transform ${expanded ? 'rotate-90' : ''}`}
          />
          <Brain className="h-4 w-4 text-zinc-500 dark:text-zinc-400" />
          <span className="font-medium">{isStreaming ? '正在思考...' : '思考过程'}</span>
          <span className="text-[12.5px] text-zinc-400">({reasoning.length} 字)</span>
        </div>
      </button>
      {expanded && (
        <div className="max-h-72 overflow-y-auto border-t border-zinc-200/80 bg-white px-4 py-3 text-[13.5px] leading-relaxed text-zinc-600 whitespace-pre-wrap select-text dark:border-white/[0.06] dark:bg-[#19191C] dark:text-zinc-300">
          {reasoning}
        </div>
      )}
    </div>
  )
})

const WebSourcesCard = React.memo(function WebSourcesCard({
  sources
}: {
  sources?: WebSearchSource[]
}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  if (!sources || sources.length === 0) return null

  return (
    <div className="mt-3 overflow-hidden rounded-xl border border-zinc-200 bg-zinc-50 text-[13px] dark:border-white/[0.08] dark:bg-[#232327]">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between px-3.5 py-2 text-left text-zinc-700 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-white/[0.05]"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Globe className="h-4 w-4 text-zinc-500" />
          参考网页 ({sources.length})
        </span>
        <ChevronRight className={`h-4 w-4 text-zinc-400 transition-transform ${open ? 'rotate-90' : ''}`} />
      </button>
      {open && (
        <div className="divide-y divide-zinc-200/70 border-t border-zinc-200/70 px-3.5 py-1 dark:divide-white/[0.06] dark:border-white/[0.06]">
          {sources.map((s, idx) => (
            <a
              key={`${s.url}_${idx}`}
              href={s.url}
              target="_blank"
              rel="noreferrer"
              className="flex items-start justify-between gap-2 py-2 text-zinc-700 hover:text-blue-600 dark:text-zinc-300 dark:hover:text-blue-400"
            >
              <div className="min-w-0">
                <div className="truncate font-medium">
                  {idx + 1}. {s.title}
                </div>
                {s.snippet && (
                  <div className="mt-0.5 line-clamp-1 text-[12.5px] text-zinc-400">{s.snippet}</div>
                )}
              </div>
              <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 opacity-60" />
            </a>
          ))}
        </div>
      )}
    </div>
  )
})

interface MessageBubbleProps {
  msg: Message
  assistant: Assistant | null
  isLast: boolean
  canRegenerate: boolean
  canContinue: boolean
  onRegenerate: () => void
  onContinue: () => void
  onSwitchVersion: (id: string, index: number) => void
  onRequestDelete: (msg: Message) => void
  onEditResend: (id: string, newContent: string) => void
}

const MessageBubble = React.memo(function MessageBubble({
  msg,
  assistant,
  isLast,
  canRegenerate,
  canContinue,
  onRegenerate,
  onContinue,
  onSwitchVersion,
  onRequestDelete,
  onEditResend
}: MessageBubbleProps): React.JSX.Element {
  const [copied, setCopied] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState(msg.content)

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(msg.content || '')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1600)
    } catch {
      // ignore
    }
  }

  if (msg.isDivider) {
    return (
      <div className="group flex items-center gap-3 py-2">
        <div className="h-px flex-1 bg-zinc-200 dark:bg-white/10" />
        <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-200 bg-zinc-50 px-3 py-1 text-[12.5px] text-zinc-500 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-400">
          <Scissors className="h-3.5 w-3.5" />
          以上内容不再带入上下文
          <button
            type="button"
            onClick={() => onRequestDelete(msg)}
            className="ml-1 opacity-60 hover:text-red-500 hover:opacity-100"
            title="移除分隔线"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
        <div className="h-px flex-1 bg-zinc-200 dark:bg-white/10" />
      </div>
    )
  }

  if (msg.role === 'user') {
    return (
      <div className="group flex items-start justify-end gap-2">
        {!editing && (
          <div className="hidden items-center gap-0.5 pt-2.5 group-hover:flex">
            <button
              type="button"
              onClick={() => {
                setEditDraft(msg.content)
                setEditing(true)
              }}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/10 dark:hover:text-zinc-100"
              title="编辑并重发"
            >
              <Pencil className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/10 dark:hover:text-zinc-100"
              title="复制"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
            </button>
            <button
              type="button"
              onClick={() => onRequestDelete(msg)}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950/60"
              title="删除"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          </div>
        )}

        <div className="max-w-[78%] space-y-2">
          {msg.attachments && msg.attachments.length > 0 && (
            <div className="flex flex-wrap justify-end gap-2">
              {msg.attachments.map((att) =>
                att.kind === 'image' && att.dataUrl ? (
                  <img
                    key={att.id}
                    src={att.dataUrl}
                    alt={att.name}
                    className="h-28 w-28 rounded-xl border border-zinc-200 object-cover dark:border-white/10"
                  />
                ) : (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-200 bg-zinc-50 px-3 py-1.5 text-[13px] text-zinc-700 dark:border-white/10 dark:bg-[#27272B] dark:text-zinc-200"
                  >
                    <FileText className="h-4 w-4 text-zinc-500" />
                    <span className="max-w-[200px] truncate">{att.name}</span>
                  </div>
                )
              )}
            </div>
          )}

          {editing ? (
            <div className="w-[500px] max-w-full rounded-2xl border border-zinc-300 bg-white p-3.5 shadow-lg dark:border-white/15 dark:bg-[#232327]">
              <textarea
                autoFocus
                value={editDraft}
                onChange={(e) => setEditDraft(e.target.value)}
                rows={3}
                className="w-full resize-none bg-transparent text-[15px] leading-relaxed text-zinc-900 focus:outline-none dark:text-zinc-100 select-text"
              />
              <div className="mt-2.5 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="rounded-lg px-3 py-1.5 text-[13px] text-zinc-500 hover:bg-zinc-100 dark:hover:bg-white/10"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditing(false)
                    onEditResend(msg.id, editDraft)
                  }}
                  className="rounded-lg bg-zinc-900 px-3.5 py-1.5 text-[13px] font-medium text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900"
                >
                  保存并重发
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-[20px] rounded-tr-[6px] border border-black/[0.06] bg-[#F2F2F5] px-4 py-3 text-[15px] leading-[1.72] text-[#111113] whitespace-pre-wrap break-words select-text dark:border-white/[0.07] dark:bg-[#232328] dark:text-[#F4F4F6]">
              {msg.content}
            </div>
          )}
        </div>
      </div>
    )
  }

  // 助手回复采用类 Claude / ChatGPT 干净无框阅读排版；已完成消息启用 content-visibility 加速长对话滚动
  return (
    <div
      className="group flex items-start gap-3.5"
      style={
        msg.status !== 'streaming'
          ? { contentVisibility: 'auto', containIntrinsicSize: 'auto 140px' }
          : undefined
      }
    >
      <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-black/[0.08] bg-white/85 text-[15px] font-semibold text-zinc-700 shadow-sm dark:border-white/12 dark:bg-white/[0.08] dark:text-zinc-200">
        {assistant?.avatar?.trim() || (assistant?.name || 'M').slice(0, 1)}
      </div>

      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[13px] text-zinc-400">
          <span className="font-semibold text-zinc-800 dark:text-zinc-200">
            {assistant?.name || '助手'}
          </span>
          {msg.modelId && <span className="font-mono text-[12px] text-zinc-400">{msg.modelId}</span>}
          {msg.reasoningApplied && (
            <span
              title="本条回复主进程实际发送并生效的思考强度模式"
              className="inline-flex items-center gap-1 rounded-full border border-black/[0.08] bg-black/[0.035] px-2 py-0.5 text-[11px] font-medium text-[#52525B] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#A1A1AA]"
            >
              <Brain className="h-3 w-3" />
              {msg.reasoningApplied}
            </span>
          )}
          {msg.status === 'streaming' && (
            <span className="text-[12.5px] text-zinc-500">正在回复...</span>
          )}
          {msg.status === 'stopped' && (
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[12px] text-zinc-500 dark:bg-white/10 dark:text-zinc-400">
              已停止
            </span>
          )}
          {msg.status === 'error' && (
            <span className="rounded bg-red-50 px-1.5 py-0.5 text-[12px] text-red-600 dark:bg-red-950/60 dark:text-red-300">
              请求失败
            </span>
          )}
        </div>

        <div className="min-w-0">
          <ReasoningBlock reasoning={msg.reasoning} isStreaming={msg.status === 'streaming'} />
          <AgentPlanCard plan={msg.plan} />
          <ToolEventList events={msg.toolEvents} />

          {msg.content ? (
            <Suspense
              fallback={
                <div className="markdown-body whitespace-pre-wrap select-text">{msg.content}</div>
              }
            >
              <MarkdownRenderer content={msg.content} />
            </Suspense>
          ) : msg.status === 'streaming' &&
            !msg.reasoning &&
            (!msg.toolEvents || msg.toolEvents.length === 0) ? (
            <span className="text-[14px] text-zinc-400">思考中...</span>
          ) : null}

          {msg.status === 'error' && msg.errorText && (() => {
            const friendly = formatFriendlyError(msg.errorText)
            return (
              <div className="mt-2.5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-[13.5px] text-red-700 select-text dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
                <div className="whitespace-pre-wrap break-words">{friendly.summary}</div>
                {friendly.detail && (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[12px] opacity-80">
                      查看原始报错详情
                    </summary>
                    <pre className="mt-1.5 whitespace-pre-wrap break-all rounded-lg bg-red-100/60 p-2 font-mono text-[12px] dark:bg-black/25">
                      {friendly.detail}
                    </pre>
                  </details>
                )}
              </div>
            )
          })()}
        </div>

        <WebSourcesCard sources={msg.webSources} />
        <RagSourcesCard sources={msg.ragSources} />

        <div className="mt-2.5 flex flex-wrap items-center gap-1 text-[13px] text-zinc-400 opacity-85 transition group-hover:opacity-100">
          {msg.versions && msg.versions.length > 1 && msg.status !== 'streaming' && (() => {
            const total = msg.versions.length
            const activeIdx = Math.min(total - 1, Math.max(0, msg.activeVersionIndex ?? total - 1))
            return (
              <span className="mr-1 inline-flex items-center gap-0.5 rounded-lg border border-zinc-200 bg-zinc-50 px-1 py-0.5 text-[12px] text-zinc-600 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-300">
                <button
                  type="button"
                  disabled={activeIdx <= 0}
                  onClick={() => onSwitchVersion(msg.id, activeIdx - 1)}
                  className="rounded p-0.5 hover:bg-zinc-200/70 disabled:opacity-30 dark:hover:bg-white/10"
                  title="上一版本"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <span className="px-1 font-mono text-[11.5px]">
                  {activeIdx + 1} / {total}
                </span>
                <button
                  type="button"
                  disabled={activeIdx >= total - 1}
                  onClick={() => onSwitchVersion(msg.id, activeIdx + 1)}
                  className="rounded p-0.5 hover:bg-zinc-200/70 disabled:opacity-30 dark:hover:bg-white/10"
                  title="下一版本"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </span>
            )
          })()}
          {msg.content && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
          )}
          {isLast && canContinue && (
            <button
              type="button"
              onClick={onContinue}
              className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-2.5 py-1 font-medium text-zinc-700 transition hover:bg-zinc-200 dark:bg-white/10 dark:text-zinc-200 dark:hover:bg-white/15"
            >
              <Play className="h-3.5 w-3.5" />
              继续生成
            </button>
          )}
          {isLast && canRegenerate && (
            <button
              type="button"
              onClick={onRegenerate}
              className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 transition hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-white/[0.07] dark:hover:text-zinc-100"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              重新生成
            </button>
          )}
          {msg.status !== 'streaming' && (
            <button
              type="button"
              onClick={() => onRequestDelete(msg)}
              className="hidden items-center gap-1.5 rounded-lg px-2 py-1 transition hover:bg-red-50 hover:text-red-600 group-hover:inline-flex dark:hover:bg-red-950/60"
            >
              <Trash2 className="h-3.5 w-3.5" />
              删除
            </button>
          )}
          {msg.usage && msg.status !== 'streaming' && msg.usage.totalTokens > 0 && (() => {
            const cost = estimateCostCny(msg.modelId, msg.usage)
            return (
              <span
                title={`输入 ${msg.usage.promptTokens} tokens · 输出 ${msg.usage.completionTokens} tokens · 总计 ${msg.usage.totalTokens} tokens${msg.usage.estimated ? '（服务商未返回 usage，基于文本本地估算）' : '（服务商真实上报）'}`}
                className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-black/[0.06] bg-white/60 px-2.5 py-0.5 font-mono text-[11px] text-[#6E6E73] dark:border-white/[0.08] dark:bg-white/[0.04] dark:text-[#98989D]"
              >
                <span>↑ {formatTokenCount(msg.usage.promptTokens)}</span>
                <span>↓ {formatTokenCount(msg.usage.completionTokens)}</span>
                {cost > 0 && (
                  <span className="font-medium text-[#111113] dark:text-[#F4F4F6]">
                    {msg.usage.estimated ? '≈' : ''}
                    {formatCnyCost(cost)}
                  </span>
                )}
              </span>
            )
          })()}
        </div>
      </div>
    </div>
  )
})

const QUICK_STARTERS = [
  '帮我制作一份介绍 MoMo Studio 的 6 页 PPT，保存到桌面',
  '帮我起草一份本周工作总结 Word 文档，放到桌面',
  '整理今天最新的 AI 行业动态并用表格对比'
]

function readImageFileToAttachment(file: File, prefix: string): Promise<ChatAttachment | null> {
  return new Promise((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : ''
      if (!dataUrl) {
        resolve(null)
        return
      }
      const timeTag = new Date().toTimeString().slice(0, 8).replace(/:/g, '')
      resolve({
        id: `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: file.name || `图片_${timeTag}.png`,
        kind: 'image',
        mimeType: file.type || 'image/png',
        size: file.size,
        dataUrl
      })
    }
    reader.onerror = () => resolve(null)
    reader.readAsDataURL(file)
  })
}

interface ChatMessageFeedProps {
  assistant: Assistant | null
  scrollBottomTick: number
  onPickStarter: (prompt: string) => void
  onRequestDeleteMessage: (msg: Message) => void
}

/**
 * 独立隔离的消息流组件：仅订阅 messages 与流式状态，
 * 流式吐字时不会引发侧边栏、顶栏和输入框重绘；打字输入时也不会触发消息列表 diff。
 */
const ChatMessageFeed = React.memo(function ChatMessageFeed({
  assistant,
  scrollBottomTick,
  onPickStarter,
  onRequestDeleteMessage
}: ChatMessageFeedProps): React.JSX.Element {
  const {
    messages,
    currentTopicId,
    streamingMessageId,
    streamingTopicId,
    editAndResendMessage,
    regenerateLastReply,
    continueLastReply,
    switchMessageVersion
  } = useAppStore(
    useShallow((s) => ({
      messages: s.messages,
      currentTopicId: s.currentTopicId,
      streamingMessageId: s.streamingMessageId,
      streamingTopicId: s.streamingTopicId,
      editAndResendMessage: s.editAndResendMessage,
      regenerateLastReply: s.regenerateLastReply,
      continueLastReply: s.continueLastReply,
      switchMessageVersion: s.switchMessageVersion
    }))
  )

  const scrollContainerRef = useRef<HTMLDivElement | null>(null)
  const isNearBottomRef = useRef(true)

  const isStreamingHere = Boolean(streamingMessageId && streamingTopicId === currentTopicId)
  const lastMessage = messages.length > 0 ? messages[messages.length - 1] : null
  const canRegenerate = Boolean(
    !isStreamingHere && lastMessage && lastMessage.role === 'assistant'
  )
  const canContinue = Boolean(
    !isStreamingHere &&
      lastMessage &&
      lastMessage.role === 'assistant' &&
      lastMessage.status === 'stopped' &&
      lastMessage.content.trim().length > 0
  )

  // 切换话题或用户主动发送消息时回到底部
  useEffect(() => {
    isNearBottomRef.current = true
    const el = scrollContainerRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [currentTopicId, scrollBottomTick])

  // 智能滚动：仅当用户本来就在底部时跟随滚到底部，绝不劫持用户的向上回看滚轮
  useEffect(() => {
    const el = scrollContainerRef.current
    if (!el || !isNearBottomRef.current) return
    el.scrollTop = el.scrollHeight
  }, [messages])

  const handleScrollMessages = useCallback(() => {
    const el = scrollContainerRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    isNearBottomRef.current = distanceToBottom < 120
  }, [])

  const handleRegenerateCb = useCallback(() => {
    void regenerateLastReply()
  }, [regenerateLastReply])

  const handleContinueCb = useCallback(() => {
    void continueLastReply()
  }, [continueLastReply])

  const handleSwitchVersionCb = useCallback(
    (id: string, index: number) => {
      void switchMessageVersion(id, index)
    },
    [switchMessageVersion]
  )

  const handleEditResendCb = useCallback(
    (id: string, newContent: string) => {
      void editAndResendMessage(id, newContent)
    },
    [editAndResendMessage]
  )

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScrollMessages}
      className="flex-1 overflow-y-auto px-6 py-6"
    >
      {messages.length === 0 ? (
        <div className="mx-auto flex h-full max-w-[620px] flex-col items-center justify-center text-center">
          <h1 className="text-[28px] font-medium tracking-[-0.03em] text-[#111113] dark:text-[#F4F4F6]">
            今天想处理什么？
          </h1>
          <p className="mt-2.5 text-[14px] text-[#6E6E76] dark:text-[#8E8E96]">
            提问、粘贴截图、拖入文档，或在工作区内直接生成代码与办公文件
          </p>

          <div className="mt-8 flex w-full flex-col gap-2">
            {QUICK_STARTERS.map((prompt) => (
              <button
                key={prompt}
                type="button"
                onClick={() => onPickStarter(prompt)}
                className="flex items-center justify-between rounded-xl border border-black/[0.07] bg-white/80 px-4 py-3 text-left text-[13.5px] text-[#3A3A40] transition-all duration-150 hover:border-black/[0.15] hover:bg-white hover:text-[#111113] active:scale-[0.995] dark:border-white/[0.08] dark:bg-white/[0.03] dark:text-[#C8C8D0] dark:hover:border-white/[0.16] dark:hover:bg-white/[0.06] dark:hover:text-[#F4F4F6]"
              >
                <span>{prompt}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-[#8E8E96]" />
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="mx-auto max-w-[780px] space-y-6">
          {messages.map((msg, index) => (
            <MessageBubble
              key={msg.id}
              msg={msg}
              assistant={assistant}
              isLast={index === messages.length - 1}
              canRegenerate={canRegenerate}
              canContinue={canContinue}
              onRegenerate={handleRegenerateCb}
              onContinue={handleContinueCb}
              onSwitchVersion={handleSwitchVersionCb}
              onRequestDelete={onRequestDeleteMessage}
              onEditResend={handleEditResendCb}
            />
          ))}
        </div>
      )}
    </div>
  )
})

interface ChatComposerHandle {
  setPrompt: (text: string) => void
  addAttachments: (items: ChatAttachment[]) => void
}

interface ChatComposerProps {
  currentAssistant: Assistant | null
  onBeforeSend: () => void
}

/**
 * 独立隔离的底部输入区组件：管理 input/attachments/浮层，
 * 每次按键输入仅重绘输入卡片本身，零开销影响消息流和侧边栏；流式生成期间也不受 messages 变化影响。
 */
const ChatComposer = React.memo(
  forwardRef<ChatComposerHandle, ChatComposerProps>(function ChatComposer(
    { currentAssistant, onBeforeSend },
    ref
  ): React.JSX.Element {
    const {
      providers,
      skills,
      knowledgeBases,
      mcpServers,
      systemPaths,
      hasMessages,
      isStreamingHere,
      updateAssistant,
      insertContextDivider,
      sendMessage,
      stopStreaming,
      setActiveView
    } = useAppStore(
      useShallow((s) => ({
        providers: s.providers,
        skills: s.skills,
        knowledgeBases: s.knowledgeBases,
        mcpServers: s.mcpServers,
        systemPaths: s.systemPaths,
        hasMessages: s.messages.length > 0,
        isStreamingHere: Boolean(s.streamingMessageId && s.streamingTopicId === s.currentTopicId),
        updateAssistant: s.updateAssistant,
        insertContextDivider: s.insertContextDivider,
        sendMessage: s.sendMessage,
        stopStreaming: s.stopStreaming,
        setActiveView: s.setActiveView
      }))
    )

    const [input, setInput] = useState('')
    const [attachments, setAttachments] = useState<ChatAttachment[]>([])
    const [webSearchOn, setWebSearchOn] = useState(false)
    const [activePopover, setActivePopover] = useState<
      'params' | 'kb' | 'mcp' | 'thinking' | null
    >(null)
    const popoverAreaRef = useRef<HTMLDivElement | null>(null)

    const currentProvider = useMemo(
      () => providers.find((p) => p.id === currentAssistant?.providerId) ?? null,
      [providers, currentAssistant?.providerId]
    )
    const reasoningEffort = normalizeReasoningEffort(currentAssistant?.reasoningEffort)
    const reasoningMeta = getReasoningMeta(reasoningEffort)

    useImperativeHandle(
      ref,
      () => ({
        setPrompt: (text: string) => setInput(text),
        addAttachments: (items: ChatAttachment[]) =>
          setAttachments((prev) => [...prev, ...items].slice(0, 6))
      }),
      []
    )

    useEffect(() => {
      setWebSearchOn(Boolean(currentAssistant?.webSearchEnabled))
    }, [currentAssistant?.id, currentAssistant?.webSearchEnabled])

    useEffect(() => {
      if (!activePopover) return
      const onDown = (e: MouseEvent): void => {
        if (popoverAreaRef.current && !popoverAreaRef.current.contains(e.target as Node)) {
          setActivePopover(null)
        }
      }
      window.addEventListener('mousedown', onDown)
      return () => window.removeEventListener('mousedown', onDown)
    }, [activePopover])

    const slashMatches = useMemo(() => {
      const trimmed = input.trimStart()
      if (!trimmed.startsWith('/') || trimmed.includes(' ') || trimmed.includes('\n')) return []
      const query = trimmed.slice(1).toLowerCase()
      return skills.filter((s) => s.name.toLowerCase().includes(query)).slice(0, 6)
    }, [input, skills])

    const handleSendOrStop = async (): Promise<void> => {
      if (isStreamingHere) {
        await stopStreaming()
        return
      }
      const text = input.trim()
      if (!text && attachments.length === 0) return
      const payloadAtts = [...attachments]
      onBeforeSend()
      setInput('')
      setAttachments([])
      await sendMessage(text, payloadAtts, { webSearchEnabled: webSearchOn })
    }

    const handlePickAttachments = async (): Promise<void> => {
      const picked = await window.api.selectChatAttachments()
      if (picked.length > 0) {
        setAttachments((prev) => [...prev, ...picked].slice(0, 6))
      }
    }

    const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>): void => {
      const items = e.clipboardData?.items
      if (!items) return
      const imageFiles: File[] = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) imageFiles.push(file)
        }
      }
      if (imageFiles.length === 0) return
      e.preventDefault()
      void Promise.all(imageFiles.map((f) => readImageFileToAttachment(f, 'att_paste'))).then(
        (results) => {
          const valid = results.filter((a): a is ChatAttachment => a !== null)
          if (valid.length > 0) {
            setAttachments((prev) => [...prev, ...valid].slice(0, 6))
          }
        }
      )
    }

    const handleQuickToggleTools = async (): Promise<void> => {
      if (!currentAssistant) return
      const nextEnabled = !currentAssistant.toolsEnabled
      const existingWs = currentAssistant.workspacePaths?.length
        ? currentAssistant.workspacePaths
        : currentAssistant.workspacePath
          ? [currentAssistant.workspacePath]
          : []
      const defaultDir = systemPaths.defaultWorkspace || systemPaths.desktop
      const nextWs =
        nextEnabled && existingWs.length === 0 && defaultDir
          ? [defaultDir]
          : existingWs
      await updateAssistant({
        ...currentAssistant,
        toolsEnabled: nextEnabled,
        allowShell: nextEnabled ? Boolean(currentAssistant.allowShell) : false,
        workspacePaths: nextWs,
        workspacePath: nextWs[0] ?? ''
      })
    }

    const handleToggleKbId = async (kbId: string): Promise<void> => {
      if (!currentAssistant) return
      const prev = currentAssistant.kbIds ?? []
      const exists = prev.includes(kbId)
      const nextIds = exists ? prev.filter((id) => id !== kbId) : [...prev, kbId]
      await updateAssistant({
        ...currentAssistant,
        kbIds: nextIds,
        kbEnabled: !exists && prev.length === 0 ? true : currentAssistant.kbEnabled
      })
    }

    const handleToggleMcpId = async (serverId: string): Promise<void> => {
      if (!currentAssistant) return
      const prev = currentAssistant.mcpServerIds ?? []
      const nextIds = prev.includes(serverId)
        ? prev.filter((id) => id !== serverId)
        : [...prev, serverId]
      await updateAssistant({
        ...currentAssistant,
        mcpServerIds: nextIds
      })
    }

    const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        if (!isStreamingHere) {
          void handleSendOrStop()
        }
      }
    }

    const boundKbCount = currentAssistant?.kbEnabled ? (currentAssistant.kbIds?.length ?? 0) : 0
    const boundMcpCount = currentAssistant?.mcpServerIds?.length ?? 0

    return (
      <footer className="relative shrink-0 px-6 pb-5 pt-2">
        <div ref={popoverAreaRef} className="relative mx-auto max-w-[780px]">
          {/* 斜杠技能浮层 */}
          {slashMatches.length > 0 && (
            <div className="apple-glass-popover absolute bottom-full left-0 mb-2 w-full max-w-md overflow-hidden rounded-2xl">
              <div className="border-b border-black/[0.06] px-3.5 py-2 text-[12px] font-semibold text-zinc-500 dark:border-white/[0.08]">
                快捷技能
              </div>
              {slashMatches.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setInput(`/${s.name} `)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-[13.5px] transition hover:bg-[#007AFF]/[0.08] dark:hover:bg-white/[0.07]"
                >
                  <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100">
                    /{s.name}
                  </span>
                  <span className="ml-3 truncate text-zinc-400">{s.description}</span>
                </button>
              ))}
            </div>
          )}

          {/* 思考强度可视化浮层（关闭 / 低思考 / 中思考 / 高思考） */}
          {activePopover === 'thinking' && currentAssistant && (
            <div className="apple-glass-popover absolute bottom-full left-0 mb-2 w-[360px] overflow-hidden rounded-2xl p-4">
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-2 text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                  <Brain className="h-4 w-4 text-[#007AFF] dark:text-[#64D2FF]" />
                  <span>思考强度调节</span>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePopover(null)}
                  className="text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-1.5">
                {REASONING_EFFORT_OPTIONS.map((opt) => {
                  const active = reasoningEffort === opt.value
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        void updateAssistant({
                          ...currentAssistant,
                          reasoningEffort: opt.value
                        })
                        setActivePopover(null)
                      }}
                      className={`flex w-full items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition ${
                        active
                          ? 'border-black/[0.16] bg-black/[0.05] dark:border-white/[0.18] dark:bg-white/[0.09]'
                          : 'border-black/[0.06] bg-white/60 hover:bg-black/[0.025] dark:border-white/[0.08] dark:bg-white/[0.02] dark:hover:bg-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <div className="mt-1 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-black/[0.045] dark:bg-white/[0.08]">
                          <ReasoningSignalBars bars={opt.bars} active={active} />
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="text-[13px] font-medium text-[#111113] dark:text-[#F4F4F6]">
                              {opt.label}
                            </span>
                            <span className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[10.5px] text-[#6E6E76] dark:bg-white/[0.09] dark:text-[#9A9AA3]">
                              {opt.budgetHint}
                            </span>
                          </div>
                          <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#6E6E76] dark:text-[#9A9AA3]">
                            {opt.desc}
                          </p>
                        </div>
                      </div>
                      {active && (
                        <Check className="mt-1 h-4 w-4 shrink-0 text-[#111113] dark:text-[#F4F4F6]" />
                      )}
                    </button>
                  )
                })}
              </div>

              <div className="mt-3 rounded-xl bg-black/[0.035] px-3 py-2 text-[11.5px] leading-relaxed text-[#515154] dark:bg-white/[0.05] dark:text-[#AEAEB2]">
                {describeReasoningProtocolMapping(currentProvider?.type, reasoningEffort)}
              </div>
            </div>
          )}

          {/* 知识库浮层 */}
          {activePopover === 'kb' && currentAssistant && (
            <div className="apple-glass-popover absolute bottom-full left-0 mb-2 w-80 overflow-hidden rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                <span>绑定知识库</span>
                <button
                  type="button"
                  onClick={() => setActivePopover(null)}
                  className="text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <label className="mb-3 flex cursor-pointer items-center justify-between rounded-lg bg-zinc-50 px-3 py-2 text-[13.5px] text-zinc-700 dark:bg-white/[0.04] dark:text-zinc-200">
                <span>对话时自动检索知识库</span>
                <input
                  type="checkbox"
                  checked={Boolean(currentAssistant.kbEnabled)}
                  onChange={(e) =>
                    void updateAssistant({ ...currentAssistant, kbEnabled: e.target.checked })
                  }
                  className="h-4 w-4 accent-zinc-900 dark:accent-zinc-100"
                />
              </label>

              {knowledgeBases.length === 0 ? (
                <div className="py-5 text-center text-[13px] text-zinc-400">暂无知识库</div>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {knowledgeBases.map((kb) => {
                    const checked = (currentAssistant.kbIds ?? []).includes(kb.id)
                    return (
                      <label
                        key={kb.id}
                        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13.5px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => void handleToggleKbId(kb.id)}
                          className="h-4 w-4 accent-zinc-900 dark:accent-zinc-100"
                        />
                        <span className="truncate">{kb.name}</span>
                      </label>
                    )
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setActivePopover(null)
                  setActiveView('knowledge')
                }}
                className="mt-3 w-full rounded-lg border border-zinc-200 py-1.5 text-[13px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
              >
                管理知识库
              </button>
            </div>
          )}

          {/* MCP 浮层 */}
          {activePopover === 'mcp' && currentAssistant && (
            <div className="apple-glass-popover absolute bottom-full left-24 mb-2 w-80 overflow-hidden rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                <span>扩展工具（MCP）</span>
                <button
                  type="button"
                  onClick={() => setActivePopover(null)}
                  className="text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {mcpServers.length === 0 ? (
                <div className="py-5 text-center text-[13px] text-zinc-400">暂无已配置的扩展服务</div>
              ) : (
                <div className="max-h-48 space-y-1 overflow-y-auto">
                  {mcpServers.map((srv) => {
                    const checked = (currentAssistant.mcpServerIds ?? []).includes(srv.id)
                    return (
                      <label
                        key={srv.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg px-2.5 py-2 text-[13.5px] text-zinc-700 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
                      >
                        <span className="flex min-w-0 items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => void handleToggleMcpId(srv.id)}
                            className="h-4 w-4 accent-zinc-900 dark:accent-zinc-100"
                          />
                          <span className="truncate">{srv.name}</span>
                        </span>
                        <span className="shrink-0 text-[12px] text-zinc-400">
                          {srv.cachedTools?.length ?? 0} 项
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  setActivePopover(null)
                  setActiveView('mcp')
                }}
                className="mt-3 w-full rounded-lg border border-zinc-200 py-1.5 text-[13px] font-medium text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:text-zinc-200 dark:hover:bg-white/[0.06]"
              >
                管理扩展服务
              </button>
            </div>
          )}

          {/* 参数浮层 */}
          {activePopover === 'params' && currentAssistant && (
            <div className="apple-glass-popover absolute bottom-full left-44 mb-2 w-72 rounded-2xl p-4">
              <div className="mb-3 flex items-center justify-between text-[14px] font-semibold text-zinc-900 dark:text-zinc-100">
                <span>对话参数</span>
                <button
                  type="button"
                  onClick={() => setActivePopover(null)}
                  className="text-zinc-400 hover:text-zinc-700"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="space-y-3.5 text-[13px]">
                <div>
                  <div className="mb-1 flex justify-between text-zinc-500">
                    <span>发散度（Temperature）</span>
                    <span className="font-mono text-zinc-900 dark:text-zinc-100">
                      {currentAssistant.temperature.toFixed(1)}
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={2}
                    step={0.1}
                    value={currentAssistant.temperature}
                    onChange={(e) =>
                      void updateAssistant({
                        ...currentAssistant,
                        temperature: Number(e.target.value)
                      })
                    }
                    className="w-full accent-zinc-900 dark:accent-zinc-100"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-zinc-500">
                    <span>携带上下文条数</span>
                    <span className="font-mono text-zinc-900 dark:text-zinc-100">
                      {currentAssistant.contextCount} 条
                    </span>
                  </div>
                  <input
                    type="range"
                    min={4}
                    max={100}
                    step={2}
                    value={currentAssistant.contextCount}
                    onChange={(e) =>
                      void updateAssistant({
                        ...currentAssistant,
                        contextCount: Number(e.target.value)
                      })
                    }
                    className="w-full accent-zinc-900 dark:accent-zinc-100"
                  />
                </div>
                <label className="flex cursor-pointer items-center justify-between border-t border-zinc-100 pt-3 text-zinc-700 dark:border-white/[0.06] dark:text-zinc-200">
                  <span>允许运行命令行脚本</span>
                  <input
                    type="checkbox"
                    checked={Boolean(currentAssistant.allowShell)}
                    onChange={(e) =>
                      void updateAssistant({
                        ...currentAssistant,
                        allowShell: e.target.checked
                      })
                    }
                    className="h-4 w-4 accent-zinc-900 dark:accent-zinc-100"
                  />
                </label>
              </div>
            </div>
          )}

          <div className="apple-glass-composer overflow-hidden rounded-[22px] transition">
            {attachments.length > 0 && (
              <div className="flex flex-wrap gap-2 border-b border-zinc-100 bg-zinc-50/80 px-4 py-2.5 dark:border-white/[0.06] dark:bg-white/[0.02]">
                {attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center gap-2 rounded-xl border border-zinc-200 bg-white px-2.5 py-1.5 text-[13px] dark:border-white/10 dark:bg-[#2C2C31]"
                  >
                    {att.kind === 'image' && att.dataUrl ? (
                      <img
                        src={att.dataUrl}
                        alt={att.name}
                        className="h-8 w-8 rounded-md object-cover"
                      />
                    ) : (
                      <FileText className="h-4 w-4 text-zinc-500" />
                    )}
                    <span className="max-w-[160px] truncate text-zinc-700 dark:text-zinc-200">
                      {att.name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setAttachments((prev) => prev.filter((item) => item.id !== att.id))
                      }
                      className="rounded-full p-0.5 text-zinc-400 hover:text-red-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <div className="px-4 pt-3.5 pb-2">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={handleKeyDown}
                onPaste={handlePaste}
                rows={2}
                placeholder="输入消息，支持粘贴截图或拖入文件（Enter 发送，Shift+Enter 换行）"
                className="max-h-48 w-full resize-none bg-transparent text-[15px] leading-relaxed text-zinc-900 placeholder-zinc-400 focus:outline-none dark:text-zinc-100 select-text"
              />
            </div>

            <div className="flex items-center justify-between gap-2 px-3 pb-2.5 pt-1">
              <div className="flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => void handlePickAttachments()}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]"
                  title="添加图片或文档"
                >
                  <Paperclip className="h-4 w-4" />
                  <span>附件</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePopover((p) => (p === 'thinking' ? null : 'thinking'))}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    reasoningEffort !== 'off' || activePopover === 'thinking'
                      ? 'bg-black/[0.065] font-medium text-[#111113] dark:bg-white/[0.11] dark:text-[#F4F4F6]'
                      : 'text-[#636369] hover:bg-black/[0.04] hover:text-[#111113] dark:text-[#9A9AA3] dark:hover:bg-white/[0.07] dark:hover:text-[#F4F4F6]'
                  }`}
                  title={`调节模型思考强度（当前：${reasoningMeta.label}）`}
                >
                  <ReasoningSignalBars
                    bars={reasoningMeta.bars}
                    active={reasoningEffort !== 'off'}
                  />
                  <span>{reasoningMeta.shortLabel}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const next = !webSearchOn
                    setWebSearchOn(next)
                    if (currentAssistant) {
                      void updateAssistant({ ...currentAssistant, webSearchEnabled: next })
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    webSearchOn
                      ? 'bg-black/[0.065] font-medium text-[#111113] dark:bg-white/[0.11] dark:text-[#F4F4F6]'
                      : 'text-[#636369] hover:bg-black/[0.04] hover:text-[#111113] dark:text-[#9A9AA3] dark:hover:bg-white/[0.07] dark:hover:text-[#F4F4F6]'
                  }`}
                >
                  <Globe className="h-4 w-4" />
                  <span>联网</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleQuickToggleTools()}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    currentAssistant?.toolsEnabled
                      ? 'bg-black/[0.065] font-medium text-[#111113] dark:bg-white/[0.11] dark:text-[#F4F4F6]'
                      : 'text-[#636369] hover:bg-black/[0.04] hover:text-[#111113] dark:text-[#9A9AA3] dark:hover:bg-white/[0.07] dark:hover:text-[#F4F4F6]'
                  }`}
                  title="开关本地文件、文档制作与后台服务执行能力"
                >
                  <Wrench className="h-4 w-4" />
                  <span>本地执行</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (!currentAssistant) return
                    void updateAssistant({
                      ...currentAssistant,
                      browserEnabled: !currentAssistant.browserEnabled
                    })
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    void window.api.toggleBrowserWindow(true)
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    currentAssistant?.browserEnabled
                      ? 'bg-black/[0.065] font-medium text-[#111113] dark:bg-white/[0.11] dark:text-[#F4F4F6]'
                      : 'text-[#636369] hover:bg-black/[0.04] hover:text-[#111113] dark:text-[#9A9AA3] dark:hover:bg-white/[0.07] dark:hover:text-[#F4F4F6]'
                  }`}
                  title="开关内置可控浏览器（支持点击/填表/截图自检；右键可弹出实时浏览器窗口）"
                >
                  <Compass className="h-4 w-4" />
                  <span>浏览器</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePopover((p) => (p === 'kb' ? null : 'kb'))}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    boundKbCount > 0 || activePopover === 'kb'
                      ? 'bg-zinc-100 font-medium text-zinc-900 dark:bg-white/10 dark:text-zinc-100'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <BookOpen className="h-4 w-4" />
                  <span>知识库{boundKbCount > 0 ? ` (${boundKbCount})` : ''}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePopover((p) => (p === 'mcp' ? null : 'mcp'))}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] transition ${
                    boundMcpCount > 0 || activePopover === 'mcp'
                      ? 'bg-zinc-100 font-medium text-zinc-900 dark:bg-white/10 dark:text-zinc-100'
                      : 'text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]'
                  }`}
                >
                  <Plug className="h-4 w-4" />
                  <span>扩展{boundMcpCount > 0 ? ` (${boundMcpCount})` : ''}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActivePopover((p) => (p === 'params' ? null : 'params'))}
                  className={`inline-flex items-center gap-1 rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] ${
                    activePopover === 'params' ? 'bg-zinc-100 text-zinc-900 dark:bg-white/10' : ''
                  }`}
                  title="对话参数"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                </button>

                <button
                  type="button"
                  onClick={() => void insertContextDivider()}
                  disabled={!hasMessages}
                  className="inline-flex items-center gap-1 rounded-lg p-1.5 text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 disabled:opacity-35 dark:text-zinc-400 dark:hover:bg-white/[0.08]"
                  title="清除上下文（开启新记忆）"
                >
                  <Scissors className="h-4 w-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => void handleSendOrStop()}
                disabled={!isStreamingHere && !input.trim() && attachments.length === 0}
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
                  isStreamingHere
                    ? 'bg-[#FF3B30] text-white hover:bg-[#E02E24]'
                    : 'apple-btn-primary disabled:cursor-not-allowed disabled:opacity-30'
                }`}
                title={isStreamingHere ? '停止生成' : '发送 (Enter)'}
              >
                {isStreamingHere ? (
                  <Square className="h-3.5 w-3.5 fill-current" />
                ) : (
                  <ArrowUp className="h-4.5 w-4.5" strokeWidth={2.25} />
                )}
              </button>
            </div>
          </div>
        </div>
      </footer>
    )
  })
)

export function ChatView(): React.JSX.Element {
  const {
    providers,
    assistants,
    topics,
    topicCountsByAssistant,
    hasMessages,
    isSidebarCollapsed,
    toggleSidebarCollapsed,
    currentAssistantId,
    currentTopicId,
    streamingTopicId,
    selectAssistant,
    updateAssistant,
    deleteAssistant,
    openAssistantModal,
    createTopic,
    selectTopic,
    renameTopic,
    togglePinTopic,
    deleteTopic,
    restoreDeletedTopic,
    deleteMessage,
    restoreDeletedMessage,
    exportCurrentTopicMarkdown,
    setActiveView
  } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      assistants: s.assistants,
      topics: s.topics,
      topicCountsByAssistant: s.topicCountsByAssistant,
      hasMessages: s.messages.length > 0,
      isSidebarCollapsed: s.isSidebarCollapsed,
      toggleSidebarCollapsed: s.toggleSidebarCollapsed,
      currentAssistantId: s.currentAssistantId,
      currentTopicId: s.currentTopicId,
      streamingTopicId: s.streamingTopicId,
      selectAssistant: s.selectAssistant,
      updateAssistant: s.updateAssistant,
      deleteAssistant: s.deleteAssistant,
      openAssistantModal: s.openAssistantModal,
      createTopic: s.createTopic,
      selectTopic: s.selectTopic,
      renameTopic: s.renameTopic,
      togglePinTopic: s.togglePinTopic,
      deleteTopic: s.deleteTopic,
      restoreDeletedTopic: s.restoreDeletedTopic,
      deleteMessage: s.deleteMessage,
      restoreDeletedMessage: s.restoreDeletedMessage,
      exportCurrentTopicMarkdown: s.exportCurrentTopicMarkdown,
      setActiveView: s.setActiveView
    }))
  )

  const [assistantsExpanded, setAssistantsExpanded] = useState(true)
  const [sidebarSearch, setSidebarSearch] = useState('')
  const [isDraggingFiles, setIsDraggingFiles] = useState(false)
  const [showCompareModal, setShowCompareModal] = useState(false)
  const [renamingTopicId, setRenamingTopicId] = useState<string | null>(null)
  const [renameDraft, setRenameDraft] = useState('')
  const [exportTip, setExportTip] = useState('')
  const [scrollBottomTick, setScrollBottomTick] = useState(0)
  const [pendingDeleteAssistant, setPendingDeleteAssistant] = useState<Assistant | null>(null)
  const [pendingDeleteTopic, setPendingDeleteTopic] = useState<Topic | null>(null)
  const [pendingDeleteMessage, setPendingDeleteMessage] = useState<Message | null>(null)
  const [undoToast, setUndoToast] = useState<
    | { kind: 'topic'; label: string; snapshot: { topic: Topic; messages: Message[] } }
    | { kind: 'message'; label: string; snapshot: Message }
    | null
  >(null)
  const undoTimerRef = useRef<number | null>(null)
  const composerRef = useRef<ChatComposerHandle | null>(null)
  const dragCounterRef = useRef(0)

  const showUndoToast = useCallback(
    (
      toast:
        | { kind: 'topic'; label: string; snapshot: { topic: Topic; messages: Message[] } }
        | { kind: 'message'; label: string; snapshot: Message }
    ) => {
      if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
      setUndoToast(toast)
      undoTimerRef.current = window.setTimeout(() => {
        setUndoToast(null)
        undoTimerRef.current = null
      }, 6000)
    },
    []
  )

  const handleRequestDeleteMessage = useCallback((msg: Message) => {
    setPendingDeleteMessage(msg)
  }, [])

  const currentAssistant = useMemo(
    () => assistants.find((a) => a.id === currentAssistantId) ?? null,
    [assistants, currentAssistantId]
  )

  const currentProvider = useMemo(
    () => providers.find((p) => p.id === currentAssistant?.providerId) ?? null,
    [providers, currentAssistant]
  )

  const filteredTopics = useMemo(() => {
    const q = sidebarSearch.trim().toLowerCase()
    if (!q) return topics
    return topics.filter((t) => t.title.toLowerCase().includes(q))
  }, [topics, sidebarSearch])

  const groupedTopics = useMemo(() => groupTopicsByTime(filteredTopics), [filteredTopics])

  const handlePickStarter = useCallback((prompt: string) => {
    composerRef.current?.setPrompt(prompt)
  }, [])

  const handleBeforeSend = useCallback(() => {
    setScrollBottomTick((n) => n + 1)
  }, [])

  const handleDragEnter = (e: React.DragEvent<HTMLElement>): void => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragCounterRef.current += 1
    setIsDraggingFiles(true)
  }

  const handleDragOver = (e: React.DragEvent<HTMLElement>): void => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }

  const handleDragLeave = (e: React.DragEvent<HTMLElement>): void => {
    if (!e.dataTransfer?.types?.includes('Files')) return
    e.preventDefault()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false)
    }
  }

  const handleDrop = (e: React.DragEvent<HTMLElement>): void => {
    e.preventDefault()
    dragCounterRef.current = 0
    setIsDraggingFiles(false)

    const fileList = Array.from(e.dataTransfer?.files ?? [])
    if (fileList.length === 0) return

    const paths: string[] = []
    const fallbackImages: File[] = []
    for (const file of fileList) {
      // Electron 33 sandbox 模式下优先通过 webUtils.getPathForFile 获取真实绝对路径
      const p = window.api.getPathForFile?.(file) || (file as File & { path?: string }).path || ''
      if (p) {
        paths.push(p)
      } else if (file.type.startsWith('image/')) {
        fallbackImages.push(file)
      }
    }

    void (async () => {
      const added: ChatAttachment[] = []
      if (paths.length > 0) {
        const parsed = await window.api.parseChatAttachmentPaths(paths)
        added.push(...parsed)
      }
      if (fallbackImages.length > 0) {
        const imgs = await Promise.all(
          fallbackImages.map((f) => readImageFileToAttachment(f, 'att_drop'))
        )
        added.push(...imgs.filter((a): a is ChatAttachment => a !== null))
      }
      if (added.length > 0) {
        composerRef.current?.addAttachments(added)
      }
    })()
  }

  const startRenameTopic = (topicId: string, currentTitle: string): void => {
    setRenamingTopicId(topicId)
    setRenameDraft(currentTitle)
  }

  const commitRenameTopic = async (): Promise<void> => {
    if (!renamingTopicId) return
    await renameTopic(renamingTopicId, renameDraft)
    setRenamingTopicId(null)
    setRenameDraft('')
  }

  const handleExport = async (): Promise<void> => {
    const saved = await exportCurrentTopicMarkdown()
    if (saved) {
      setExportTip('已导出')
      window.setTimeout(() => setExportTip(''), 2000)
    }
  }

  const needsSetup =
    !currentProvider ||
    (currentProvider.type !== 'ollama' && !currentProvider.apiKey.trim()) ||
    !currentAssistant?.modelId.trim()

  return (
    <div className="flex h-full w-full overflow-hidden bg-transparent">
      {/* 左侧边栏：两层清晰父子架构（上层：我的助手锚点区 → 下层：当前助手的分组对话区） */}
      {!isSidebarCollapsed && (
        <aside className="apple-glass-sidebar flex w-[292px] shrink-0 flex-col overflow-hidden">
          {/* Level 1：我的助手分区（可一键折叠成当前助手锚点条） */}
          <div className="shrink-0 border-b border-black/[0.065] dark:border-white/[0.075]">
            <div className="flex items-center justify-between px-3.5 pb-1.5 pt-3">
              <button
                type="button"
                onClick={() => setAssistantsExpanded((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold tracking-wide text-[#6E6E73] transition hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-[#F5F5F7]"
                title={assistantsExpanded ? '折叠助手列表' : '展开全部助手'}
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${
                    assistantsExpanded ? '' : '-rotate-90'
                  }`}
                />
                <span>我的助手</span>
                <span className="rounded-full bg-black/[0.06] px-1.5 py-0.2 font-mono text-[10.5px] text-[#515154] dark:bg-white/[0.1] dark:text-[#AEAEB2]">
                  {assistants.length}
                </span>
              </button>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setActiveView('market')}
                  className="flex h-6 w-6 items-center justify-center rounded-lg text-[#6E6E73] transition hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:bg-white/[0.1] dark:hover:text-white"
                  title="浏览助手广场"
                >
                  <Store className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => openAssistantModal(null)}
                  className="flex h-6 w-6 items-center justify-center rounded-lg text-[#636369] transition hover:bg-black/[0.06] hover:text-[#111113] dark:text-[#9A9AA3] dark:hover:bg-white/[0.1] dark:hover:text-[#F4F4F6]"
                  title="新建助手"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                </button>
              </div>
            </div>

            {assistantsExpanded ? (
              <div className="max-h-[196px] space-y-1 overflow-y-auto px-2 pb-2.5">
                {assistants.map((asst) => {
                  const active = asst.id === currentAssistantId
                  const count = topicCountsByAssistant[asst.id] ?? (active ? topics.length : 0)
                  const avatarText = asst.avatar?.trim() || asst.name.slice(0, 1)
                  return (
                    <div
                      key={asst.id}
                      onClick={() => void selectAssistant(asst.id)}
                      className={`group relative flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition ${
                        active
                          ? 'bg-white text-[#111113] shadow-[0_1px_2px_rgba(17,17,19,0.06)] ring-1 ring-black/[0.07] dark:bg-white/[0.09] dark:text-[#F4F4F6] dark:ring-white/[0.1]'
                          : 'text-[#52525B] hover:bg-black/[0.035] dark:text-[#9A9AA3] dark:hover:bg-white/[0.05]'
                      }`}
                    >
                      {active && (
                        <span className="absolute bottom-2 left-0.5 top-2 w-[2.5px] rounded-full bg-[#111113] dark:bg-[#F4F4F6]" />
                      )}

                      <div className="flex min-w-0 flex-1 items-center gap-2.5 pl-1">
                        <span
                          className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-[10px] text-[15px] transition ${
                            active
                              ? 'bg-[#111113] text-white dark:bg-[#F4F4F6] dark:text-[#09090B]'
                              : 'border border-black/[0.07] bg-white/80 text-[#3A3A40] dark:border-white/[0.08] dark:bg-white/[0.05] dark:text-[#D4D4DC]'
                          }`}
                        >
                          {avatarText}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-[13.5px] font-semibold leading-tight">
                              {asst.name}
                            </span>
                            {asst.toolsEnabled && (
                              <Wrench
                                className="h-3 w-3 shrink-0 text-emerald-600/80 dark:text-emerald-400/80"
                                aria-label="已开启本地执行"
                              />
                            )}
                            {asst.kbEnabled && (asst.kbIds?.length ?? 0) > 0 && (
                              <BookOpen
                                className="h-3 w-3 shrink-0 text-[#007AFF]/80 dark:text-[#64D2FF]/80"
                                aria-label="已绑定知识库"
                              />
                            )}
                          </div>
                          <div className="mt-0.5 truncate font-mono text-[11px] text-[#86868B] dark:text-[#8E8E93]">
                            {asst.modelId || '未选模型'}
                          </div>
                        </div>
                      </div>

                      <span className="shrink-0 rounded-md bg-black/[0.045] px-1.5 py-0.5 font-mono text-[10.5px] text-[#6E6E73] group-hover:hidden dark:bg-white/[0.08] dark:text-[#98989D]">
                        {count}
                      </span>

                      <div
                        className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() => openAssistantModal(asst.id)}
                          className="rounded-lg p-1 text-[#6E6E73] hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:hover:bg-white/12 dark:hover:text-white"
                          title="配置助手"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                        </button>
                        {assistants.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setPendingDeleteAssistant(asst)}
                            className="rounded-lg p-1 text-[#6E6E73] hover:bg-red-500/10 hover:text-[#FF3B30]"
                            title="删除助手"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            ) : (
              currentAssistant && (
                <div className="px-2 pb-2.5">
                  <button
                    type="button"
                    onClick={() => setAssistantsExpanded(true)}
                    className="flex w-full items-center justify-between gap-2 rounded-xl bg-white/85 px-2.5 py-2 text-left shadow-sm ring-1 ring-[#007AFF]/18 transition hover:bg-white dark:bg-white/[0.1] dark:ring-[#0A84FF]/28"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#007AFF]/12 text-[14px] dark:bg-[#0A84FF]/22">
                        {currentAssistant.avatar?.trim() || currentAssistant.name.slice(0, 1)}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                          {currentAssistant.name}
                        </div>
                        <div className="truncate font-mono text-[10.5px] text-[#86868B]">
                          {currentAssistant.modelId || '未选模型'}
                        </div>
                      </div>
                    </div>
                    <span className="shrink-0 text-[11px] font-medium text-[#007AFF] dark:text-[#64D2FF]">
                      切换
                    </span>
                  </button>
                </div>
              )
            )}
          </div>

          {/* Level 2 & 3：当前助手名下对话（清晰归属标识 + 置顶/时间自动分层） */}
          <div className="flex min-h-0 flex-1 flex-col bg-black/[0.015] dark:bg-black/[0.12]">
            <div className="shrink-0 px-3.5 pb-2 pt-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="shrink-0 text-[11.5px] font-semibold tracking-wide text-[#6E6E73] dark:text-[#98989D]">
                    对话列表
                  </span>
                  {currentAssistant && (
                    <span className="truncate rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#515154] dark:bg-white/[0.08] dark:text-[#AEAEB2]">
                      {currentAssistant.name}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void createTopic()}
                  className="apple-btn-primary inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-medium transition"
                  title="在当前助手下新建对话"
                >
                  <MessageSquarePlus className="h-3.5 w-3.5" />
                  <span>新对话</span>
                </button>
              </div>

              <div className="relative mt-2">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
                <input
                  value={sidebarSearch}
                  onChange={(e) => setSidebarSearch(e.target.value)}
                  placeholder="筛选当前助手的对话..."
                  className="apple-input w-full rounded-xl py-1.5 pl-8 pr-7 text-[12.5px] text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
                />
                {sidebarSearch && (
                  <button
                    type="button"
                    onClick={() => setSidebarSearch('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-[#86868B] hover:text-[#1D1D1F] dark:hover:text-white"
                    title="清空筛选"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2 pb-3">
              {groupedTopics.length === 0 ? (
                <div className="px-3 py-10 text-center text-xs text-[#86868B]">
                  {sidebarSearch.trim() ? (
                    <div className="space-y-2">
                      <div>没有找到匹配「{sidebarSearch.trim()}」的对话</div>
                      <button
                        type="button"
                        onClick={() => setSidebarSearch('')}
                        className="text-[#007AFF] hover:underline dark:text-[#64D2FF]"
                      >
                        清空筛选条件
                      </button>
                    </div>
                  ) : (
                    '暂无对话，点击上方「新对话」开始聊天'
                  )}
                </div>
              ) : (
                groupedTopics.map((group, groupIndex) => (
                  <div key={group.key} className={groupIndex > 0 ? 'mt-3' : 'mt-0.5'}>
                    <div className="flex items-center justify-between px-2.5 pb-1 pt-0.5 text-[11px] font-semibold tracking-wide text-[#86868B] dark:text-[#8E8E93]">
                      <span className="inline-flex items-center gap-1">
                        {group.key === 'pinned' && (
                          <Pin className="h-3 w-3 text-[#007AFF] dark:text-[#64D2FF]" />
                        )}
                        {group.label}
                      </span>
                      <span className="font-mono text-[10px] opacity-75">{group.topics.length}</span>
                    </div>

                    <div className="space-y-0.5">
                      {group.topics.map((topic) => {
                        const active = topic.id === currentTopicId
                        const isRenaming = renamingTopicId === topic.id
                        const isStreamingTopic = streamingTopicId === topic.id
                        return (
                          <div
                            key={topic.id}
                            onClick={() => {
                              if (!isRenaming) void selectTopic(topic.id)
                            }}
                            className={`group relative flex cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-2 transition ${
                              active
                                ? 'bg-white/92 font-medium text-[#1D1D1F] shadow-sm ring-1 ring-black/[0.06] dark:bg-white/[0.12] dark:text-white dark:ring-white/[0.1]'
                                : 'text-[#3A3A3C] hover:bg-white/60 dark:text-[#AEAEB2] dark:hover:bg-white/[0.06]'
                            }`}
                          >
                            {active && (
                              <span className="absolute bottom-2 left-0.5 top-2 w-[2.5px] rounded-full bg-[#111113] dark:bg-[#F4F4F6]" />
                            )}

                            {isRenaming ? (
                              <input
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => void commitRenameTopic()}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void commitRenameTopic()
                                  if (e.key === 'Escape') setRenamingTopicId(null)
                                }}
                                onClick={(e) => e.stopPropagation()}
                                className="w-full rounded-lg border border-[#007AFF]/50 bg-white px-2 py-1 text-[13px] focus:outline-none dark:bg-zinc-900 dark:text-zinc-100 select-text"
                              />
                            ) : (
                              <>
                                <div className="flex min-w-0 flex-1 items-center gap-1.5 pl-1">
                                  {isStreamingTopic && (
                                    <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#111113] dark:bg-[#F4F4F6]" />
                                  )}
                                  <div className="min-w-0 flex-1">
                                    <div className="truncate text-[13px] leading-snug">
                                      {topic.title}
                                    </div>
                                    {isStreamingTopic && (
                                      <div className="text-[11px] text-[#636369] dark:text-[#9A9AA3]">
                                        正在回复...
                                      </div>
                                    )}
                                  </div>
                                </div>

                                <span className="shrink-0 font-mono text-[10.5px] text-[#86868B] group-hover:hidden dark:text-[#8E8E93]">
                                  {formatTopicTime(topic.updatedAt || topic.createdAt)}
                                </span>

                                <div
                                  className="hidden shrink-0 items-center gap-0.5 group-hover:flex"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <button
                                    type="button"
                                    onClick={() => void togglePinTopic(topic.id)}
                                    className={`rounded-md p-1 hover:bg-black/[0.06] dark:hover:bg-white/12 ${
                                      topic.pinned
                                        ? 'text-[#007AFF] dark:text-[#64D2FF]'
                                        : 'text-[#86868B]'
                                    }`}
                                    title={topic.pinned ? '取消置顶' : '置顶'}
                                  >
                                    <Pin className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => startRenameTopic(topic.id, topic.title)}
                                    className="rounded-md p-1 text-[#86868B] hover:bg-black/[0.06] hover:text-[#1D1D1F] dark:hover:bg-white/12 dark:hover:text-white"
                                    title="重命名"
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setPendingDeleteTopic(topic)}
                                    className="rounded-md p-1 text-[#86868B] hover:bg-red-500/10 hover:text-[#FF3B30]"
                                    title="删除"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </aside>
      )}

      {/* 右侧主聊天毛玻璃画布 */}
      <section
        onDragEnter={handleDragEnter}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className="apple-glass-canvas relative flex min-w-0 flex-1 flex-col overflow-hidden"
      >
        {isDraggingFiles && (
          <div className="apple-glass-modal pointer-events-none absolute inset-4 z-30 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-[#007AFF]/50">
            <Upload className="mb-3 h-10 w-10 text-[#007AFF] dark:text-[#0A84FF]" />
            <div className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              松开鼠标，将文件添加到当前对话
            </div>
            <div className="mt-1 text-[13.5px] text-zinc-500 dark:text-zinc-400">
              支持图片、PDF、Word、Excel、Markdown 与代码文件
            </div>
          </div>
        )}

        {/* 极简安静的苹果毛玻璃对话顶栏 */}
        <header className="apple-glass-header flex shrink-0 items-center justify-between gap-3 px-5 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              onClick={toggleSidebarCollapsed}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
              title={isSidebarCollapsed ? '展开侧边栏' : '收起侧边栏'}
            >
              {isSidebarCollapsed ? (
                <PanelLeftOpen className="h-4.5 w-4.5" />
              ) : (
                <PanelLeftClose className="h-4.5 w-4.5" />
              )}
            </button>

            <h2 className="truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
              {currentAssistant?.name || 'MoMo 助手'}
            </h2>

            {currentAssistant && (
              <select
                aria-label="切换模型"
                value={
                  currentAssistant.providerId && currentAssistant.modelId
                    ? `${currentAssistant.providerId}::${currentAssistant.modelId}`
                    : ''
                }
                onChange={(e) => {
                  const raw = e.target.value
                  if (!raw) return
                  const sep = raw.indexOf('::')
                  if (sep <= 0) return
                  void updateAssistant({
                    ...currentAssistant,
                    providerId: raw.slice(0, sep),
                    modelId: raw.slice(sep + 2)
                  })
                }}
                className="max-w-[340px] cursor-pointer rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-[13px] text-zinc-700 transition hover:border-zinc-300 focus:border-zinc-500 focus:outline-none dark:border-white/10 dark:bg-[#232327] dark:text-zinc-200"
              >
                {(!currentProvider || !currentAssistant.modelId) && (
                  <option value="">请选择模型</option>
                )}
                {providers.map((p) => {
                  const chatModels = p.models.filter((m) => !isEmbeddingOrRerankModel(m))
                  return chatModels.length > 0 ? (
                    <optgroup
                      key={p.id}
                      label={`${p.name}${p.type !== 'ollama' && !p.apiKey.trim() ? '（未填Key）' : ''}`}
                    >
                      {chatModels.map((m) => (
                        <option key={`${p.id}::${m}`} value={`${p.id}::${m}`}>
                          {m} · {p.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null
                })}
              </select>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowCompareModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]"
              title="双模型同屏对比"
            >
              <Columns2 className="h-4 w-4" />
              <span className="hidden md:inline">对比</span>
            </button>

            {hasMessages && (
              <button
                type="button"
                onClick={() => void handleExport()}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]"
                title="导出对话"
              >
                <Download className="h-4 w-4" />
                {exportTip || '导出'}
              </button>
            )}

            {currentAssistant && (
              <button
                type="button"
                onClick={() => openAssistantModal(currentAssistant.id)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:text-zinc-300 dark:hover:bg-white/[0.08]"
              >
                <Settings2 className="h-4 w-4" />
                <span>配置</span>
              </button>
            )}
          </div>
        </header>

        {needsSetup && (
          <div className="flex items-center justify-between border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-[13.5px] text-amber-900 dark:border-amber-500/20 dark:bg-amber-950/35 dark:text-amber-200">
            <span>尚未配置可用的模型 API Key，请先到设置中添加后再开始对话。</span>
            <button
              type="button"
              onClick={() => setActiveView('settings')}
              className="rounded-lg bg-amber-600 px-3 py-1 text-[13px] font-medium text-white hover:bg-amber-700"
            >
              前往配置
            </button>
          </div>
        )}

        <ChatMessageFeed
          assistant={currentAssistant}
          scrollBottomTick={scrollBottomTick}
          onPickStarter={handlePickStarter}
          onRequestDeleteMessage={handleRequestDeleteMessage}
        />

        <ChatComposer
          ref={composerRef}
          currentAssistant={currentAssistant}
          onBeforeSend={handleBeforeSend}
        />

        {undoToast && (
          <div className="fixed bottom-6 right-6 z-40 flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-900 px-4 py-2.5 text-[13px] text-white shadow-xl dark:border-white/15 dark:bg-[#27272B]">
            <span>{undoToast.label}</span>
            <button
              type="button"
              onClick={() => {
                if (undoTimerRef.current !== null) window.clearTimeout(undoTimerRef.current)
                const snap = undoToast
                setUndoToast(null)
                if (snap.kind === 'topic') {
                  void restoreDeletedTopic(snap.snapshot)
                } else {
                  void restoreDeletedMessage(snap.snapshot)
                }
              }}
              className="inline-flex items-center gap-1 rounded-lg bg-white/15 px-2.5 py-1 text-[12px] font-medium text-white hover:bg-white/25"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              撤销
            </button>
          </div>
        )}
      </section>

      {showCompareModal && (
        <Suspense fallback={null}>
          <ModelCompareModal open={showCompareModal} onClose={() => setShowCompareModal(false)} />
        </Suspense>
      )}

      <ConfirmDialog
        open={Boolean(pendingDeleteAssistant)}
        title="删除助手"
        description={`将永久删除助手「${pendingDeleteAssistant?.name || ''}」及其名下全部话题与聊天记录，该操作不可恢复。`}
        requireInputText={pendingDeleteAssistant?.name}
        requireInputLabel={`请输入助手名称「${pendingDeleteAssistant?.name || ''}」以确认删除：`}
        confirmLabel="永久删除助手"
        danger
        onConfirm={() => {
          if (pendingDeleteAssistant) {
            void deleteAssistant(pendingDeleteAssistant.id)
          }
          setPendingDeleteAssistant(null)
        }}
        onCancel={() => setPendingDeleteAssistant(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteTopic)}
        title="删除对话话题"
        description={`确认删除话题「${pendingDeleteTopic?.title || ''}」及其全部聊天记录吗？（删除后 6 秒内支持撤销）`}
        confirmLabel="确认删除"
        danger
        onConfirm={() => {
          const target = pendingDeleteTopic
          setPendingDeleteTopic(null)
          if (target) {
            void deleteTopic(target.id).then((snap) => {
              if (snap) {
                showUndoToast({
                  kind: 'topic',
                  label: `已删除话题「${snap.topic.title}」`,
                  snapshot: snap
                })
              }
            })
          }
        }}
        onCancel={() => setPendingDeleteTopic(null)}
      />

      <ConfirmDialog
        open={Boolean(pendingDeleteMessage)}
        title={pendingDeleteMessage?.isDivider ? '移除上下文分隔线' : '删除消息'}
        description={
          pendingDeleteMessage?.isDivider
            ? '确认移除这条上下文分隔线吗？'
            : '确认删除这条消息吗？（删除后 6 秒内支持撤销）'
        }
        confirmLabel="确认删除"
        danger
        onConfirm={() => {
          const target = pendingDeleteMessage
          setPendingDeleteMessage(null)
          if (target) {
            void deleteMessage(target.id).then((snap) => {
              if (snap) {
                showUndoToast({
                  kind: 'message',
                  label: snap.isDivider ? '已移除上下文分隔线' : '已删除 1 条消息',
                  snapshot: snap
                })
              }
            })
          }
        }}
        onCancel={() => setPendingDeleteMessage(null)}
      />
    </div>
  )
}
