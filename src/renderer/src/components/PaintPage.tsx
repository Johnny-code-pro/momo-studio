import React, { useEffect, useMemo, useState } from 'react'
import { ExternalLink, FolderOpen, Image as ImageIcon, Loader2, Settings2, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'
import type { GeneratedImageRecord } from '../../../types'
import { formatFriendlyError } from '../../../utils/errorMessages'
import { getProviderImageModels } from '../../../utils/providerPresets'
import { ConfirmDialog } from './ConfirmDialog'

const SIZES = ['1024x1024', '1792x1024', '1024x1792']

export function PaintPage(): React.JSX.Element {
  const { providers, setActiveView } = useAppStore(
    useShallow((s) => ({ providers: s.providers, setActiveView: s.setActiveView }))
  )

  // 仅筛选真正具备出图能力的已配置服务商（排除空模型 Ollama、Anthropic、无 Key 服务商等）
  const imageCapableEntries = useMemo(() => {
    return providers
      .map((provider) => ({
        provider,
        models: getProviderImageModels(provider)
      }))
      .filter((entry) => entry.models.length > 0)
  }, [providers])

  const [providerId, setProviderId] = useState(imageCapableEntries[0]?.provider.id ?? '')
  const [model, setModel] = useState(imageCapableEntries[0]?.models[0] ?? '')
  const [size, setSize] = useState('1024x1024')
  const [prompt, setPrompt] = useState('')
  const [generating, setGenerating] = useState(false)
  const [error, setError] = useState<{ summary: string; detail?: string } | null>(null)
  const [gallery, setGallery] = useState<GeneratedImageRecord[]>([])
  const [deletingImageId, setDeletingImageId] = useState<string | null>(null)

  const activeEntry = useMemo(
    () => imageCapableEntries.find((e) => e.provider.id === providerId) ?? null,
    [imageCapableEntries, providerId]
  )

  useEffect(() => {
    if (imageCapableEntries.length === 0) {
      setProviderId('')
      setModel('')
      return
    }
    const found = imageCapableEntries.find((e) => e.provider.id === providerId)
    if (!found) {
      setProviderId(imageCapableEntries[0].provider.id)
      setModel(imageCapableEntries[0].models[0] ?? '')
    } else if (!model.trim()) {
      setModel(found.models[0] ?? '')
    }
  }, [imageCapableEntries, providerId, model])

  useEffect(() => {
    void window.api.listGeneratedImages().then(setGallery)
  }, [])

  const hasValidConfig = Boolean(activeEntry && model.trim())

  const handleGenerate = async (): Promise<void> => {
    if (!prompt.trim() || !hasValidConfig || !activeEntry) return
    setGenerating(true)
    setError(null)
    try {
      const res = await window.api.generateImage({
        providerId: activeEntry.provider.id,
        model: model.trim(),
        prompt: prompt.trim(),
        size
      })
      if (!res.ok || !res.record) {
        setError(
          formatFriendlyError(
            res.error || '生成图片失败，请确认所选服务商和模型支持 /images/generations 接口。'
          )
        )
      } else {
        setGallery((prev) => [res.record!, ...prev])
      }
    } finally {
      setGenerating(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    if (!deletingImageId) return
    const targetId = deletingImageId
    setDeletingImageId(null)
    await window.api.deleteGeneratedImage(targetId)
    setGallery((prev) => prev.filter((item) => item.id !== targetId))
  }

  return (
    <div className="flex h-full overflow-hidden bg-transparent">
      {/* 左侧参数控制面板 */}
      <aside className="apple-glass-sidebar flex w-80 shrink-0 flex-col p-5">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#007AFF]/12 text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
            <ImageIcon className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight text-[#1D1D1F] dark:text-[#F5F5F7]">
              AI 绘画工作室
            </h1>
            <p className="text-[11.5px] text-[#6E6E73] dark:text-[#98989D]">
              兼容 OpenAI / 硅基流动 Flux / 智谱绘图
            </p>
          </div>
        </div>

        <div className="mt-5 flex-1 space-y-4 overflow-y-auto pr-0.5">
          {imageCapableEntries.length === 0 && (
            <div className="rounded-2xl border border-amber-300/70 bg-amber-50/85 p-3.5 text-xs leading-relaxed text-amber-900 dark:border-amber-500/30 dark:bg-amber-950/35 dark:text-amber-200">
              <div className="font-semibold">尚未配置支持出图的服务商</div>
              <p className="mt-1 opacity-90">
                请先在设置中配置支持出图的服务商与模型（如 OpenAI、硅基流动 SiliconFlow、智谱清言，或在已配置的中转站中添加 FLUX / dall-e-3 等生图模型）。
              </p>
              <button
                type="button"
                onClick={() => setActiveView('settings')}
                className="apple-btn-primary mt-2.5 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition"
              >
                <Settings2 className="h-3.5 w-3.5" />
                前往设置配置
              </button>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
              绘图服务商
            </label>
            <select
              value={providerId}
              disabled={imageCapableEntries.length === 0}
              onChange={(e) => {
                const nextId = e.target.value
                setProviderId(nextId)
                const nextEntry = imageCapableEntries.find((item) => item.provider.id === nextId)
                setModel(nextEntry?.models[0] ?? '')
              }}
              className="apple-input w-full rounded-xl px-3 py-2 text-xs text-[#1D1D1F] disabled:opacity-50 dark:text-[#F5F5F7]"
            >
              {imageCapableEntries.length === 0 ? (
                <option value="">请先在设置中配置支持出图的服务商</option>
              ) : (
                imageCapableEntries.map(({ provider }) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))
              )}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
              生图模型 ID
            </label>
            <input
              value={model}
              disabled={imageCapableEntries.length === 0}
              onChange={(e) => setModel(e.target.value)}
              placeholder="请先选择支持出图的服务商"
              className="apple-input w-full rounded-xl px-3 py-2 font-mono text-xs text-[#1D1D1F] disabled:opacity-50 dark:text-[#F5F5F7] select-text"
            />
            {activeEntry && activeEntry.models.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {activeEntry.models.map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setModel(m)}
                    className={`rounded-lg px-2 py-0.5 font-mono text-[10.5px] transition ${
                      model === m
                        ? 'apple-btn-primary'
                        : 'border border-black/[0.06] bg-white/65 text-[#515154] hover:border-[#007AFF]/40 hover:text-[#007AFF] dark:border-white/[0.08] dark:bg-white/[0.06] dark:text-[#D1D1D6]'
                    }`}
                  >
                    {m.split('/').pop()}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
              画面比例
            </label>
            <div className="apple-segmented grid grid-cols-3 gap-1 rounded-xl p-1">
              {SIZES.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setSize(s)}
                  className={`rounded-lg py-1.5 font-mono text-[11px] transition ${
                    size === s
                      ? 'bg-white font-semibold text-[#007AFF] shadow-sm dark:bg-[#2C2C2E] dark:text-[#64D2FF]'
                      : 'text-[#6E6E73] hover:text-[#1D1D1F] dark:text-[#98989D] dark:hover:text-[#F5F5F7]'
                  }`}
                >
                  {s}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
              画面提示词 (Prompt)
            </label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={5}
              placeholder="描述你想创作的画面，例如：极简磨砂玻璃质感的桌面摆件，柔和日光与细腻光影，高清晰度..."
              className="apple-input w-full resize-none rounded-xl p-3 text-xs leading-relaxed text-[#1D1D1F] placeholder-[#86868B] dark:text-[#F5F5F7] dark:placeholder-[#8E8E93] select-text"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-red-200/80 bg-red-50/90 p-3 text-xs text-red-700 dark:border-red-500/30 dark:bg-red-950/45 dark:text-red-300">
              <div>{error.summary}</div>
              {error.detail && (
                <details className="mt-1.5">
                  <summary className="cursor-pointer text-[11px] opacity-80">查看原始错误详情</summary>
                  <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[11px] opacity-80">
                    {error.detail}
                  </pre>
                </details>
              )}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={generating || !prompt.trim() || !hasValidConfig}
          className="apple-btn-primary mt-4 flex w-full items-center justify-center gap-2 rounded-xl py-2.5 text-[13.5px] font-semibold transition disabled:cursor-not-allowed disabled:opacity-40"
        >
          {generating ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              正在绘制中...
            </>
          ) : (
            <>
              <Wand2 className="h-4 w-4" />
              立即生成图像
            </>
          )}
        </button>
      </aside>

      {/* 右侧画廊 */}
      <main className="apple-glass-canvas flex-1 overflow-y-auto p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
            本地作品画廊 ({gallery.length})
          </h2>
          <span className="text-xs text-[#86868B] dark:text-[#98989D]">
            所有生成作品自动保存为 PNG 至本地数据目录
          </span>
        </div>

        {gallery.length === 0 ? (
          <div className="apple-glass-card flex h-[72%] flex-col items-center justify-center rounded-3xl border-dashed p-8 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#007AFF]/10 text-[#007AFF] dark:bg-[#0A84FF]/18 dark:text-[#64D2FF]">
              <Sparkles className="h-6 w-6" />
            </div>
            <div className="text-[15px] font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
              还没有绘画作品
            </div>
            <p className="mt-1.5 max-w-md text-[13.5px] text-[#6E6E73] dark:text-[#98989D]">
              在左侧选择支持绘图的模型（如 FLUX.1-schnell、DALL-E 3 等），输入画面描述即可生成。
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {gallery.map((item) => (
              <div
                key={item.id}
                className="apple-glass-card group overflow-hidden rounded-2xl transition duration-200 hover:-translate-y-0.5 hover:shadow-lg"
              >
                <div className="relative aspect-square overflow-hidden bg-black/10 dark:bg-black/40">
                  <img
                    src={item.dataUrl}
                    alt={item.prompt}
                    className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                  />
                  <div className="absolute right-2.5 top-2.5 flex gap-1.5 opacity-0 transition group-hover:opacity-100">
                    <button
                      type="button"
                      onClick={() => void window.api.openLocalPath(item.filePath)}
                      className="rounded-xl bg-black/55 p-1.5 text-white backdrop-blur-md transition hover:bg-[#007AFF]"
                      title="查看原图"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void window.api.showItemInFolder(item.filePath)}
                      className="rounded-xl bg-black/55 p-1.5 text-white backdrop-blur-md transition hover:bg-[#007AFF]"
                      title="打开所在文件夹"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeletingImageId(item.id)}
                      className="rounded-xl bg-black/55 p-1.5 text-white backdrop-blur-md transition hover:bg-[#FF3B30]"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="p-3.5">
                  <p className="line-clamp-2 text-[12.5px] leading-relaxed text-[#1D1D1F] dark:text-[#F5F5F7]">
                    {item.prompt}
                  </p>
                  <div className="mt-2 flex items-center justify-between font-mono text-[10.5px] text-[#86868B] dark:text-[#98989D]">
                    <span className="truncate">{item.model}</span>
                    <span>{item.size}</span>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(deletingImageId)}
        title="删除生成图片"
        description="确认删除这张本地生成的 PNG 图片吗？删除后无法恢复。"
        confirmLabel="确认删除"
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeletingImageId(null)}
      />
    </div>
  )
}
