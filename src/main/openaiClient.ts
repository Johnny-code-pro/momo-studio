import dns from 'node:dns'
import OpenAI from 'openai'
import type { ProviderEndpointInput } from '../types'

// Windows 下优先 IPv4，避免部分网络环境下 IPv6 TLS 握手 ECONNRESET
try {
  dns.setDefaultResultOrder('ipv4first')
} catch {
  // ignore
}

export function normalizeBaseURL(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) {
    throw new Error('Base URL 不能为空')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Base URL 格式无效：${trimmed}（必须以 http:// 或 https:// 开头）`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议 ${parsed.protocol}，仅支持 http:// 或 https://`)
  }

  let normalized = trimmed.replace(/\/+$/, '')
  if (normalized.endsWith('/chat/completions')) {
    normalized = normalized.slice(0, -'/chat/completions'.length)
  } else if (normalized.endsWith('/models')) {
    normalized = normalized.slice(0, -'/models'.length)
  }
  return normalized
}

export function createOpenAIClient(input: ProviderEndpointInput): OpenAI {
  const baseURL = normalizeBaseURL(input.baseURL)
  const apiKey = input.apiKey.trim() || (input.type === 'ollama' ? 'ollama' : '')

  // 统一使用 Node 原生 globalThis.fetch（避免 Electron net.fetch 在 POST 流式请求触发 ERR_INVALID_ARGUMENT）
  return new OpenAI({
    apiKey: apiKey || 'missing-api-key',
    baseURL,
    fetch: globalThis.fetch,
    maxRetries: 1,
    timeout: 120_000
  })
}

export interface FormattedError {
  status?: number
  message: string
  rawError: string
}

function extractDeepCause(err: unknown): string {
  const chain: string[] = []
  let cur: unknown = err
  let depth = 0
  while (cur && depth < 5) {
    depth++
    if (cur instanceof Error) {
      const code = (cur as Error & { code?: string }).code
      const piece = code ? `[${code}] ${cur.message}` : cur.message
      if (piece && !chain.includes(piece)) chain.push(piece)
      cur = (cur as Error & { cause?: unknown }).cause
    } else if (typeof cur === 'object') {
      const s = JSON.stringify(cur)
      if (s && !chain.includes(s)) chain.push(s)
      break
    } else {
      const s = String(cur)
      if (s && !chain.includes(s)) chain.push(s)
      break
    }
  }
  return chain.join(' -> ')
}

export function formatOpenAIError(err: unknown): FormattedError {
  // APIConnectionError 继承自 APIError，必须优先处理以保留底层网络原因（cause）
  if (err instanceof OpenAI.APIConnectionError) {
    const causeText = extractDeepCause((err as Error & { cause?: unknown }).cause)
    const detail = causeText || err.message
    return {
      message: `网络连接失败：${detail}`,
      rawError: detail
    }
  }

  if (err instanceof OpenAI.APIError) {
    const status = err.status
    const rawError =
      typeof err.error === 'string'
        ? err.error
        : err.error
          ? JSON.stringify(err.error)
          : err.message
    const statusLabel = status ? `HTTP ${status}` : 'API 错误'
    return {
      status,
      message: `${statusLabel}: ${err.message}`,
      rawError
    }
  }

  if (err instanceof Error) {
    const deep = extractDeepCause(err)
    return {
      message: deep || err.message,
      rawError: deep || err.message
    }
  }

  const text = String(err)
  return { message: text, rawError: text }
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true
  if (err instanceof OpenAI.APIUserAbortError) return true
  if (err instanceof Error) {
    if (err.name === 'AbortError' || err.name === 'APIUserAbortError') return true
    if (err.message.toLowerCase().includes('aborted')) return true
  }
  return false
}
