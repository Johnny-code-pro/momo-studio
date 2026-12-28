import React from 'react'
import type { AppView } from '../../../store/useAppStore'

function Block({ className }: { className: string }): React.JSX.Element {
  return <div className={`skeleton-block rounded-lg ${className}`} aria-hidden="true" />
}

/** 冷启动全屏骨架屏：贴合真实左侧栏 + 对话侧栏 + 阅读流布局 */
export function AppBootSkeleton(): React.JSX.Element {
  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#FAFAFB] dark:bg-[#0B0B0E]">
      {/* 标题栏占位 */}
      <div className="flex h-10 shrink-0 items-center justify-between border-b border-black/[0.06] px-4 dark:border-white/[0.07]">
        <div className="flex items-center gap-2.5">
          <Block className="h-5 w-5 rounded-md" />
          <Block className="h-3.5 w-24" />
        </div>
        <Block className="h-6 w-56 rounded-lg" />
        <Block className="h-6 w-20 rounded-lg" />
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* 左侧主导航栏骨架 */}
        <div className="flex w-[60px] shrink-0 flex-col items-center gap-2.5 border-r border-black/[0.06] py-3 dark:border-white/[0.07]">
          {Array.from({ length: 7 }).map((_, i) => (
            <Block key={i} className="h-9 w-9 rounded-xl" />
          ))}
        </div>

        {/* 助手与对话侧栏骨架 */}
        <div className="hidden w-[292px] shrink-0 flex-col border-r border-black/[0.06] p-3.5 sm:flex dark:border-white/[0.07]">
          <Block className="mb-3 h-3.5 w-16" />
          <div className="space-y-2 border-b border-black/[0.06] pb-3 dark:border-white/[0.07]">
            <div className="flex items-center gap-2.5">
              <Block className="h-8 w-8 shrink-0 rounded-[10px]" />
              <div className="flex-1 space-y-1.5">
                <Block className="h-3.5 w-24" />
                <Block className="h-2.5 w-32" />
              </div>
            </div>
          </div>
          <div className="mt-3 space-y-2.5">
            <Block className="h-8 w-full rounded-xl" />
            <Block className="h-9 w-full rounded-xl" />
            <Block className="h-9 w-full rounded-xl" />
            <Block className="h-9 w-4/5 rounded-xl" />
          </div>
        </div>

        {/* 主阅读区 + 底部输入栏骨架 */}
        <div className="flex min-w-0 flex-1 flex-col justify-between p-6">
          <div className="mx-auto w-full max-w-[780px] space-y-6 pt-6">
            <div className="flex justify-end">
              <Block className="h-11 w-56 rounded-2xl" />
            </div>
            <div className="flex items-start gap-3.5">
              <Block className="h-8 w-8 shrink-0 rounded-xl" />
              <div className="flex-1 space-y-2.5 pt-1">
                <Block className="h-3.5 w-32" />
                <Block className="h-4 w-full" />
                <Block className="h-4 w-5/6" />
                <Block className="h-4 w-2/3" />
              </div>
            </div>
          </div>

          <div className="mx-auto w-full max-w-[780px]">
            <Block className="h-24 w-full rounded-[22px]" />
          </div>
        </div>
      </div>
    </div>
  )
}

/** 文件列表骨架屏（贴合单行文件条目结构） */
export function FilesListSkeleton({ rows = 6 }: { rows?: number }): React.JSX.Element {
  return (
    <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="flex items-center justify-between gap-4 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Block className="h-9 w-9 shrink-0 rounded-xl" />
            <div className="min-w-0 flex-1 space-y-1.5">
              <Block className="h-3.5 w-48 max-w-[60%]" />
              <Block className="h-2.5 w-72 max-w-[85%]" />
            </div>
          </div>
          <Block className="h-7 w-14 shrink-0 rounded-xl" />
        </div>
      ))}
    </div>
  )
}

/** 绘画画廊卡片骨架屏（严格保留 aspect-square 尺寸防跳动） */
export function GalleryGridSkeleton({ count = 3 }: { count?: number }): React.JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="apple-glass-card overflow-hidden rounded-2xl">
          <div className="skeleton-block aspect-square w-full" />
          <div className="space-y-2 p-3.5">
            <Block className="h-3.5 w-full" />
            <Block className="h-3.5 w-2/3" />
            <div className="flex justify-between pt-1">
              <Block className="h-2.5 w-20" />
              <Block className="h-2.5 w-14" />
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

