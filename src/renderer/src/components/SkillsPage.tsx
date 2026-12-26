import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  ArrowLeft,
  Check,
  FolderSearch,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Upload
} from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type { Skill } from '../../../types'
import { ConfirmDialog } from './ConfirmDialog'

function cleanDisplaySkillDescription(skill: Skill): string {
  const raw = (skill.description || '').trim()
  if (!raw || /^[>|][+-]?$/.test(raw)) {
    const firstLine = (skill.content || '')
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find((l) => l.length > 0)
    return (firstLine || skill.name).slice(0, 100)
  }
  const idx = raw.search(/(?:Triggers?\s+on|Trigger\s+keywords?|触发词)\s*[:：]/i)
  const trimmed = idx > 0 ? raw.slice(0, idx).replace(/[。.；;,\s]+$/, '').trim() : raw
  return trimmed.length > 120 ? `${trimmed.slice(0, 120)}…` : trimmed
}

export function SkillsPage(): React.JSX.Element {
  const { skills, saveSkill, deleteSkill, importSkillsPayload, setActiveView } = useAppStore(
    useShallow((s) => ({
      skills: s.skills,
      saveSkill: s.saveSkill,
      deleteSkill: s.deleteSkill,
      importSkillsPayload: s.importSkillsPayload,
      setActiveView: s.setActiveView
    }))
  )
  const [selectedId, setSelectedId] = useState<string>(skills[0]?.id ?? '')

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [content, setContent] = useState('')
  const [notice, setNotice] = useState<string | null>(null)
  const [pendingDeleteSkill, setPendingDeleteSkill] = useState<Skill | null>(null)

  const selected = skills.find((s) => s.id === selectedId) ?? null

  useEffect(() => {
    if (!selectedId && skills.length > 0) {
      setSelectedId(skills[0].id)
    } else if (selectedId && !skills.some((s) => s.id === selectedId)) {
      setSelectedId(skills[0]?.id ?? '')
    }
  }, [skills, selectedId])

  useEffect(() => {
    if (!selected) return
    setName(selected.name)
    setDescription(selected.description)
    setContent(selected.content)
    setNotice(null)
  }, [selected])

  const handleCreateNew = async (): Promise<void> => {
    const created = await saveSkill({
      name: `my-skill-${skills.length + 1}`,
      description: '自定义技能描述',
      content: '你正在执行自定义技能，请按以下要求完成任务：\n1. \n2. '
    })
    setSelectedId(created.id)
    setNotice('已创建新技能，编辑完成后点击保存。')
  }

  const handleSave = async (): Promise<void> => {
    const saved = await saveSkill({
      id: selected?.id,
      name,
      description,
      content
    })
    setSelectedId(saved.id)
    setNotice(`技能「/${saved.name}」已保存！在对话输入框输入 /${saved.name} 或在助手设置中挂载即可生效。`)
  }

  const handleImportFiles = async (): Promise<void> => {
    const imported = await window.api.importSkillFiles()
    if (imported.length === 0) return
    const count = await importSkillsPayload(imported)
    setNotice(`成功导入 ${count} 个 SKILL.md 技能！`)
  }

  const handleScanLocalSkills = async (): Promise<void> => {
    const imported = await window.api.scanSkillDirectory()
    if (imported.length === 0) {
      setNotice('未在所选目录中扫描到有效的 SKILL.md 文件。')
      return
    }
    const count = await importSkillsPayload(imported)
    setNotice(`成功从本机目录一键同步导入 ${count} 个技能！`)
  }

  return (
    <div className="flex h-full w-full bg-[#F6F7FB] dark:bg-[#0B0F1A]">
      {/* 左侧技能列表 */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200/80 bg-white/95 dark:border-white/[0.06] dark:bg-[#0F1422]">
        <div className="border-b border-slate-200/80 px-4 py-4 dark:border-white/[0.06]">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-sm">
                <Sparkles className="h-5 w-5" />
              </div>
              <div className="min-w-0">
                <h1 className="text-sm font-bold text-slate-900 dark:text-white">技能 Skills</h1>
                <p className="text-[11px] text-slate-400">共 {skills.length} 个技能</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleCreateNew()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-gradient-to-r from-violet-500 to-purple-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:from-violet-600 hover:to-purple-700"
            >
              <Plus className="h-3.5 w-3.5" />
              新建
            </button>
          </div>

          <div className="mt-3 flex gap-1.5">
            <button
              type="button"
              onClick={() => void handleImportFiles()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-slate-200/80 bg-slate-50 px-2 py-1.5 text-[11px] font-medium text-slate-700 transition hover:bg-white hover:text-violet-700 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-slate-200 dark:hover:bg-white/[0.08]"
            >
              <Upload className="h-3.5 w-3.5 shrink-0" />
              导入 SKILL.md
            </button>
            <button
              type="button"
              onClick={() => void handleScanLocalSkills()}
              className="inline-flex flex-1 items-center justify-center gap-1 rounded-xl border border-violet-200/80 bg-violet-50 px-2 py-1.5 text-[11px] font-medium text-violet-700 transition hover:bg-violet-100 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-300 dark:hover:bg-violet-500/20"
              title="自动扫描 ~/.agents/skills 或自选目录"
            >
              <FolderSearch className="h-3.5 w-3.5 shrink-0" />
              扫描本机技能
            </button>
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {skills.map((skill) => {
            const active = skill.id === selectedId
            return (
              <div
                key={skill.id}
                onClick={() => setSelectedId(skill.id)}
                className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition ${
                  active
                    ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-200/80 dark:bg-violet-500/15 dark:text-violet-300 dark:ring-violet-500/30'
                    : 'text-slate-700 hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-white/[0.05]'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <Sparkles
                      className={`h-3.5 w-3.5 shrink-0 ${
                        active
                          ? 'text-violet-600 dark:text-violet-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span className="truncate font-mono text-xs font-semibold">/{skill.name}</span>
                    {skill.builtin && (
                      <span className="shrink-0 rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] text-slate-600 dark:bg-white/[0.08] dark:text-slate-300">
                        内置
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {cleanDisplaySkillDescription(skill)}
                  </div>
                  {skill.keywords && skill.keywords.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {skill.keywords.slice(0, 3).map((kw) => (
                        <span
                          key={kw}
                          className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400"
                        >
                          {kw}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setPendingDeleteSkill(skill)
                  }}
                  className="hidden shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 group-hover:block"
                  title="删除技能"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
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

      {/* 右侧技能编辑器 */}
      <main className="flex-1 overflow-y-auto p-6">
        {!selected ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-400">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-violet-500 to-purple-600 text-white shadow-sm">
              <Sparkles className="h-6 w-6" />
            </div>
            请选择或新建一个 Skill 技能。
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-4">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-violet-500/15 text-violet-600 dark:text-violet-400">
                <Sparkles className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                  /{selected.name}
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
                  兼容通用 SKILL.md 生态：可在对话输入框直接敲{' '}
                  <code className="rounded bg-violet-500/10 px-1.5 py-0.5 font-mono text-[11px] text-violet-700 dark:text-violet-300">
                    /{selected.name} 你的任务
                  </code>{' '}
                  触发，也可在「助手设置」里常驻挂载。
                </p>
                {selected.keywords && selected.keywords.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {selected.keywords.map((kw) => (
                      <span
                        key={kw}
                        className="rounded-md border border-violet-200/70 bg-violet-50/80 px-2 py-0.5 text-[11px] text-violet-700 dark:border-violet-500/25 dark:bg-violet-500/10 dark:text-violet-300"
                      >
                        {kw}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {notice && (
              <div className="flex items-start gap-2 rounded-xl border border-violet-200/80 bg-violet-50 px-4 py-2.5 text-xs text-violet-800 dark:border-violet-500/25 dark:bg-violet-950/30 dark:text-violet-300">
                <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    技能标识（斜杠命令名）
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    简短描述
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  技能规范正文（Markdown）
                </label>
                <textarea
                  value={content}
                  onChange={(e) => setContent(e.target.value)}
                  rows={12}
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs leading-relaxed text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                />
              </div>

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-violet-500 to-purple-600 px-5 py-2 text-sm font-medium text-white shadow-sm transition hover:from-violet-600 hover:to-purple-700"
                >
                  <Save className="h-4 w-4" />
                  保存技能
                </button>
              </div>
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(pendingDeleteSkill)}
        title="删除技能"
        description={`确认删除技能「/${pendingDeleteSkill?.name || ''}」吗？已挂载该技能的助手将自动移除它。`}
        confirmLabel="确认删除"
        danger
        onConfirm={() => {
          if (pendingDeleteSkill) {
            void deleteSkill(pendingDeleteSkill.id)
          }
          setPendingDeleteSkill(null)
        }}
        onCancel={() => setPendingDeleteSkill(null)}
      />
    </div>
  )
}
