import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import tls from 'node:tls'
import type { NetworkProxyConfig, ProxyTestResult } from '../types'
import { checkLocalPort } from './portTools'

let runtimeProxyConfig: NetworkProxyConfig = { mode: 'system', url: '' }

export function setRuntimeProxyConfig(config: NetworkProxyConfig): void {
  runtimeProxyConfig = {
    mode:
      config.mode === 'custom' || config.mode === 'direct' ? config.mode : 'system',
    url: (config.url || '').trim()
  }

  if (runtimeProxyConfig.mode === 'custom' && runtimeProxyConfig.url) {
    process.env.HTTP_PROXY = runtimeProxyConfig.url
    process.env.HTTPS_PROXY = runtimeProxyConfig.url
    process.env.ALL_PROXY = runtimeProxyConfig.url
  } else if (runtimeProxyConfig.mode === 'direct') {
    delete process.env.HTTP_PROXY
    delete process.env.HTTPS_PROXY
    delete process.env.ALL_PROXY
  }
}

export function getRuntimeProxyConfig(): NetworkProxyConfig {
  return { ...runtimeProxyConfig }
}

/** 在 Electron 主进程下将代理规则同步给默认会话（含 BrowserWindow / dynamicFetch / updater） */
export async function applyElectronProxyConfig(config: NetworkProxyConfig): Promise<void> {
  setRuntimeProxyConfig(config)
  if (!process.versions?.electron) return
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      session?: {
        defaultSession?: {
          setProxy: (cfg: Record<string, string>) => Promise<void>
        }
        fromPartition?: (partition: string) => {
          setProxy: (cfg: Record<string, string>) => Promise<void>
        }
      }
    }
    const sessions = [
      electron?.session?.defaultSession,
      electron?.session?.fromPartition?.('momo-fetch-ephemeral')
    ].filter((s): s is { setProxy: (cfg: Record<string, string>) => Promise<void> } => Boolean(s))

    const proxyPayload: Record<string, string> =
      config.mode === 'direct'
        ? { mode: 'direct' }
        : config.mode === 'custom' && config.url.trim()
          ? {
              mode: 'fixed_servers',
              proxyRules: config.url.trim(),
              proxyBypassRules: 'localhost,127.0.0.1,::1,<local>'
            }
          : { mode: 'system' }

    await Promise.all(sessions.map((ses) => ses.setProxy(proxyPayload)))
  } catch {
    // 非 Electron 测试态或 session 未初始化时忽略
  }
}

function isLocalHostname(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return (
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '::1' ||
    h === '[::1]' ||
    h.endsWith('.local')
  )
}

function parseProxyUrl(raw: string): {
  protocol: 'http:' | 'https:' | 'socks5:'
  host: string
  port: number
  username?: string
  password?: string
} {
  let normalized = raw.trim()
  if (!/^[a-z0-9+.-]+:\/\//i.test(normalized)) {
    normalized = `http://${normalized}`
  }
  const u = new URL(normalized)
  const proto = u.protocol.toLowerCase()
  if (proto !== 'http:' && proto !== 'https:' && proto !== 'socks5:' && proto !== 'socks5h:') {
    throw new Error(`不支持的代理协议 ${u.protocol}（支持 http://、https://、socks5://）`)
  }
  const port = Number(u.port) || (proto.startsWith('socks') ? 1080 : proto === 'https:' ? 443 : 8080)
  return {
    protocol: proto.startsWith('socks') ? 'socks5:' : (proto as 'http:' | 'https:'),
    host: u.hostname,
    port,
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined
  }
}

function readExactBytes(socket: net.Socket, count: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const onData = (chunk: Buffer): void => {
      buf = Buffer.concat([buf, chunk])
      if (buf.length >= count) {
        cleanup()
        const rest = buf.subarray(count)
        if (rest.length > 0) socket.unshift(rest)
        resolve(buf.subarray(0, count))
      }
    }
    const onError = (err: Error): void => {
      cleanup()
      reject(err)
    }
    const onEnd = (): void => {
      cleanup()
      reject(new Error('SOCKS5 代理连接提前断开'))
    }
    const cleanup = (): void => {
      socket.removeListener('data', onData)
      socket.removeListener('error', onError)
      socket.removeListener('end', onEnd)
    }
    socket.on('data', onData)
    socket.on('error', onError)
    socket.on('end', onEnd)
  })
}

