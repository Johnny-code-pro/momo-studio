import { dialog, ipcMain } from 'electron'
import type {
  EmbeddingConfig,
  ParseAndEmbedResult,
  RagRetrieveInput,
  RagRetrieveResult,
  RerankConfig
} from '../../types'
import { parseAndEmbedDocument, parseAndEmbedWebUrl, retrieveFromChunks } from '../rag'
import {
  getEmbeddingConfig,
  getProviderById,
  getRerankConfig,
  saveEmbeddingConfig,
  saveRerankConfig
} from '../store'

export function registerRagIpcHandlers(): void {
  ipcMain.handle('rag:getEmbeddingConfig', (): EmbeddingConfig => {
    return getEmbeddingConfig()
  })

  ipcMain.handle(
    'rag:saveEmbeddingConfig',
    (_event, config: EmbeddingConfig): EmbeddingConfig => {
      return saveEmbeddingConfig(config)
    }
  )

  ipcMain.handle('rag:getRerankConfig', (): RerankConfig => {
    return getRerankConfig()
  })

  ipcMain.handle('rag:saveRerankConfig', (_event, config: RerankConfig): RerankConfig => {
    return saveRerankConfig(config)
  })

  ipcMain.handle('rag:selectFiles', async (): Promise<string[]> => {
    const result = await dialog.showOpenDialog({
      title: '选择要导入知识库的文件（支持多选）',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: '知识库文档 (.txt, .md, .pdf, .docx, .xlsx, .csv)', extensions: ['txt', 'md', 'pdf', 'docx', 'xlsx', 'xls', 'csv'] }
      ]
    })
    if (result.canceled || result.filePaths.length === 0) {
      return []
    }
    return result.filePaths
  })

  ipcMain.handle(
    'rag:parseAndEmbedFile',
    async (_event, filePath: string): Promise<ParseAndEmbedResult> => {
      const embeddingConfig = getEmbeddingConfig()
      const provider = embeddingConfig.providerId
        ? getProviderById(embeddingConfig.providerId)
        : undefined
      return await parseAndEmbedDocument({
        filePath,
        embeddingConfig,
        provider
      })
    }
  )

  ipcMain.handle(
    'rag:parseAndEmbedUrl',
    async (_event, url: string): Promise<ParseAndEmbedResult> => {
      const embeddingConfig = getEmbeddingConfig()
      const provider = embeddingConfig.providerId
        ? getProviderById(embeddingConfig.providerId)
        : undefined
      return await parseAndEmbedWebUrl({
        url,
        embeddingConfig,
        provider
      })
    }
  )

  ipcMain.handle(
    'rag:retrieve',
    async (_event, input: RagRetrieveInput): Promise<RagRetrieveResult> => {
      const embeddingConfig = getEmbeddingConfig()
      const provider = embeddingConfig.providerId
        ? getProviderById(embeddingConfig.providerId)
        : undefined
      const rerankConfig = getRerankConfig()
      const rerankProvider =
        rerankConfig.enabled && rerankConfig.providerId
          ? getProviderById(rerankConfig.providerId)
          : undefined
      return await retrieveFromChunks({
        query: input.query,
        chunks: input.chunks,
        topK: input.topK,
        maxContextChars: input.maxContextChars,
        embeddingConfig,
        provider,
        rerankConfig,
        rerankProvider
      })
    }
  )
}
