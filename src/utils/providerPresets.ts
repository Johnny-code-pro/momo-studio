import type { Provider, ProviderType } from '../types'

const EMBEDDING_RERANK_RE = /(?:^|[/:-])(?:text-embedding|embedding|embed|rerank|bge-|gte-|m3e|e5-)/i
const IMAGE_MODEL_RE =
  /(?:flux|dall-e|gpt-image|kolors|cogview|sdxl|stable-diffusion|imagen|wanx|recraft|ideogram|midjourney|seedream|qwen-image)/i

/** 判断模型是否为向量/重排模型（不可用于对话补全） */
export function isEmbeddingOrRerankModel(modelId: string): boolean {
  return EMBEDDING_RERANK_RE.test(modelId.trim())
}

/** 判断模型是否为图像生成模型 */
export function isImageGenerationModel(modelId: string): boolean {
  return IMAGE_MODEL_RE.test(modelId.trim())
}

/** 根据服务商配置解析其真正可用的出图模型列表（未配置可用出图能力时返回空数组） */
export function getProviderImageModels(provider: Provider): string[] {
  if (provider.type === 'anthropic' || provider.type === 'gemini') return []
  if (provider.type !== 'ollama' && !provider.apiKey.trim()) return []
  if (provider.type === 'ollama' && provider.models.length === 0) return []

  const explicit = provider.models.filter((m) => isImageGenerationModel(m))
  const lowerUrl = (provider.baseURL || '').toLowerCase()
  const lowerName = (provider.name || '').toLowerCase()

  const defaults: string[] = []
  if (lowerUrl.includes('siliconflow') || lowerName.includes('硅基')) {
    defaults.push('black-forest-labs/FLUX.1-schnell', 'Kwai-Kolors/Kolors')
  } else if (lowerUrl.includes('api.openai.com') || lowerName === 'openai') {
    defaults.push('gpt-image-1', 'dall-e-3')
  } else if (lowerUrl.includes('bigmodel.cn') || lowerName.includes('智谱')) {
    defaults.push('cogview-3-plus')
  } else if (lowerUrl.includes('stepfun') || lowerName.includes('阶跃')) {
    defaults.push('step-1x-medium')
  }

  return Array.from(new Set([...explicit, ...defaults]))
}

export interface ProviderPreset {
  key: string
  name: string
  category: 'domestic' | 'international' | 'local' | 'gateway'
  type: ProviderType
  baseURL: string
  models: string[]
  badgeColor: string
  hint: string
}