async function openSocks5Tunnel(
  proxy: ReturnType<typeof parseProxyUrl>,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  const socket = await new Promise<net.Socket>((resolve, reject) => {
    const s = net.connect(proxy.port, proxy.host, () => resolve(s))
    s.setTimeout(20_000, () => {
      s.destroy(new Error(`连接 SOCKS5 代理超时（${proxy.host}:${proxy.port}）`))
    })
    s.once('error', reject)
  })

  try {
    const hasAuth = Boolean(proxy.username)
    const methods = hasAuth ? [0x00, 0x02] : [0x00]
    socket.write(Buffer.from([0x05, methods.length, ...methods]))
    const greetingResp = await readExactBytes(socket, 2)
    if (greetingResp[0] !== 0x05 || greetingResp[1] === 0xff) {
      throw new Error('SOCKS5 代理拒绝了认证方式')
    }

    if (greetingResp[1] === 0x02) {
      const userBuf = Buffer.from(proxy.username || '', 'utf-8')
      const passBuf = Buffer.from(proxy.password || '', 'utf-8')
      socket.write(
        Buffer.concat([
          Buffer.from([0x01, userBuf.length]),
          userBuf,
          Buffer.from([passBuf.length]),
          passBuf
        ])
      )
      const authResp = await readExactBytes(socket, 2)
      if (authResp[1] !== 0x00) {
        throw new Error('SOCKS5 代理用户名或密码验证失败')
      }
    }

    const hostBuf = Buffer.from(targetHost, 'utf-8')
    const portBuf = Buffer.alloc(2)
    portBuf.writeUInt16BE(targetPort, 0)
    socket.write(
      Buffer.concat([Buffer.from([0x05, 0x01, 0x00, 0x03, hostBuf.length]), hostBuf, portBuf])
    )

    const head = await readExactBytes(socket, 4)
    if (head[0] !== 0x05 || head[1] !== 0x00) {
      throw new Error(`SOCKS5 CONNECT 失败（错误码 0x${head[1].toString(16)}）`)
    }
    const atyp = head[3]
    if (atyp === 0x01) {
      await readExactBytes(socket, 6)
    } else if (atyp === 0x03) {
      const lenBuf = await readExactBytes(socket, 1)
      await readExactBytes(socket, lenBuf[0] + 2)
    } else if (atyp === 0x04) {
      await readExactBytes(socket, 18)
    }

    socket.setTimeout(0)
    return socket
  } catch (err) {
    socket.destroy()
    throw err
  }
}

function openHttpConnectTunnel(
  proxy: ReturnType<typeof parseProxyUrl>,
  targetHost: string,
  targetPort: number
): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = {
      Host: `${targetHost}:${targetPort}`
    }
    if (proxy.username) {
      const auth = Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')
      headers['Proxy-Authorization'] = `Basic ${auth}`
    }

    const reqFn = proxy.protocol === 'https:' ? https.request : http.request
    const req = reqFn({
      host: proxy.host,
      port: proxy.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers,
      timeout: 20_000
    })

    req.once('connect', (res, socket) => {
      if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
        resolve(socket)
      } else {
        socket.destroy()
        reject(new Error(`HTTP 代理 CONNECT 隧道建立失败（HTTP ${res.statusCode ?? 0}）`))
      }
    })
    req.once('timeout', () => {
      req.destroy(new Error(`连接 HTTP 代理超时（${proxy.host}:${proxy.port}）`))
    })
    req.once('error', reject)
    req.end()
  })
}

async function headersToRecord(rawHeaders?: HeadersInit): Promise<Record<string, string>> {
  const out: Record<string, string> = {}
  if (!rawHeaders) return out
  const h = new Headers(rawHeaders)
  h.forEach((val, key) => {
    out[key] = val
  })
  return out
}

