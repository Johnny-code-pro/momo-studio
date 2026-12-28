import type {
  FetchModelsResult,
  ProviderEndpointInput,
  ProviderTestResult,
  ReasoningEffort,
  TokenUsage
} from '../types'
import { getGeminiThinkingBudget } from '../utils/reasoning'
import { normalizeBaseURL } from './openaiClient'
import { proxiedFetch } from './proxy'

export function buildGeminiBaseUrl(raw: string): string {
  let clean = normalizeBaseURL(raw)
  if (clean.endsWith('/openai')) {
    clean = clean.slice(0, -'/openai'.length)
  }
  if (!/\/v1(beta|alpha)?$/i.test(clean)) {
    clean = `${clean}/v1beta`
  }
  return clean
}

function sanitizeSchemaForGemini(schema: unknown): Record<string, unknown> {
  if (!schema || typeof schema !== 'object' || Array.isArray(schema)) {
    return { type: 'OBJECT', properties: {} }
  }
  const src = schema as Record<string, unknown>
  const out: Record<string, unknown> = {}

  if (typeof src.type === 'string') {
    out.type = src.type.toUpperCase()
  }
  if (typeof src.description === 'string') {
    out.description = src.description
  }
  if (Array.isArray(src.enum)) {
    out.enum = src.enum.map((v) => String(v))
  }
  if (Array.isArray(src.required)) {
    out.required = src.required.filter((r): r is string => typeof r === 'string')
  }
  if (src.properties && typeof src.properties === 'object' && !Array.isArray(src.properties)) {
    const props: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(src.properties as Record<string, unknown>)) {
      props[k] = sanitizeSchemaForGemini(v)
    }
    out.properties = props
  }
  if (src.items) {
    out.items = sanitizeSchemaForGemini(src.items)
  }
  if (!out.type) {
    out.type = out.properties ? 'OBJECT' : 'STRING'
  }
  return out
}

