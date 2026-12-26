import React, { useMemo, useState } from 'react'
import { Check, Plus, Search } from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import {
  ASSISTANT_MARKET_TEMPLATES,
  MARKET_CATEGORIES,
  type MarketAssistantTemplate
} from '../../../utils/assistantMarket'

export function AssistantMarketPage(): React.JSX.Element {
  const addAssistantFromMarket = useAppStore((s) => s.addAssistantFromMarket)
  const [category, setCategory] = useState<(typeof MARKET_CATEGORIES)[number]>('全部')
  const [query, setQuery] = useState('')
  const [addedId, setAddedId] = useState<string | null>(null)

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return ASSISTANT_MARKET_TEMPLATES.filter((t) => {
      if (category !== '全部' && t.category !== category) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.tagline.toLowerCase().includes(q) ||
        t.tags.some((tag) => tag.toLowerCase().includes(q))
      )
    })
  }, [category, query])

  const handleAdd = async (tpl: MarketAssistantTemplate): Promise<void> => {
    setAddedId(tpl.id)
    await addAssistantFromMarket(tpl)
    window.setTimeout(() => setAddedId(null), 1200)
  }

  return (
    <div className="flex h-full flex-col overflow-hidden bg-white dark:bg-[#1C1C1F]">
      <div className="shrink-0 border-b border-zinc-200/80 bg-[#F9F9FA] px-8 py-6 dark:border-white/[0.07] dark:bg-[#161618]">
        <div className="mx-auto flex max-w-5xl flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
              助手广场
            </h1>
            <p className="mt-1 text-[14px] text-zinc-500 dark:text-zinc-400">
              按场景挑选预设助手，一键添加即可直接使用
            </p>
          </div>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索场景，如 PPT、代码、论文..."
              className="w-full rounded-xl border border-zinc-200 bg-white py-2 pl-9 pr-3 text-[14px] text-zinc-800 placeholder-zinc-400 focus:border-zinc-400 focus:outline-none dark:border-white/10 dark:bg-[#232327] dark:text-zinc-100 select-text"
            />
          </div>
        </div>

        <div className="mx-auto mt-4 flex max-w-5xl flex-wrap gap-2">
          {MARKET_CATEGORIES.map((cat) => {
            const active = category === cat
            return (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-3.5 py-1.5 text-[13.5px] font-medium transition ${
                  active
                    ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                    : 'bg-white text-zinc-600 ring-1 ring-zinc-200 hover:bg-zinc-100 dark:bg-[#232327] dark:text-zinc-300 dark:ring-white/10 dark:hover:bg-white/10'
                }`}
              >
                {cat}
              </button>
            )
          })}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-8 py-6">
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {filtered.map((tpl) => {
            const justAdded = addedId === tpl.id
            return (
              <div
                key={tpl.id}
                className="flex flex-col justify-between rounded-2xl border border-zinc-200/90 bg-white p-5 transition hover:border-zinc-300 hover:shadow-sm dark:border-white/[0.08] dark:bg-[#232327] dark:hover:border-white/15"
              >
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200 bg-zinc-50 text-[15px] font-semibold text-zinc-800 dark:border-white/10 dark:bg-[#1C1C1F] dark:text-zinc-100">
                      {tpl.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-[15px] font-semibold text-zinc-900 dark:text-zinc-100">
                        {tpl.name}
                      </h3>
                      <span className="text-[12.5px] text-zinc-400">{tpl.category}</span>
                    </div>
                  </div>

                  <p className="mt-3 text-[13.5px] leading-relaxed text-zinc-600 dark:text-zinc-300">
                    {tpl.tagline}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => void handleAdd(tpl)}
                  className={`mt-5 flex w-full items-center justify-center gap-1.5 rounded-xl py-2 text-[13.5px] font-medium transition ${
                    justAdded
                      ? 'bg-emerald-600 text-white'
                      : 'border border-zinc-200 bg-zinc-50 text-zinc-800 hover:bg-zinc-900 hover:text-white dark:border-white/10 dark:bg-white/[0.05] dark:text-zinc-100 dark:hover:bg-zinc-100 dark:hover:text-zinc-900'
                  }`}
                >
                  {justAdded ? (
                    <>
                      <Check className="h-4 w-4" />
                      已添加
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      添加助手
                    </>
                  )}
                </button>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
