import type { Message, TokenUsage } from '../types'

/**
 * 透明本地 Token 估算器（仅在服务商流式响应未返回真实 usage 字段时兜底使用）
 * 经验比例：中文/日韩字符约 1.35 字 ≈ 1 token，ASCII 文本约 4 字符 ≈ 1 token
 */
export function estimateTextTokens(text: string): number {
  if (!text) return 0
  let cjkCount = 0
  let otherCount = 0
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0xac00 && code <= 0xd7af)
    ) {
      cjkCount++
    } else {
      otherCount++
    }
  }
  return Math.max(1, Math.ceil(cjkCount / 1.35 + otherCount / 4))
}

interface ModelPriceRate {
  /** 每百万输入 token 参考价（人民币元） */
  inputPerMillionCny: number
  /** 每百万输出 token 参考价（人民币元） */
  outputPerMillionCny: number
}

/** 常见主流模型参考单价（人民币/百万 tokens，仅作参考估算，以各服务商实际账单为准） */
function resolveModelRateCny(modelId: string): ModelPriceRate | null {
  const m = (modelId || '').toLowerCase()
  if (!m) return null
  if (m.includes('ollama') || m.includes('local') || m.includes(':7b') || m.includes(':8b') || m.includes(':14b')) {
    return { inputPerMillionCny: 0, outputPerMillionCny: 0 }
  }
  if (m.includes('deepseek-r1') || m.includes('deepseek-reasoner')) {
    return { inputPerMillionCny: 4, outputPerMillionCny: 16 }
  }
  if (m.includes('deepseek')) {
    return { inputPerMillionCny: 2, outputPerMillionCny: 8 }
  }
  if (m.includes('gpt-4o-mini') || m.includes('o3-mini')) {
    return { inputPerMillionCny: 1.1, outputPerMillionCny: 4.4 }
  }
  if (m.includes('gpt-4o') || m.includes('gpt-4.1')) {
    return { inputPerMillionCny: 18, outputPerMillionCny: 72 }
  }
  if (m.includes('claude') && m.includes('haiku')) {
    return { inputPerMillionCny: 5.8, outputPerMillionCny: 29 }
  }
  if (m.includes('claude') && m.includes('opus')) {
    return { inputPerMillionCny: 108, outputPerMillionCny: 540 }
  }
  if (m.includes('claude')) {
    return { inputPerMillionCny: 21.6, outputPerMillionCny: 108 }
  }
  if (m.includes('gemini') && m.includes('flash')) {
    return { inputPerMillionCny: 0.72, outputPerMillionCny: 2.9 }
  }
  if (m.includes('gemini') && m.includes('pro')) {
    return { inputPerMillionCny: 9, outputPerMillionCny: 36 }
  }
  if (m.includes('qwen') && (m.includes('max') || m.includes('72b'))) {
    return { inputPerMillionCny: 2.4, outputPerMillionCny: 9.6 }
  }
  if (m.includes('qwen') || m.includes('glm-4-flash') || m.includes('hunyuan-lite')) {
    return { inputPerMillionCny: 0.5, outputPerMillionCny: 1.5 }
  }
  if (m.includes('glm') || m.includes('kimi') || m.includes('moonshot') || m.includes('doubao')) {
    return { inputPerMillionCny: 3, outputPerMillionCny: 10 }
  }
  return { inputPerMillionCny: 2, outputPerMillionCny: 8 }
}

export function estimateCostCny(modelId: string, usage?: TokenUsage): number {
  if (!usage || usage.totalTokens <= 0) return 0
  const rate = resolveModelRateCny(modelId)
  if (!rate) return 0
  return (
    (usage.promptTokens * rate.inputPerMillionCny +
      usage.completionTokens * rate.outputPerMillionCny) /
    1_000_000
  )
}

export function formatTokenCount(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0'
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`
  return String(Math.round(n))
}

export function formatCnyCost(cny: number): string {
  if (cny <= 0) return '¥0.00'
  if (cny < 0.0001) return '<¥0.0001'
  if (cny < 0.01) return `¥${cny.toFixed(4)}`
  return `¥${cny.toFixed(3)}`
}

export interface TokenUsageSummary {
  totalMessages: number
  todayTokens: number
  todayCostCny: number
  sevenDayTokens: number
  sevenDayCostCny: number
  allTimePromptTokens: number
  allTimeCompletionTokens: number
  allTimeTokens: number
  allTimeCostCny: number
  byModel: Array<{
    modelId: string
    messages: number
    promptTokens: number
    completionTokens: number
    totalTokens: number
    costCny: number
  }>
}

export function aggregateTokenUsage(messages: Message[]): TokenUsageSummary {
  const now = Date.now()
  const startOfToday = new Date()
  startOfToday.setHours(0, 0, 0, 0)
  const todayCutoff = startOfToday.getTime()
  const sevenDayCutoff = now - 7 * 24 * 60 * 60 * 1000

  let totalMessages = 0
  let todayTokens = 0
  let todayCostCny = 0
  let sevenDayTokens = 0
  let sevenDayCostCny = 0
  let allTimePromptTokens = 0
  let allTimeCompletionTokens = 0
  let allTimeCostCny = 0

  const modelMap = new Map<
    string,
    {
      modelId: string
      messages: number
      promptTokens: number
      completionTokens: number
      totalTokens: number
      costCny: number
    }
  >()

  for (const m of messages) {
    if (m.role !== 'assistant' || m.isDivider) continue
    const usage: TokenUsage | null = m.usage
      ? m.usage
      : m.content.trim()
        ? {
            promptTokens: 0,
            completionTokens: estimateTextTokens(m.content + (m.reasoning || '')),
            totalTokens: estimateTextTokens(m.content + (m.reasoning || '')),
            estimated: true
          }
        : null
    if (!usage || usage.totalTokens <= 0) continue

    const modelKey = m.modelId?.trim() || '未知模型'
    const cost = estimateCostCny(modelKey, usage)
    totalMessages++
    allTimePromptTokens += usage.promptTokens
    allTimeCompletionTokens += usage.completionTokens
    allTimeCostCny += cost

    if (m.createdAt >= todayCutoff) {
      todayTokens += usage.totalTokens
      todayCostCny += cost
    }
    if (m.createdAt >= sevenDayCutoff) {
      sevenDayTokens += usage.totalTokens
      sevenDayCostCny += cost
    }

    const entry = modelMap.get(modelKey) ?? {
      modelId: modelKey,
      messages: 0,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      costCny: 0
    }
    entry.messages++
    entry.promptTokens += usage.promptTokens
    entry.completionTokens += usage.completionTokens
    entry.totalTokens += usage.totalTokens
    entry.costCny += cost
    modelMap.set(modelKey, entry)
  }

  return {
    totalMessages,
    todayTokens,
    todayCostCny,
    sevenDayTokens,
    sevenDayCostCny,
    allTimePromptTokens,
    allTimeCompletionTokens,
    allTimeTokens: allTimePromptTokens + allTimeCompletionTokens,
    allTimeCostCny,
    byModel: Array.from(modelMap.values()).sort((a, b) => b.totalTokens - a.totalTokens)
  }
}
