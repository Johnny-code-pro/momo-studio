import React, { useEffect, useId, useMemo, useState } from 'react'
import { Check, Code2, Copy, Eye } from 'lucide-react'
import 'highlight.js/styles/github-dark.css'
import 'katex/dist/katex.min.css'
import ReactMarkdown, { type Components } from 'react-markdown'
import rehypeHighlight from 'rehype-highlight'
import rehypeKatex from 'rehype-katex'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import type { PluggableList } from 'unified'

// 模块级常量，避免每次流式渲染重建数组导致 ReactMarkdown 整棵树卸载重挂
const REMARK_PLUGINS: PluggableList = [remarkGfm, remarkMath]
const REHYPE_PLUGINS: PluggableList = [
  rehypeKatex,
  // 经 Vite 别名仅保留 37 种高频编程语言（剔除 155 种冷门语法）
  [rehypeHighlight, { ignoreMissing: true }]
]

const REF_DEF_RE = /^ {0,3}\[[^\]]+\]:/m
const LIST_OR_QUOTE_LINE_RE = /^\s*(?:[-*+]|\d+[.)]|>)\s+/
const INDENTED_CONTINUATION_RE = /^(?: {2,}|\t)\S/

/**
 * 将长 Markdown 文本安全拆分为独立的顶层块（严格保持围栏代码块、$$ 公式块和松散列表完整）。
 * 流式输出时，已完成的上方段落和代码块字符串不再变化，React.memo 100% 跳过重算，
 * 将长文流式解析复杂度从 O(N²) 降为 O(1)。
 */
function splitMarkdownBlocks(markdown: string): string[] {
  if (!markdown) return []
  // 含引用链接或脚注定义时退回整段解析，保证 100% 语法兼容
  if (REF_DEF_RE.test(markdown)) return [markdown]

  const lines = markdown.split('\n')
  const blocks: string[] = []
  let current: string[] = []
  let fenceChar: '`' | '~' | null = null
  let fenceLen = 0
  let inMathBlock = false

  const flush = (): void => {
    if (current.length > 0) {
      const joined = current.join('\n').trim()
      if (joined) blocks.push(joined)
      current = []
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    if (fenceChar) {
      current.push(line)
      const closeMatch = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line)
      if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
        fenceChar = null
        fenceLen = 0
      }
      continue
    }

    if (inMathBlock) {
      current.push(line)
      if (trimmed === '$$') {
        inMathBlock = false
      }
      continue
    }

    const backtickOpen = /^ {0,3}(`{3,})[^`]*$/.exec(line)
    if (backtickOpen) {
      fenceChar = '`'
      fenceLen = backtickOpen[1].length
      current.push(line)
      continue
    }

    const tildeOpen = /^ {0,3}(~{3,})/.exec(line)
    if (tildeOpen) {
      fenceChar = '~'
      fenceLen = tildeOpen[1].length
      current.push(line)
      continue
    }

    if (trimmed === '$$') {
      inMathBlock = true
      current.push(line)
      continue
    }

    if (trimmed === '') {
      if (current.length === 0) continue

      // 向前窥探下一个非空行，若属于松散列表/引用延续则合并在同一块中
      let nextNonBlank = ''
      for (let j = i + 1; j < lines.length; j++) {
        if (lines[j].trim() !== '') {
          nextNonBlank = lines[j]
          break
        }
      }

      const prevHasListOrQuote = LIST_OR_QUOTE_LINE_RE.test(current[0])
      if (
        prevHasListOrQuote &&
        nextNonBlank &&
        (LIST_OR_QUOTE_LINE_RE.test(nextNonBlank) || INDENTED_CONTINUATION_RE.test(nextNonBlank))
      ) {
        current.push(line)
      } else {
        flush()
      }
      continue
    }

    current.push(line)
  }

  flush()
  return blocks.length > 0 ? blocks : [markdown]
}

function extractTextFromNode(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node)
  }
  if (Array.isArray(node)) {
    return node.map(extractTextFromNode).join('')
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextFromNode(node.props.children)
  }
  return ''
}

