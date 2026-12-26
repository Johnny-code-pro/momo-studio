import { exec } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { PermissionMode } from '../types'
import { getUserDesktopPath, getUserDocumentsPath } from './tools'

export interface RuntimeProbeResult {
  python: string | null
  node: string | null
  git: string | null
  probedAt: number
}

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  '.next',
  '__pycache__',
  '.venv',
  'venv',
  '.idea',
  '.vscode'
])

const MAX_TREE_ENTRIES = 100
const TREE_CACHE_TTL_MS = 15_000

let cachedProbe: RuntimeProbeResult | null = null
let probePromise: Promise<RuntimeProbeResult> | null = null
const workspaceTreeCache = new Map<string, { value: string; expiresAt: number }>()

/** 文件写入或脚本执行后清理目录树缓存，避免读到过期目录结构 */
export function invalidateWorkspaceTreeCache(): void {
  workspaceTreeCache.clear()
}

function probeCommand(cmd: string, timeoutMs = 4000): Promise<string | null> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true }, (err, stdout, stderr) => {
      if (err) {
        resolve(null)
        return
      }
      const line = (stdout || stderr || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((s) => s.length > 0)
      resolve(line || null)
    })
  })
}

async function runRuntimeProbe(): Promise<RuntimeProbeResult> {
  const [pythonDirect, nodeVer, gitVer] = await Promise.all([
    probeCommand('python --version'),
    probeCommand('node -v'),
    probeCommand('git --version')
  ])

  let pythonVer = pythonDirect
  if (!pythonVer && process.platform === 'win32') {
    pythonVer = await probeCommand('py --version')
  }

  cachedProbe = {
    python: pythonVer,
    node: nodeVer,
    git: gitVer,
    probedAt: Date.now()
  }
  return cachedProbe
}

/** 应用启动时异步探测一次并缓存运行环境版本 */
export function initRuntimeEnvironmentProbe(): void {
  if (!probePromise) {
    probePromise = runRuntimeProbe()
  }
}

export async function getRuntimeProbeResult(): Promise<RuntimeProbeResult> {
  if (cachedProbe) return cachedProbe
  if (!probePromise) {
    probePromise = runRuntimeProbe()
  }
  return await probePromise
}

/** 列出授权工作区前 2 层简要目录结构（总计最多 100 条，带 15 秒内存缓存与并发扫描） */
export async function buildWorkspaceTreeSummary(workspacePaths: string[]): Promise<string> {
  const validRoots = Array.from(
    new Set(workspacePaths.map((p) => p.trim()).filter((p) => p.length > 0))
  )
  if (validRoots.length === 0) return ''

  const cacheKey = validRoots.map((p) => path.resolve(p).toLowerCase()).join('|')
  const cached = workspaceTreeCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value
  }

  const lines: string[] = []
  let entryCount = 0
  let truncated = false

  for (const rawRoot of validRoots) {
    if (entryCount >= MAX_TREE_ENTRIES) {
      truncated = true
      break
    }

    const root = path.resolve(rawRoot)
    const stat = await fs.stat(root).catch(() => null)
    if (!stat || !stat.isDirectory()) {
      lines.push(`- ${root}（目录不存在或不可访问）`)
      continue
    }

    lines.push(`工作区目录：${root}`)
    const level1 = await fs.readdir(root, { withFileTypes: true }).catch(() => [])
    const sorted1 = [...level1]
      .filter((item) => !IGNORED_DIRS.has(item.name))
      .sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name)
      })

    // 并发预读取前 20 个一级子目录，避免串行磁盘等待
    const subDirsToRead = sorted1
      .filter((item) => item.isDirectory() && !item.isSymbolicLink())
      .slice(0, 20)
    const level2Entries = await Promise.all(
      subDirsToRead.map(async (item) => {
        const entries = await fs.readdir(path.join(root, item.name), { withFileTypes: true }).catch(() => [])
        return [item.name, entries] as const
      })
    )
    const level2Map = new Map(level2Entries)

    for (const item of sorted1) {
      if (entryCount >= MAX_TREE_ENTRIES) {
        truncated = true
        break
      }
      entryCount++
      lines.push(`  ${item.isDirectory() ? '[DIR]' : '[FILE]'} ${item.name}`)

      const level2 = level2Map.get(item.name)
      if (level2) {
        const sorted2 = [...level2]
          .filter((sub) => !IGNORED_DIRS.has(sub.name))
          .sort((a, b) => {
            if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
            return a.name.localeCompare(b.name)
          })
        for (const sub of sorted2) {
          if (entryCount >= MAX_TREE_ENTRIES) {
            truncated = true
            break
          }
          entryCount++
          lines.push(`    ${sub.isDirectory() ? '[DIR]' : '[FILE]'} ${sub.name}`)
        }
      }
    }
  }

  if (truncated) {
    lines.push(`...（目录条目已达上限 ${MAX_TREE_ENTRIES} 条，如需查看更多请使用 list_dir 或 search_files）`)
  }
  const result = lines.join('\n')
  workspaceTreeCache.set(cacheKey, { value: result, expiresAt: Date.now() + TREE_CACHE_TTL_MS })
  return result
}

const PERMISSION_LABELS: Record<PermissionMode, string> = {
  review: '审核模式（写文件/生成文档/执行命令前将弹窗由用户确认）',
  auto: '自动模式（工作区与桌面内读写、生成 PPT/Excel、常规命令全自动执行，仅危险删除/越界需确认）',
  'full-auto': '全自动模式（自主执行文件读写、跨目录任务、生成 PPT/Excel 与命令，仅极端系统破坏操作拦截）'
}

