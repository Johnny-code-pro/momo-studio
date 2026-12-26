import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  FileText,
  Layers,
  Loader2,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type { KnowledgeBase } from '../../../types'
import { ConfirmDialog } from './ConfirmDialog'

export function KnowledgePage(): React.JSX.Element {
  const {
    providers,
    embeddingConfig,
    knowledgeBases,
    kbFiles,
    saveEmbeddingConfig,
    createKnowledgeBase,
    deleteKnowledgeBase,
    importFilesToKB,
    deleteFileFromKB,
    setActiveView
  } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      embeddingConfig: s.embeddingConfig,
      knowledgeBases: s.knowledgeBases,
      kbFiles: s.kbFiles,
      saveEmbeddingConfig: s.saveEmbeddingConfig,
      createKnowledgeBase: s.createKnowledgeBase,
      deleteKnowledgeBase: s.deleteKnowledgeBase,
      importFilesToKB: s.importFilesToKB,
      deleteFileFromKB: s.deleteFileFromKB,
      setActiveView: s.setActiveView
    }))
  )

  const [selectedKbId, setSelectedKbId] = useState<string>(knowledgeBases[0]?.id ?? '')
  const [newKbName, setNewKbName] = useState('')
  const [embProviderId, setEmbProviderId] = useState(embeddingConfig.providerId)
  const [embModel, setEmbModel] = useState(embeddingConfig.model)
  const [embSavedTip, setEmbSavedTip] = useState('')
  const [importing, setImporting] = useState(false)
  const [importNotices, setImportNotices] = useState<string[]>([])
  const [pendingDeleteKb, setPendingDeleteKb] = useState<KnowledgeBase | null>(null)

  useEffect(() => {
    setEmbProviderId(embeddingConfig.providerId)
    setEmbModel(embeddingConfig.model)
  }, [embeddingConfig])

  useEffect(() => {
    if (!selectedKbId && knowledgeBases.length > 0) {
      setSelectedKbId(knowledgeBases[0].id)
    } else if (
      selectedKbId &&
      !knowledgeBases.some((k) => k.id === selectedKbId) &&
      knowledgeBases.length > 0
    ) {
      setSelectedKbId(knowledgeBases[0].id)
    }
  }, [knowledgeBases, selectedKbId])

  const selectedKb = useMemo(
    () => knowledgeBases.find((k) => k.id === selectedKbId) ?? null,
    [knowledgeBases, selectedKbId]
  )

  const currentFiles = useMemo(
    () => kbFiles.filter((f) => f.kbId === selectedKbId),
    [kbFiles, selectedKbId]
  )

  const totalChunks = useMemo(
    () => currentFiles.reduce((sum, f) => sum + (f.chunkCount || 0), 0),
    [currentFiles]
  )

  const handleCreateKb = async (): Promise<void> => {
    const trimmed = newKbName.trim()
    if (!trimmed) return
    const kb = await createKnowledgeBase(trimmed)
    setNewKbName('')
    setSelectedKbId(kb.id)
  }

  const handleSaveEmbedding = async (): Promise<void> => {
    await saveEmbeddingConfig({
      providerId: embProviderId,
      model: embModel.trim() || 'text-embedding-3-small'
    })
    setEmbSavedTip('Embedding 配置已保存至主进程')
    window.setTimeout(() => setEmbSavedTip(''), 2500)
  }

  const handleImportFiles = async (): Promise<void> => {
    if (!selectedKb) return
    const paths = await window.api.selectKnowledgeFiles()
    if (paths.length === 0) return

    setImporting(true)
    setImportNotices([])
    try {
      const warnings = await importFilesToKB(selectedKb.id, paths)
      if (warnings.length > 0) {
        setImportNotices(warnings)
      }
    } finally {
      setImporting(false)
    }
  }

  const embProviderConfigured = useMemo(() => {
    const p = providers.find((item) => item.id === embProviderId)
    if (!p) return false
    return p.type === 'ollama' || p.apiKey.trim().length > 0
  }, [providers, embProviderId])

  return (
    <div className="flex h-full w-full bg-[#F6F7FB] dark:bg-[#0B0F1A]">
      {/* 左侧知识库列表 */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200/80 bg-white/95 dark:border-white/[0.06] dark:bg-[#0F1422]">
        <div className="border-b border-slate-200/80 px-4 py-4 dark:border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 text-white shadow-sm">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-slate-900 dark:text-white">本地知识库</h1>
              <p className="text-[11px] text-slate-400">共 {knowledgeBases.length} 个知识库</p>
            </div>
          </div>
          <div className="mt-3 flex gap-1.5">
            <input
              type="text"
              value={newKbName}
              onChange={(e) => setNewKbName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreateKb()
              }}
              placeholder="输入知识库名称..."
              className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
            />
            <button
              type="button"
              onClick={() => void handleCreateKb()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700"
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {knowledgeBases.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs leading-relaxed text-slate-400">
              还没有知识库，在上方输入名称新建一个吧。
            </div>
          ) : (
            knowledgeBases.map((kb) => {
              const active = kb.id === selectedKbId
              const fileCount = kbFiles.filter((f) => f.kbId === kb.id).length
              return (
                <div
                  key={kb.id}
                  onClick={() => setSelectedKbId(kb.id)}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition ${
                    active
                      ? 'bg-indigo-50 text-indigo-700 ring-1 ring-indigo-200/80 dark:bg-indigo-500/15 dark:text-indigo-300 dark:ring-indigo-500/30'
                      : 'text-slate-700 hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <BookOpen
                      className={`h-4 w-4 shrink-0 ${
                        active
                          ? 'text-indigo-600 dark:text-indigo-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{kb.name}</div>
                      <div className="flex items-center gap-1 text-[11px] text-slate-400">
                        <FileText className="h-3 w-3" />
                        {fileCount} 个文件
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPendingDeleteKb(kb)
                    }}
                    className="hidden shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 group-hover:block"
                    title="删除知识库"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="border-t border-slate-200/80 p-3 dark:border-white/[0.06]">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-slate-200/80 bg-white/80 px-3 py-2 text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-slate-300 dark:hover:bg-white/[0.08]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回对话界面
          </button>
        </div>
      </aside>

      {/* 右侧 Embedding 配置与文件管理 */}
      <main className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {/* Embedding 向量配置卡片 */}
          <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-600 dark:text-indigo-400">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Embedding 向量模型配置（全局）
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                    复用主进程 OpenAI 兼容接口调{' '}
                    <code className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-indigo-600 dark:bg-white/[0.06] dark:text-indigo-300">
                      {'{baseURL}/embeddings'}
                    </code>
                    ；若未配置或无免费额度，导入与检索将自动降级为内置纯本地 BM25 关键词检索。
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  embProviderConfigured
                    ? 'bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300'
                    : 'bg-amber-500/10 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300'
                }`}
              >
                {embProviderConfigured ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <AlertCircle className="h-3 w-3" />
                )}
                {embProviderConfigured ? '向量接口已就绪' : '当前走本地 BM25 兜底'}
              </span>
            </div>

            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-5">
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Embedding 服务商
                </label>
                <select
                  value={embProviderId}
                  onChange={(e) => setEmbProviderId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100"
                >
                  <option value="">不配置（仅用本地 BM25 检索）</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-5">
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Embedding 模型名
                </label>
                <input
                  type="text"
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder="text-embedding-3-small"
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                />
              </div>

              <div className="col-span-2 flex items-end">
                <button
                  type="button"
                  onClick={() => void handleSaveEmbedding()}
                  className="inline-flex w-full items-center justify-center gap-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>常用推荐：</span>
                <button
                  type="button"
                  onClick={() => setEmbModel('text-embedding-3-small')}
                  className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                >
                  text-embedding-3-small
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('BAAI/bge-m3')}
                  className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                  title="硅基流动免费 Embedding 模型"
                >
                  硅基流动 BAAI/bge-m3
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('bge-m3')}
                  className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                >
                  Ollama bge-m3
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('nomic-embed-text')}
                  className="rounded-lg bg-slate-100 px-2 py-0.5 font-mono text-slate-600 transition hover:bg-indigo-50 hover:text-indigo-700 dark:bg-white/[0.06] dark:text-slate-300 dark:hover:bg-indigo-500/15 dark:hover:text-indigo-300"
                >
                  Ollama nomic-embed-text
                </button>
              </div>
              {embSavedTip && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  {embSavedTip}
                </span>
              )}
            </div>
          </section>

          {/* 当前知识库文件列表 */}
          {!selectedKb ? (
            <div className="rounded-2xl border border-dashed border-slate-300/80 bg-white/80 py-14 text-center text-sm text-slate-400 dark:border-white/10 dark:bg-[#121829]">
              请先在左侧新建并选择一个知识库，然后导入 .txt / .md / .pdf 文档。
            </div>
          ) : (
            <section className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {selectedKb.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                      共 {currentFiles.length} 个文件 · {totalChunks} 个切片（500 字/片，50
                      字重叠，Markdown 段落优先）
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleImportFiles()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-medium text-white shadow-sm transition hover:bg-indigo-700 disabled:opacity-50"
                >
                  {importing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {importing ? '解析导入中...' : '导入文件 (.txt / .md / .pdf)'}
                </button>
              </div>

              {importNotices.length > 0 && (
                <div className="rounded-xl border border-amber-200/80 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-800 space-y-1 select-text dark:border-amber-500/25 dark:bg-amber-950/30 dark:text-amber-200">
                  {importNotices.map((msg, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{msg}</span>
                    </div>
                  ))}
                </div>
              )}

              {currentFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-10 text-center text-xs text-slate-400 dark:border-white/10">
                  该知识库暂无文件，点击右上角「导入文件」支持一次多选导入。
                </div>
              ) : (
                <div className="divide-y divide-slate-100 rounded-xl border border-slate-200/80 dark:divide-white/[0.05] dark:border-white/[0.07]">
                  {currentFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-start justify-between gap-3 px-4 py-3 text-xs transition hover:bg-slate-50/80 dark:hover:bg-white/[0.03]"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-500/10 text-indigo-600 dark:text-indigo-400">
                          <FileText className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold text-slate-800 dark:text-slate-100">
                              {file.fileName}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                file.status === 'parsing'
                                  ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300'
                                  : file.status === 'ready'
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                                    : file.status === 'keyword-only'
                                      ? 'bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                                      : 'bg-red-500/10 text-red-700 dark:text-red-300'
                              }`}
                            >
                              {file.status === 'parsing'
                                ? '解析中...'
                                : file.status === 'ready'
                                  ? '向量已就绪'
                                  : file.status === 'keyword-only'
                                    ? 'BM25 关键词就绪'
                                    : '导入失败'}
                            </span>
                            {file.status !== 'error' && file.status !== 'parsing' && (
                              <span className="text-[11px] text-slate-400">
                                {file.chunkCount} 个切片
                              </span>
                            )}
                          </div>
                          {file.errorText && (
                            <p
                              className={`mt-1 break-all select-text ${
                                file.status === 'error'
                                  ? 'text-red-600 dark:text-red-400'
                                  : 'text-amber-700 dark:text-amber-300'
                              }`}
                            >
                              {file.errorText}
                            </p>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() => void deleteFileFromKB(file.id)}
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 dark:hover:text-red-400"
                        title="删除该文件及其切片"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(pendingDeleteKb)}
        title="删除知识库"
        description={`确认删除知识库「${pendingDeleteKb?.name || ''}」及其全部切片索引数据吗？`}
        confirmLabel="确认删除"
        danger
        onConfirm={() => {
          if (pendingDeleteKb) {
            void deleteKnowledgeBase(pendingDeleteKb.id)
          }
          setPendingDeleteKb(null)
        }}
        onCancel={() => setPendingDeleteKb(null)}
      />
    </div>
  )
}
