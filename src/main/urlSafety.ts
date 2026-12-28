import dns from 'node:dns/promises'
import net from 'node:net'
import { proxiedFetch } from './proxy'

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'metadata.google.internal',
  'metadata.goog',
  'instance-data'
])

function isPrivateIpv4(ip: string, allowFakeIpBenchmark = false): boolean {
  const parts = ip.split('.').map((n) => Number(n))
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true
  }
  const [a, b] = parts
  if (a === 0) return true // 0.0.0.0/8
  if (a === 10) return true // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true // 169.254.0.0/16 link-local & cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12
  if (a === 192 && b === 168) return true // 192.168.0.0/16
  if (a === 192 && b === 0 && (parts[2] === 0 || parts[2] === 2)) return true
  // 注：198.18.0.0/15 被 Clash / Mihomo / Surge 等主流 TUN Fake-IP 代理广泛用作公开域名的虚拟映射段；
  // 禁止直接以 IP 字面量访问，但允许由合法公开域名经本机 Fake-IP DNS 解析返回
  if (!allowFakeIpBenchmark && a === 198 && (b === 18 || b === 19)) return true
  if (a >= 224) return true // multicast & reserved
  return false
}

export function isPrivateOrReservedIp(rawIp: string, allowFakeIpBenchmark = false): boolean {
  const ip = rawIp.trim().replace(/^\[|\]$/g, '').toLowerCase()
  const ipVersion = net.isIP(ip)
  if (ipVersion === 4) {
    return isPrivateIpv4(ip, allowFakeIpBenchmark)
  }
  if (ipVersion === 6) {
    if (ip === '::' || ip === '::1') return true
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true // ULA fc00::/7
    if (ip.startsWith('fe8') || ip.startsWith('fe9') || ip.startsWith('fea') || ip.startsWith('feb')) {
      return true // link-local fe80::/10
    }
    if (ip.startsWith('ff')) return true // multicast
    // IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1 或 ::ffff:7f00:1)
    if (ip.startsWith('::ffff:')) {
      const mapped = ip.slice('::ffff:'.length)
      if (net.isIP(mapped) === 4) {
        return isPrivateIpv4(mapped)
      }
      const hexParts = mapped.split(':')
      if (hexParts.length === 2) {
        const hi = parseInt(hexParts[0], 16)
        const lo = parseInt(hexParts[1], 16)
        if (!Number.isNaN(hi) && !Number.isNaN(lo)) {
          const ipv4 = `${(hi >> 8) & 255}.${hi & 255}.${(lo >> 8) & 255}.${lo & 255}`
          return isPrivateIpv4(ipv4)
        }
      }
      return true
    }
    return false
  }
  return false
}

/** 同步检查 URL 字面量是否指向内网/本机/非法协议（适用于 will-navigate / will-redirect 同步回调） */
export function isLiterallyUnsafePublicUrl(rawUrl: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(rawUrl.trim())
  } catch {
    return 'URL 格式无效'
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return `仅允许 http:// 或 https:// 协议（收到 ${parsed.protocol}）`
  }
  if (parsed.username || parsed.password) {
    return '出于安全考虑，禁止抓取包含内嵌账号密码的 URL'
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host) return '目标主机名为空'
  if (
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal')
  ) {
    return `安全拦截（SSRF 防护）：禁止访问本机或内网域名 '${host}'`
  }
  if (net.isIP(host) && isPrivateOrReservedIp(host)) {
    return `安全拦截（SSRF 防护）：禁止访问私有或保留网段地址 '${host}'`
  }
  return null
}

/**
 * 完整 SSRF 防护校验：验证协议 + 拒绝私有/环回/云元数据字面量 + 解析全部 DNS 记录拒绝任何内网指向
 */
export async function assertSafePublicHttpUrl(rawUrl: string): Promise<URL> {
  const literalErr = isLiterallyUnsafePublicUrl(rawUrl)
  if (literalErr) {
    throw new Error(literalErr)
  }
  const parsed = new URL(rawUrl.trim())
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()

  if (!net.isIP(host)) {
    let records: Array<{ address: string; family: number }>
    try {
      records = await dns.lookup(host, { all: true, verbatim: true })
    } catch {
      // 若本机启用了自定义代理且本地 DNS 无法解析海外域名，放行交由代理隧道解析；但字面量内网已在上方拦截
      return parsed
    }
    for (const rec of records) {
      if (isPrivateOrReservedIp(rec.address, true)) {
        throw new Error(
          `安全拦截（SSRF 防护）：域名 '${host}' 解析到内网或保留地址 '${rec.address}'，已拒绝访问`
        )
      }
    }
  }
  return parsed
}

/**
 * 带全链路 SSRF 防护、逐跳重定向校验、自定义代理支持与响应体上限的公开网页抓取
 */
export async function safePublicFetch(
  rawUrl: string,
  options?: {
    timeoutMs?: number
    headers?: Record<string, string>
    maxRedirects?: number
    maxBytes?: number
  }
): Promise<{ response: Response; finalUrl: string; text: string }> {
  const timeoutMs = options?.timeoutMs ?? 12_000
  const maxRedirects = options?.maxRedirects ?? 5
  const maxBytes = options?.maxBytes ?? 3 * 1024 * 1024

  let currentUrl = rawUrl.trim()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    for (let hop = 0; hop <= maxRedirects; hop++) {
      await assertSafePublicHttpUrl(currentUrl)
      const res = await proxiedFetch(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: options?.headers
      })

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) {
          throw new Error(`HTTP ${res.status} 重定向缺少 Location 头`)
        }
        currentUrl = new URL(loc, currentUrl).toString()
        if (hop === maxRedirects) {
          throw new Error(`网页重定向次数超过上限（${maxRedirects} 次）`)
        }
        continue
      }

      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`)
      }

      const contentLen = Number(res.headers.get('content-length') || 0)
      if (contentLen > maxBytes) {
        throw new Error(`响应体积过大（>${Math.round(maxBytes / (1024 * 1024))} MB），已中止读取`)
      }

      const reader = res.body?.getReader()
      if (!reader) {
        const text = await res.text()
        return { response: res, finalUrl: currentUrl, text: text.slice(0, maxBytes) }
      }

      const chunks: Uint8Array[] = []
      let total = 0
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (value) {
          total += value.byteLength
          if (total > maxBytes) {
            await reader.cancel().catch(() => {})
            break
          }
          chunks.push(value)
        }
      }
      const merged = Buffer.concat(chunks.map((c) => Buffer.from(c)))
      return { response: res, finalUrl: currentUrl, text: merged.toString('utf-8') }
    }

    throw new Error('网页请求超过最大跳转次数')
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 校验客户端自动更新源 URL：生产打包态强制要求 HTTPS，防止中间人劫持下发恶意安装包
 */
export function validateUpdateFeedUrl(rawUrl: string, requireHttps = true): string {
  const trimmed = (rawUrl || '').trim()
  if (!trimmed) return ''
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('更新源 URL 格式无效，必须以 https:// 开头')
  }
  const host = parsed.hostname.toLowerCase()
  const isLocalDev = host === 'localhost' || host === '127.0.0.1'
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && !requireHttps && isLocalDev)) {
    throw new Error('出于安全考虑，自动更新源必须使用 HTTPS 协议（https://...）')
  }
  return trimmed
}