/** 自动化任务列表骨架屏 */
export function AutomationListSkeleton({ rows = 3 }: { rows?: number }): React.JSX.Element {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="apple-glass-card flex items-center justify-between gap-4 rounded-2xl p-4"
        >
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex items-center gap-2">
              <Block className="h-4 w-36" />
              <Block className="h-4 w-20 rounded-md" />
            </div>
            <Block className="h-3 w-4/5" />
            <Block className="h-2.5 w-48" />
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Block className="h-8 w-20 rounded-xl" />
            <Block className="h-6 w-11 rounded-full" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 按页面布局贴合渲染的路由懒加载骨架屏 */
export function PageSkeleton({ view }: { view: AppView }): React.JSX.Element {
  if (view === 'market') {
    return (
      <div className="apple-glass-canvas flex h-full flex-col overflow-hidden p-8">
        <div className="mx-auto w-full max-w-5xl space-y-6">
          <div className="flex items-center justify-between">
            <Block className="h-7 w-28" />
            <Block className="h-9 w-72 rounded-xl" />
          </div>
          <div className="flex gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Block key={i} className="h-8 w-16 rounded-full" />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="apple-glass-card space-y-3 rounded-2xl p-5">
                <div className="flex items-center gap-3">
                  <Block className="h-10 w-10 rounded-xl" />
                  <div className="space-y-1.5">
                    <Block className="h-4 w-24" />
                    <Block className="h-3 w-12" />
                  </div>
                </div>
                <Block className="h-3.5 w-full" />
                <Block className="h-3.5 w-4/5" />
                <Block className="mt-3 h-9 w-full rounded-xl" />
              </div>
            ))}
          </div>
        </div>
      </div>
    )
  }

  if (view === 'paint') {
    return (
      <div className="flex h-full overflow-hidden">
        <aside className="apple-glass-sidebar flex w-80 shrink-0 flex-col space-y-4 p-5">
          <Block className="h-6 w-28" />
          <Block className="h-9 w-full rounded-xl" />
          <Block className="h-9 w-full rounded-xl" />
          <Block className="h-9 w-full rounded-xl" />
          <Block className="h-28 w-full rounded-xl" />
          <div className="mt-auto">
            <Block className="h-10 w-full rounded-xl" />
          </div>
        </aside>
        <main className="apple-glass-canvas flex-1 p-6">
          <Block className="mb-4 h-5 w-32" />
          <GalleryGridSkeleton count={3} />
        </main>
      </div>
    )
  }

  if (view === 'files') {
    return (
      <div className="apple-glass-canvas flex h-full flex-col p-6">
        <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col">
          <div className="mb-4 flex items-center justify-between">
            <Block className="h-6 w-32" />
            <div className="flex gap-2">
              <Block className="h-8 w-56 rounded-xl" />
              <Block className="h-8 w-16 rounded-xl" />
            </div>
          </div>
          <div className="mb-4 flex gap-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <Block key={i} className="h-7 w-20 rounded-full" />
            ))}
          </div>
          <div className="apple-glass-card flex-1 rounded-2xl">
            <FilesListSkeleton rows={6} />
          </div>
        </div>
      </div>
    )
  }

  if (view === 'automation') {
    return (
      <div className="apple-glass-canvas flex h-full flex-col p-6">
        <div className="mx-auto w-full max-w-5xl space-y-5">
          <div className="flex items-center justify-between">
            <Block className="h-7 w-36" />
            <Block className="h-8 w-24 rounded-xl" />
          </div>
          <Block className="h-10 w-80 rounded-2xl" />
          <AutomationListSkeleton rows={3} />
        </div>
      </div>
    )
  }

  // 分栏管理页（设置 / 知识库 / MCP / 技能 / 翻译）
  return (
    <div className="flex h-full w-full overflow-hidden">
      <aside className="apple-glass-sidebar flex w-72 shrink-0 flex-col space-y-3 p-4">
        <div className="flex items-center justify-between">
          <Block className="h-5 w-24" />
          <Block className="h-7 w-14 rounded-xl" />
        </div>
        <div className="space-y-2 pt-2">
          {Array.from({ length: 6 }).map((_, i) => (
            <Block key={i} className="h-12 w-full rounded-xl" />
          ))}
        </div>
      </aside>
      <main className="apple-glass-canvas flex-1 p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          <div className="apple-glass-card space-y-4 rounded-2xl p-6">
            <Block className="h-5 w-44" />
            <Block className="h-10 w-full rounded-xl" />
            <Block className="h-10 w-full rounded-xl" />
            <div className="flex gap-2">
              <Block className="h-9 w-24 rounded-xl" />
              <Block className="h-9 w-24 rounded-xl" />
            </div>
          </div>
          <div className="apple-glass-card space-y-3 rounded-2xl p-6">
            <Block className="h-5 w-32" />
            <Block className="h-24 w-full rounded-xl" />
          </div>
        </div>
      </main>
    </div>
  )
}
