import React, { Suspense, lazy, useEffect } from 'react'
import {
  BookOpen,
  Clock,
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
import glassBgDarkUrl from './assets/glass-bg-dark.jpg'
import glassBgLightUrl from './assets/glass-bg-light.jpg'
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
const AutomationPage = lazy(() =>
  import('./components/AutomationPage').then((m) => ({ default: m.AutomationPage }))
)
const FilesPage = lazy(() =>
  import('./components/FilesPage').then((m) => ({ default: m.FilesPage }))
)
const SettingsPage = lazy(() =>
  import('./components/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)
const SelectionPopup = lazy(() =>
  import('./components/SelectionPopup').then((m) => ({ default: m.SelectionPopup }))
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
  { id: 'automation', label: '自动化', icon: Clock },
  { id: 'files', label: '文件', icon: FolderOpen }
]

function PageLoadingFallback(): React.JSX.Element {
  return (
    <div className="apple-glass-canvas flex h-full w-full items-center justify-center text-sm text-zinc-400">
      正在加载页面...
    </div>
  )
}

function AppContent(): React.JSX.Element {
  // 精准 Zustand 选择器：流式输出更新 messages 时 App 壳子零重绘
  const { initialized, activeView, theme, setActiveView, setTheme, bootstrap, sendMessage } =
    useAppStore(
      useShallow((s) => ({
        initialized: s.initialized,
        activeView: s.activeView,
        theme: s.theme,
        setActiveView: s.setActiveView,
        setTheme: s.setTheme,
        bootstrap: s.bootstrap,
        sendMessage: s.sendMessage
      }))
    )

  useEffect(() => {
    void bootstrap()
  }, [bootstrap])

  useEffect(() => {
    if (!initialized) return
    const unsub = window.api.onSelectionInjectPrompt((prompt) => {
      if (!prompt.trim()) return
      setActiveView('chat')
      void sendMessage(prompt)
    })
    return () => unsub()
  }, [initialized, setActiveView, sendMessage])

  if (!initialized) {
    return (
      <div className="relative flex h-full w-full flex-col items-center justify-center gap-3 overflow-hidden text-sm text-zinc-500 dark:text-zinc-400">
        <img
          src={glassBgLightUrl}
          alt=""
          className="pointer-events-none absolute inset-0 h-full w-full object-cover dark:hidden"
        />
        <img
          src={glassBgDarkUrl}
          alt=""
          className="pointer-events-none absolute inset-0 hidden h-full w-full object-cover dark:block"
        />
        <div className="apple-glass-card relative z-10 flex flex-col items-center gap-3 rounded-3xl px-8 py-6">
          <img src={appIconUrl} alt="MoMo Studio" className="h-14 w-14 rounded-2xl shadow-md" />
          <span className="font-medium text-zinc-700 dark:text-zinc-200">正在启动 MoMo Studio...</span>
        </div>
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
      case 'automation':
        return <AutomationPage />
      case 'files':
        return <FilesPage />
      case 'settings':
      default:
        return <SettingsPage />
    }
  }

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[#FAFAFB] dark:bg-[#0B0B0E]">
      {/* 极克制建筑光线底层画布（静态单层，零重绘开销） */}
      <img
        src={glassBgLightUrl}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full select-none object-cover opacity-65 dark:hidden"
      />
      <img
        src={glassBgDarkUrl}
        alt=""
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 hidden h-full w-full select-none object-cover opacity-75 dark:block"
      />

      <div className="relative z-10 flex h-full w-full flex-col overflow-hidden">
        <TitleBar />

        <div className="flex min-h-0 flex-1 overflow-hidden">
          <nav className="apple-glass-rail flex w-[56px] shrink-0 flex-col items-center justify-between py-3">
            <div className="flex flex-col items-center gap-1">
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon
                const active = activeView === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveView(item.id)}
                    title={item.label}
                    className={`group relative flex h-9 w-9 items-center justify-center rounded-[11px] transition-all duration-150 active:scale-[0.94] ${
                      active
                        ? 'bg-[#111113] text-white shadow-[0_1px_2px_rgba(17,17,19,0.16)] dark:bg-[#F4F4F6] dark:text-[#09090B]'
                        : 'text-[#636369] hover:bg-black/[0.05] hover:text-[#111113] dark:text-[#8E8E96] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F6]'
                    }`}
                  >
                    <Icon className="h-[18px] w-[18px]" strokeWidth={active ? 2 : 1.65} />
                  </button>
                )
              })}
            </div>

            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={toggleQuickTheme}
                title={`切换外观（当前：${theme}）`}
                className="flex h-9 w-9 items-center justify-center rounded-[11px] text-[#636369] transition-all duration-150 hover:bg-black/[0.05] hover:text-[#111113] active:scale-[0.94] dark:text-[#8E8E96] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F6]"
              >
                {theme === 'dark' ? (
                  <Sun className="h-[17px] w-[17px]" strokeWidth={1.7} />
                ) : (
                  <Moon className="h-[17px] w-[17px]" strokeWidth={1.7} />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveView('settings')}
                title="设置"
                className={`flex h-9 w-9 items-center justify-center rounded-[11px] transition-all duration-150 active:scale-[0.94] ${
                  activeView === 'settings'
                    ? 'bg-[#111113] text-white shadow-[0_1px_2px_rgba(17,17,19,0.16)] dark:bg-[#F4F4F6] dark:text-[#09090B]'
                    : 'text-[#636369] hover:bg-black/[0.05] hover:text-[#111113] dark:text-[#8E8E96] dark:hover:bg-white/[0.08] dark:hover:text-[#F4F4F6]'
                }`}
              >
                <Settings
                  className="h-[18px] w-[18px]"
                  strokeWidth={activeView === 'settings' ? 2 : 1.65}
                />
              </button>
            </div>
          </nav>

          <div key={activeView} className="motion-view-enter min-w-0 flex-1 overflow-hidden">
            <Suspense fallback={<PageLoadingFallback />}>{renderPage()}</Suspense>
          </div>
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
  const isSelectionPopup =
    typeof window !== 'undefined' && window.location.hash === '#selection-popup'

  if (isSelectionPopup) {
    return (
      <ErrorBoundary>
        <Suspense
          fallback={
            <div className="flex h-full w-full items-center justify-center text-xs text-zinc-500">
              正在唤起划词助手...
            </div>
          }
        >
          <SelectionPopup />
        </Suspense>
      </ErrorBoundary>
    )
  }

  return (
    <ErrorBoundary>
      <AppContent />
    </ErrorBoundary>
  )
}
