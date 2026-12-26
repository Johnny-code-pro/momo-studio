import React, { useMemo, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'
import type { Provider } from '../../../types'
import { PROVIDER_PRESETS } from '../../../utils/providerPresets'

const FEATURED_KEYS = ['deepseek', 'openai', 'siliconflow', 'qwen', 'moonshot', 'ollama']
const DISMISS_KEY = 'momo_onboarding_dismissed_v1'

export function OnboardingModal(): React.JSX.Element | null {
  const { initialized, providers, saveProvider } = useAppStore(
    useShallow((s) => ({
      initialized: s.initialized,
      providers: s.providers,
      saveProvider: s.saveProvider
    }))
  )
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1'
    } catch {
      return false
    }
  })

  const hasReadyProvider = useMemo(
    () =>
      providers.some((p) =>
        p.type === 'ollama' ? p.models.length > 0 : p.apiKey.trim().length > 0
      ),
    [providers]
  )

  const featured = useMemo(
    () => PROVIDER_PRESETS.filter((p) => FEATURED_KEYS.includes(p.key)),
    []
  )

  const [selectedKey, setSelectedKey] = useState<string>('deepseek')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [errMsg, setErrMsg] = useState('')

  if (!initialized || dismissed || hasReadyProvider) return null

  const preset = featured.find((p) => p.key === selectedKey) ?? featured[0]

  const handleClose = (): void => {
    try {
      localStorage.setItem(DISMISS_KEY, '1')
    } catch {
      // ignore
    }
    setDismissed(true)
  }

  const handleFinish = async (): Promise<void> => {
    if (!preset) return
    if (preset.type !== 'ollama' && !apiKey.trim()) {
      setErrMsg('请先粘贴你的 API Key')
      return
    }
    setBusy(true)
    setErrMsg('')
    try {
      const test = await window.api.testConnection({
        baseURL: preset.baseURL,
        apiKey: apiKey.trim(),
        type: preset.type
      })
      if (!test.ok) {
        setErrMsg(test.message || '连接校验失败，请检查 Key 或网络')
        return
      }
      const fetched = await window.api.fetchModels({
        baseURL: preset.baseURL,
        apiKey: apiKey.trim(),
        type: preset.type
      })
      const models = fetched.ok && fetched.models.length > 0 ? fetched.models : [...preset.models]
      const provider: Provider = {
        id: `prov_${Date.now()}`,
        name: preset.name,
        type: preset.type,
        baseURL: preset.baseURL,
        apiKey: apiKey.trim(),
        models
      }
      await saveProvider(provider)
      handleClose()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-2xl dark:border-white/10 dark:bg-[#1C1C1F]">
        <div className="flex items-center justify-between border-b border-zinc-200 px-6 py-4 dark:border-white/[0.08]">
          <div>
            <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
              欢迎使用 MoMo Studio
            </h2>
            <p className="mt-0.5 text-[13px] text-zinc-500 dark:text-zinc-400">
              连接你的模型服务商即可开始对话，密钥仅加密保存在本机
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-100 hover:text-zinc-700 dark:hover:bg-white/10"
            title="稍后在设置中配置"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-6">
          <div>
            <label className="mb-2 block text-[13px] font-medium text-zinc-700 dark:text-zinc-300">
              1. 选择常用服务商
            </label>
            <div className="grid grid-cols-3 gap-2">
              {featured.map((item) => {
                const active = item.key === selectedKey
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => {
                      setSelectedKey(item.key)
                      setErrMsg('')
                    }}
                    className={`rounded-xl border px-3 py-2.5 text-left text-[13px] font-medium transition ${
                      active
                        ? 'border-zinc-900 bg-zinc-900 text-white dark:border-zinc-100 dark:bg-zinc-100 dark:text-zinc-900'
                        : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 dark:border-white/10 dark:bg-[#232327] dark:text-zinc-200 dark:hover:bg-white/[0.08]'
                    }`}
                  >
                    {item.name}
                  </button>
                )
              })}
            </div>
          </div>

          {preset && preset.type !== 'ollama' && (
            <div>
              <label className="mb-1.5 block text-[13px] font-medium text-zinc-700 dark:text-zinc-300">
                2. 粘贴 {preset.name} API Key
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                className="w-full rounded-xl border border-zinc-300 bg-white px-3.5 py-2.5 font-mono text-sm text-zinc-900 focus:border-zinc-900 focus:outline-none dark:border-white/15 dark:bg-[#141416] dark:text-zinc-100 dark:focus:border-zinc-300 select-text"
              />
            </div>
          )}

          {errMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-[13px] text-red-700 dark:border-red-900/50 dark:bg-red-950/40 dark:text-red-300">
              {errMsg}
            </div>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-zinc-200 bg-zinc-50 px-6 py-3.5 dark:border-white/[0.08] dark:bg-[#161618]">
          <button
            type="button"
            onClick={handleClose}
            className="text-[13px] text-zinc-500 hover:text-zinc-800 dark:text-zinc-400 dark:hover:text-zinc-200"
          >
            稍后再配
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleFinish()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-zinc-900 px-5 py-2 text-sm font-medium text-white transition hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
            {busy ? '正在校验...' : '连接并开始使用'}
          </button>
        </div>
      </div>
    </div>
  )
}
