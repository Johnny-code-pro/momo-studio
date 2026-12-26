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

  const modeLabel = sources[0].mode === 'vector' ? '向量检索' : 'BM25 关键词检索'

  return (
    <div className="mt-2 overflow-hidden rounded-lg border border-indigo-200 bg-indigo-50/50 text-xs">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left transition hover:bg-indigo-100/50"
      >
        <div className="flex min-w-0 items-center gap-1.5 text-indigo-800">
          <ChevronIcon expanded={expanded} className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
          <BookIcon className="h-3.5 w-3.5 shrink-0 text-indigo-600" />
          <span className="font-medium">参考来源（{sources.length} 条）</span>
          <span className="truncate text-[11px] text-indigo-600">
            {Array.from(new Set(sources.map((s) => s.sourceFile))).join('、')}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-white/80 px-2 py-0.5 text-[10px] text-indigo-600">
          {modeLabel}
        </span>
      </button>

      {expanded && (
        <div className="border-t border-indigo-100 bg-white/90 px-3 py-2 space-y-2 select-text">
          {sources.map((src, idx) => {
            const pct = Math.round(Math.max(0, Math.min(1, src.score)) * 100)
            return (
              <div
                key={`${src.chunkId}_${idx}`}
                className="rounded-md border border-slate-200 bg-slate-50/70 p-2"
              >
                <div className="mb-1 flex items-center justify-between text-[11px]">
                  <span className="font-medium text-slate-800">
                    {src.sourceFile}（片段 #{src.chunkIndex + 1}）
                  </span>
                  <span className="rounded bg-indigo-50 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700">
                    相关度 {pct}%
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600 whitespace-pre-wrap">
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