async function bodyToBuffer(body: BodyInit | null | undefined): Promise<Buffer | undefined> {
  if (body === null || body === undefined) return undefined
  if (typeof body === 'string') return Buffer.from(body, 'utf-8')
  if (body instanceof Uint8Array) return Buffer.from(body)
  if (body instanceof ArrayBuffer) return Buffer.from(body)
  if (body instanceof URLSearchParams) return Buffer.from(body.toString(), 'utf-8')
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer())
  }
  const ab = await new Response(body).arrayBuffer()
  return Buffer.from(ab)
}

function incomingMessageToResponse(res: http.IncomingMessage): Response {
  const headers = new Headers()
  for (const [k, v] of Object.entries(res.headers)) {
    if (Array.isArray(v)) {
      for (const item of v) headers.append(k, item)
    } else if (typeof v === 'string') {
      headers.set(k, v)
    }
  }

  const status = res.statusCode ?? 200
  const nullBodyStatus = status === 204 || status === 205 || status === 304
  if (nullBodyStatus) {
    res.resume()
    return new Response(null, { status, statusText: res.statusMessage || '', headers })
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      res.on('data', (chunk: Buffer) => {
        try {
          controller.enqueue(new Uint8Array(chunk))
        } catch {
          res.destroy()
        }
      })
      res.once('end', () => {
        try {
          controller.close()
        } catch {
          // ignore already closed
        }
      })
      res.once('error', (err) => {
        try {
          controller.error(err)
        } catch {
          // ignore
        }
      })
    },
    cancel() {
      res.destroy()
    }
  })

  return new Response(stream, {
    status,
    statusText: res.statusMessage || '',
    headers
  })
}

