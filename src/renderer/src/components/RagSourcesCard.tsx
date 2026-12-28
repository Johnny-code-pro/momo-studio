import React, { useState } from 'react'
import type { RagSource } from '../../../types'
import { BookIcon, ChevronIcon } from './Icons'

export const RagSourcesCard = React.memo(function RagSourcesCard({
  sources
}: {
  sources?: RagSource[]
}): React.JSX.Element | null {
  const [expanded, setExpanded] = useState(false)
  if (!sources || sources.length === 0) return null

  const modeLabel =
    sources[0].mode === 'rerank'
      ? 'Rerank 精排'
      : sources[0].mode === 'vector'
        ? '向量检索'
        : 'BM25 关键词检索'

  return (
    <div className="mt-2.5 overflow-hidden rounded-xl border border-[#007AFF]/20 bg-[#007AFF]/[0.05] text-xs dark:border-[#0A84FF]/25 dark:bg-[#0A84FF]/[0.08]">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left transition hover:bg-[#007AFF]/[0.08]"
      >
        <div className="flex min-w-0 items-center gap-1.5 text-[#0066D6] dark:text-[#64B5FF]">
          <ChevronIcon expanded={expanded} className="h-3.5 w-3.5 shrink-0" />
          <BookIcon className="h-3.5 w-3.5 shrink-0" />
          <span className="font-medium">参考来源（{sources.length} 条）</span>
          <span className="truncate text-[11px] opacity-80">
            {Array.from(new Set(sources.map((s) => s.sourceFile))).join('、')}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[10.5px] text-[#0066D6] dark:bg-white/10 dark:text-[#64B5FF]">
          {modeLabel}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-[#007AFF]/15 bg-white/80 px-3 py-2.5 space-y-2 select-text dark:border-white/[0.08] dark:bg-black/20">
          {sources.map((src, idx) => {
            const pct = Math.round(Math.max(0, Math.min(1, src.score)) * 100)
            return (
              <div
                key={`${src.chunkId}_${idx}`}
                className="rounded-xl border border-black/[0.06] bg-white/80 p-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]"
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-zinc-800 dark:text-zinc-100">
                    {src.sourceFile}（片段 #{src.chunkIndex + 1}）
                  </span>
                  <span className="rounded-md bg-[#007AFF]/10 px-1.5 py-0.5 font-mono text-[10px] text-[#0066D6] dark:bg-[#0A84FF]/20 dark:text-[#64B5FF]">
                    相关度 {pct}%
                  </span>
                </div>
                <p className="text-[11.5px] leading-relaxed text-zinc-600 whitespace-pre-wrap dark:text-zinc-300">
                  {src.excerpt}
                  {src.excerpt.length >= 140 ? '…' : ''}
                </p>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
})
