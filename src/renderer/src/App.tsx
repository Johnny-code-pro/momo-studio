import React, { Suspense, lazy, useEffect } from 'react'
import {
  BookOpen,
  FolderOpen,
  Image as ImageIcon,
  Languages,
  type LucideIcon,
  MessageSquare,
  Moon,
  Plug,
  Settings,
  Sparkles,
  Store,
  Sun
} from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { type AppView, useAppStore } from '../../store/useAppStore'
import appIconUrl from './assets/app-icon.png'
import { AssistantModal } from './components/AssistantModal'
import { ChatView } from './components/ChatView'
import { CommandPalette } from './components/CommandPalette'
import { ErrorBoundary } from './components/ErrorBoundary'
import { OnboardingModal } from './components/OnboardingModal'
import { TitleBar } from './components/TitleBar'
import { ToolApprovalModal } from './components/ToolApprovalModal'

// 性能优化：按需懒加载次级页面，冷启动仅加载主对话页
const AssistantMarketPage = lazy(() =>
  import('./components/AssistantMarketPage').then((m) => ({ default: m.AssistantMarketPage }))
)
const TranslatePage = lazy(() =>
  import('./components/TranslatePage').then((m) => ({ default: m.TranslatePage }))
)
const PaintPage = lazy(() =>
  import('./components/PaintPage').then((m) => ({ default: m.PaintPage }))
)
const KnowledgePage = lazy(() =>
  import('./components/KnowledgePage').then((m) => ({ default: m.KnowledgePage }))
)
const McpPage = lazy(() =>
  import('./components/McpPage').then((m) => ({ default: m.McpPage }))
)
const SkillsPage = lazy(() =>
  import('./components/SkillsPage').then((m) => ({ default: m.SkillsPage }))
)
const FilesPage = lazy(() =>
  import('./components/FilesPage').then((m) => ({ default: m.FilesPage }))
)
const SettingsPage = lazy(() =>
  import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)

interface NavItem {
  id: AppView
  label: string
  icon: LucideIcon
}

const PRIMARY_NAV: NavItem[] = [
  { id: 'chat', label: '对话', icon: MessageSquare },
  { id: 'market', label: '助手广场', icon: Store },
  { id: 'translate', label: '翻译', icon: Languages },
  { id: 'paint', label: '绘图', icon: ImageIcon },
  { id: 'knowledge', label: '知识库', icon: BookOpen },
  { id: 'mcp', label: '扩展工具', icon: Plug },
  { id: 'skills', label: '技能', icon: Sparkles },
  { id: 'files', label: '文件', icon: FolderOpen }
]

function PageLoadingFallback(): React.JSX.Element {
  return (
    <div className="flex h-full w-full items-center justify-center bg-white text-sm text-zinc-400 dark:bg-[#1C1C1F]">
      正在加载页面...
    </div>
  )
}

function AppContent(): React.JSX.Element {
  // 精准 Zustand 选择器：流式输出更新 messages 时 App 壳子零重绘
  const { initialized, activeView, theme, setActiveView, setTheme, bootstrap } = useAppStore(
    useShallow((s) => ({
      initialized: s.initialized,
      activeView: s.activeView,
      theme: s.theme,
      setActiveView: s.setActiveView,
      setTheme: s.setTheme,
      bootstrap: s.bootstrap
    }))
  )

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  if (!initialized) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-white text-sm text-zinc-500 dark:bg-[#141416] dark:text-zinc-400">
        <img src={appIconUrl} alt="MoMo Studio" className="h-12 w-12 rounded-xl" />
        <span>正在启动 MoMo Studio...</span>
      </div>
    )
  }

  const toggleQuickTheme = (): void => {
    const isDark = document.documentElement.classList.contains('dark')
    setTheme(isDark ? 'light' : 'dark')
  }

  const renderPage = (): React.JSX.Element => {
    switch (activeView) {
      case 'chat':
        return <ChatView />
      case 'market':
        return <AssistantMarketPage />
      case 'translate':
        return <TranslatePage />
      case 'paint':
        return <PaintPage />
      case 'knowledge':
        return <KnowledgePage />
      case 'mcp':
        return <McpPage />
      case 'skills':
        return <SkillsPage />
      case 'files':
        return <FilesPage />
      case 'settings':
      default:
        return <SettingsPage />
    }
  }

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-white dark:bg-[#141416]">
      <TitleBar />

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <nav className="flex w-[58px] shrink-0 flex-col items-center justify-between border-r border-zinc-200/90 bg-[#F4F4F5] py-3 dark:border-white/[0.07] dark:bg-[#111113]">
          <div className="flex flex-col items-center gap-1.5">
            {PRIMARY_NAV.map((item) => {
              const Icon = item.icon
              const active = activeView === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  title={item.label}
                  className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                    active
                      ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                      : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100'
                  }`}
                >
                  <Icon className="h-[19px] w-[19px]" strokeWidth={active ? 2 : 1.75} />
                </button>
              )
            })}
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <button
              type="button"
              onClick={toggleQuickTheme}
              title={`切换外观（当前：${theme}）`}
              className="flex h-9 w-9 items-center justify-center rounded-xl text-zinc-500 transition hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100"
            >
              {theme === 'dark' ? (
                <Sun className="h-[18px] w-[18px]" />
              ) : (
                <Moon className="h-[18px] w-[18px]" />
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveView('settings')}
              title="设置"
              className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                activeView === 'settings'
                  ? 'bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900'
                  : 'text-zinc-500 hover:bg-zinc-200/70 hover:text-zinc-900 dark:text-zinc-400 dark:hover:bg-white/[0.08] dark:hover:text-zinc-100'
              }`}
            >
              <Settings
                className="h-[19px] w-[19px]"
                strokeWidth={activeView === 'settings' ? 2 : 1.75}
              />
            </button>
          </div>
        </nav>

        <div className="min-w-0 flex-1 overflow-hidden">
          <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>
        </div>
      </div>

      <AssistantModal />
      <ToolApprovalModal />
      <CommandPalette />
      <OnboardingModal />
    </div>
  )
}

export default function App(): React.JSX.Element {
  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  )
}