async function fetchViaCustomProxy(
  targetUrl: URL,
  init: RequestInit | undefined,
  proxyRawUrl: string
): Promise<Response> {
  const proxy = parseProxyUrl(proxyRawUrl)
  if (/[\r\n]/.test(targetUrl.hostname) || /[\r\n]/.test(proxy.host)) {
    throw new Error('安全拦截：URL 或代理主机名包含非法换行符')
  }
  const method = (init?.method || 'GET').toUpperCase()
  const headers = await headersToRecord(init?.headers)
  const bodyBuf = await bodyToBuffer(init?.body)
  if (bodyBuf && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-length')) {
    headers['content-length'] = String(bodyBuf.byteLength)
  }

  const isHttpsTarget = targetUrl.protocol === 'https:'
  const targetPort = Number(targetUrl.port) || (isHttpsTarget ? 443 : 80)
  const signal = init?.signal

  if (signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError')
  }

  // 明文 HTTP 目标直接走 HTTP 代理转发
  if (!isHttpsTarget && (proxy.protocol === 'http:' || proxy.protocol === 'https:')) {
    if (proxy.username) {
      const auth = Buffer.from(`${proxy.username}:${proxy.password || ''}`).toString('base64')
      headers['proxy-authorization'] = `Basic ${auth}`
    }
    headers['host'] = targetUrl.host

    const reqFn = proxy.protocol === 'https:' ? https.request : http.request
    return await new Promise<Response>((resolve, reject) => {
      const req = reqFn(
        {
          host: proxy.host,
          port: proxy.port,
          method,
          path: targetUrl.toString(),
          headers
        },
        (res) => resolve(incomingMessageToResponse(res))
      )
      const onAbort = (): void => {
        req.destroy(new DOMException('The operation was aborted.', 'AbortError'))
      }
      signal?.addEventListener('abort', onAbort, { once: true })
      req.once('error', (err) => {
        signal?.removeEventListener('abort', onAbort)
        reject(err)
      })
      req.once('response', () => {
        signal?.removeEventListener('abort', onAbort)
      })
      if (bodyBuf) req.write(bodyBuf)
      req.end()
    })
  }

  // HTTPS 目标或 SOCKS5 代理：先建隧道，再跑 HTTP/HTTPS 请求
  const rawSocket =
    proxy.protocol === 'socks5:'
      ? await openSocks5Tunnel(proxy, targetUrl.hostname, targetPort)
      : await openHttpConnectTunnel(proxy, targetUrl.hostname, targetPort)

  const connectionSocket: net.Socket = isHttpsTarget
    ? tls.connect({
        socket: rawSocket,
        servername: targetUrl.hostname
      })
    : rawSocket

  const transport = isHttpsTarget ? https : http
  connectionSocket.setTimeout(120_000, () => {
    connectionSocket.destroy(new Error('代理连接空闲超时（120 秒）'))
  })

  return await new Promise<Response>((resolve, reject) => {
    const req = transport.request(
      {
        host: targetUrl.hostname,
        port: targetPort,
        method,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        headers: {
          ...headers,
          host: targetUrl.host
        },
        createConnection: () => connectionSocket
      },
      (res) => resolve(incomingMessageToResponse(res))
    )

    const onAbort = (): void => {
      req.destroy(new DOMException('The operation was aborted.', 'AbortError'))
      connectionSocket.destroy()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    req.once('error', (err) => {
      signal?.removeEventListener('abort', onAbort)
      connectionSocket.destroy()
      reject(err)
    })
    req.once('response', () => {
      signal?.removeEventListener('abort', onAbort)
    })
    if (bodyBuf) req.write(bodyBuf)
    req.end()
  })
}

/**
 * 统一主进程 fetch 封装：
 * - 未配置自定义代理或访问 localhost/127.0.0.1 时，100% 透传 Node 原生 globalThis.fetch（零开销）
 * - 配置自定义 HTTP/HTTPS/SOCKS5 代理时，自动走纯 Node 隧道直连并完整支持 SSE 流式与 AbortSignal
 */
export async function proxiedFetch(
  input: string | URL | Request,
  init?: RequestInit,
  overrideProxy?: NetworkProxyConfig
): Promise<Response> {
  const cfg = overrideProxy ?? runtimeProxyConfig
  if (cfg.mode !== 'custom' || !cfg.url.trim()) {
    return await globalThis.fetch(input, init)
  }

  let urlStr: string
  let mergedInit: RequestInit | undefined = init
  if (typeof input === 'string') {
    urlStr = input
  } else if (input instanceof URL) {
    urlStr = input.toString()
  } else {
    urlStr = input.url
    if (!mergedInit) {
      mergedInit = {
        method: input.method,
        headers: input.headers,
        body: input.body,
        signal: input.signal
      }
    }
  }

  let parsed: URL
  try {
    parsed = new URL(urlStr)
  } catch {
    return await globalThis.fetch(input, init)
  }

  if (isLocalHostname(parsed.hostname)) {
    return await globalThis.fetch(input, init)
  }

  return await fetchViaCustomProxy(parsed, mergedInit, cfg.url)
}

export async function testProxyConnection(
  config: NetworkProxyConfig,
  probeUrl = 'https://www.gstatic.com/generate_204'
): Promise<ProxyTestResult> {
  const start = Date.now()
  if (config.mode === 'custom' && !config.url.trim()) {
    return { ok: false, latencyMs: 0, message: '请先填写代理地址，例如 http://127.0.0.1:7890' }
  }
  try {
    if (config.mode === 'custom') {
      const parsed = parseProxyUrl(config.url)
      if (isLocalHostname(parsed.host)) {
        const portStatus = await checkLocalPort(parsed.port, parsed.host, {
          timeoutMs: 600,
          includeOwner: false
        })
        if (!portStatus.inUse) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            message: `本地代理端口 ${parsed.host}:${parsed.port} 未处于监听状态，请确认代理软件已启动，或点击「扫描本地端口」自动识别正确端口。`
          }
        }
      }
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    try {
      const resp = await proxiedFetch(probeUrl, { method: 'HEAD', signal: controller.signal }, config)
      const latencyMs = Date.now() - start
      if (resp.status >= 200 && resp.status < 400) {
        return {
          ok: true,
          latencyMs,
          message: `代理连通正常（HTTP ${resp.status}，耗时 ${latencyMs}ms）`
        }
      }
      return {
        ok: false,
        latencyMs,
        message: `目标返回异常状态码 HTTP ${resp.status}（耗时 ${latencyMs}ms）`
      }
    } finally {
      clearTimeout(timer)
    }
  } catch (err) {
    const latencyMs = Date.now() - start
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      latencyMs,
      message: `代理连接失败（耗时 ${latencyMs}ms）：${msg}`
    }
  }
}
