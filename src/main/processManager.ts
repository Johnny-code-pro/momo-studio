import { type ChildProcess, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import type OpenAI from 'openai'
import type { ManagedProcessInfo } from '../types'
import { isCatastrophicCommand, resolveSafePath } from './tools'

const MAX_CONCURRENT_PROCESSES = 6
const MAX_BUFFER_CHARS = 40_000
const DEFAULT_WAIT_MS = 2500

interface ManagedProcessEntry {
  id: string
  command: string
  cwd: string
  child: ChildProcess
  pid?: number
  status: 'running' | 'exited' | 'killed' | 'error'
  exitCode?: number | null
  startedAt: number
  endedAt?: number
  outputBuffer: string
  detectedPorts: Set<number>
}

const processes = new Map<string, ManagedProcessEntry>()

function killTree(pid: number | undefined): void {
  if (!pid) return
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        windowsHide: true
      })
    } else {
      process.kill(-pid, 'SIGKILL')
    }
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // already exited
    }
  }
}

function appendOutput(entry: ManagedProcessEntry, text: string): void {
  if (!text) return
  entry.outputBuffer += text
  if (entry.outputBuffer.length > MAX_BUFFER_CHARS) {
    entry.outputBuffer = entry.outputBuffer.slice(-MAX_BUFFER_CHARS)
  }

  // 自动嗅探日志中的本机监听端口（如 http://localhost:5173 / 127.0.0.1:8080 / :3000）
  const portRegex = /(?:https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):|listening\s+on\s+(?:port\s+)?:?|port\s+)(?<port>\d{2,5})/gi
  let m: RegExpExecArray | null
  while ((m = portRegex.exec(text)) !== null) {
    const p = Number(m.groups?.port)
    if (Number.isInteger(p) && p >= 80 && p <= 65535) {
      entry.detectedPorts.add(p)
    }
  }
}

function toPublicInfo(entry: ManagedProcessEntry, tailChars = 2000): ManagedProcessInfo {
  const recentOutput =
    entry.outputBuffer.length > tailChars
      ? entry.outputBuffer.slice(-tailChars)
      : entry.outputBuffer
  return {
    id: entry.id,
    command: entry.command,
    cwd: entry.cwd,
    pid: entry.pid,
    status: entry.status,
    exitCode: entry.exitCode,
    startedAt: entry.startedAt,
    endedAt: entry.endedAt,
    detectedPorts: Array.from(entry.detectedPorts).sort((a, b) => a - b),
    recentOutput
  }
}

function pruneOldFinished(): void {
  if (processes.size <= 16) return
  const finished = Array.from(processes.values())
    .filter((p) => p.status !== 'running')
    .sort((a, b) => (a.endedAt ?? a.startedAt) - (b.endedAt ?? b.startedAt))
  while (processes.size > 12 && finished.length > 0) {
    const oldest = finished.shift()
    if (oldest) processes.delete(oldest.id)
  }
}

export async function startManagedProcess(args: {
  command: string
  cwd?: string
  workspacePaths: string[]
  allowOutsideOnce?: boolean
  waitMs?: number
}): Promise<{ ok: boolean; info?: ManagedProcessInfo; output: string }> {
  const command = args.command.trim()
  if (!command) {
    return { ok: false, output: 'Error: command 不能为空' }
  }
  if (isCatastrophicCommand(command)) {
    return { ok: false, output: 'Error: 检测到灾难级系统命令，已拦截。' }
  }

  const runningCount = Array.from(processes.values()).filter((p) => p.status === 'running').length
  if (runningCount >= MAX_CONCURRENT_PROCESSES) {
    return {
      ok: false,
      output: `Error: 当前已有 ${runningCount} 个后台进程正在运行（上限 ${MAX_CONCURRENT_PROCESSES} 个），请先使用 stop_process 停止不再需要的进程。`
    }
  }

  const targetCwd = await resolveSafePath(
    args.workspacePaths,
    args.cwd || '.',
    Boolean(args.allowOutsideOnce)
  )

  const id = `proc_${crypto.randomBytes(4).toString('hex')}`
  const isWin = process.platform === 'win32'
  const child = isWin
    ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', command], {
        cwd: targetCwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })
    : spawn('/bin/sh', ['-c', command], {
        cwd: targetCwd,
        detached: true,
        stdio: ['ignore', 'pipe', 'pipe']
      })

  const entry: ManagedProcessEntry = {
    id,
    command,
    cwd: targetCwd,
    child,
    pid: child.pid,
    status: 'running',
    startedAt: Date.now(),
    outputBuffer: '',
    detectedPorts: new Set<number>()
  }

  processes.set(id, entry)
  pruneOldFinished()

  child.stdout?.on('data', (buf: Buffer) => appendOutput(entry, buf.toString('utf-8')))
  child.stderr?.on('data', (buf: Buffer) => appendOutput(entry, buf.toString('utf-8')))

  child.on('error', (err) => {
    appendOutput(entry, `\n[process error] ${err.message}\n`)
    if (entry.status === 'running') {
      entry.status = 'error'
      entry.endedAt = Date.now()
    }
  })

  child.on('close', (code) => {
    if (entry.status === 'running') {
      entry.status = 'exited'
    }
    entry.exitCode = code
    entry.endedAt = Date.now()
  })

  // 短暂等待以捕获初始启动日志、监听端口或立即报错退出
  const waitMs = Math.min(10_000, Math.max(300, Number(args.waitMs) || DEFAULT_WAIT_MS))
  await new Promise<void>((resolve) => {
    let settled = false
    const done = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(done, waitMs)
    child.once('close', done)
    child.once('error', done)
  })

  const info = toPublicInfo(entry, 4000)
  const portHint =
    info.detectedPorts.length > 0
      ? `\n检测到监听端口：${info.detectedPorts.map((p) => `http://127.0.0.1:${p}`).join(', ')}`
      : ''
  const logPreview = info.recentOutput.trim() || '(暂未产生输出)'

  if (info.status === 'error' || (info.status === 'exited' && (info.exitCode ?? 0) !== 0)) {
    return {
      ok: false,
      info,
      output: `后台进程启动后异常退出（process_id=${info.id}, status=${info.status}, exitCode=${info.exitCode ?? 'unknown'}）\n工作目录：${info.cwd}\n输出日志：\n${logPreview}`
    }
  }

  return {
    ok: true,
    info,
    output: `后台进程已启动（process_id=${info.id}, pid=${info.pid ?? 'N/A'}, status=${info.status}）\n命令：${info.command}\n工作目录：${info.cwd}${portHint}\n初始输出：\n${logPreview}`
  }
}