/** 覆盖市面上 17 家主流 AI 服务商与本地模型引擎（对标 CherryStudio 预设体验） */
export const PROVIDER_PRESETS: ProviderPreset[] = [
  // 国内主流大模型
  {
    key: 'deepseek',
    name: 'DeepSeek',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.deepseek.com/v1',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    badgeColor: '#2563eb',
    hint: '支持原生深度思考 reasoning_content 与工具调用'
  },
  {
    key: 'volcengine',
    name: '火山方舟（豆包）',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    models: ['doubao-1-5-pro-32k-250115', 'deepseek-v3-250324', 'deepseek-r1-250120'],
    badgeColor: '#0284c7',
    hint: '模型 ID 可填接入点 ep-xxxx 或官方模型名'
  },
  {
    key: 'siliconflow',
    name: '硅基流动 SiliconFlow',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.siliconflow.cn/v1',
    models: [
      'deepseek-ai/DeepSeek-V3',
      'deepseek-ai/DeepSeek-R1',
      'Qwen/Qwen2.5-72B-Instruct'
    ],
    badgeColor: '#7c3aed',
    hint: '对话模型开箱即用；知识库向量可在知识库设置中填 BAAI/bge-m3'
  },
  {
    key: 'dashscope',
    name: '阿里云百炼（通义千问）',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    models: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwq-plus'],
    badgeColor: '#ea580c',
    hint: '阿里云 DashScope OpenAI 兼容模式'
  },
  {
    key: 'moonshot',
    name: '月之暗面 Kimi',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.moonshot.cn/v1',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-32k', 'moonshot-v1-8k'],
    badgeColor: '#0f172a',
    hint: '长上下文表现优秀'
  },
  {
    key: 'zhipu',
    name: '智谱清言 GLM',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://open.bigmodel.cn/api/paas/v4',
    models: ['glm-4-plus', 'glm-4-flash', 'glm-z1-air'],
    badgeColor: '#1d4ed8',
    hint: 'glm-4-flash 免费高速'
  },
  {
    key: 'minimax',
    name: 'MiniMax',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.minimax.chat/v1',
    models: ['MiniMax-Text-01', 'abab6.5s-chat'],
    badgeColor: '#db2777',
    hint: 'MiniMax OpenAI 兼容接口'
  },
  {
    key: 'hunyuan',
    name: '腾讯混元 Hunyuan',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.hunyuan.cloud.tencent.com/v1',
    models: ['hunyuan-turbo', 'hunyuan-standard', 'hunyuan-lite'],
    badgeColor: '#0369a1',
    hint: 'hunyuan-lite 免费额度充足'
  },
  {
    key: 'stepfun',
    name: '阶跃星辰 StepFun',
    category: 'domestic',
    type: 'openai-compatible',
    baseURL: 'https://api.stepfun.com/v1',
    models: ['step-2-16k', 'step-1-flash'],
    badgeColor: '#4f46e5',
    hint: '国产多模态与长文本模型'
  },
  // 海外主流大模型
  {
    key: 'openai',
    name: 'OpenAI',
    category: 'international',
    type: 'openai-compatible',
    baseURL: 'https://api.openai.com/v1',
    models: ['gpt-4o', 'gpt-4o-mini', 'o3-mini'],
    badgeColor: '#10b981',
    hint: 'OpenAI 官方接口'
  },
  {
    key: 'anthropic',
    name: 'Anthropic Claude',
    category: 'international',
    type: 'anthropic',
    baseURL: 'https://api.anthropic.com',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-20250219', 'claude-3-5-haiku-20241022'],
    badgeColor: '#d97706',
    hint: '原生 Anthropic /v1/messages 协议（支持流式与工具调用）'
  },
  {
    key: 'gemini',
    name: 'Google Gemini',
    category: 'international',
    type: 'gemini',
    baseURL: 'https://generativelanguage.googleapis.com/v1beta',
    models: ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'],
    badgeColor: '#4285f4',
    hint: 'Google Gemini 原生协议（支持思考过程、多模态与工具调用，可配网络代理直连）'
  },
  {
    key: 'openrouter',
    name: 'OpenRouter',
    category: 'international',
    type: 'openai-compatible',
    baseURL: 'https://openrouter.ai/api/v1',
    models: [
      'anthropic/claude-3.7-sonnet',
      'google/gemini-2.5-pro',
      'deepseek/deepseek-r1',
      'openai/gpt-4o-mini'
    ],
    badgeColor: '#6366f1',
    hint: '一个 Key 聚合全球数百个模型'
  },
  {
    key: 'groq',
    name: 'Groq',
    category: 'international',
    type: 'openai-compatible',
    baseURL: 'https://api.groq.com/openai/v1',
    models: ['llama-3.3-70b-versatile', 'deepseek-r1-distill-llama-70b'],
    badgeColor: '#f97316',
    hint: '极速 LPU 推理'
  },
  // 本地部署与自定义中转
  {
    key: 'ollama',
    name: 'Ollama 本地',
    category: 'local',
    type: 'ollama',
    baseURL: 'http://localhost:11434/v1',
    models: ['qwen2.5:7b', 'deepseek-r1:8b'],
    badgeColor: '#334155',
    hint: '完全离线本地运行，无需 API Key（向量模型可在知识库设置里填 bge-m3）'
  },
  {
    key: 'lmstudio',
    name: 'LM Studio 本地',
    category: 'local',
    type: 'ollama',
    baseURL: 'http://localhost:1234/v1',
    models: ['local-model'],
    badgeColor: '#475569',
    hint: 'LM Studio 本地服务，无需 API Key'
  },
  {
    key: 'oneapi',
    name: 'OneAPI / NewAPI 中转站',
    category: 'gateway',
    type: 'openai-compatible',
    baseURL: 'https://your-gateway.example.com/v1',
    models: [],
    badgeColor: '#0d9488',
    hint: '兼容所有第三方中转站与私有网关'
  }
]
