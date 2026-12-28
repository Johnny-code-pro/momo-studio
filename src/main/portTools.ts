import { exec } from 'node:child_process'
import http from 'node:http'
import net from 'node:net'
import type {
  ListeningPortInfo,
  LocalPortDiagnosticsReport,
  PortCheckResult,
  ScannedLocalService
} from '../types'

const ALLOWED_LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '0.0.0.0'])

export function normalizeLocalHost(host?: string): string {
  const raw = (host || '127.0.0.1').trim().toLowerCase()
  if (!raw) return '127.0.0.1'
  if (!ALLOWED_LOCAL_HOSTS.has(raw)) {
    throw new Error(`出于安全限制，端口检测仅允许本机回环地址（127.0.0.1 / localhost / ::1），拒绝探测 '${raw}'`)
  }
  return raw === 'localhost' ? '127.0.0.1' : raw
}

export function assertValidPort(port: number): number {
  const n = Math.floor(Number(port))
  if (!Number.isFinite(n) || n < 1 || n > 65535) {
    throw new Error(`无效端口号：${String(port)}（有效范围 1 ~ 65535）`)
  }
  return n
}

function probeTcpConnect(host: string, port: number, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false
    const socket = net.connect({ host, port })
    const finish = (connected: boolean): void => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(connected)
    }
    socket.setTimeout(timeoutMs, () => finish(false))
    socket.once('connect', () => finish(true))
    socket.once('error', () => finish(false))
  })
}

function testTcpBind(
  host: string,
  port: number
): Promise<{ bindable: boolean; errorCode?: string }> {
  return new Promise((resolve) => {
    const server = net.createServer()
    server.unref()
    let settled = false
    const finish = (res: { bindable: boolean; errorCode?: string }): void => {
      if (settled) return
      settled = true
      try {
        server.close()
      } catch {
        // ignore
      }
      resolve(res)
    }
    server.once('error', (err: NodeJS.ErrnoException) => {
      finish({ bindable: false, errorCode: err.code || 'BIND_ERROR' })
    })
    server.once('listening', () => {
      finish({ bindable: true })
    })
    try {
      server.listen({ port, host, exclusive: true })
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code || 'BIND_ERROR'
      finish({ bindable: false, errorCode: code })
    }
  })
}

function execText(cmd: string, timeoutMs = 3000): Promise<string> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, maxBuffer: 2 * 1024 * 1024 }, (_err, stdout) => {
      resolve(String(stdout || ''))
    })
  })
}

async function resolveProcessNamesWindows(pids: number[]): Promise<Map<number, string>> {
  const map = new Map<number, string>()
  const unique = Array.from(new Set(pids.filter((p) => Number.isInteger(p) && p > 0)))
  if (unique.length === 0 || process.platform !== 'win32') return map

  const out = await execText('tasklist /FO CSV /NH', 3500)
  for (const rawLine of out.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line.startsWith('"')) continue
    // "node.exe","12345","Console","1","45,120 K"
    const match = /^"([^"]+)","(\d+)"/.exec(line)
    if (!match) continue
    const pid = Number(match[2])
    if (unique.includes(pid)) {
      map.set(pid, match[1])
    }
  }
  return map
}

function extractPortFromEndpoint(endpoint: string): { addr: string; port: number } | null {
  const trimmed = endpoint.trim()
  if (!trimmed) return null
  if (trimmed.startsWith('[')) {
    const m = /^\[([^\]]+)\]:(\d+)$/.exec(trimmed)
    if (!m) return null
    return { addr: m[1], port: Number(m[2]) }
  }
  const idx = trimmed.lastIndexOf(':')
  if (idx <= 0) return null
  const port = Number(trimmed.slice(idx + 1))
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  return { addr: trimmed.slice(0, idx), port }
}