export function readManagedProcessOutput(
  processId: string,
  tailChars = 6000
): { ok: boolean; info?: ManagedProcessInfo; output: string } {
  const entry = processes.get(processId.trim())
  if (!entry) {
    return { ok: false, output: `Error: 未找到后台进程 ${processId}` }
  }
  const safeTail = Math.min(12_000, Math.max(500, Number(tailChars) || 6000))
  const info = toPublicInfo(entry, safeTail)
  const ports =
    info.detectedPorts.length > 0 ? `\n检测端口：${info.detectedPorts.join(', ')}` : ''
  return {
    ok: true,
    info,
    output: `process_id=${info.id} | status=${info.status} | pid=${info.pid ?? 'N/A'} | exitCode=${info.exitCode ?? '-'}${ports}\n--- 最近输出 ---\n${info.recentOutput || '(无输出)'}`
  }
}

export function stopManagedProcess(processId: string): { ok: boolean; output: string } {
  const entry = processes.get(processId.trim())
  if (!entry) {
    return { ok: false, output: `Error: 未找到后台进程 ${processId}` }
  }
  if (entry.status === 'running') {
    entry.status = 'killed'
    entry.endedAt = Date.now()
    killTree(entry.pid)
    return {
      ok: true,
      output: `已终止后台进程 ${entry.id}（pid=${entry.pid ?? 'N/A'}，命令：${entry.command}）`
    }
  }
  return {
    ok: true,
    output: `后台进程 ${entry.id} 已处于 ${entry.status} 状态（exitCode=${entry.exitCode ?? '-'}）。`
  }
}

export function listManagedProcesses(): ManagedProcessInfo[] {
  return Array.from(processes.values())
    .sort((a, b) => b.startedAt - a.startedAt)
    .map((entry) => toPublicInfo(entry, 1000))
}

export function stopAllManagedProcesses(): void {
  for (const entry of processes.values()) {
    if (entry.status === 'running') {
      entry.status = 'killed'
      entry.endedAt = Date.now()
      killTree(entry.pid)
    }
  }
}

export const PROCESS_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'start_process',
      description:
        '【后台常驻进程（高风险）】在工作区内启动长驻服务（如 npm run dev / vite / python -m http.server / 后端 API），不会阻塞超时。返回 process_id、自动嗅探到的本机端口与初始日志。启动前建议先用 check_port 或 find_free_port 避免端口冲突。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要后台运行的命令' },
          cwd: { type: 'string', description: '可选工作目录（默认主工作区根目录）' },
          wait_ms: {
            type: 'number',
            description: '启动后等待采集初始日志的毫秒数（默认 2500，范围 300~10000）'
          }
        },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_process_output',
      description: '【只读】查看指定后台进程的运行状态、嗅探到的端口与最新 stdout/stderr 输出日志。',
      parameters: {
        type: 'object',
        properties: {
          process_id: { type: 'string', description: 'start_process 返回的 process_id' },
          tail_chars: { type: 'number', description: '返回末尾字符数（默认 6000，最大 12000）' }
        },
        required: ['process_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'stop_process',
      description: '停止并清理指定的后台常驻进程树（自动释放所占端口）。',
      parameters: {
        type: 'object',
        properties: {
          process_id: { type: 'string', description: '要终止的 process_id' }
        },
        required: ['process_id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_processes',
      description: '【只读】列出当前所有由 MoMo Studio 托管的后台进程（含运行中与最近已退出）及其端口。',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  }
]
