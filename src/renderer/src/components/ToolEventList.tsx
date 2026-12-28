import React, { useEffect, useState } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  Globe,
  Loader2,
  Presentation,
  Terminal,
  Wrench,
  XCircle
} from 'lucide-react'
import type { ToolCallRecord } from '../../../types'
import { formatFriendlyError } from '../../../utils/errorMessages'
import { CodeDiffView } from './CodeDiffView'

const TOOL_LABELS: Record<string, string> = {
  update_plan: '更新任务规划板',
  create_ppt: '生成 PPT 演示文稿',
  create_docx: '生成 Word 文档',
  create_excel: '生成 Excel 表格',
  list_dir: '列出目录',
  read_file: '读取文件',
  search_files: '搜索文件',
  read_document: '读取办公文档',
  write_file: '写入文件',
  edit_file: '修改文件',
  multi_edit_file: '原子批量修改',
  revert_last_edit: '撤回最近修改',
  git_inspect: '查看 Git 状态',
  check_port: '检测端口占用',
  find_free_port: '分配空闲端口',
  list_listening_ports: '查看监听端口',
  run_command: '执行终端命令',
  start_process: '启动后台服务',
  read_process_output: '查看后台日志',
  stop_process: '停止后台服务',
  list_processes: '查看后台进程',
  browser_open: '内置浏览器打开网页',
  browser_snapshot: '提取网页交互元素',
  browser_click: '内置浏览器点击元素',
  browser_type: '内置浏览器填写输入',
  browser_scroll: '内置浏览器滚动页面',
  browser_screenshot: '网页截图视觉验收',
  web_search: '实时联网搜索',
  fetch_url: '抓取网页正文',
  update_memory: '更新长期记忆'
}

function formatArgsPretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw || '{}'
  }
}

function extractGeneratedFilePath(result?: string): string | null {
  if (!result) return null
  const match = /\[GENERATED_FILE\]:\s*(.+)/i.exec(result)
  return match ? match[1].trim() : null
}

