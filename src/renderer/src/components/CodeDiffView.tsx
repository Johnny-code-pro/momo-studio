import React from 'react'
import type { CodeDiffPreview } from '../../../types'

export function CodeDiffView({ diff }: { diff: CodeDiffPreview }): React.JSX.Element {
  return (
    <div className="overflow-hidden rounded-xl border border-black/[0.08] bg-[#16171D] text-[11.5px] dark:border-white/[0.1]">
      <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] bg-white/[0.04] px-3 py-1.5 font-mono text-[11px] text-zinc-300">
        <span className="truncate">{diff.filePath}</span>
        <div className="flex shrink-0 items-center gap-2">
          <span className="text-emerald-400">+{diff.addedCount}</span>
          <span className="text-red-400">-{diff.removedCount}</span>
        </div>
      </div>
      <div className="max-h-60 overflow-auto py-1 font-mono leading-[1.55]">
        {diff.lines.map((line, idx) => (
          <div
            key={idx}
            className={`whitespace-pre-wrap break-all px-3 ${
              line.type === 'add'
                ? 'bg-emerald-500/18 text-emerald-200'
                : line.type === 'del'
                  ? 'bg-red-500/18 text-red-200'
                  : 'text-zinc-400'
            }`}
          >
            <span className="mr-2 inline-block w-3 select-none opacity-75">
              {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
            </span>
            {line.text}
          </div>
        ))}
        {diff.truncated && (
          <div className="px-3 py-1.5 text-[10.5px] text-zinc-500">
            ... 仅展示前 {diff.lines.length} 行变更预览
          </div>
        )}
      </div>
    </div>
  )
}
