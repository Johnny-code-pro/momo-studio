import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  Presentation,
  RefreshCw,
  Search
} from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type { LocalFileEntry } from '../../../types'

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

export function FilesPage(): React.JSX.Element {
  const { assistants, systemPaths } = useAppStore(
    useShallow((s) => ({ assistants: s.assistants, systemPaths: s.systemPaths }))
  )
  const [files, setFiles] = useState<LocalFileEntry[]>([])
  const [loading, setLoading] = useState(false)
  // P2-4：默认仅聚焦 AI 产出物与工作区文档，不把桌面普通快捷方式/视频/个人图片混在一起
  const [filter, setFilter] = useState<'outputs' | 'ppt' | 'docs' | 'generated' | 'desktop'>('outputs')
  const [query, setQuery] = useState('')

  const allWorkspacePaths = useMemo(() => {
    const set = new Set<string>()
    for (const a of assistants) {
      for (const p of a.workspacePaths || []) {
        if (p.trim()) set.add(p.trim())
      }
      if (a.workspacePath?.trim()) set.add(a.workspacePath.trim())
    }
    return Array.from(set)
  }, [assistants])

  const loadFiles = useCallback(async () => {
    setLoading(true)
    try {
      const list = await window.api.listRecentFiles(allWorkspacePaths)
      setFiles(list)
    } finally {
      setLoading(false)
    }
  }, [allWorkspacePaths])

  useEffect(() => {
    void loadFiles()
  }, [loadFiles])

  const AI_OUTPUT_DOC_EXTS = useMemo(
    () => new Set(['.pptx', '.ppt', '.docx', '.xlsx', '.xls', '.csv', '.md', '.pdf']),
    []
  )

  const outputCount = useMemo(
    () =>
      files.filter(
        (f) =>
          f.source === 'generated' ||
          f.source === 'workspace' ||
          (f.source === 'desktop' && AI_OUTPUT_DOC_EXTS.has(f.ext))
      ).length,
    [files, AI_OUTPUT_DOC_EXTS]
  )

  const desktopCount = useMemo(
    () => files.filter((f) => f.source === 'desktop').length,
    [files]
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return files.filter((f) => {
      if (filter === 'outputs') {
        const isAiOutput =
          f.source === 'generated' ||
          f.source === 'workspace' ||
          (f.source === 'desktop' && AI_OUTPUT_DOC_EXTS.has(f.ext))
        if (!isAiOutput) return false
      }
      if (filter === 'ppt' && f.ext !== '.pptx' && f.ext !== '.ppt') return false
      if (
        filter === 'docs' &&
        !['.xlsx', '.xls', '.docx', '.pdf', '.md', '.txt', '.csv'].includes(f.ext)
      )
        return false
      if (filter === 'desktop' && f.source !== 'desktop') return false
      if (filter === 'generated' && f.source !== 'generated') return false
      if (q && !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) return false
      return true
    })
  }, [files, filter, query, AI_OUTPUT_DOC_EXTS])

  return (
    <div className="apple-glass-canvas flex h-full flex-col overflow-hidden p-6">
      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col overflow-hidden">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
              <FolderOpen className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-[18px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                Agent 产出物与文件中心
              </h1>
              <p className="text-[12px] text-[#6E6E73] dark:text-[#98989D]">
                默认仅展示 AI 生成图片、工作区（{systemPaths.defaultWorkspace || 'MoMo-Workspace'}）与办公文档；桌面全部文件可在右侧标签单独查看
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#86868B]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选文件名..."
                className="apple-input w-56 rounded-xl py-1.5 pl-8 pr-3 text-xs text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
              />
            </div>
            <button
              type="button"
              onClick={() => void loadFiles()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/65 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white/95 dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>
          </div>
        </div>

        <div className="mb-4 flex flex-wrap gap-1.5">
          {[
            { id: 'outputs', label: `AI 产出物 (${outputCount})` },
            { id: 'ppt', label: 'PPT 演示文稿' },
            { id: 'docs', label: '表格与文档' },
            { id: 'generated', label: 'AI 绘图作品' },
            { id: 'desktop', label: `桌面文件 (${desktopCount})` }
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id as typeof filter)}
              className={`rounded-full px-3.5 py-1.5 text-xs font-medium transition ${
                filter === tab.id
                  ? 'apple-btn-primary'
                  : 'border border-black/[0.07] bg-white/60 text-[#3A3A3C] hover:bg-white/90 dark:border-white/[0.09] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="apple-glass-card flex-1 overflow-y-auto rounded-2xl">
          {filtered.length === 0 ? (
            <div className="py-16 text-center text-xs text-[#86868B]">暂无匹配文件</div>
          ) : (
            <div className="divide-y divide-black/[0.05] dark:divide-white/[0.06]">
              {filtered.map((file) => {
                const isPpt = file.ext === '.pptx' || file.ext === '.ppt'
                const isExcel = file.ext === '.xlsx' || file.ext === '.xls' || file.ext === '.csv'
                const isImg = ['.png', '.jpg', '.jpeg', '.webp'].includes(file.ext)
                return (
                  <div
                    key={file.path}
                    className="flex items-center justify-between gap-4 px-4 py-3 transition hover:bg-white/60 dark:hover:bg-white/[0.04]"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          isPpt
                            ? 'bg-orange-500/12 text-orange-600 dark:text-orange-400'
                            : isExcel
                              ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400'
                              : isImg
                                ? 'bg-pink-500/12 text-pink-600 dark:text-pink-400'
                                : 'bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]'
                        }`}
                      >
                        {isPpt ? (
                          <Presentation className="h-4.5 w-4.5" />
                        ) : isExcel ? (
                          <FileSpreadsheet className="h-4.5 w-4.5" />
                        ) : isImg ? (
                          <ImageIcon className="h-4.5 w-4.5" />
                        ) : (
                          <FileText className="h-4.5 w-4.5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                            {file.name}
                          </span>
                          <span className="shrink-0 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[10.5px] text-[#6E6E73] dark:bg-white/[0.08] dark:text-[#AEAEB2]">
                            {file.source === 'desktop'
                              ? '桌面'
                              : file.source === 'generated'
                                ? 'AI生成'
                                : '工作区'}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#86868B] dark:text-[#98989D]">
                          {file.path} · {formatBytes(file.size)} ·{' '}
                          {new Date(file.modifiedAt).toLocaleString('zh-CN')}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void window.api.openLocalPath(file.path)}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#007AFF]/10 px-2.5 py-1.5 text-[11.5px] font-medium text-[#007AFF] transition hover:bg-[#007AFF] hover:text-white dark:bg-[#0A84FF]/18 dark:text-[#64D2FF] dark:hover:bg-[#0A84FF] dark:hover:text-white"
                      >
                        <ExternalLink className="h-3 w-3" />
                        打开
                      </button>
                      <button
                        type="button"
                        onClick={() => void window.api.showItemInFolder(file.path)}
                        className="rounded-xl border border-black/[0.08] bg-white/60 px-2.5 py-1.5 text-[11.5px] text-[#3A3A3C] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
                      >
                        定位
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
