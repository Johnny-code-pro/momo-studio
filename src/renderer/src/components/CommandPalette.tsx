import React, { useEffect, useMemo, useState } from 'react'
import {
  BookOpen,
  Bot,
  FolderOpen,
  Image as ImageIcon,
  Languages,
  MessageSquare,
  Moon,
  Plug,
  Plus,
  Rocket,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Store,
  Sun,
  Zap
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'

interface CommandItem {
  id: string
  group: string
  title: string
  subtitle?: string
  icon: React.ReactNode
  onSelect: () => void
}

export function CommandPalette(): React.JSX.Element | null {
  const isCommandPaletteOpen = useAppStore((s) => s.isCommandPaletteOpen)
  const setCommandPaletteOpen = useAppStore((s) => s.setCommandPaletteOpen)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setCommandPaletteOpen(!useAppStore.getState().isCommandPaletteOpen)
      } else if (e.key === 'Escape' && useAppStore.getState().isCommandPaletteOpen) {
        setCommandPaletteOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [setCommandPaletteOpen])

  if (!isCommandPaletteOpen) return null
  return <CommandPaletteBody />
}

function CommandPaletteBody(): React.JSX.Element {
  const {
    setCommandPaletteOpen,
    assistants,
    topics,
    theme,
    setTheme,
    setPermissionMode,
    setActiveView,
    selectAssistant,
    selectTopic,
    createTopic
  } = useAppStore(
    useShallow((s) => ({
      setCommandPaletteOpen: s.setCommandPaletteOpen,
      assistants: s.assistants,
      topics: s.topics,
      theme: s.theme,
      setTheme: s.setTheme,
      setPermissionMode: s.setPermissionMode,
      setActiveView: s.setActiveView,
      selectAssistant: s.selectAssistant,
      selectTopic: s.selectTopic,
      createTopic: s.createTopic
    }))
  )

  const [query, setQuery] = useState('')

  const items = useMemo<CommandItem[]>(() => {
    const closeAnd = (fn: () => void) => () => {
      setCommandPaletteOpen(false)
      fn()
    }

    const list: CommandItem[] = [
      {
        id: 'act-new-topic',
        group: '快捷操作',
        title: '新建对话话题',
        subtitle: '在当前助手下开启全新上下文',
        icon: <Plus className="h-4 w-4 text-indigo-500" />,
        onSelect: closeAnd(() => void createTopic())
      },
      {
        id: 'act-perm-review',
        group: '权限模式',
        title: '切换到「审核模式」',
        subtitle: '写文件/生成 PPT/跑命令前弹窗审核',
        icon: <ShieldCheck className="h-4 w-4 text-emerald-500" />,
        onSelect: closeAnd(() => void setPermissionMode('review'))
      },
      {
        id: 'act-perm-auto',
        group: '权限模式',
        title: '切换到「自动模式」',
        subtitle: '工作区与桌面内操作全自动执行',
        icon: <Zap className="h-4 w-4 text-indigo-500" />,
        onSelect: closeAnd(() => void setPermissionMode('auto'))
      },
      {
        id: 'act-perm-full',
        group: '权限模式',
        title: '切换到「全自动模式」',
        subtitle: '放手掌柜：自主执行全流程任务',
        icon: <Rocket className="h-4 w-4 text-amber-500" />,
        onSelect: closeAnd(() => void setPermissionMode('full-auto'))
      },
      {
        id: 'act-theme',
        group: '快捷操作',
        title: theme === 'dark' ? '切换为浅色主题' : '切换为深色主题',
        icon:
          theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400" />
          ) : (
            <Moon className="h-4 w-4 text-indigo-500" />
          ),
        onSelect: closeAnd(() => setTheme(theme === 'dark' ? 'light' : 'dark'))
      },
      {
        id: 'nav-chat',
        group: '功能模块',
        title: '智能对话',
        icon: <MessageSquare className="h-4 w-4 text-blue-500" />,
        onSelect: closeAnd(() => setActiveView('chat'))
      },
      {
        id: 'nav-market',
        group: '功能模块',
        title: '助手市场（一键添加专业 Agent）',
        icon: <Store className="h-4 w-4 text-pink-500" />,
        onSelect: closeAnd(() => setActiveView('market'))
      },
      {
        id: 'nav-translate',
        group: '功能模块',
        title: 'AI 翻译工作台',
        icon: <Languages className="h-4 w-4 text-cyan-500" />,
        onSelect: closeAnd(() => setActiveView('translate'))
      },
      {
        id: 'nav-paint',
        group: '功能模块',
        title: 'AI 绘画工作室',
        icon: <ImageIcon className="h-4 w-4 text-rose-500" />,
        onSelect: closeAnd(() => setActiveView('paint'))
      },
      {
        id: 'nav-kb',
        group: '功能模块',
        title: '本地知识库 RAG',
        icon: <BookOpen className="h-4 w-4 text-indigo-500" />,
        onSelect: closeAnd(() => setActiveView('knowledge'))
      },
      {
        id: 'nav-mcp',
        group: '功能模块',
        title: 'MCP 工具扩展',
        icon: <Plug className="h-4 w-4 text-teal-500" />,
        onSelect: closeAnd(() => setActiveView('mcp'))
      },
      {
        id: 'nav-skills',
        group: '功能模块',
        title: 'Skills 技能中心',
        icon: <Sparkles className="h-4 w-4 text-violet-500" />,
        onSelect: closeAnd(() => setActiveView('skills'))
      },
      {
        id: 'nav-files',
        group: '功能模块',
        title: '文件与产出物中心',
        icon: <FolderOpen className="h-4 w-4 text-amber-500" />,
        onSelect: closeAnd(() => setActiveView('files'))
      },
      {
        id: 'nav-settings',
        group: '功能模块',
        title: '系统与服务商设置',
        icon: <Settings className="h-4 w-4 text-slate-500" />,
        onSelect: closeAnd(() => setActiveView('settings'))
      }
    ]

    for (const asst of assistants) {
      list.push({
        id: `asst-${asst.id}`,
        group: '我的助手',
        title: `${asst.avatar} ${asst.name}`,
        subtitle: asst.modelId || '未选模型',
        icon: <Bot className="h-4 w-4 text-indigo-400" />,
        onSelect: closeAnd(() => void selectAssistant(asst.id))
      })
    }

    for (const topic of topics.slice(0, 20)) {
      list.push({
        id: `topic-${topic.id}`,
        group: '当前助手话题',
        title: topic.title,
        icon: <MessageSquare className="h-4 w-4 text-slate-400" />,
        onSelect: closeAnd(() => void selectTopic(topic.id))
      })
    }

    return list
  }, [
    assistants,
    topics,
    theme,
    setTheme,
    setPermissionMode,
    setActiveView,
    selectAssistant,
    selectTopic,
    createTopic,
    setCommandPaletteOpen
  ])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items.slice(0, 14)
    return items
      .filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          (i.subtitle && i.subtitle.toLowerCase().includes(q)) ||
          i.group.toLowerCase().includes(q)
      )
      .slice(0, 18)
  }, [items, query])

  return (
    <div
      onClick={() => setCommandPaletteOpen(false)}
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/60 pt-20 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200/90 bg-white shadow-2xl dark:border-white/10 dark:bg-[#111728]"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200/80 px-4 py-3 dark:border-white/[0.07]">
          <Search className="h-4 w-4 text-indigo-500" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入关键词搜索助手、话题、功能或切换权限模式..."
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder-slate-400 focus:outline-none dark:text-slate-100 select-text"
          />
          <kbd className="rounded border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-400 dark:border-white/10">
            ESC
          </kbd>
        </div>

        <div className="max-h-96 overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">没有匹配的结果</div>
          ) : (
            filtered.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={item.onSelect}
                className="flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-indigo-50 dark:hover:bg-white/[0.06]"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 dark:bg-white/[0.06]">
                    {item.icon}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-xs font-medium text-slate-800 dark:text-slate-100">
                      {item.title}
                    </div>
                    {item.subtitle && (
                      <div className="truncate text-[11px] text-slate-400">{item.subtitle}</div>
                    )}
                  </div>
                </div>
                <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-[10px] text-slate-500 dark:bg-white/[0.06] dark:text-slate-400">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  )
}
