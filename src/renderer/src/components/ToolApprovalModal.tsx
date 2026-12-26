import React from 'react'
import { AlertTriangle, ShieldAlert, Wrench } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useAppStore } from '../../../store/useAppStore'

const RISK_TOOL_LABELS: Record<string, string> = {
  create_ppt: '生成 PPT 演示文稿 (create_ppt)',
  create_docx: '生成 Word 文档 (create_docx)',
  create_excel: '生成 Excel 表格 (create_excel)',
  write_file: '写入 / 覆盖文件 (write_file)',
  edit_file: '修改文件内容 (edit_file)',
  run_command: '执行本地终端命令 (run_command)',
  read_file: '读取文件 (read_file)',
  read_document: '读取办公文档 (read_document)',
  list_dir: '列出目录 (list_dir)',
  search_files: '搜索文件 (search_files)'
}

function formatArgs(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw || '{}'
  }
}

export function ToolApprovalModal(): React.JSX.Element | null {
  const { pendingApproval, respondToolApproval } = useAppStore(
    useShallow((s) => ({
      pendingApproval: s.pendingApproval,
      respondToolApproval: s.respondToolApproval
    }))
  )
  if (!pendingApproval) return null

  const { toolCall, workspacePath, approvalKind, outsideTargetPath, reason } = pendingApproval
  const isOutside = approvalKind === 'outside-workspace'
  const isDestructive = approvalKind === 'destructive'
  const isCritical = isOutside || isDestructive
  const label = RISK_TOOL_LABELS[toolCall.name] || toolCall.name

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm">
      <div
        className={`w-full max-w-lg overflow-hidden rounded-2xl border bg-white shadow-2xl dark:bg-[#13192B] ${
          isCritical
            ? 'border-red-400/80 dark:border-red-600/70'
            : 'border-amber-300/90 dark:border-amber-600/60'
        }`}
      >
        <div
          className={`flex items-center gap-3 border-b px-5 py-4 ${
            isCritical
              ? 'border-red-200 bg-red-50/90 dark:border-red-900/60 dark:bg-red-950/50'
              : 'border-amber-200 bg-amber-50/90 dark:border-amber-900/60 dark:bg-amber-950/40'
          }`}
        >
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
              isCritical
                ? 'bg-red-500/15 text-red-600 dark:text-red-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            }`}
          >
            {isDestructive ? (
              <ShieldAlert className="h-5 w-5" />
            ) : isOutside ? (
              <AlertTriangle className="h-5 w-5" />
            ) : (
              <Wrench className="h-5 w-5" />
            )}
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {isDestructive
                ? '高危删除 / 系统指令拦截'
                : isOutside
                  ? '越界路径访问确认（工作区外）'
                  : '审核模式 · 操作确认'}
            </h2>
            <p
              className={`mt-0.5 text-xs ${
                isCritical
                  ? 'text-red-700 dark:text-red-300'
                  : 'text-amber-800 dark:text-amber-300'
              }`}
            >
              {reason ||
                (isOutside
                  ? '目标路径位于已授权工作区之外，默认拒绝；仅在你明确确认后放行本次访问'
                  : '当前为「审核模式」，写入/生成文件或执行命令前须经你确认（可在顶部切换为自动模式）')}
            </p>
          </div>
        </div>

        <div className="p-5 space-y-3 text-xs select-text">
          <div>
            <span className="font-medium text-slate-500 dark:text-slate-400">请求工具：</span>
            <span className="font-semibold text-slate-900 dark:text-slate-100">{label}</span>
          </div>

          {isOutside && outsideTargetPath && (
            <div className="rounded-xl border border-red-200 bg-red-50/70 px-3 py-2 dark:border-red-900/60 dark:bg-red-950/40">
              <div className="font-medium text-red-700 dark:text-red-300">工作区外目标路径：</div>
              <div className="mt-0.5 font-mono text-red-800 break-all dark:text-red-200">
                {outsideTargetPath}
              </div>
            </div>
          )}

          <div>
            <span className="font-medium text-slate-500 dark:text-slate-400">已授权工作区：</span>
            <span className="font-mono text-slate-700 break-all dark:text-slate-300">
              {workspacePath}
            </span>
          </div>

          <div>
            <div className="mb-1 font-medium text-slate-500 dark:text-slate-400">完整参数：</div>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-xl bg-[#0D1117] p-3 font-mono text-xs text-slate-100">
              {formatArgs(toolCall.arguments)}
            </pre>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200/80 bg-slate-50/90 px-5 py-3.5 dark:border-white/[0.06] dark:bg-[#0D1220]">
          <button
            type="button"
            onClick={() => void respondToolApproval('deny')}
            className="rounded-xl border border-red-300 bg-white px-3.5 py-2 text-xs font-medium text-red-600 transition hover:bg-red-50 dark:border-red-800/70 dark:bg-transparent dark:text-red-400 dark:hover:bg-red-950/40"
          >
            拒绝
          </button>

          {!isCritical && (
            <button
              type="button"
              onClick={() => void respondToolApproval('allow-session')}
              className="rounded-xl border border-indigo-300 bg-indigo-50 px-3.5 py-2 text-xs font-medium text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-500/40 dark:bg-indigo-500/15 dark:text-indigo-300"
            >
              本次会话允许此类
            </button>
          )}

          <button
            type="button"
            onClick={() => void respondToolApproval('allow-once')}
            className={`rounded-xl px-4 py-2 text-xs font-medium text-white shadow-sm transition ${
              isCritical ? 'bg-red-600 hover:bg-red-700' : 'bg-indigo-600 hover:bg-indigo-700'
            }`}
          >
            {isOutside ? '允许本次访问' : isDestructive ? '已知晓风险，允许一次' : '允许一次'}
          </button>
        </div>
      </div>
    </div>
  )
}
