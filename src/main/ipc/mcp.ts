import { ipcMain } from 'electron'
import type { McpServerConfig, McpTestResult } from '../../types'
import { disconnectMcpServer, testAndDiscoverMcpTools } from '../mcp'
import { deleteMcpServer, getMcpServers, saveMcpServer } from '../store'

export function registerMcpIpcHandlers(): void {
  ipcMain.handle('mcp:listServers', (): McpServerConfig[] => {
    return getMcpServers()
  })

  ipcMain.handle('mcp:saveServer', async (_event, server: McpServerConfig): Promise<McpServerConfig[]> => {
    await disconnectMcpServer(server.id)
    return saveMcpServer(server)
  })

  ipcMain.handle('mcp:deleteServer', async (_event, id: string): Promise<McpServerConfig[]> => {
    await disconnectMcpServer(id)
    return deleteMcpServer(id)
  })

  ipcMain.handle('mcp:testServer', async (_event, server: McpServerConfig): Promise<McpTestResult> => {
    const result = await testAndDiscoverMcpTools(server)
    // 仅当该服务已持久化在配置中时更新探测缓存，不把未保存的草稿静默写入磁盘
    const existing = getMcpServers().find((s) => s.id === server.id)
    if (existing) {
      saveMcpServer({
        ...existing,
        cachedTools: result.ok ? result.tools : [],
        lastStatus: result.ok ? (result.tools.length > 0 ? 'ok' : 'empty') : 'error',
        lastError: result.ok ? '' : result.message
      })
    }
    return result
  })
}