const TOOL_BRIEF_DESCRIPTIONS: Record<string, string> = {
  create_ppt: 'create_ppt（精美 16:9 .pptx）',
  create_docx: 'create_docx（专业排版 Word .docx）',
  create_excel: 'create_excel（多表 .xlsx）',
  list_dir: 'list_dir（列目录）',
  read_file: 'read_file（读文本文件）',
  search_files: 'search_files（搜索文件）',
  read_document: 'read_document（读 .pdf/.docx/.xlsx）',
  write_file: 'write_file（写文件）',
  edit_file: 'edit_file（局部修改文件）',
  run_command: 'run_command（运行本机命令）',
  web_search: 'web_search（实时联网搜索）',
  fetch_url: 'fetch_url（抓取网页正文）',
  update_memory: 'update_memory（更新跨会话长期记忆）'
}

export async function buildDynamicEnvironmentPrompt(args: {
  workspacePaths: string[]
  toolsEnabled: boolean
  allowShell: boolean
  webSearchEnabled?: boolean
  permissionMode?: PermissionMode
  mcpToolNames?: string[]
  /** 本轮实际注入给模型的完整工具名称列表（与 API tools 参数严格同源） */
  injectedToolNames?: string[]
}): Promise<string> {
  const probe = await getRuntimeProbeResult()
  const platformLabel =
    process.platform === 'win32'
      ? `Windows (${os.release()} ${os.arch()}) / Shell: PowerShell & cmd.exe`
      : process.platform === 'darwin'
        ? `macOS (${os.release()} ${os.arch()}) / Shell: zsh`
        : `Linux (${os.release()} ${os.arch()}) / Shell: bash`

  const runtimeParts = [
    `Python: ${probe.python || '未检测到'}`,
    `Node.js: ${probe.node || '未检测到'}`,
    `Git: ${probe.git || '未检测到'}`
  ]

  const desktopPath = getUserDesktopPath()
  const docsPath = getUserDocumentsPath()
  const permMode: PermissionMode = args.permissionMode ?? 'review'

  // 与真实注入工具集严格同源生成可用工具列表，杜绝提示词与实际工具集自相矛盾
  const effectiveTools = args.injectedToolNames
    ? args.injectedToolNames.filter((name) => name !== 'run_command' || args.allowShell)
    : [
        'update_memory',
        ...(args.toolsEnabled && args.workspacePaths.length > 0
          ? [
              'create_ppt',
              'create_docx',
              'create_excel',
              'list_dir',
              'read_file',
              'search_files',
              'read_document',
              'write_file',
              'edit_file',
              ...(args.allowShell ? ['run_command'] : [])
            ]
          : []),
        ...(args.webSearchEnabled ? ['web_search', 'fetch_url'] : []),
        ...(args.mcpToolNames ?? [])
      ]

  const builtinToolLabels = effectiveTools
    .filter((name) => !name.startsWith('mcp__'))
    .map((name) => TOOL_BRIEF_DESCRIPTIONS[name] || name)

  const lines: string[] = [
    '---',
    '【当前运行环境信息（自动注入）】',
    `- 宿主软件：MoMo Studio（本地优先桌面 AI 工作站，支持多模型、PPT/Word/Excel 原生生成、知识库 RAG、联网搜索、MCP、Skills 与跨会话长期记忆）`,
    `- 操作系统与终端：${platformLabel}`,
    `- 用户桌面路径：${desktopPath}（在工具 path 参数中可直接写 "desktop/文件名"）`,
    `- 用户文档路径：${docsPath}`,
    `- 当前本地时间：${new Date().toLocaleString('zh-CN', { hour12: false })}`,
    `- 当前安全权限模式：${PERMISSION_LABELS[permMode]}`,
    `- 可用本地运行时：${runtimeParts.join(' | ')}`,
    `- 联网搜索开关：${
      args.webSearchEnabled
        ? '已开启（本轮可调用 web_search 与 fetch_url 获取实时网页信息）'
        : '已关闭（本轮未注入联网工具；若用户询问实时新闻/在线信息，请如实提示用户点击输入框底部的「联网」按钮开启，切勿将此临时开关状态写入长期记忆）'
    }`,
    `- 本轮实际可用工具（与接口 tools 严格一致）：${builtinToolLabels.join('、') || '无'}${
      args.toolsEnabled && !args.allowShell ? '（注：run_command 当前未开启）' : ''
    }`
  ]

  if (args.toolsEnabled && args.workspacePaths.length > 0) {
    const resolvedRoots = args.workspacePaths.map((p) => path.resolve(p))
    lines.push(`- 已授权工作区（${resolvedRoots.length} 个）：${resolvedRoots.join(' ; ')}`)
    lines.push(
      '- 执行准则（非常重要）：你具备真实动手能力！接到用户的制作 PPT/Word/Excel、查目录、读文档或处理工作区文件请求时，请直接调用上述可用工具交付完整成果，不要反问“选方案 A 还是 B”拖延执行；涉及删除文件（del/rm）务必先向用户说明待删路径并征求同意。严禁将临时工具开关或权限状态写入长期记忆 MEMORY.md。'
    )

    const treeSummary = await buildWorkspaceTreeSummary(resolvedRoots)
    if (treeSummary) {
      lines.push('- 工作区前 2 层目录结构：')
      lines.push(treeSummary)
    }
  }

  if (args.mcpToolNames && args.mcpToolNames.length > 0) {
    lines.push(`- 已挂载 MCP 工具：${args.mcpToolNames.join(', ')}`)
  }

  lines.push('---')
  return lines.join('\n')
}