/** 列出本机正在监听的 TCP 端口及占用进程（仅读系统快照，无修改操作） */
export async function listLocalListeningPorts(limit = 40): Promise<ListeningPortInfo[]> {
  const cap = Math.max(1, Math.min(120, Math.floor(limit) || 40))

  if (process.platform === 'win32') {
    const raw = await execText('netstat -ano -p tcp', 3500)
    const rows: Array<{ address: string; port: number; pid: number }> = []
    const seen = new Set<string>()

    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim()
      if (!trimmed.startsWith('TCP')) continue
      const cols = trimmed.split(/\s+/)
      if (cols.length < 5) continue
      const state = cols[3].toUpperCase()
      if (state !== 'LISTENING') continue
      const parsed = extractPortFromEndpoint(cols[1])
      if (!parsed) continue
      const pid = Number(cols[4]) || 0
      const key = `${parsed.port}:${pid}`
      if (seen.has(key)) continue
      seen.add(key)
      rows.push({ address: parsed.addr, port: parsed.port, pid })
    }

    rows.sort((a, b) => a.port - b.port)
    const sliced = rows.slice(0, cap)
    const names = await resolveProcessNamesWindows(sliced.map((r) => r.pid))
    return sliced.map((r) => ({
      port: r.port,
      address: r.address,
      pid: r.pid > 0 ? r.pid : undefined,
      processName: r.pid > 0 ? names.get(r.pid) : undefined
    }))
  }

  // macOS / Linux 兼容兜底
  const raw = await execText('ss -tlnp 2>/dev/null || lsof -nP -iTCP -sTCP:LISTEN 2>/dev/null', 3500)
  const items: ListeningPortInfo[] = []
  const seen = new Set<number>()
  for (const line of raw.split(/\r?\n/)) {
    const m = /(127\.0\.0\.1|0\.0\.0\.0|\[::1\]|\[::\]|\*):(\d+)/.exec(line)
    if (!m) continue
    const port = Number(m[2])
    if (!port || seen.has(port)) continue
    seen.add(port)
    const pidMatch = /pid=(\d+)/.exec(line)
    const procMatch = /"([^"]+)"/.exec(line)
    items.push({
      port,
      address: m[1],
      pid: pidMatch ? Number(pidMatch[1]) : undefined,
      processName: procMatch ? procMatch[1] : undefined
    })
    if (items.length >= cap) break
  }
  return items.sort((a, b) => a.port - b.port)
}

async function lookupPortOwner(port: number): Promise<{ pid?: number; processName?: string }> {
  const list = await listLocalListeningPorts(120).catch(() => [])
  const hit = list.find((item) => item.port === port)
  if (!hit) return {}
  return { pid: hit.pid, processName: hit.processName }
}

/**
 * 精准检测单个本机端口：
 * - 同时探测 IPv4 (127.0.0.1) 与 IPv6 (::1) 监听，防止仅查单栈漏判；
 * - 未连接成功时追加真实 OS bind() 试探，准确识别 Windows Hyper-V 保留端口 (EACCES) 与占用 (EADDRINUSE)；
 * - 若端口已被占用，自动反查占用进程 PID 与进程名。
 */
