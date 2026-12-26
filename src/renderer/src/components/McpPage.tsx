import React, { useEffect, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  FolderOpen,
  Info,
  Loader2,
  Plug,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Wrench,
  Zap
} from 'lucide-react'
import { useAppStore } from '../../../store/useAppStore'
import type { McpServerConfig, McpToolSummary, McpTransportType } from '../../../types'
import { formatFriendlyError } from '../../../utils/errorMessages'
import { ConfirmDialog } from './ConfirmDialog'

function createMcpId(): string {
  return `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

function buildMcpTemplates(defaultDir: string): Array<{
  label: string
  kind: 'filesystem' | 'fetch' | 'remote'
  config: Omit<McpServerConfig, 'id'>
}> {
  const safeDir = defaultDir || '.'
  return [
    {
      label: 'Filesystem（本地目录 MCP）',
      kind: 'filesystem',
      config: {
        name: 'Filesystem',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@modelcontextprotocol/server-filesystem', safeDir],
        env: {},
        lastStatus: 'untested'
      }
    },
    {
      label: 'Fetch（官方 Python 网页抓取 MCP）',
      kind: 'fetch',
      config: {
        name: 'Fetch Web',
        enabled: true,
        transport: 'stdio',
        command: 'uvx',
        args: ['mcp-server-fetch'],
        env: {},
        lastStatus: 'untested'
      }
    },
    {
      label: '远程 SSE / HTTP MCP 模板',
      kind: 'remote',
      config: {
        name: 'Remote MCP',
        enabled: true,
        transport: 'streamable-http',
        url: 'https://your-mcp-server.example.com/mcp',
        headers: {},
        lastStatus: 'untested'
      }
    }
  ]
}

export function McpPage(): React.JSX.Element {
  const {
    mcpServers,
    systemPaths,
    saveMcpServer,
    deleteMcpServer,
    refreshMcpServers,
    setActiveView
  } = useAppStore(
    useShallow((s) => ({
      mcpServers: s.mcpServers,
      systemPaths: s.systemPaths,
      saveMcpServer: s.saveMcpServer,
      deleteMcpServer: s.deleteMcpServer,
      refreshMcpServers: s.refreshMcpServers,
      setActiveView: s.setActiveView
    }))
  )
  const [selectedId, setSelectedId] = useState<string>(mcpServers[0]?.id ?? '')

  const [name, setName] = useState('')
  const [enabled, setEnabled] = useState(true)
  const [transport, setTransport] = useState<McpTransportType>('stdio')
  const [command, setCommand] = useState('npx')
  const [argsText, setArgsText] = useState('')
  const [envText, setEnvText] = useState('{}')
  const [url, setUrl] = useState('')
  const [headersText, setHeadersText] = useState('{}')
  const [tools, setTools] = useState<McpToolSummary[]>([])

  const [testing, setTesting] = useState(false)
  const [notice, setNotice] = useState<{
    kind: 'success' | 'error' | 'info'
    text: string
    detail?: string
  } | null>(null)
  const [pendingDeleteServer, setPendingDeleteServer] = useState<McpServerConfig | null>(null)

  const defaultMcpDir = systemPaths.defaultWorkspace || systemPaths.desktop || ''
  const mcpTemplates = buildMcpTemplates(defaultMcpDir)

  const selected = mcpServers.find((s) => s.id === selectedId) ?? null

  useEffect(() => {
    if (!selectedId && mcpServers.length > 0) {
      setSelectedId(mcpServers[0].id)
    } else if (selectedId && !mcpServers.some((s) => s.id === selectedId)) {
      setSelectedId(mcpServers[0]?.id ?? '')
    }
  }, [mcpServers, selectedId])

  useEffect(() => {
    if (!selected) return
    setName(selected.name)
    setEnabled(selected.enabled)
    setTransport(selected.transport)
    setCommand(selected.command || '')
    setArgsText((selected.args || []).join('\n'))
    setEnvText(JSON.stringify(selected.env || {}, null, 2))
    setUrl(selected.url || '')
    setHeadersText(JSON.stringify(selected.headers || {}, null, 2))
    setTools(selected.cachedTools || [])
    setNotice(null)
  }, [selected])

  const parseJsonMap = (raw: string): Record<string, string> => {
    const trimmed = raw.trim()
    if (!trimmed) return {}
    const parsed = JSON.parse(trimmed) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('JSON 必须是键值对对象（例如 {"KEY": "VALUE"}）')
    }
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      out[k] = String(v ?? '')
    }
    return out
  }

  const buildDraft = (): McpServerConfig => {
    const env = parseJsonMap(envText)
    const headers = parseJsonMap(headersText)
    return {
      id: selected?.id ?? createMcpId(),
      name: name.trim() || '未命名 MCP 服务',
      enabled,
      transport,
      command: command.trim(),
      args: argsText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0),
      env,
      url: url.trim(),
      headers,
      cachedTools: tools,
      lastStatus: selected?.lastStatus,
      lastError: selected?.lastError
    }
  }

  const handleAddTemplate = async (
    tpl?: Omit<McpServerConfig, 'id'>,
    kind?: 'filesystem' | 'fetch' | 'remote'
  ): Promise<void> => {
    let finalTpl = tpl
    if (kind === 'filesystem' && tpl) {
      const picked = await window.api.selectDirectory()
      const dir = picked || defaultMcpDir
      finalTpl = {
        ...tpl,
        args: ['-y', '@modelcontextprotocol/server-filesystem', dir]
      }
    }
    const next: McpServerConfig = {
      id: createMcpId(),
      ...(finalTpl ?? {
        name: '新 MCP 服务',
        enabled: true,
        transport: 'stdio',
        command: 'npx',
        args: [],
        env: {},
        lastStatus: 'untested'
      })
    }
    await saveMcpServer(next)
    setSelectedId(next.id)
    setNotice({
      kind: 'info',
      text:
        kind === 'fetch'
          ? '已创建官方 Fetch MCP 模板（基于 uvx mcp-server-fetch），点击「测试连接并发现工具」即可验证本机 uvx 环境。'
          : '已创建 MCP 服务配置，请核对参数后点击「测试连接并发现工具」。'
    })
  }

  const handleAppendDirectoryToArgs = async (): Promise<void> => {
    const dir = await window.api.selectDirectory()
    if (!dir) return
    const lines = argsText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
    setArgsText([...lines, dir].join('\n'))
  }

  const handleSave = async (): Promise<void> => {
    try {
      const draft = buildDraft()
      await saveMcpServer(draft)
      setSelectedId(draft.id)
      setNotice({
        kind: 'success',
        text: systemPaths.dpapiEncrypted
          ? 'MCP 配置已保存（环境变量与请求头已由系统 DPAPI 加密落盘）。'
          : 'MCP 配置已保存至本机配置文件（打包正式版将自动启用系统 DPAPI 加密）。'
      })
    } catch (err) {
      const friendly = formatFriendlyError(err)
      setNotice({ kind: 'error', text: friendly.summary, detail: friendly.detail })
    }
  }

  const handleTest = async (): Promise<void> => {
    setTesting(true)
    setNotice(null)
    try {
      const draft = buildDraft()
      await saveMcpServer(draft)
      const res = await window.api.testMcpServer(draft)
      await refreshMcpServers()
      if (res.ok) {
        setTools(res.tools)
        setNotice({
          kind: res.tools.length > 0 ? 'success' : 'info',
          text:
            res.tools.length > 0
              ? res.message
              : '连接已建立，但该服务未暴露任何工具（0 个工具）。'
        })
      } else {
        setTools([])
        setNotice({ kind: 'error', text: res.message, detail: res.rawError })
      }
    } catch (err) {
      const friendly = formatFriendlyError(err)
      setNotice({ kind: 'error', text: friendly.summary, detail: friendly.detail })
    } finally {
      setTesting(false)
    }
  }

  return (
    <div className="flex h-full w-full bg-[#F6F7FB] dark:bg-[#0B0F1A]">
      {/* 左侧 MCP 服务列表 */}
      <aside className="flex w-72 shrink-0 flex-col border-r border-slate-200/80 bg-white/95 dark:border-white/[0.06] dark:bg-[#0F1422]">
        <div className="flex items-center justify-between gap-2 border-b border-slate-200/80 px-4 py-4 dark:border-white/[0.06]">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-sm">
              <Plug className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-sm font-bold text-slate-900 dark:text-white">MCP 服务</h1>
              <p className="text-[11px] text-slate-400">共 {mcpServers.length} 个服务</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleAddTemplate()}
            className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-gradient-to-r from-teal-500 to-emerald-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition hover:from-teal-600 hover:to-emerald-700"
          >
            <Plus className="h-3.5 w-3.5" />
            新建
          </button>
        </div>

        <div className="border-b border-slate-200/80 px-3 py-3 dark:border-white/[0.06]">
          <div className="mb-2 text-[11px] font-medium text-slate-400">快捷模板一键添加</div>
          <div className="flex flex-col gap-1.5">
            {mcpTemplates.map((tpl) => (
              <button
                key={tpl.label}
                type="button"
                onClick={() => void handleAddTemplate(tpl.config, tpl.kind)}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200/80 bg-slate-50 px-2.5 py-1.5 text-left text-[11px] text-slate-700 transition hover:border-teal-400/60 hover:bg-teal-50/60 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-slate-200 dark:hover:border-teal-500/40 dark:hover:bg-teal-500/10"
              >
                <Plus className="h-3 w-3 shrink-0 text-teal-600 dark:text-teal-400" />
                <span className="truncate">{tpl.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2">
          {mcpServers.length === 0 ? (
            <div className="px-3 py-10 text-center text-xs leading-relaxed text-slate-400">
              暂无 MCP 服务。点击上方模板或「新建」接入外部工具生态。
            </div>
          ) : (
            mcpServers.map((s) => {
              const active = s.id === selectedId
              const toolCount = s.cachedTools?.length ?? 0
              const isHealthy = s.enabled && toolCount > 0 && s.lastStatus !== 'error'
              const isFailed = s.enabled && s.lastStatus === 'error'
              const dotClass = !s.enabled
                ? 'bg-slate-300 dark:bg-slate-600'
                : isFailed
                  ? 'bg-red-500'
                  : isHealthy
                    ? 'bg-emerald-500'
                    : 'bg-amber-400'
              const statusTitle = !s.enabled
                ? '已禁用'
                : isFailed
                  ? `连接失败：${s.lastError || '请重新测试连接'}`
                  : isHealthy
                    ? `已连通（${toolCount} 个工具）`
                    : '未测试或暂未发现工具（0 个工具），请点击测试连接'
              return (
                <div
                  key={s.id}
                  onClick={() => setSelectedId(s.id)}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl px-3 py-2.5 transition ${
                    active
                      ? 'bg-teal-50 text-teal-700 ring-1 ring-teal-200/80 dark:bg-teal-500/15 dark:text-teal-300 dark:ring-teal-500/30'
                      : 'text-slate-700 hover:bg-slate-100/80 dark:text-slate-300 dark:hover:bg-white/[0.05]'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span
                        title={statusTitle}
                        className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                      />
                      <span className="truncate text-sm font-medium">{s.name}</span>
                    </div>
                    <div className="truncate text-[11px] text-slate-400">
                      {s.transport.toUpperCase()} ·{' '}
                      {isFailed
                        ? '连接异常'
                        : toolCount > 0
                          ? `${toolCount} 个工具`
                          : '未连通 / 0 个工具'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPendingDeleteServer(s)
                    }}
                    className="hidden shrink-0 rounded-lg p-1 text-slate-400 transition hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-500/15 group-hover:block"
                    title="删除 MCP 服务"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )
            })
          )}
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

      {/* 右侧编辑详情 */}
      <main className="flex-1 overflow-y-auto p-6">
        {!selected ? (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-slate-400">
            <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-600 text-white shadow-sm">
              <Plug className="h-6 w-6" />
            </div>
            <p className="font-medium text-slate-600 dark:text-slate-300">
              选择一个 MCP 服务进行配置，或点击左侧快捷模板添加。
            </p>
            <p className="mt-1.5 max-w-md text-xs leading-relaxed">
              支持标准 STDIO 本地进程与 SSE / Streamable HTTP 远程服务；调用时受主进程安全审批弹窗保护。
            </p>
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400">
                  <Plug className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    {selected.name}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                    {systemPaths.dpapiEncrypted
                      ? '配置完成后可在「助手设置」中勾选绑定；环境变量与请求头已由 Windows DPAPI 加密存于本机配置，编辑查看时按需回显。'
                      : '配置完成后可在「助手设置」中勾选绑定；当前为开发态明文存于本机配置，打包正式版将自动启用系统级 DPAPI 加密。'}
                  </p>
                </div>
              </div>
              <label className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 dark:border-white/[0.07] dark:bg-white/[0.04] dark:text-slate-200">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                  className="h-4 w-4 accent-teal-600"
                />
                启用该服务
              </label>
            </div>

            {notice && (
              <div
                className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-xs select-text ${
                  notice.kind === 'success'
                    ? 'border-emerald-200/80 bg-emerald-50 text-emerald-800 dark:border-emerald-500/25 dark:bg-emerald-950/30 dark:text-emerald-300'
                    : notice.kind === 'error'
                      ? 'border-red-200/80 bg-red-50 text-red-800 dark:border-red-500/25 dark:bg-red-950/30 dark:text-red-300'
                      : 'border-teal-200/80 bg-teal-50 text-teal-800 dark:border-teal-500/25 dark:bg-teal-950/30 dark:text-teal-300'
                }`}
              >
                {notice.kind === 'success' ? (
                  <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : notice.kind === 'error' ? (
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <div className="min-w-0 flex-1">
                  <div>{notice.text}</div>
                  {notice.detail && (
                    <details className="mt-1.5">
                      <summary className="cursor-pointer text-[11px] opacity-80">查看原始报错详情</summary>
                      <pre className="mt-1 whitespace-pre-wrap break-all rounded bg-black/5 p-2 font-mono text-[11px] dark:bg-black/30">
                        {notice.detail}
                      </pre>
                    </details>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm space-y-4 dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    服务名称
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    传输协议
                  </label>
                  <select
                    value={transport}
                    onChange={(e) => setTransport(e.target.value as McpTransportType)}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100"
                  >
                    <option value="stdio">STDIO（本地命令行进程）</option>
                    <option value="streamable-http">Streamable HTTP（远程新版标准）</option>
                    <option value="sse">SSE（远程 Server-Sent Events）</option>
                  </select>
                </div>
              </div>

              {transport === 'stdio' ? (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      启动命令（Command）
                    </label>
                    <input
                      type="text"
                      value={command}
                      onChange={(e) => setCommand(e.target.value)}
                      placeholder="例如 npx / node / python / uvx"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-medium text-slate-600 dark:text-slate-400">
                        命令参数（每行一个参数）
                      </label>
                      <button
                        type="button"
                        onClick={() => void handleAppendDirectoryToArgs()}
                        className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-teal-700 hover:bg-teal-50 dark:text-teal-300 dark:hover:bg-teal-500/15"
                      >
                        <FolderOpen className="h-3 w-3" />
                        插入目录路径
                      </button>
                    </div>
                    <textarea
                      value={argsText}
                      onChange={(e) => setArgsText(e.target.value)}
                      rows={3}
                      placeholder={`-y\n@modelcontextprotocol/server-filesystem\n${defaultMcpDir || '请选择或输入目标目录路径'}`}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      环境变量 JSON（可选）
                    </label>
                    <textarea
                      value={envText}
                      onChange={(e) => setEnvText(e.target.value)}
                      rows={2}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      远程服务 URL
                    </label>
                    <input
                      type="text"
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                      placeholder="https://example.com/mcp"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-sm text-slate-800 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                      自定义请求头 Headers JSON（例如 Authorization）
                    </label>
                    <textarea
                      value={headersText}
                      onChange={(e) => setHeadersText(e.target.value)}
                      rows={3}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-white/10 dark:bg-white/[0.04] dark:text-slate-100 select-text"
                    />
                  </div>
                </>
              )}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-teal-500 to-emerald-600 px-4 py-2 text-sm font-medium text-white shadow-sm transition hover:from-teal-600 hover:to-emerald-700"
                >
                  <Save className="h-4 w-4" />
                  保存配置
                </button>
                <button
                  type="button"
                  disabled={testing}
                  onClick={() => void handleTest()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200/80 bg-teal-50 px-4 py-2 text-sm font-medium text-teal-700 transition hover:bg-teal-100 disabled:opacity-50 dark:border-teal-500/25 dark:bg-teal-500/10 dark:text-teal-300 dark:hover:bg-teal-500/20"
                >
                  {testing ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Zap className="h-4 w-4" />
                  )}
                  {testing ? '连接探测中...' : '测试连接并发现工具'}
                </button>
              </div>
            </div>

            {/* 已发现工具列表 */}
            <div className="rounded-2xl border border-slate-200/80 bg-white p-5 shadow-sm dark:border-white/[0.07] dark:bg-[#121829]">
              <div className="mb-3 flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-500/10 text-teal-600 dark:text-teal-400">
                  <Wrench className="h-4 w-4" />
                </div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  已发现的 MCP 工具（{tools.length}）
                </h3>
              </div>
              {tools.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-200 py-8 text-center text-xs text-slate-400 dark:border-white/10">
                  点击上方「测试连接并发现工具」拉取该服务暴露的工具清单。
                </div>
              ) : (
                <div className="space-y-2">
                  {tools.map((t) => (
                    <div
                      key={t.name}
                      className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3 py-2 text-xs dark:border-white/[0.06] dark:bg-white/[0.03]"
                    >
                      <div className="flex items-center gap-1.5 font-mono font-semibold text-slate-800 dark:text-slate-100">
                        <Sparkles className="h-3 w-3 shrink-0 text-teal-500" />
                        {t.name}
                      </div>
                      {t.description && (
                        <div className="mt-0.5 text-slate-500 dark:text-slate-400">
                          {t.description}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      <ConfirmDialog
        open={Boolean(pendingDeleteServer)}
        title="删除 MCP 服务"
        description={`确认删除 MCP 服务「${pendingDeleteServer?.name || ''}」吗？绑定了该服务的助手将自动解除挂载。`}
        confirmLabel="确认删除"
        danger
        onConfirm={() => {
          if (pendingDeleteServer) {
            void deleteMcpServer(pendingDeleteServer.id)
          }
          setPendingDeleteServer(null)
        }}
        onCancel={() => setPendingDeleteServer(null)}
      />
    </div>
  )
}
