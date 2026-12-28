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
        <div className="flex h-full w-full flex-col items-center justify-center bg-[#F5F6FA] p-8 text-center text-[#1D1D1F] dark:bg-[#0D0E12] dark:text-[#F5F5F7]">
          <div className="apple-glass-card max-w-md space-y-4 rounded-3xl p-7">
            <h1 className="text-lg font-semibold tracking-tight">界面遇到了一点问题</h1>
            <p className="text-sm text-[#6E6E73] dark:text-[#98989D]">
              你的本地对话和配置都已安全保存，点击下方按钮即可重新加载界面。
            </p>
            {this.state.message && (
              <pre className="max-h-32 overflow-auto rounded-xl border border-black/[0.08] bg-white/60 p-3 text-left font-mono text-xs text-[#515154] dark:border-white/[0.1] dark:bg-white/[0.05] dark:text-[#AEAEB2] select-text">
                {this.state.message}
              </pre>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="apple-btn-primary rounded-xl px-5 py-2.5 text-sm font-medium transition"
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
