import type {
  FetchModelsResult,
  ProviderEndpointInput,
  ProviderTestResult
} from '../types'
import { normalizeBaseURL } from './openaiClient'

const ANTHROPIC_VERSION = '2023-06-01'

function buildAnthropicUrl(baseURL: string, suffix: string): string {
  let clean = normalizeBaseURL(baseURL)
  if (clean.endsWith('/v1')) {
    clean = clean.slice(0, -3)
  }
  return `${clean}${suffix}`
}

export async function fetchAnthropicModels(
  input: ProviderEndpointInput
): Promise<FetchModelsResult> {
  try {
    const url = buildAnthropicUrl(input.baseURL, '/v1/models')
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        'x-api-key': input.apiKey.trim(),
        'anthropic-version': ANTHROPIC_VERSION
      }
    })

    const rawText = await resp.text()
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status,
        models: [],
        message: `HTTP ${resp.status}: ${resp.statusText || '请求失败'}`,
        rawError: rawText
      }
    }

    const parsed = JSON.parse(rawText) as { data?: Array<{ id?: string }> }
    const models = Array.from(
      new Set(
        (parsed.data || [])
          .map((m) => m.id)
          .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      )
    ).sort((a, b) => a.localeCompare(b))

    return {
      ok: true,
      status: resp.status,
      models,
      message: `成功获取到 ${models.length} 个 Anthropic 模型`
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      models: [],
      message: msg,
      rawError: msg
    }
  }
}

export async function testAnthropicConnection(
  input: ProviderEndpointInput
): Promise<ProviderTestResult> {
  const start = Date.now()
  const res = await fetchAnthropicModels(input)
  const latencyMs = Date.now() - start
  if (res.ok) {
    return {
      ok: true,
      status: res.status ?? 200,
      latencyMs,
      modelCount: res.models.length,
      message: `连接成功（HTTP ${res.status ?? 200}，耗时 ${latencyMs}ms，发现 ${res.models.length} 个模型）`
    }
  }
  return {
    ok: false,
    status: res.status,
    latencyMs,
    message: res.message,
    rawError: res.rawError
  }
}

export interface AnthropicToolSchema {
  name: string
  description: string
  input_schema: Record<string, unknown>
}

export interface AnthropicMessageParam {
  role: 'user' | 'assistant'
  content: string | Array<Record<string, unknown>>
}

export interface AnthropicStreamRoundResult {
  text: string
  thinking: string
  toolCalls: Array<{ id: string; name: string; arguments: string }>
}

/**
 * 主进程原生 Anthropic `/v1/messages` 流式请求（支持 SSE 增量文本、深度思考 thinking_delta、工具调用 input_json_delta 与 AbortSignal）
 */
export async function streamAnthropicRound(args: {
  baseURL: string
  apiKey: string
  model: string
  system?: string
  messages: AnthropicMessageParam[]
  temperature: number
  topP: number
  tools?: AnthropicToolSchema[]
  signal: AbortSignal
  onDelta: (text: string) => void
  onReasoning: (text: string) => void
}): Promise<AnthropicStreamRoundResult> {
  const url = buildAnthropicUrl(args.baseURL, '/v1/messages')

  const body: Record<string, unknown> = {
    model: args.model,
    max_tokens: 4096,
    stream: true,
    temperature: Math.min(1, Math.max(0, args.temperature)),
    messages: args.messages
  }
  if (args.system?.trim()) {
    body.system = args.system.trim()
  }
  if (args.tools && args.tools.length > 0) {
    body.tools = args.tools
  }

  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': args.apiKey.trim(),
      'anthropic-version': ANTHROPIC_VERSION
    },
    body: JSON.stringify(body),
    signal: args.signal
  })

  if (!resp.ok || !resp.body) {
    const raw = await resp.text().catch(() => '')
    throw new Error(`HTTP ${resp.status}: ${raw || resp.statusText}`)
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let text = ''
  let thinking = ''

  const toolCallsByBlockIndex = new Map<
    number,
    { id: string; name: string; arguments: string }
  >()

  const processLine = (line: string): void => {
    const trimmed = line.trim()
    if (!trimmed.startsWith('data:')) return
    const dataStr = trimmed.slice(5).trim()
    if (!dataStr || dataStr === '[DONE]') return

    let ev: Record<string, unknown>
    try {
      ev = JSON.parse(dataStr) as Record<string, unknown>
    } catch {
      return
    }

    const type = ev.type
    if (type === 'content_block_start') {
      const idx = Number(ev.index ?? 0)
      const block = ev.content_block as Record<string, unknown> | undefined
      if (block?.type === 'tool_use') {
        toolCallsByBlockIndex.set(idx, {
          id: String(block.id || `toolu_${idx}`),
          name: String(block.name || ''),
          arguments: ''
        })
      }
      return
    }

    if (type === 'content_block_delta') {
      const idx = Number(ev.index ?? 0)
      const delta = ev.delta as Record<string, unknown> | undefined
      if (!delta) return

      if (delta.type === 'text_delta' && typeof delta.text === 'string' && delta.text.length > 0) {
        text += delta.text
        args.onDelta(delta.text)
      } else if (
        delta.type === 'thinking_delta' &&
        typeof delta.thinking === 'string' &&
        delta.thinking.length > 0
      ) {
        thinking += delta.thinking
        args.onReasoning(delta.thinking)
      } else if (
        delta.type === 'input_json_delta' &&
        typeof delta.partial_json === 'string'
      ) {
        const entry = toolCallsByBlockIndex.get(idx)
        if (entry) {
          entry.arguments += delta.partial_json
        }
      }
      return
    }

    if (type === 'error') {
      const errObj = ev.error as Record<string, unknown> | undefined
      throw new Error(String(errObj?.message || JSON.stringify(ev)))
    }
  }

  while (true) {
    if (args.signal.aborted) break
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split(/\r?\n/)
    buffer = lines.pop() ?? ''
    for (const line of lines) {
      processLine(line)
    }
  }
  if (buffer.trim()) {
    processLine(buffer)
  }

  const toolCalls = Array.from(toolCallsByBlockIndex.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, tc]) => ({
      ...tc,
      arguments: tc.arguments.trim() || '{}'
    }))
    .filter((tc) => tc.name.trim().length > 0)

  return { text, thinking, toolCalls }
}