export async function fetchGeminiModels(
  input: ProviderEndpointInput
): Promise<FetchModelsResult> {
  try {
    const base = buildGeminiBaseUrl(input.baseURL)
    const resp = await proxiedFetch(`${base}/models?pageSize=100`, {
      method: 'GET',
      headers: {
        'x-goog-api-key': input.apiKey.trim()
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

    const parsed = JSON.parse(rawText) as {
      models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>
    }
    const models = Array.from(
      new Set(
        (parsed.models || [])
          .filter((m) => {
            if (!m.name) return false
            if (Array.isArray(m.supportedGenerationMethods)) {
              return m.supportedGenerationMethods.includes('generateContent')
            }
            return true
          })
          .map((m) => (m.name || '').replace(/^models\//, '').trim())
          .filter((id) => id.length > 0)
      )
    ).sort((a, b) => a.localeCompare(b))

    return {
      ok: true,
      status: resp.status,
      models,
      message: `成功获取到 ${models.length} 个 Gemini 模型`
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

export async function testGeminiConnection(
  input: ProviderEndpointInput
): Promise<ProviderTestResult> {
  const start = Date.now()
  const res = await fetchGeminiModels(input)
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

export interface GeminiContentParam {
  role: 'user' | 'model'
  parts: Array<Record<string, unknown>>
}

export interface GeminiToolSchema {
  name: string
  description: string
  parameters?: Record<string, unknown>
}

export interface GeminiStreamRoundResult {
  text: string
  thinking: string
  toolCalls: Array<{ id: string; name: string; arguments: string }>
  usage?: TokenUsage
  nativeReasoningApplied: boolean
  thinkingBudgetTokens?: number
}

/**
 * 主进程 Google Gemini 原生 `/models/{model}:streamGenerateContent?alt=sse` 流式请求
 * 支持：系统提示词、多模态图片、思考强度 thinkingConfig、part.thought、Function Calling 与真实 usageMetadata
 */
export async function streamGeminiRound(args: {
  baseURL: string
  apiKey: string
  model: string
  system?: string
  contents: GeminiContentParam[]
  temperature: number
  topP: number
  reasoningEffort?: ReasoningEffort
  tools?: GeminiToolSchema[]
  signal: AbortSignal
  onDelta: (text: string) => void
  onReasoning: (text: string) => void
}): Promise<GeminiStreamRoundResult> {
  const base = buildGeminiBaseUrl(args.baseURL)
  const cleanModel = args.model.trim().replace(/^models\//, '')
  const url = `${base}/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`
  const effort = args.reasoningEffort ?? 'medium'
  const thinkingBudget = getGeminiThinkingBudget(effort)

  const buildBody = (includeThinkingConfig: boolean): Record<string, unknown> => {
    const generationConfig: Record<string, unknown> = {
      temperature: Math.min(2, Math.max(0, args.temperature)),
      ...(Number.isFinite(args.topP) && args.topP > 0 && args.topP <= 1
        ? { topP: args.topP }
        : {})
    }
    if (includeThinkingConfig) {
      generationConfig.thinkingConfig =
        effort === 'off'
          ? { thinkingBudget: 0 }
          : { includeThoughts: true, thinkingBudget }
    }

    const body: Record<string, unknown> = {
      contents: args.contents,
      generationConfig
    }
    if (args.system?.trim()) {
      body.systemInstruction = {
        parts: [{ text: args.system.trim() }]
      }
    }
    if (args.tools && args.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: args.tools.map((t) => ({
            name: t.name,
            description: t.description || t.name,
            parameters: sanitizeSchemaForGemini(t.parameters)
          }))
        }
      ]
    }
    return body
  }

  let nativeReasoningApplied = args.reasoningEffort !== undefined
  let resp = await proxiedFetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': args.apiKey.trim()
    },
    body: JSON.stringify(buildBody(nativeReasoningApplied)),
    signal: args.signal
  })

  // 若旧版 Gemini 模型不支持 thinkingConfig 或 Pro 模型不允许 thinkingBudget=0，自动剥离重试
  if (!resp.ok && nativeReasoningApplied && (resp.status === 400 || resp.status === 422)) {
    const firstErrRaw = await resp.text().catch(() => '')
    const lowerErr = firstErrRaw.toLowerCase()
    if (
      lowerErr.includes('thinking') ||
      lowerErr.includes('budget') ||
      lowerErr.includes('unknown name') ||
      lowerErr.includes('invalid')
    ) {
      nativeReasoningApplied = false
      resp = await proxiedFetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-goog-api-key': args.apiKey.trim()
        },
        body: JSON.stringify(buildBody(false)),
        signal: args.signal
      })
    } else {
      throw new Error(`HTTP ${resp.status}: ${firstErrRaw || resp.statusText}`)
    }
  }

  if (!resp.ok || !resp.body) {
    const raw = await resp.text().catch(() => '')
    throw new Error(`HTTP ${resp.status}: ${raw || resp.statusText}`)
  }

  const reader = resp.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''
  let text = ''
  let thinking = ''
  let usage: TokenUsage | undefined
  const toolCalls: Array<{ id: string; name: string; arguments: string }> = []
  let callCounter = 0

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

    if (ev.error && typeof ev.error === 'object') {
      const errObj = ev.error as Record<string, unknown>
      throw new Error(String(errObj.message || JSON.stringify(errObj)))
    }

    const candidates = Array.isArray(ev.candidates)
      ? (ev.candidates as Array<Record<string, unknown>>)
      : []
    const first = candidates[0]
    const content = first?.content as { parts?: Array<Record<string, unknown>> } | undefined
    if (Array.isArray(content?.parts)) {
      for (const part of content.parts) {
        if (typeof part.text === 'string' && part.text.length > 0) {
          if (part.thought === true) {
            thinking += part.text
            args.onReasoning(part.text)
          } else {
            text += part.text
            args.onDelta(part.text)
          }
        }
        if (part.functionCall && typeof part.functionCall === 'object') {
          const fc = part.functionCall as { name?: string; args?: unknown }
          if (typeof fc.name === 'string' && fc.name.trim()) {
            callCounter++
            toolCalls.push({
              id: `gemini_call_${Date.now()}_${callCounter}`,
              name: fc.name.trim(),
              arguments: JSON.stringify(fc.args ?? {})
            })
          }
        }
      }
    }

    const um = ev.usageMetadata as
      | { promptTokenCount?: number; candidatesTokenCount?: number; totalTokenCount?: number }
      | undefined
    if (um && typeof um === 'object') {
      const p = Number(um.promptTokenCount) || 0
      const c = Number(um.candidatesTokenCount) || 0
      const t = Number(um.totalTokenCount) || p + c
      if (t > 0) {
        usage = {
          promptTokens: p,
          completionTokens: c,
          totalTokens: t
        }
      }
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

  return {
    text,
    thinking,
    toolCalls,
    usage,
    nativeReasoningApplied,
    ...(nativeReasoningApplied ? { thinkingBudgetTokens: thinkingBudget } : {})
  }
}
