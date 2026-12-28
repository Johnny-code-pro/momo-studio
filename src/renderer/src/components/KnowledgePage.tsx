import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertCircle,
  ArrowLeft,
  BookOpen,
  Check,
  FileText,
  Globe,
  Layers,
  Loader2,
  Plus,
  Save,
  SlidersHorizontal,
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
    rerankConfig,
    knowledgeBases,
    kbFiles,
    saveEmbeddingConfig,
    saveRerankConfig,
    createKnowledgeBase,
    deleteKnowledgeBase,
    importFilesToKB,
    importUrlToKB,
    deleteFileFromKB,
    setActiveView
  } = useAppStore(
    useShallow((s) => ({
      providers: s.providers,
      embeddingConfig: s.embeddingConfig,
      rerankConfig: s.rerankConfig,
      knowledgeBases: s.knowledgeBases,
      kbFiles: s.kbFiles,
      saveEmbeddingConfig: s.saveEmbeddingConfig,
      saveRerankConfig: s.saveRerankConfig,
      createKnowledgeBase: s.createKnowledgeBase,
      deleteKnowledgeBase: s.deleteKnowledgeBase,
      importFilesToKB: s.importFilesToKB,
      importUrlToKB: s.importUrlToKB,
      deleteFileFromKB: s.deleteFileFromKB,
      setActiveView: s.setActiveView
    }))
  )

  const [selectedKbId, setSelectedKbId] = useState<string>(knowledgeBases[0]?.id ?? '')
  const [newKbName, setNewKbName] = useState('')
  const [embProviderId, setEmbProviderId] = useState(embeddingConfig.providerId)
  const [embModel, setEmbModel] = useState(embeddingConfig.model)
  const [embSavedTip, setEmbSavedTip] = useState('')
  const [rerankEnabled, setRerankEnabled] = useState(rerankConfig.enabled)
  const [rerankProviderId, setRerankProviderId] = useState(rerankConfig.providerId)
  const [rerankModel, setRerankModel] = useState(rerankConfig.model)
  const [rerankSavedTip, setRerankSavedTip] = useState('')
  const [urlInput, setUrlInput] = useState('')
  const [importingUrl, setImportingUrl] = useState(false)
  const [importing, setImporting] = useState(false)
  const [importNotices, setImportNotices] = useState<string[]>([])
  const [pendingDeleteKb, setPendingDeleteKb] = useState<KnowledgeBase | null>(null)

  useEffect(() => {
    setEmbProviderId(embeddingConfig.providerId)
    setEmbModel(embeddingConfig.model)
  }, [embeddingConfig])

  useEffect(() => {
    setRerankEnabled(rerankConfig.enabled)
    setRerankProviderId(rerankConfig.providerId)
    setRerankModel(rerankConfig.model)
  }, [rerankConfig])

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

  const handleSaveRerank = async (): Promise<void> => {
    await saveRerankConfig({
      enabled: rerankEnabled,
      providerId: rerankProviderId,
      model: rerankModel.trim() || 'BAAI/bge-reranker-v2-m3'
    })
    setRerankSavedTip('Rerank 精排配置已保存')
    window.setTimeout(() => setRerankSavedTip(''), 2500)
  }

  const handleImportUrl = async (): Promise<void> => {
    if (!selectedKb || !urlInput.trim()) return
    setImportingUrl(true)
    setImportNotices([])
    try {
      const warnings = await importUrlToKB(selectedKb.id, urlInput.trim())
      if (warnings.length > 0) {
        setImportNotices(warnings)
      }
      setUrlInput('')
    } finally {
      setImportingUrl(false)
    }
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
    <div className="flex h-full w-full bg-transparent">
      {/* 左侧知识库列表 */}
      <aside className="apple-glass-sidebar flex w-72 shrink-0 flex-col">
        <div className="border-b border-black/[0.06] px-4 py-4 dark:border-white/[0.07]">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
              <BookOpen className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                本地知识库
              </h1>
              <p className="text-[11.5px] text-[#86868B] dark:text-[#98989D]">
                共 {knowledgeBases.length} 个知识库
              </p>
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
              className="apple-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
            />
            <button
              type="button"
              onClick={() => void handleCreateKb()}
              className="apple-btn-primary inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium transition"
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {knowledgeBases.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs leading-relaxed text-[#86868B]">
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
                      ? 'bg-[#007AFF]/12 text-[#007AFF] ring-1 ring-[#007AFF]/25 dark:bg-[#0A84FF]/20 dark:text-[#64D2FF] dark:ring-[#0A84FF]/35'
                      : 'text-[#3A3A3C] hover:bg-black/[0.045] dark:text-[#E5E5EA] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <BookOpen
                      className={`h-4 w-4 shrink-0 ${
                        active
                          ? 'text-[#007AFF] dark:text-[#64D2FF]'
                          : 'text-[#86868B] dark:text-[#8E8E93]'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-[13.5px] font-medium">{kb.name}</div>
                      <div className="flex items-center gap-1 text-[11px] text-[#86868B] dark:text-[#98989D]">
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
                    className="hidden shrink-0 rounded-lg p-1 text-[#86868B] transition hover:bg-red-500/10 hover:text-[#FF3B30] group-hover:block"
                    title="删除知识库"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })
          )}
        </div>

        <div className="border-t border-black/[0.06] p-3 dark:border-white/[0.07]">
          <button
            type="button"
            onClick={() => setActiveView('chat')}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-black/[0.08] bg-white/60 px-3 py-2 text-xs font-medium text-[#3A3A3C] transition hover:bg-white/95 dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回对话界面
          </button>
        </div>
      </aside>

      {/* 右侧 Embedding 配置与文件管理 */}
      <main className="apple-glass-canvas flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {/* Embedding 向量配置卡片 */}
          <section className="apple-glass-card rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                  <Sparkles className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Embedding 向量模型配置（全局）
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                    复用主进程 OpenAI 兼容接口调{' '}
                    <code className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-[#007AFF] dark:bg-white/[0.08] dark:text-[#64D2FF]">
                      {'{baseURL}/embeddings'}
                    </code>
                    ；若未配置或无免费额度，导入与检索将自动降级为内置纯本地 BM25 关键词检索。
                  </p>
                </div>
              </div>
              <span
                className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-medium ${
                  embProviderConfigured
                    ? 'bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:text-emerald-300'
                    : 'bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/20 dark:text-amber-300'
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
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  Embedding 服务商
                </label>
                <select
                  value={embProviderId}
                  onChange={(e) => setEmbProviderId(e.target.value)}
                  className="apple-input w-full rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]"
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
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  Embedding 模型名
                </label>
                <input
                  type="text"
                  value={embModel}
                  onChange={(e) => setEmbModel(e.target.value)}
                  placeholder="text-embedding-3-small"
                  className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
                />
              </div>

              <div className="col-span-2 flex items-end">
                <button
                  type="button"
                  onClick={() => void handleSaveEmbedding()}
                  className="apple-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-medium transition"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>常用推荐：</span>
                <button
                  type="button"
                  onClick={() => setEmbModel('text-embedding-3-small')}
                  className="rounded-lg border border-black/[0.06] bg-white/60 px-2 py-0.5 font-mono text-[#3A3A3C] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6] dark:hover:text-[#64D2FF]"
                >
                  text-embedding-3-small
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('BAAI/bge-m3')}
                  className="rounded-lg border border-black/[0.06] bg-white/60 px-2 py-0.5 font-mono text-[#3A3A3C] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6] dark:hover:text-[#64D2FF]"
                  title="硅基流动免费 Embedding 模型"
                >
                  硅基流动 BAAI/bge-m3
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('bge-m3')}
                  className="rounded-lg border border-black/[0.06] bg-white/60 px-2 py-0.5 font-mono text-[#3A3A3C] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6] dark:hover:text-[#64D2FF]"
                >
                  Ollama bge-m3
                </button>
                <button
                  type="button"
                  onClick={() => setEmbModel('nomic-embed-text')}
                  className="rounded-lg border border-black/[0.06] bg-white/60 px-2 py-0.5 font-mono text-[#3A3A3C] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6] dark:hover:text-[#64D2FF]"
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

          {/* Rerank 重排模型配置卡片（可选精排） */}
          <section className="apple-glass-card rounded-2xl p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/12 text-violet-600 dark:bg-violet-500/20 dark:text-violet-300">
                  <SlidersHorizontal className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-[15px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                    Rerank 重排精排模型（可选 · 显著提升检索准确率）
                  </h2>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#6E6E73] dark:text-[#98989D]">
                    开启后先放大 3 倍召回候选片段，再调用{' '}
                    <code className="rounded-md bg-black/[0.05] px-1.5 py-0.5 font-mono text-[11px] text-[#007AFF] dark:bg-white/[0.08] dark:text-[#64D2FF]">
                      {'{baseURL}/rerank'}
                    </code>{' '}
                    重排取 TopK（支持硅基流动 / Jina / Cohere 兼容接口），调用失败时自动无缝回退。
                  </p>
                </div>
              </div>
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-full border border-black/[0.08] bg-white/65 px-3 py-1 text-xs font-medium text-[#1D1D1F] dark:border-white/[0.1] dark:bg-white/[0.06] dark:text-[#F5F5F7]">
                <input
                  type="checkbox"
                  checked={rerankEnabled}
                  onChange={(e) => setRerankEnabled(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#007AFF]"
                />
                {rerankEnabled ? '已启用' : '未启用'}
              </label>
            </div>

            <div className="grid grid-cols-12 gap-3">
              <div className="col-span-5">
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  Rerank 服务商
                </label>
                <select
                  value={rerankProviderId}
                  onChange={(e) => setRerankProviderId(e.target.value)}
                  className="apple-input w-full rounded-xl px-3 py-2 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]"
                >
                  <option value="">选择支持 /rerank 的服务商（如硅基流动）</option>
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="col-span-5">
                <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                  Rerank 模型名
                </label>
                <input
                  type="text"
                  value={rerankModel}
                  onChange={(e) => setRerankModel(e.target.value)}
                  placeholder="BAAI/bge-reranker-v2-m3"
                  className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
                />
              </div>

              <div className="col-span-2 flex items-end">
                <button
                  type="button"
                  onClick={() => void handleSaveRerank()}
                  className="apple-btn-primary inline-flex w-full items-center justify-center gap-1 rounded-xl px-3 py-2 text-xs font-medium transition"
                >
                  <Save className="h-3.5 w-3.5" />
                  保存
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6E6E73] dark:text-[#98989D]">
              <div className="flex flex-wrap items-center gap-1.5">
                <span>常用推荐：</span>
                {[
                  'BAAI/bge-reranker-v2-m3',
                  'Pro/BAAI/bge-reranker-v2-m3',
                  'netease-youdao/bce-reranker-base_v1'
                ].map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRerankModel(m)}
                    className="rounded-lg border border-black/[0.06] bg-white/60 px-2 py-0.5 font-mono text-[#3A3A3C] transition hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6] dark:hover:text-[#64D2FF]"
                  >
                    {m}
                  </button>
                ))}
              </div>
              {rerankSavedTip && (
                <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                  <Check className="h-3.5 w-3.5" />
                  {rerankSavedTip}
                </span>
              )}
            </div>
          </section>

          {/* 当前知识库文件列表 */}
          {!selectedKb ? (
            <div className="apple-glass-card rounded-2xl border-dashed py-14 text-center text-sm text-[#86868B]">
              请先在左侧新建并选择一个知识库，然后导入 .pdf / .docx / .xlsx / .md / .txt / .csv 文档或网页链接。
            </div>
          ) : (
            <section className="apple-glass-card rounded-2xl p-5 space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                    <Layers className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
                      {selectedKb.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#6E6E73] dark:text-[#98989D]">
                      共 {currentFiles.length} 个来源 · {totalChunks} 个切片（500 字/片，50
                      字重叠，Markdown 段落优先）
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => void handleImportFiles()}
                  className="apple-btn-primary inline-flex shrink-0 items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium transition disabled:opacity-50"
                >
                  {importing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Upload className="h-3.5 w-3.5" />
                  )}
                  {importing ? '解析导入中...' : '导入文件 (.pdf/.docx/.xlsx/.md/.txt/.csv)'}
                </button>
              </div>

              {/* 网页 URL 直接抓取入库 */}
              <div className="flex items-center gap-2 rounded-xl border border-black/[0.06] bg-white/50 p-2 dark:border-white/[0.08] dark:bg-white/[0.03]">
                <Globe className="ml-1.5 h-4 w-4 shrink-0 text-[#007AFF] dark:text-[#64D2FF]" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => setUrlInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !importingUrl) void handleImportUrl()
                  }}
                  placeholder="粘贴网页 URL（文档、技术博客、帮助中心）一键抓取并切片入库..."
                  className="min-w-0 flex-1 bg-transparent px-1 py-1 text-xs text-[#1D1D1F] placeholder-[#86868B] focus:outline-none dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
                />
                <button
                  type="button"
                  disabled={importingUrl || !urlInput.trim()}
                  onClick={() => void handleImportUrl()}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[#007AFF]/25 bg-[#007AFF]/10 px-3 py-1.5 text-xs font-medium text-[#007AFF] transition hover:bg-[#007AFF]/18 disabled:opacity-45 dark:border-[#0A84FF]/30 dark:bg-[#0A84FF]/15 dark:text-[#64D2FF]"
                >
                  {importingUrl ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Globe className="h-3.5 w-3.5" />
                  )}
                  {importingUrl ? '抓取解析中...' : '抓取网页入库'}
                </button>
              </div>

              {importNotices.length > 0 && (
                <div className="rounded-xl border border-amber-300/70 bg-amber-50/85 px-3.5 py-2.5 text-xs text-amber-900 space-y-1 select-text dark:border-amber-500/25 dark:bg-amber-950/35 dark:text-amber-200">
                  {importNotices.map((msg, idx) => (
                    <div key={idx} className="flex items-start gap-1.5">
                      <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span>{msg}</span>
                    </div>
                  ))}
                </div>
              )}

              {currentFiles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-black/[0.1] py-10 text-center text-xs text-[#86868B] dark:border-white/[0.1]">
                  该知识库暂无文件，点击右上角「导入文件」支持一次多选导入。
                </div>
              ) : (
                <div className="divide-y divide-black/[0.05] overflow-hidden rounded-xl border border-black/[0.07] dark:divide-white/[0.06] dark:border-white/[0.08]">
                  {currentFiles.map((file) => (
                    <div
                      key={file.id}
                      className="flex items-start justify-between gap-3 px-4 py-3 text-xs transition hover:bg-white/55 dark:hover:bg-white/[0.04]"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/18 dark:text-[#64D2FF]">
                          <FileText className="h-4 w-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                              {file.fileName}
                            </span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium ${
                                file.status === 'parsing'
                                  ? 'bg-[#007AFF]/12 text-[#007AFF] dark:text-[#64D2FF]'
                                  : file.status === 'ready'
                                    ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                                    : file.status === 'keyword-only'
                                      ? 'bg-[#007AFF]/10 text-[#007AFF] dark:text-[#64D2FF]'
                                      : 'bg-red-500/12 text-red-700 dark:text-red-300'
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
                              <span className="text-[11px] text-[#86868B]">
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
                        className="shrink-0 rounded-lg p-1.5 text-[#86868B] transition hover:bg-red-500/10 hover:text-[#FF3B30]"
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
