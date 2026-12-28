import { ipcMain } from 'electron'
import type {
  FetchModelsResult,
  Provider,
  ProviderEndpointInput,
  ProviderTestResult
} from '../../types'
import { fetchAnthropicModels, testAnthropicConnection } from '../anthropicClient'
import { fetchGeminiModels, testGeminiConnection } from '../geminiClient'
import { createOpenAIClient, formatOpenAIError } from '../openaiClient'
import { deleteProvider, getProviders, saveProvider } from '../store'

export function registerProviderIpcHandlers(): void {
  ipcMain.handle('providers:list', (): Provider[] => {
    return getProviders()
  })

  ipcMain.handle('providers:save', (_event, provider: Provider): Provider[] => {
    return saveProvider(provider)
  })

  ipcMain.handle('providers:delete', (_event, id: string): Provider[] => {
    return deleteProvider(id)
  })

  ipcMain.handle(
    'providers:fetchModels',
    async (_event, input: ProviderEndpointInput): Promise<FetchModelsResult> => {
      if (input.type === 'anthropic') {
        return await fetchAnthropicModels(input)
      }
      if (input.type === 'gemini') {
        return await fetchGeminiModels(input)
      }

      try {
        const client = createOpenAIClient(input)
        const page = await client.models.list()
        const models = Array.from(
          new Set(
            (page.data || [])
              .map((item) => item.id)
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
          )
        ).sort((a, b) => a.localeCompare(b))

        return {
          ok: true,
          status: 200,
          models,
          message: `成功获取到 ${models.length} 个模型`
        }
      } catch (err) {
        const formatted = formatOpenAIError(err)
        return {
          ok: false,
          status: formatted.status,
          models: [],
          message: formatted.message,
          rawError: formatted.rawError
        }
      }
    }
  )

  ipcMain.handle(
    'providers:testConnection',
    async (_event, input: ProviderEndpointInput): Promise<ProviderTestResult> => {
      if (input.type === 'anthropic') {
        return await testAnthropicConnection(input)
      }
      if (input.type === 'gemini') {
        return await testGeminiConnection(input)
      }

      const start = Date.now()
      try {
        const client = createOpenAIClient(input)
        const page = await client.models.list()
        const latencyMs = Date.now() - start
        const modelCount = Array.isArray(page.data) ? page.data.length : 0

        return {
          ok: true,
          status: 200,
          latencyMs,
          modelCount,
          message: `连接成功（HTTP 200，耗时 ${latencyMs}ms，发现 ${modelCount} 个模型）`
        }
      } catch (err) {
        const latencyMs = Date.now() - start
        const formatted = formatOpenAIError(err)
        return {
          ok: false,
          status: formatted.status,
          latencyMs,
          message: formatted.message,
          rawError: formatted.rawError
        }
      }
    }
  )
}