export async function checkLocalPort(
  portInput: number,
  hostInput = '127.0.0.1',
  options?: { timeoutMs?: number; includeOwner?: boolean }
): Promise<PortCheckResult> {
  const port = assertValidPort(portInput)
  const host = normalizeLocalHost(hostInput)
  const timeoutMs = Math.max(100, Math.min(5000, options?.timeoutMs ?? 450))
  const start = Date.now()

  const ipv4Open = await probeTcpConnect(host === '::1' ? '127.0.0.1' : host, port, timeoutMs)
  const ipv6Open =
    host === '127.0.0.1' || host === '::1'
      ? await probeTcpConnect('::1', port, Math.min(timeoutMs, 260))
      : false

  const inUse = ipv4Open || ipv6Open
  const latencyMs = Date.now() - start

  if (inUse) {
    const owner = options?.includeOwner !== false ? await lookupPortOwner(port) : {}
    const stackLabel = ipv4Open && ipv6Open ? 'IPv4/IPv6' : ipv6Open ? 'IPv6 (::1)' : 'IPv4'
    const ownerText = owner.pid
      ? `，占用进程：${owner.processName || '未知进程'} (PID ${owner.pid})`
      : ''
    return {
      host,
      port,
      inUse: true,
      bindable: false,
      latencyMs,
      pid: owner.pid,
      processName: owner.processName,
      errorCode: 'EADDRINUSE',
      message: `端口 ${host}:${port} 正在被监听（${stackLabel}${ownerText}）`
    }
  }

  // 未检测到监听时，做一次真实 OS bind() 试探，捕捉 Windows 保留端口 (EACCES) 或通配地址占用
  const bindRes = await testTcpBind(host, port)
  if (!bindRes.bindable) {
    const reason =
      bindRes.errorCode === 'EACCES'
        ? '该端口属于 Windows 系统保留/Hyper-V 排除端口段（EACCES），不可绑定'
        : `端口无法绑定（${bindRes.errorCode || 'EADDRINUSE'}）`
    return {
      host,
      port,
      inUse: bindRes.errorCode === 'EADDRINUSE',
      bindable: false,
      latencyMs: Date.now() - start,
      errorCode: bindRes.errorCode,
      message: `端口 ${host}:${port} 不可用：${reason}`
    }
  }

  return {
    host,
    port,
    inUse: false,
    bindable: true,
    latencyMs: Date.now() - start,
    message: `端口 ${host}:${port} 空闲且可正常绑定`
  }
}

/** 从指定起始端口自动寻找下一个真正空闲且可绑定的安全端口（最多连续试探 100 个端口） */
export async function findFreeLocalPort(
  startPortInput = 3000,
  endPortInput = 65535,
  hostInput = '127.0.0.1'
): Promise<{ ok: boolean; port?: number; checkedCount: number; message: string }> {
  const startPort = assertValidPort(startPortInput)
  const endPort = Math.max(startPort, Math.min(65535, assertValidPort(endPortInput)))
  const host = normalizeLocalHost(hostInput)

  const maxScan = Math.min(endPort - startPort + 1, 100)
  for (let i = 0; i < maxScan; i++) {
    const candidate = startPort + i
    const res = await checkLocalPort(candidate, host, { timeoutMs: 220, includeOwner: false })
    if (!res.inUse && res.bindable) {
      return {
        ok: true,
        port: candidate,
        checkedCount: i + 1,
        message:
          candidate === startPort
            ? `首选端口 ${candidate} 空闲可用`
            : `原端口 ${startPort} 已被占用，已自动分配空闲可用端口 ${candidate}`
      }
    }
  }

  return {
    ok: false,
    checkedCount: maxScan,
    message: `从端口 ${startPort} 起连续检测 ${maxScan} 个端口均不可用，请换用其他端口段（如 4000 / 8100）`
  }
}

/** 仅允许探测本机回环 HTTP 服务健康状态（避免 SSRF，适合 Agent 启动 dev server 后校验 HTTP 200） */
export function probeLocalHttpHealth(
  portInput: number,
  urlPath = '/',
  timeoutMs = 2000
): Promise<{
  ok: boolean
  status?: number
  latencyMs: number
  preview?: string
  message: string
}> {
  const port = assertValidPort(portInput)
  const cleanPath = urlPath.startsWith('/') ? urlPath : `/${urlPath}`
  const start = Date.now()

  return new Promise((resolve) => {
    let settled = false
    const finish = (res: {
      ok: boolean
      status?: number
      latencyMs: number
      preview?: string
      message: string
    }): void => {
      if (settled) return
      settled = true
      resolve(res)
    }

    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: cleanPath,
        method: 'GET',
        timeout: Math.max(300, Math.min(10_000, timeoutMs))
      },
      (res) => {
        const chunks: Buffer[] = []
        let total = 0
        res.on('data', (chunk: Buffer) => {
          if (total < 1024) {
            chunks.push(chunk)
            total += chunk.length
          }
        })
        res.on('end', () => {
          const latencyMs = Date.now() - start
          const status = res.statusCode ?? 0
          const preview = Buffer.concat(chunks)
            .toString('utf-8')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 200)
          const ok = status >= 200 && status < 400
          finish({
            ok,
            status,
            latencyMs,
            preview,
            message: ok
              ? `本地 HTTP 服务 127.0.0.1:${port}${cleanPath} 健康（HTTP ${status}，${latencyMs}ms）`
              : `本地 HTTP 服务返回 HTTP ${status}（${latencyMs}ms）`
          })
        })
      }
    )

    req.once('timeout', () => {
      req.destroy()
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        message: `探测 127.0.0.1:${port}${cleanPath} 超时（>${timeoutMs}ms）`
      })
    })

    req.once('error', (err: NodeJS.ErrnoException) => {
      finish({
        ok: false,
        latencyMs: Date.now() - start,
        message: `无法连接本地服务 127.0.0.1:${port}${cleanPath}（${err.code || err.message}）`
      })
    })

    req.end()
  })
}

