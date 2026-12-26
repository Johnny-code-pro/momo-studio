import React from 'react'

interface ErrorBoundaryState {
  hasError: boolean
  message: string
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props)
    this.state = { hasError: false, message: '' }
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || '界面渲染时发生了未知错误'
    }
  }

  override componentDidCatch(error: Error): void {
    console.error('[MoMo Studio ErrorBoundary]', error)
  }

  override render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="flex h-full w-full flex-col items-center justify-center bg-white p-8 text-center text-[#18181B] dark:bg-[#141416] dark:text-[#ECECEF]">
          <div className="max-w-md space-y-4">
            <h1 className="text-lg font-semibold">界面遇到了一点问题</h1>
            <p className="text-sm text-zinc-500 dark:text-zinc-400">
              你的本地对话和配置都已安全保存，点击下方按钮即可重新加载界面。
            </p>
            {this.state.message && (
              <pre className="max-h-32 overflow-auto rounded-lg border border-zinc-200 bg-zinc-50 p-3 text-left font-mono text-xs text-zinc-600 dark:border-white/10 dark:bg-zinc-900 dark:text-zinc-300 select-text">
                {this.state.message}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-lg bg-zinc-900 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
            >
              重新加载界面
            </button>
          </div>
        </div>
      )
    }

    return this.props.children
  }
}
