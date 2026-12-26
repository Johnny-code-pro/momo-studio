import { dialog, ipcMain } from 'electron'
import type {
  EmbeddingConfig,
  ParseAndEmbedResult,
  RagRetrieveInput,
  RagRetrieveResult
} from '../../types'
import { parseAndEmbedDocument, retrieveFromChunks } from '../rag'
import {
  getEmbeddingConfig,
  getProviderById,
  saveEmbeddingConfig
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
    'rag:retrieve',
    async (_event, input: RagRetrieveInput): Promise<RagRetrieveResult> => {
      const embeddingConfig = getEmbeddingConfig()
      const provider = embeddingConfig.providerId
        ? getProviderById(embeddingConfig.providerId)
        : undefined
      return await retrieveFromChunks({
        query: input.query,
        chunks: input.chunks,
        topK: input.topK,
        maxContextChars: input.maxContextChars,
        embeddingConfig,
        provider
      })
    }
  )
}
