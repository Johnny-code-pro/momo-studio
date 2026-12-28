import { dialog, ipcMain } from 'electron'
import { registerUpdaterIpcHandlers } from '../updater'
import { registerAutomationIpcHandlers } from './automation'
import { registerChatIpcHandlers } from './chat'
import { registerExtrasIpcHandlers } from './extras'
import { registerMcpIpcHandlers } from './mcp'
import { registerProviderIpcHandlers } from './providers'
import { registerRagIpcHandlers } from './rag'
import { registerSkillIpcHandlers } from './skills'

export function registerAllIpcHandlers(): void {
  registerProviderIpcHandlers()
  registerChatIpcHandlers()
  registerRagIpcHandlers()
  registerMcpIpcHandlers()
  registerSkillIpcHandlers()
  registerUpdaterIpcHandlers()
  registerExtrasIpcHandlers()
  registerAutomationIpcHandlers()

  ipcMain.handle('dialog:selectDirectory', async (): Promise<string | null> => {
    const result = await dialog.showOpenDialog({
      title: '选择助手授权工作目录',
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  })
}
