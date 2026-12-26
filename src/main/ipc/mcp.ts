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
    if (result.ok) {
      saveMcpServer({
        ...server,
        cachedTools: result.tools,
        lastStatus: result.tools.length > 0 ? 'ok' : 'empty',
        lastError: ''
      })
    } else {
      saveMcpServer({
        ...server,
        cachedTools: [],
        lastStatus: 'error',
        lastError: result.message
      })
    }
    return result
  })
}
