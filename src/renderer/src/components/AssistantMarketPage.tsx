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
    <div className="apple-glass-canvas flex h-full flex-col overflow-hidden">
      <div className="apple-glass-header shrink-0 px-8 py-5">
        <div className="mx-auto flex max-w-5xl flex-col justify-between gap-4 md:flex-row md:items-center">
          <h1 className="text-[20px] font-semibold tracking-tight text-[#111113] dark:text-[#F4F4F6]">
            助手广场
          </h1>

          <div className="relative w-full md:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#86868B]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索助手..."
              className="apple-input h-9 w-full rounded-xl pl-9 pr-3 text-[13.5px] text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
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
                className={`rounded-full px-3.5 py-1.5 text-[13px] font-medium transition ${
                  active
                    ? 'apple-btn-primary'
                    : 'border border-black/[0.07] bg-white/60 text-[#3A3A3C] hover:bg-white/90 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]'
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
                role="button"
                tabIndex={0}
                onClick={() => void handleAdd(tpl)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    void handleAdd(tpl)
                  }
                }}
                className="apple-glass-card group flex cursor-pointer flex-col justify-between rounded-2xl p-5 text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-lg"
              >
                <div>
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-black/[0.05] text-[15px] font-semibold text-[#111113] dark:bg-white/[0.08] dark:text-[#F4F4F6]">
                      {tpl.name.slice(0, 1)}
                    </div>
                    <div className="min-w-0">
                      <h3 className="truncate text-[15px] font-semibold text-[#111113] dark:text-[#F4F4F6]">
                        {tpl.name}
                      </h3>
                      <span className="text-[12px] text-[#86868B] dark:text-[#98989D]">
                        {tpl.category}
                      </span>
                    </div>
                  </div>

                  <p className="mt-3 text-[13.5px] leading-relaxed text-[#515154] dark:text-[#AEAEB2]">
                    {tpl.tagline}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void handleAdd(tpl)
                  }}
                  className={`mt-5 flex h-9 w-full items-center justify-center gap-1.5 rounded-xl text-[13px] font-medium transition ${
                    justAdded
                      ? 'bg-black/[0.07] text-zinc-700 dark:bg-white/[0.12] dark:text-zinc-200'
                      : 'border border-black/[0.08] bg-white/75 text-[#111113] group-hover:border-transparent group-hover:bg-[#111113] group-hover:text-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F4F4F6] dark:group-hover:bg-[#F4F4F6] dark:group-hover:text-[#09090B]'
                  }`}
                >
                  {justAdded ? (
                    <>
                      <Check className="h-4 w-4" />
                      <span>已添加</span>
                    </>
                  ) : (
                    <>
                      <Plus className="h-4 w-4" />
                      <span>添加助手</span>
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