function MermaidDiagram({ code }: { code: string }): React.JSX.Element {
  const uniqueId = useId().replace(/:/g, '_')
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string>('')

  useEffect(() => {
    let cancelled = false
    // 防抖 450ms：避免流式吐字期间每个 token 重复触发 mermaid 完整渲染与报错
    const timer = window.setTimeout(() => {
      const renderDiagram = async (): Promise<void> => {
        try {
          const mermaidMod = await import('mermaid')
          const mermaid = mermaidMod.default
          const isDark = document.documentElement.classList.contains('dark')
          mermaid.initialize({
            startOnLoad: false,
            theme: isDark ? 'dark' : 'neutral',
            securityLevel: 'strict'
          })
          const { svg: renderedSvg } = await mermaid.render(`mmd_${uniqueId}`, code)
          if (!cancelled) {
            setSvg(renderedSvg)
            setError('')
          }
        } catch (err) {
          if (!cancelled) {
            setError(err instanceof Error ? err.message : '图表语法暂未就绪')
          }
        }
      }
      void renderDiagram()
    }, 450)

    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [code, uniqueId])

  if (error) {
    return <div className="p-3.5 text-[13px] text-amber-400">图表等待完整语法：{error}</div>
  }
  if (!svg) {
    return <div className="p-4 text-center text-[13px] text-zinc-400">正在渲染图表...</div>
  }
  return (
    <div
      className="flex justify-center overflow-x-auto bg-white p-4 dark:bg-[#18181B]"
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

interface CodeBlockProps {
  className?: string
  children?: React.ReactNode
}

function CodeBlockWrapper({ children }: { children?: React.ReactNode }): React.JSX.Element {
  const [copied, setCopied] = useState(false)

  let language = 'text'
  let rawCode = ''

  if (React.isValidElement<CodeBlockProps>(children)) {
    const cls = children.props.className || ''
    const match = /language-([\w-]+)/.exec(cls)
    if (match) {
      language = match[1].toLowerCase()
    }
    rawCode = extractTextFromNode(children.props.children).replace(/\n$/, '')
  } else {
    rawCode = extractTextFromNode(children).replace(/\n$/, '')
  }

  const isMermaid = language === 'mermaid'
  const isHtmlOrSvg = language === 'html' || language === 'svg'
  const canPreview = isMermaid || isHtmlOrSvg
  const [mode, setMode] = useState<'code' | 'preview'>(isMermaid ? 'preview' : 'code')

  const handleCopy = async (): Promise<void> => {
    try {
      await navigator.clipboard.writeText(rawCode)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      const textarea = document.createElement('textarea')
      textarea.value = rawCode
      document.body.appendChild(textarea)
      textarea.select()
      document.execCommand('copy')
      document.body.removeChild(textarea)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    }
  }

  // 安全隔离：为 AI 生成的 HTML/SVG 预览强制注入严格离线 CSP，禁止外联 fetch/图片追踪/表单提交，同时保留本地交互预览
  const PREVIEW_CSP_META =
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; img-src data: blob:; font-src data:;" />'

  const iframeSrcDoc =
    language === 'svg'
      ? `<!doctype html><html><head>${PREVIEW_CSP_META}</head><body style="margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;background:#ffffff;">${rawCode}</body></html>`
      : /<head[^>]*>/i.test(rawCode)
        ? rawCode.replace(/<head([^>]*)>/i, `<head$1>${PREVIEW_CSP_META}`)
        : `<!doctype html><html><head>${PREVIEW_CSP_META}</head><body>${rawCode}</body></html>`

  return (
    <div className="my-3.5 overflow-hidden rounded-xl border border-zinc-200 bg-[#18181B] dark:border-white/10">
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#202024] px-3.5 py-2 text-[12.5px] text-zinc-300">
        <span className="font-mono text-zinc-400">{language}</span>

        <div className="flex items-center gap-1.5">
          {canPreview && (
            <button
              type="button"
              onClick={() => setMode((m) => (m === 'preview' ? 'code' : 'preview'))}
              className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
            >
              {mode === 'preview' ? (
                <>
                  <Code2 className="h-3.5 w-3.5" />
                  代码
                </>
              ) : (
                <>
                  <Eye className="h-3.5 w-3.5" />
                  预览
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-zinc-300 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                已复制
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                复制
              </>
            )}
          </button>
        </div>
      </div>

      {mode === 'preview' && isMermaid ? (
        <MermaidDiagram code={rawCode} />
      ) : mode === 'preview' && isHtmlOrSvg ? (
        <div className="bg-white">
          <iframe
            title="Preview"
            sandbox="allow-scripts"
            srcDoc={iframeSrcDoc}
            className="h-[380px] w-full border-0"
          />
        </div>
      ) : (
        <pre>{children}</pre>
      )}
    </div>
  )
}

const MD_COMPONENTS: Components = {
  pre({ children }) {
    return <CodeBlockWrapper>{children}</CodeBlockWrapper>
  },
  a({ href, children, ...props }) {
    return (
      <a
        {...props}
        href={href}
        rel="noreferrer noopener"
        onClick={(e) => {
          e.preventDefault()
          const target = (href || '').trim()
          if (/^(https?:|mailto:)/i.test(target)) {
            void window.api.openExternalUrl(target)
          }
        }}
      >
        {children}
      </a>
    )
  }
}

const MarkdownBlock = React.memo(function MarkdownBlock({
  block
}: {
  block: string
}): React.JSX.Element {
  return (
    <ReactMarkdown
      remarkPlugins={REMARK_PLUGINS}
      rehypePlugins={REHYPE_PLUGINS}
      components={MD_COMPONENTS}
    >
      {block}
    </ReactMarkdown>
  )
})

interface MarkdownRendererProps {
  content: string
}

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content
}: MarkdownRendererProps): React.JSX.Element {
  const blocks = useMemo(() => splitMarkdownBlocks(content), [content])

  return (
    <div className="markdown-body select-text">
      {blocks.map((block, idx) => (
        <MarkdownBlock key={idx} block={block} />
      ))}
    </div>
  )
})