function GeneratedFileCard({ filePath }: { filePath: string }): React.JSX.Element {
  const fileName = filePath.split(/[/\\]/).pop() || filePath
  const lower = fileName.toLowerCase()
  const isPpt = lower.endsWith('.pptx') || lower.endsWith('.ppt')
  const isExcel = lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')

  return (
    <div className="mt-2 flex items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-zinc-50 px-4 py-3 dark:border-white/10 dark:bg-[#232327]">
      <div className="flex min-w-0 items-center gap-3">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-zinc-200/80 bg-white dark:border-white/10 dark:bg-[#1C1C1F] ${
            isPpt
              ? 'text-orange-600 dark:text-orange-400'
              : isExcel
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-blue-600 dark:text-blue-400'
          }`}
        >
          {isPpt ? (
            <Presentation className="h-5 w-5" />
          ) : isExcel ? (
            <FileSpreadsheet className="h-5 w-5" />
          ) : (
            <FileText className="h-5 w-5" />
          )}
        </div>
        <div className="min-w-0">
          <div className="truncate text-[14px] font-medium text-zinc-900 dark:text-zinc-100">
            {fileName}
          </div>
          <div className="truncate font-mono text-[12px] text-zinc-500 dark:text-zinc-400">
            {filePath}
          </div>
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void window.api.openLocalPath(filePath)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-900 px-3 py-1.5 text-[13px] font-medium text-white transition hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-900 dark:hover:bg-zinc-200"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          打开
        </button>
        <button
          type="button"
          onClick={() => void window.api.showItemInFolder(filePath)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-[13px] font-medium text-zinc-700 transition hover:bg-zinc-100 dark:border-white/10 dark:bg-[#1C1C1F] dark:text-zinc-200 dark:hover:bg-white/10"
        >
          <FolderOpen className="h-3.5 w-3.5" />
          打开目录
        </button>
      </div>
    </div>
  )
}

function ToolIcon({ name }: { name: string }): React.JSX.Element {
  if (name === 'create_ppt') return <Presentation className="h-3.5 w-3.5 shrink-0 text-orange-500" />
  if (name === 'create_excel') return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
  if (
    name === 'run_command' ||
    name === 'start_process' ||
    name === 'read_process_output' ||
    name === 'stop_process' ||
    name === 'list_processes'
  ) {
    return <Terminal className="h-3.5 w-3.5 shrink-0 text-amber-500" />
  }
  if (name === 'web_search' || name === 'fetch_url' || name.startsWith('browser_'))
    return <Globe className="h-3.5 w-3.5 shrink-0 text-sky-500" />
  return <Wrench className="h-3.5 w-3.5 shrink-0 text-zinc-500 dark:text-zinc-400" />
}

function ToolEventItem({ record }: { record: ToolCallRecord }): React.JSX.Element {
  const [expanded, setExpanded] = useState(record.status === 'error')
  const label = TOOL_LABELS[record.name] || record.name
  const generatedPath = record.status === 'done' ? extractGeneratedFilePath(record.result) : null

  useEffect(() => {
    if (record.status === 'error') {
      setExpanded(true)
    }
  }, [record.status])

  return (
    <div>
      <div className="overflow-hidden rounded-2xl border border-black/[0.07] bg-white/70 text-xs transition dark:border-white/[0.09] dark:bg-white/[0.04]">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-black/[0.03] dark:hover:bg-white/[0.04]"
        >
          <div className="flex min-w-0 items-center gap-2">
            <ChevronRight
              className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
                expanded ? 'rotate-90' : ''
              }`}
            />
            <ToolIcon name={record.name} />
            <span className="font-medium text-slate-800 dark:text-slate-100">{label}</span>
            <span className="truncate font-mono text-[11px] text-slate-400">{record.name}</span>
          </div>

          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${
              record.status === 'error'
                ? 'bg-red-50 text-red-600 dark:bg-red-500/20 dark:text-red-300'
                : record.status === 'running'
                  ? 'text-zinc-600 dark:text-zinc-300'
                  : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            {record.status === 'running' ? (
              <>
                <Loader2 className="h-3 w-3 animate-spin" />
                执行中
              </>
            ) : record.status === 'done' ? (
              <>
                <CheckCircle2 className="h-3 w-3" />
                完成
              </>
            ) : (
              <>
                <XCircle className="h-3 w-3" />
                失败
              </>
            )}
          </span>
        </button>

        {expanded && (
          <div className="border-t border-black/[0.06] bg-white/45 px-3 py-2.5 space-y-2 select-text dark:border-white/[0.06] dark:bg-black/25">
            {record.diffPreview && (
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  代码变更 Diff（+{record.diffPreview.addedCount} / -{record.diffPreview.removedCount}）
                </div>
                <CodeDiffView diff={record.diffPreview} />
              </div>
            )}
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                调用参数
              </div>
              <pre className="max-h-36 overflow-auto rounded-lg bg-[#16171D] p-2.5 font-mono text-[11px] text-slate-200">
                {formatArgsPretty(record.arguments)}
              </pre>
            </div>
            {record.result !== undefined && (
              <div>
                <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                  返回结果
                </div>
                {record.status === 'error' ? (() => {
                  const cleanedErr = record.result.replace(/^Error:\s*/i, '')
                  const friendly = formatFriendlyError(cleanedErr)
                  return (
                    <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
                      <div className="whitespace-pre-wrap break-words">{friendly.summary}</div>
                      {friendly.detail && (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer text-[11px] opacity-80">
                            查看原始错误详情
                          </summary>
                          <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-red-100/60 p-2 font-mono text-[11px] dark:bg-black/25">
                            {friendly.detail}
                          </pre>
                        </details>
                      )}
                    </div>
                  )
                })() : (
                  <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[11px] text-slate-700 dark:border-white/[0.07] dark:bg-[#13192B] dark:text-slate-200">
                    {record.result}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {record.screenshotDataUrl && (
        <div className="mt-2 overflow-hidden rounded-xl border border-black/[0.08] bg-white p-2 dark:border-white/[0.1] dark:bg-[#19191D]">
          <div className="mb-1.5 flex items-center justify-between px-1 text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
            <span>页面截图</span>
            <button
              type="button"
              onClick={() => void window.api.toggleBrowserWindow(true)}
              className="text-zinc-700 underline underline-offset-2 hover:text-zinc-950 dark:text-zinc-300 dark:hover:text-white"
            >
              打开浏览器窗口
            </button>
          </div>
          <div className="aspect-video w-full overflow-hidden rounded-lg border border-black/[0.06] bg-zinc-100 dark:border-white/[0.06] dark:bg-black/40">
            <img
              src={record.screenshotDataUrl}
              alt="页面截图"
              className="h-full w-full object-contain"
            />
          </div>
        </div>
      )}

      {generatedPath && <GeneratedFileCard filePath={generatedPath} />}
    </div>
  )
}

export const ToolEventList = React.memo(function ToolEventList({
  events
}: {
  events?: ToolCallRecord[]
}): React.JSX.Element | null {
  if (!events || events.length === 0) return null
  return (
    <div className="mb-3 space-y-2">
      {events.map((record) => (
        <ToolEventItem key={record.id} record={record} />
      ))}
    </div>
  )
})