const KNOWN_LOCAL_PROBES: Array<{
  port: number
  label: string
  category: ScannedLocalService['category']
  suggestedUrl?: string
}> = [
  { port: 7897, label: 'Clash Verge / Mihomo 混合代理', category: 'proxy', suggestedUrl: 'http://127.0.0.1:7897' },
  { port: 7890, label: 'Clash 混合代理', category: 'proxy', suggestedUrl: 'http://127.0.0.1:7890' },
  { port: 7891, label: 'Clash SOCKS5 代理', category: 'proxy', suggestedUrl: 'socks5://127.0.0.1:7891' },
  { port: 10809, label: 'v2rayN HTTP 代理', category: 'proxy', suggestedUrl: 'http://127.0.0.1:10809' },
  { port: 10808, label: 'v2rayN SOCKS5 代理', category: 'proxy', suggestedUrl: 'socks5://127.0.0.1:10808' },
  { port: 1080, label: '通用 SOCKS5 代理', category: 'proxy', suggestedUrl: 'socks5://127.0.0.1:1080' },
  { port: 20171, label: 'v2rayA HTTP 代理', category: 'proxy', suggestedUrl: 'http://127.0.0.1:20171' },
  { port: 11434, label: 'Ollama 本地大模型引擎', category: 'ai-engine', suggestedUrl: 'http://localhost:11434/v1' },
  { port: 1234, label: 'LM Studio 本地引擎', category: 'ai-engine', suggestedUrl: 'http://localhost:1234/v1' },
  { port: 8000, label: '本地 API / vLLM (8000)', category: 'ai-engine', suggestedUrl: 'http://localhost:8000/v1' },
  { port: 3000, label: '常用开发服务端口 (3000)', category: 'dev' },
  { port: 5173, label: 'Vite 开发服务端口 (5173)', category: 'dev' },
  { port: 8080, label: '常用 Web 服务端口 (8080)', category: 'dev' }
]

/** 一键并发体检本机常见代理端口、本地大模型引擎端口与常用开发端口 */
export async function scanLocalServicesAndProxies(): Promise<LocalPortDiagnosticsReport> {
  const listening = await listLocalListeningPorts(120).catch(() => [])
  const ownerMap = new Map<number, ListeningPortInfo>()
  for (const item of listening) {
    if (!ownerMap.has(item.port)) ownerMap.set(item.port, item)
  }

  const services = await Promise.all(
    KNOWN_LOCAL_PROBES.map(async (item): Promise<ScannedLocalService> => {
      const start = Date.now()
      const open =
        (await probeTcpConnect('127.0.0.1', item.port, 300)) ||
        (await probeTcpConnect('::1', item.port, 200))
      const owner = ownerMap.get(item.port)
      return {
        port: item.port,
        label: item.label,
        category: item.category,
        active: open,
        latencyMs: Date.now() - start,
        suggestedUrl: item.suggestedUrl,
        pid: open ? owner?.pid : undefined,
        processName: open ? owner?.processName : undefined
      }
    })
  )

  return {
    scannedAt: Date.now(),
    services,
    listeningCount: listening.length
  }
}
