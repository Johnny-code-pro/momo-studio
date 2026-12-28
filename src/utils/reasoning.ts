import type { ProviderType, ReasoningEffort } from '../types'

export interface ReasoningOptionMeta {
  value: ReasoningEffort
  label: string
  shortLabel: string
  bars: 0 | 1 | 2 | 3
  budgetHint: string
  desc: string
}

export const REASONING_EFFORT_OPTIONS: ReasoningOptionMeta[] = [
  {
    value: 'off',
    label: '关闭思考',
    shortLabel: '关闭',
    bars: 0,
    budgetHint: '0 tokens',
    desc: '跳过深度思考链，极速直接作答，适合日常闲聊与简单改写'
  },
  {
    value: 'low',
    label: '低思考',
    shortLabel: '低思考',
    bars: 1,
    budgetHint: '~1k–2k',
    desc: '轻量推理与快速校验，响应快、省 Token，适合常规问答与轻度代码'
  },
  {
    value: 'medium',
    label: '中思考',
    shortLabel: '中思考',
    bars: 2,
    budgetHint: '~8k',
    desc: '平衡思考深度与速度（推荐），适合多数编程、分析与办公任务'
  },
  {
    value: 'high',
    label: '高思考',
    shortLabel: '高思考',
    bars: 3,
    budgetHint: '~20k–24k',
    desc: '最大深度拆解、边界自查与多步验证，适合复杂排错与架构决策'
  }
]

export function normalizeReasoningEffort(value: unknown): ReasoningEffort {
  if (value === 'off' || value === 'low' || value === 'medium' || value === 'high') {
    return value
  }
  return 'medium'
}

export function getReasoningMeta(effort?: ReasoningEffort): ReasoningOptionMeta {
  const normalized = normalizeReasoningEffort(effort)
  return (
    REASONING_EFFORT_OPTIONS.find((item) => item.value === normalized) ??
    REASONING_EFFORT_OPTIONS[2]
  )
}

export function getAnthropicThinkingBudget(effort: ReasoningEffort): number {
  switch (effort) {
    case 'low':
      return 2048
    case 'medium':
      return 8192
    case 'high':
      return 20480
    case 'off':
    default:
      return 0
  }
}

export function getGeminiThinkingBudget(effort: ReasoningEffort): number {
  switch (effort) {
    case 'low':
      return 1024
    case 'medium':
      return 8192
    case 'high':
      return 24576
    case 'off':
    default:
      return 0
  }
}

/**
 * 判断 OpenAI 兼容模型是否属于主流原生支持 reasoning_effort / thinking 参数的家族
 * 注：即使不在白名单内，当用户主动选择低/中/高思考时也可透传并在 400/422 时自动无感剥离重试
 */
export function isKnownReasoningModel(modelId: string): boolean {
  const m = (modelId || '').toLowerCase()
  return (
    /(^|\/)(o1|o3|o4)([-_.:\s]|$)/.test(m) ||
    m.includes('gpt-5') ||
    m.includes('reasoner') ||
    m.includes('deepseek-r1') ||
    m.includes('qwq') ||
    m.includes('qwen3') ||
    m.includes('thinking') ||
    m.includes('gemini-2.5') ||
    m.includes('gemini-3') ||
    m.includes('claude-3-7') ||
    m.includes('claude-3.7') ||
    m.includes('claude-sonnet-4') ||
    m.includes('claude-opus-4') ||
    m.includes('grok-3') ||
    m.includes('glm-z1')
  )
}

/**
 * 为思考强度构建配套的推理策略指引（让不支持原生 thinking 参数的普通模型也真实产生行为差异）
 */
export function buildReasoningPromptSection(effort: ReasoningEffort): string {
  switch (effort) {
    case 'off':
      return ''
    case 'low':
      return [
        '【思考强度：低思考（快速模式）】',
        '请保持简洁高效：直击问题核心，快速给出准确结论或执行动作，避免过度发散和冗长铺垫。'
      ].join('\n')
    case 'medium':
      return [
        '【思考强度：中思考（平衡模式）】',
        '请先理清目标与约束再回答或调用工具；修改代码或输出方案前做一次关键逻辑核对，兼顾准确性与效率。'
      ].join('\n')
    case 'high':
      return [
        '【思考强度：高思考（深度规划模式）】',
        '请在输出最终结论或动手修改前进行系统化深度推演：',
        '1. 先拆解问题根因、隐含约束与边界条件；',
        '2. 比较备选方案的利弊与潜在副作用，选择最稳妥的实现路径；',
        '3. 涉及代码修改或工具执行时，主动检查前后依赖并验证结果无误后再交付。'
      ].join('\n')
  }
}

export function describeReasoningProtocolMapping(
  providerType: ProviderType | undefined,
  effort: ReasoningEffort
): string {
  if (effort === 'off') {
    if (providerType === 'gemini') return '将发送 Gemini thinkingBudget=0，极速直出'
    if (providerType === 'ollama') return '将发送 Ollama think=false，关闭思考链'
    return '不开启深度思考参数，极速直接响应'
  }
  if (providerType === 'anthropic') {
    const budget = getAnthropicThinkingBudget(effort)
    return `将发送 Anthropic thinking.budget_tokens=${budget}（不兼容模型自动降级零报错）`
  }
  if (providerType === 'gemini') {
    const budget = getGeminiThinkingBudget(effort)
    return `将发送 Gemini thinkingConfig.thinkingBudget=${budget}（不兼容模型自动降级）`
  }
  if (providerType === 'ollama') {
    return `将发送本地 Ollama reasoning_effort=${effort} + think=true（支持 Qwen3 / DeepSeek-R1）`
  }
  return `将发送 OpenAI reasoning_effort=${effort} + 深度策略引导（不兼容接口自动无感回退）`
}
