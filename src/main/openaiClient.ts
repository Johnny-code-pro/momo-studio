import dns from 'node:dns'
import OpenAI from 'openai'
import type { ProviderEndpointInput, ProviderType, ReasoningEffort } from '../types'
import { proxiedFetch } from './proxy'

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

  // 统一使用纯 Node proxiedFetch（未配代理时 100% 透传 globalThis.fetch；配置 HTTP/SOCKS5 代理时自动走隧道）
  return new OpenAI({
    apiKey: apiKey || 'missing-api-key',
    baseURL,
    fetch: proxiedFetch,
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

function isHybridEnableThinkingModel(modelId: string): boolean {
  const m = (modelId || '').toLowerCase()
  return (
    m.includes('qwen3') ||
    m.includes('doubao-seed') ||
    m.includes('glm-4.5') ||
    m.includes('glm-z1')
  )
}

export interface AdaptiveOpenAiStreamState {
  toolsActive: boolean
  includeUsageOpt: boolean
  sendReasoningEffort: boolean
  sendEnableThinking: boolean
  sendOllamaThink: boolean
  sendOllamaGpuOpt: boolean
  reqTemp: number | undefined
  reqTopP: number | undefined
}

function requiresUnitIntervalTemperature(modelId: string): boolean {
  const m = (modelId || '').toLowerCase()
  return (
    m.includes('sensenova') ||
    m.includes('minimax') ||
    m.includes('moonshot') ||
    m.includes('kimi') ||
    m.includes('glm-') ||
    m.includes('claude') ||
    m.includes('ernie') ||
    m.includes('hunyuan')
  )
}

export function createAdaptiveOpenAiStreamState(args: {
  providerType: ProviderType
  modelId: string
  reasoningEffort: ReasoningEffort
  ollamaFullGpu: boolean
  hasAnyTools: boolean
  temperature: number
  topP: number
}): AdaptiveOpenAiStreamState {
  const isOllama = args.providerType === 'ollama'
  let reqTemp = Number.isFinite(args.temperature) ? args.temperature : 0.7
  if (requiresUnitIntervalTemperature(args.modelId) && (reqTemp > 1 || reqTemp < 0)) {
    reqTemp = Math.min(0.95, Math.max(0.05, reqTemp))
  }
  return {
    toolsActive: args.hasAnyTools,
    includeUsageOpt: true,
    sendReasoningEffort: args.reasoningEffort !== 'off',
    sendEnableThinking: !isOllama && isHybridEnableThinkingModel(args.modelId),
    sendOllamaThink: isOllama,
    sendOllamaGpuOpt: isOllama && args.ollamaFullGpu,
    reqTemp,
    reqTopP: Number.isFinite(args.topP) && args.topP < 1 ? args.topP : undefined
  }
}

/**
 * 带 400/422 参数自愈重试的 OpenAI 兼容 / Ollama 流式请求打开器：
 * - 原生透传 reasoning_effort / enable_thinking / Ollama think & options.num_gpu=99
 * - 遇到不兼容接口或严苛中转站 400/422 报错时自动逐级剥离可选扩展字段重试，绝不误伤可用性
 */
export async function openAdaptiveOpenAiStream(args: {
  client: OpenAI
  modelId: string
  messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }>
  reasoningEffort: ReasoningEffort
  tools: OpenAI.Chat.Completions.ChatCompletionTool[]
  state: AdaptiveOpenAiStreamState
  signal: AbortSignal
}): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>> {
  const { client, modelId, messages, reasoningEffort, tools, state, signal } = args

  const createOnce = () => {
    const body: Record<string, unknown> = {
      model: modelId,
      messages,
      ...(state.reqTemp !== undefined ? { temperature: state.reqTemp } : {}),
      ...(state.reqTopP !== undefined ? { top_p: state.reqTopP } : {}),
      stream: true,
      ...(state.includeUsageOpt ? { stream_options: { include_usage: true } } : {}),
      ...(state.sendReasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
      ...(state.sendEnableThinking ? { enable_thinking: reasoningEffort !== 'off' } : {}),
      ...(state.sendOllamaThink ? { think: reasoningEffort !== 'off' } : {}),
      ...(state.sendOllamaGpuOpt ? { options: { num_gpu: 99 } } : {}),
      ...(state.toolsActive && tools.length > 0 ? { tools, tool_choice: 'auto' } : {})
    }
    return client.chat.completions.create(
      body as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
      { signal }
    )
  }

  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await createOnce()
    } catch (reqErr) {
      const status = (reqErr as { status?: number })?.status
      const errMsg = (reqErr instanceof Error ? reqErr.message : String(reqErr)).toLowerCase()
      if (status !== 400 && status !== 422) {
        throw reqErr
      }

      let adapted = false
      if (
        (state.sendReasoningEffort || state.sendEnableThinking || state.sendOllamaThink) &&
        (errMsg.includes('reasoning') ||
          errMsg.includes('effort') ||
          errMsg.includes('think') ||
          errMsg.includes('extra_forbidden') ||
          errMsg.includes('unrecognized') ||
          errMsg.includes('unknown') ||
          errMsg.includes('additional properties') ||
          errMsg.includes('unsupported'))
      ) {
        state.sendReasoningEffort = false
        state.sendEnableThinking = false
        state.sendOllamaThink = false
        adapted = true
      }
      if (
        state.sendOllamaGpuOpt &&
        (errMsg.includes('options') ||
          errMsg.includes('num_gpu') ||
          errMsg.includes('extra_forbidden') ||
          errMsg.includes('unrecognized'))
      ) {
        state.sendOllamaGpuOpt = false
        adapted = true
      }
      if (
        state.includeUsageOpt &&
        (errMsg.includes('stream_options') || errMsg.includes('include_usage'))
      ) {
        state.includeUsageOpt = false
        adapted = true
      }
      if (errMsg.includes('temperature')) {
        if (state.reqTemp !== undefined && (state.reqTemp > 1 || state.reqTemp < 0)) {
          state.reqTemp = Math.min(0.95, Math.max(0.05, state.reqTemp))
          adapted = true
        } else if (state.reqTemp !== undefined) {
          state.reqTemp = undefined
          adapted = true
        }
      }
      if (errMsg.includes('top_p') && state.reqTopP !== undefined) {
        state.reqTopP = undefined
        adapted = true
      }
      if (state.toolsActive && (errMsg.includes('tool') || errMsg.includes('function'))) {
        state.toolsActive = false
        adapted = true
      }

      // 兜底防误伤：若中转站返回模糊的 400/422 报错（未指明具体字段），主动剥离可选思考/GPU/usage 扩展字段重试
      if (!adapted) {
        if (
          state.sendReasoningEffort ||
          state.sendEnableThinking ||
          state.sendOllamaThink ||
          state.sendOllamaGpuOpt
        ) {
          state.sendReasoningEffort = false
          state.sendEnableThinking = false
          state.sendOllamaThink = false
          state.sendOllamaGpuOpt = false
          adapted = true
        } else if (state.includeUsageOpt) {
          state.includeUsageOpt = false
          adapted = true
        }
      }

      if (!adapted || attempt === 5) {
        throw reqErr
      }
    }
  }
  return await createOnce()
}
