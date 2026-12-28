import React, { useEffect, useMemo, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'
import type { ReasoningEffort } from '../../../types'
import { isEmbeddingOrRerankModel } from '../../../utils/providerPresets'
import { normalizeReasoningEffort, REASONING_EFFORT_OPTIONS } from '../../../utils/reasoning'
import { BookIcon, FolderIcon, PlugIcon, SparklesIcon, WrenchIcon } from './Icons'

const PRESET_EMOJIS = ['🤖', '🐱', '📐', '💻', '✍️', '🧠', '🦊', '🚀', '📚', '🎯']

export function AssistantModal(): React.JSX.Element | null {
  const isAssistantModalOpen = useAppStore((s) => s.isAssistantModalOpen)
  if (!isAssistantModalOpen) return null
  return <AssistantModalBody />
}

function AssistantModalBody(): React.JSX.Element {
  const {
    editingAssistantId,
    assistants,
    providers,
    knowledgeBases,
    mcpServers,
    skills,
    systemPaths,
    closeAssistantModal,
    createAssistant,
    updateAssistant
  } = useAppStore(
    useShallow((s) => ({
      editingAssistantId: s.editingAssistantId,
      assistants: s.assistants,
      providers: s.providers,
      knowledgeBases: s.knowledgeBases,
      mcpServers: s.mcpServers,
      skills: s.skills,
      systemPaths: s.systemPaths,
      closeAssistantModal: s.closeAssistantModal,
      createAssistant: s.createAssistant,
      updateAssistant: s.updateAssistant
    }))
  )
  const isAssistantModalOpen = true

  const editingTarget = useMemo(
    () => assistants.find((a) => a.id === editingAssistantId) ?? null,
    [assistants, editingAssistantId]
  )

  const [name, setName] = useState('')
  const [avatar, setAvatar] = useState('🤖')
  const [systemPrompt, setSystemPrompt] = useState('')
  const [providerId, setProviderId] = useState('')
  const [modelId, setModelId] = useState('')
  const [temperature, setTemperature] = useState(0.7)
  const [topP, setTopP] = useState(1.0)
  const [contextCount, setContextCount] = useState(40)
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('medium')
  const [toolsEnabled, setToolsEnabled] = useState(false)
  const [workspacePaths, setWorkspacePaths] = useState<string[]>([])
  const [manualWorkspaceInput, setManualWorkspaceInput] = useState('')
  const [allowShell, setAllowShell] = useState(false)
  const [kbEnabled, setKbEnabled] = useState(false)
  const [kbIds, setKbIds] = useState<string[]>([])
  const [kbTopK, setKbTopK] = useState(5)
  const [mcpServerIds, setMcpServerIds] = useState<string[]>([])
  const [skillIds, setSkillIds] = useState<string[]>([])

  useEffect(() => {
    if (!isAssistantModalOpen) return
    if (editingTarget) {
      setName(editingTarget.name)
      setAvatar(editingTarget.avatar)
      setSystemPrompt(editingTarget.systemPrompt)
      setProviderId(editingTarget.providerId)
      setModelId(editingTarget.modelId)
      setTemperature(editingTarget.temperature)
      setTopP(editingTarget.topP)
      setContextCount(editingTarget.contextCount || 40)
      setReasoningEffort(normalizeReasoningEffort(editingTarget.reasoningEffort))
      setToolsEnabled(Boolean(editingTarget.toolsEnabled))
      const mergedWs = Array.from(
        new Set(
          [
            ...(Array.isArray(editingTarget.workspacePaths) ? editingTarget.workspacePaths : []),
            ...(editingTarget.workspacePath ? [editingTarget.workspacePath] : [])
          ]
            .map((p) => p.trim())
            .filter((p) => p.length > 0)
        )
      )
      setWorkspacePaths(mergedWs)
      setManualWorkspaceInput('')
      setAllowShell(Boolean(editingTarget.allowShell))
      setKbEnabled(Boolean(editingTarget.kbEnabled))
      setKbIds(Array.isArray(editingTarget.kbIds) ? editingTarget.kbIds : [])
      setKbTopK(editingTarget.kbTopK ?? 5)
      setMcpServerIds(Array.isArray(editingTarget.mcpServerIds) ? editingTarget.mcpServerIds : [])
      setSkillIds(Array.isArray(editingTarget.skillIds) ? editingTarget.skillIds : [])
    } else {
      const preferredProvider =
        providers.find((p) => p.type !== 'ollama' && p.apiKey.trim().length > 0) ??
        providers.find((p) => p.models.length > 0) ??
        providers[0]
      const preferredChatModels = (preferredProvider?.models ?? []).filter(
        (m) => !isEmbeddingOrRerankModel(m)
      )
      const defaultDir = systemPaths.defaultWorkspace || systemPaths.desktop
      setName('')
      setAvatar('✨')
      setSystemPrompt('')
      setProviderId(preferredProvider?.id ?? '')
      setModelId(preferredChatModels[0] ?? '')
      setTemperature(0.7)
      setTopP(1.0)
      setContextCount(40)
      setReasoningEffort('medium')
      setToolsEnabled(true)
      setWorkspacePaths(defaultDir ? [defaultDir] : [])
      setManualWorkspaceInput('')
      setAllowShell(false)
      setKbEnabled(false)
      setKbIds([])
      setKbTopK(5)
      setMcpServerIds([])
      setSkillIds([])
    }
  }, [isAssistantModalOpen, editingTarget, providers, systemPaths.defaultWorkspace, systemPaths.desktop])

  const selectedProvider = providers.find((p) => p.id === providerId)
  const availableModels = (selectedProvider?.models ?? []).filter((m) => !isEmbeddingOrRerankModel(m))

  const handleProviderChange = (nextProviderId: string): void => {
    setProviderId(nextProviderId)
    const nextProvider = providers.find((p) => p.id === nextProviderId)
    const nextChatModels = (nextProvider?.models ?? []).filter((m) => !isEmbeddingOrRerankModel(m))
    if (nextChatModels.length > 0 && !nextChatModels.includes(modelId)) {
      setModelId(nextChatModels[0])
    }
  }

  const handleAddWorkspaceFromDialog = async (): Promise<void> => {
    const picked = await window.api.selectDirectory()
    if (picked) {
      setWorkspacePaths((prev) => Array.from(new Set([...prev, picked.trim()])))
    }
  }

  const handleAddWorkspaceManual = (): void => {
    const trimmed = manualWorkspaceInput.trim()
    if (!trimmed) return
    setWorkspacePaths((prev) => Array.from(new Set([...prev, trimmed])))
    setManualWorkspaceInput('')
  }

  const handleRemoveWorkspace = (target: string): void => {
    setWorkspacePaths((prev) => prev.filter((p) => p !== target))
  }

  const toggleItem = (
    setter: React.Dispatch<React.SetStateAction<string[]>>,
    id: string
  ): void => {
    setter((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  const handleSubmit = async (e: React.FormEvent): Promise<void> => {
    e.preventDefault()
    const payload = {
      name: name.trim() || (editingTarget ? '未命名助手' : '新助手'),
      avatar: avatar.trim() || '🤖',
      systemPrompt,
      providerId,
      modelId: modelId.trim(),
      temperature,
      topP,
      contextCount,
      reasoningEffort,
      toolsEnabled,
      workspacePath: workspacePaths[0] ?? '',
      workspacePaths,
      allowShell: toolsEnabled ? allowShell : false,
      kbEnabled,
      kbIds,
      kbTopK: Math.max(1, Math.min(20, Math.floor(kbTopK) || 5)),
      mcpServerIds,
      skillIds
    }

    if (editingTarget) {
      await updateAssistant({
        ...editingTarget,
        ...payload
      })
    } else {
      await createAssistant(payload)
    }
    closeAssistantModal()
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-md">
      <div className="apple-glass-modal w-full max-w-2xl overflow-hidden rounded-[22px]">
        <div className="flex items-center justify-between border-b border-black/[0.06] px-5 py-3.5 dark:border-white/[0.08]">
          <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
            {editingTarget ? '编辑助手' : '新建助手'}
          </h2>
          <button
            type="button"
            onClick={closeAssistantModal}
            className="rounded-full px-2 py-1 text-sm text-zinc-500 hover:bg-black/[0.06] dark:hover:bg-white/10"
          >
            ✕
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="max-h-[84vh] overflow-y-auto p-5 space-y-4">
          <div className="grid grid-cols-12 gap-3">
            <div className="col-span-3">
              <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                头像 Emoji
              </label>
              <input
                type="text"
                value={avatar}
                onChange={(e) => setAvatar(e.target.value)}
                className="apple-input w-full rounded-xl px-3 py-2 text-center text-lg"
                maxLength={4}
              />
            </div>
            <div className="col-span-9">
              <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                助手名称
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：MoMo 全能 Agent / 文档问答助手 / 猫咪助手"
                className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                required
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => setAvatar(emoji)}
                className={`h-8 w-8 rounded-xl text-base transition ${
                  avatar === emoji
                    ? 'bg-[#007AFF]/15 ring-2 ring-[#007AFF] dark:bg-[#0A84FF]/25 dark:ring-[#0A84FF]'
                    : 'bg-black/[0.045] hover:bg-black/[0.09] dark:bg-white/[0.06] dark:hover:bg-white/[0.12]'
                }`}
              >
                {emoji}
              </button>
            ))}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
              系统提示词（System Prompt）
            </label>
            <textarea
              value={systemPrompt}
              onChange={(e) => setSystemPrompt(e.target.value)}
              rows={3}
              placeholder="设定角色风格与规则，例如：你是猫咪，每句话结尾加喵"
              className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                绑定服务商
              </label>
              <select
                value={providerId}
                onChange={(e) => handleProviderChange(e.target.value)}
                className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7]"
              >
                <option value="">-- 请选择服务商 --</option>
                {providers.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                绑定模型 ID
              </label>
              {availableModels.length > 0 ? (
                <div className="space-y-1.5">
                  <select
                    value={availableModels.includes(modelId) ? modelId : '__custom__'}
                    onChange={(e) => {
                      if (e.target.value !== '__custom__') {
                        setModelId(e.target.value)
                      }
                    }}
                    className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7]"
                  >
                    {availableModels.map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                    <option value="__custom__">自定义输入...</option>
                  </select>
                  {!availableModels.includes(modelId) && (
                    <input
                      type="text"
                      value={modelId}
                      onChange={(e) => setModelId(e.target.value)}
                      placeholder="手动输入模型 ID"
                      className="apple-input w-full rounded-xl px-3 py-1.5 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                    />
                  )}
                </div>
              ) : (
                <input
                  type="text"
                  value={modelId}
                  onChange={(e) => setModelId(e.target.value)}
                  placeholder="例如 deepseek-v4-pro"
                  className="apple-input w-full rounded-xl px-3 py-2 text-sm text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                />
              )}
            </div>
          </div>

          <div className="grid grid-cols-3 gap-4 rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div>
              <label className="mb-1 flex justify-between text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                <span>Temperature</span>
                <span className="font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {temperature.toFixed(1)}
                </span>
              </label>
              <input
                type="range"
                min={0}
                max={2}
                step={0.1}
                value={temperature}
                onChange={(e) => setTemperature(Number(e.target.value))}
                className="w-full accent-[#007AFF]"
              />
            </div>

            <div>
              <label className="mb-1 flex justify-between text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                <span>Top P</span>
                <span className="font-mono text-[#1D1D1F] dark:text-[#F5F5F7]">
                  {topP.toFixed(2)}
                </span>
              </label>
              <input
                type="range"
                min={0.05}
                max={1}
                step={0.05}
                value={topP}
                onChange={(e) => setTopP(Number(e.target.value))}
                className="w-full accent-[#007AFF]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                上下文条数 (contextCount)
              </label>
              <input
                type="number"
                min={1}
                max={100}
                value={contextCount}
                onChange={(e) => setContextCount(Math.max(1, Math.min(100, Number(e.target.value) || 40)))}
                className="apple-input w-full rounded-xl px-2.5 py-1 text-sm text-[#1D1D1F] dark:text-[#F5F5F7]"
              />
            </div>

            <div className="col-span-3 border-t border-black/[0.06] pt-3 dark:border-white/[0.07]">
              <div className="mb-1.5 flex items-center justify-between text-xs">
                <span className="font-medium text-[#515154] dark:text-[#D1D1D6]">
                  默认思考强度（原生参数 + 深度规划引导）
                </span>
                <span className="text-[11px] text-[#86868B]">也可在对话框底部随时一键切换</span>
              </div>
              <div className="apple-segmented grid grid-cols-4 gap-1 rounded-xl p-1">
                {REASONING_EFFORT_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setReasoningEffort(opt.value)}
                    className={`rounded-lg py-1.5 text-xs font-medium transition ${
                      reasoningEffort === opt.value
                        ? 'apple-btn-primary'
                        : 'text-[#515154] hover:text-[#1D1D1F] dark:text-[#AEAEB2] dark:hover:text-[#F5F5F7]'
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Skills 技能挂载 */}
          <div className="rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 space-y-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center gap-2">
              <SparklesIcon className="h-4 w-4 text-[#007AFF] dark:text-[#64D2FF]" />
              <div>
                <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  常驻挂载技能（Skills，已选 {skillIds.length}）
                </div>
                <div className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                  勾选后每次对话自动生效；对话时也可直接输入 <code className="font-mono">/技能名</code> 临时触发。
                </div>
              </div>
            </div>

            {skills.length === 0 ? (
              <div className="text-xs text-[#86868B]">暂无技能，请到左侧「Skills」页面新建或导入。</div>
            ) : (
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {skills.map((s) => {
                  const checked = skillIds.includes(s.id)
                  return (
                    <label
                      key={s.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition ${
                        checked
                          ? 'border-[#007AFF]/45 bg-[#007AFF]/12 text-[#007AFF] dark:border-[#0A84FF]/45 dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]'
                          : 'border-black/[0.08] bg-white/70 text-[#3A3A3C] hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-[#E5E5EA]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(setSkillIds, s.id)}
                        className="h-3.5 w-3.5 accent-[#007AFF]"
                      />
                      <span className="font-mono">/{s.name}</span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          {/* MCP 服务绑定 */}
          <div className="rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 space-y-2.5 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center gap-2">
              <PlugIcon className="h-4 w-4 text-[#007AFF] dark:text-[#64D2FF]" />
              <div>
                <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                  绑定 MCP 工具服务（已选 {mcpServerIds.length}）
                </div>
                <div className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                  勾选后模型可调用外部 MCP 工具（默认受主进程确认弹窗保护）。
                </div>
              </div>
            </div>

            {mcpServers.length === 0 ? (
              <div className="text-xs text-[#86868B]">暂无 MCP 服务，请先在左侧「MCP 服务」页面配置。</div>
            ) : (
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto">
                {mcpServers.map((srv) => {
                  const checked = mcpServerIds.includes(srv.id)
                  return (
                    <label
                      key={srv.id}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition ${
                        checked
                          ? 'border-[#007AFF]/45 bg-[#007AFF]/12 text-[#007AFF] dark:border-[#0A84FF]/45 dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]'
                          : 'border-black/[0.08] bg-white/70 text-[#3A3A3C] hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-[#E5E5EA]'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItem(setMcpServerIds, srv.id)}
                        className="h-3.5 w-3.5 accent-[#007AFF]"
                      />
                      <span>{srv.name}</span>
                      <span className="text-[10px] text-[#86868B]">
                        ({srv.cachedTools?.length ?? 0} 工具)
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </div>

          {/* Phase 3：本地知识库 RAG 绑定 */}
          <div className="rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 space-y-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <BookIcon className="h-4 w-4 text-[#007AFF] dark:text-[#64D2FF]" />
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    知识库检索增强（RAG）
                  </div>
                  <div className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    开启后提问前自动检索所选知识库 TopK 片段并注入上下文（关闭不触发任何检索）。
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={kbEnabled}
                onChange={(e) => setKbEnabled(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-[#007AFF]"
              />
            </div>

            {kbEnabled && (
              <div className="space-y-2.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                    勾选绑定的知识库（可多选）
                  </span>
                  <div className="flex items-center gap-1.5 text-xs">
                    <span className="text-[#6E6E73] dark:text-[#98989D]">TopK：</span>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={kbTopK}
                      onChange={(e) => setKbTopK(Math.max(1, Math.min(20, Number(e.target.value) || 5)))}
                      className="apple-input w-16 rounded-lg px-2 py-0.5 text-xs text-[#1D1D1F] dark:text-[#F5F5F7]"
                    />
                  </div>
                </div>

                {knowledgeBases.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-black/[0.1] bg-white/50 p-2.5 text-xs text-[#6E6E73] dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-[#98989D]">
                    暂无知识库，请先点击最左侧导航栏的「知识库」图标创建并导入文档。
                  </div>
                ) : (
                  <div className="flex max-h-28 flex-wrap gap-2 overflow-y-auto">
                    {knowledgeBases.map((kb) => {
                      const checked = kbIds.includes(kb.id)
                      return (
                        <label
                          key={kb.id}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs transition ${
                            checked
                              ? 'border-[#007AFF]/45 bg-[#007AFF]/12 text-[#007AFF] dark:border-[#0A84FF]/45 dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]'
                              : 'border-black/[0.08] bg-white/70 text-[#3A3A3C] hover:bg-white dark:border-white/[0.09] dark:bg-white/[0.05] dark:text-[#E5E5EA]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleItem(setKbIds, kb.id)}
                            className="h-3.5 w-3.5 accent-[#007AFF]"
                          />
                          <span>{kb.name}</span>
                        </label>
                      )
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Phase 2：本地工具调用权限配置 */}
          <div className="rounded-2xl border border-black/[0.07] bg-white/55 p-3.5 space-y-3 dark:border-white/[0.08] dark:bg-white/[0.04]">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <WrenchIcon className="h-4 w-4 text-[#007AFF] dark:text-[#64D2FF]" />
                <div>
                  <div className="text-xs font-semibold text-[#1D1D1F] dark:text-[#F5F5F7]">
                    本地干活能力（Tool Calling）
                  </div>
                  <div className="text-[11px] text-[#6E6E73] dark:text-[#98989D]">
                    开启后可在授权目录内查/写/改文件；写文件、改文件与执行命令默认弹窗确认。
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={toolsEnabled}
                onChange={(e) => setToolsEnabled(e.target.checked)}
                className="h-4 w-4 cursor-pointer accent-[#007AFF]"
              />
            </div>

            {toolsEnabled && (
              <div className="space-y-2.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.07]">
                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-medium text-[#515154] dark:text-[#D1D1D6]">
                      授权工作区文件夹（支持绑定多个，默认仅允许访问这些目录）
                    </label>
                    <button
                      type="button"
                      onClick={() => void handleAddWorkspaceFromDialog()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-black/[0.08] bg-white/75 px-2.5 py-1 text-[11px] font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                    >
                      <FolderIcon className="h-3.5 w-3.5 text-[#007AFF] dark:text-[#64D2FF]" />
                      + 添加文件夹
                    </button>
                  </div>

                  {workspacePaths.length > 0 ? (
                    <div className="mb-2 space-y-1">
                      {workspacePaths.map((dir, idx) => (
                        <div
                          key={dir}
                          className="flex items-center justify-between gap-2 rounded-xl border border-black/[0.07] bg-white/70 px-2.5 py-1.5 text-xs dark:border-white/[0.08] dark:bg-white/[0.05]"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            {idx === 0 && (
                              <span className="shrink-0 rounded-md bg-[#007AFF]/12 px-1.5 py-0.5 text-[10px] font-medium text-[#007AFF] dark:bg-[#0A84FF]/20 dark:text-[#64D2FF]">
                                主工作区
                              </span>
                            )}
                            <span className="truncate font-mono text-[11px] text-[#3A3A3C] dark:text-[#E5E5EA]">
                              {dir}
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveWorkspace(dir)}
                            className="shrink-0 text-[#86868B] hover:text-[#FF3B30]"
                            title="移除该工作区"
                          >
                            ✕
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="mb-2 rounded-xl border border-dashed border-black/[0.1] bg-white/50 p-2 text-center text-[11px] text-[#6E6E73] dark:border-white/[0.1] dark:bg-white/[0.03] dark:text-[#98989D]">
                      尚未添加工作区文件夹，请点击右上角「+ 添加文件夹」或在下方粘贴路径。
                    </div>
                  )}

                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={manualWorkspaceInput}
                      onChange={(e) => setManualWorkspaceInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleAddWorkspaceManual()
                        }
                      }}
                      placeholder="也可手动粘贴目录绝对路径并按回车添加"
                      className="apple-input flex-1 rounded-xl px-3 py-1.5 font-mono text-xs text-[#1D1D1F] dark:text-[#F5F5F7] select-text"
                    />
                    <button
                      type="button"
                      onClick={handleAddWorkspaceManual}
                      className="rounded-xl border border-black/[0.08] bg-white/70 px-3 py-1.5 text-xs font-medium text-[#1D1D1F] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#F5F5F7] dark:hover:bg-white/[0.12]"
                    >
                      添加
                    </button>
                  </div>
                </div>

                <label className="flex cursor-pointer items-center gap-2 text-xs text-[#3A3A3C] dark:text-[#E5E5EA]">
                  <input
                    type="checkbox"
                    checked={allowShell}
                    onChange={(e) => setAllowShell(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[#007AFF]"
                  />
                  <span>允许执行终端命令（run_command，支持 python/node/git，执行前弹窗确认）</span>
                </label>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={closeAssistantModal}
              className="rounded-xl border border-black/[0.08] bg-white/65 px-4 py-2 text-sm font-medium text-[#3A3A3C] transition hover:bg-white dark:border-white/[0.1] dark:bg-white/[0.07] dark:text-[#E5E5EA] dark:hover:bg-white/[0.12]"
            >
              取消
            </button>
            <button
              type="submit"
              className="apple-btn-primary rounded-xl px-4 py-2 text-sm font-medium transition"
            >
              {editingTarget ? '保存修改' : '创建助手'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
