import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  ChatChunkEvent,
  ChatStreamParams,
  DesktopBehaviorConfig,
  ElectronAPI,
  EmbeddingConfig,
  ImageGenerateInput,
  McpServerConfig,
  PermissionMode,
  Provider,
  ProviderEndpointInput,
  RagRetrieveInput,
  ToolApprovalDecision,
  UpdateConfig,
  UpdateStatusEvent,
  WebDavConfig
} from '../types'

const api: ElectronAPI = {
  getAppVersion: () => ipcRenderer.invoke('app:getVersion'),
  getSystemPaths: () => ipcRenderer.invoke('app:getSystemPaths'),
  getPermissionMode: () => ipcRenderer.invoke('app:getPermissionMode'),
  setPermissionMode: (mode: PermissionMode) => ipcRenderer.invoke('app:setPermissionMode', mode),
  onPermissionModeChanged: (callback: (mode: PermissionMode) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, mode: PermissionMode): void => {
      callback(mode)
    }
    ipcRenderer.on('app:permissionModeChanged', listener)
    return () => {
      ipcRenderer.removeListener('app:permissionModeChanged', listener)
    }
  },
  getPathForFile: (file: File) => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
  setTitleBarTheme: (isDark: boolean) => ipcRenderer.invoke('window:setTitleBarTheme', isDark),
  openExternalUrl: (url: string) => ipcRenderer.invoke('shell:openExternal', url),
  openLocalPath: (filePath: string) => ipcRenderer.invoke('shell:openPath', filePath),
  showItemInFolder: (filePath: string) => ipcRenderer.invoke('shell:showItemInFolder', filePath),
  selectChatAttachments: () => ipcRenderer.invoke('dialog:selectChatAttachments'),
  parseChatAttachmentPaths: (filePaths: string[]) =>
    ipcRenderer.invoke('files:parseAttachments', filePaths),
  getDesktopBehaviorConfig: () => ipcRenderer.invoke('app:getDesktopBehaviorConfig'),
  saveDesktopBehaviorConfig: (config: DesktopBehaviorConfig) =>
    ipcRenderer.invoke('app:saveDesktopBehaviorConfig', config),
  listRecentFiles: (workspacePaths: string[]) =>
    ipcRenderer.invoke('files:listRecent', workspacePaths),
  generateImage: (input: ImageGenerateInput) => ipcRenderer.invoke('images:generate', input),
  listGeneratedImages: () => ipcRenderer.invoke('images:list'),
  deleteGeneratedImage: (id: string) => ipcRenderer.invoke('images:delete', id),
  listProviders: () => ipcRenderer.invoke('providers:list'),
  saveProvider: (provider: Provider) => ipcRenderer.invoke('providers:save', provider),
  deleteProvider: (id: string) => ipcRenderer.invoke('providers:delete', id),
  fetchModels: (input: ProviderEndpointInput) => ipcRenderer.invoke('providers:fetchModels', input),
  testConnection: (input: ProviderEndpointInput) =>
    ipcRenderer.invoke('providers:testConnection', input),
  selectDirectory: () => ipcRenderer.invoke('dialog:selectDirectory'),
  selectKnowledgeFiles: () => ipcRenderer.invoke('rag:selectFiles'),
  getEmbeddingConfig: () => ipcRenderer.invoke('rag:getEmbeddingConfig'),
  saveEmbeddingConfig: (config: EmbeddingConfig) =>
    ipcRenderer.invoke('rag:saveEmbeddingConfig', config),
  parseAndEmbedFile: (filePath: string) => ipcRenderer.invoke('rag:parseAndEmbedFile', filePath),
  retrieveRag: (input: RagRetrieveInput) => ipcRenderer.invoke('rag:retrieve', input),
  listMcpServers: () => ipcRenderer.invoke('mcp:listServers'),
  saveMcpServer: (server: McpServerConfig) => ipcRenderer.invoke('mcp:saveServer', server),
  deleteMcpServer: (id: string) => ipcRenderer.invoke('mcp:deleteServer', id),
  testMcpServer: (server: McpServerConfig) => ipcRenderer.invoke('mcp:testServer', server),
  importSkillFiles: () => ipcRenderer.invoke('skills:importFiles'),
  scanSkillDirectory: (dirPath?: string) => ipcRenderer.invoke('skills:scanDirectory', dirPath),
  exportMarkdownFile: (defaultFileName: string, content: string) =>
    ipcRenderer.invoke('dialog:exportMarkdown', defaultFileName, content),
  exportJsonBackup: (jsonContent: string) => ipcRenderer.invoke('backup:exportJson', jsonContent),
  importJsonBackup: () => ipcRenderer.invoke('backup:importJson'),
  getWebDavConfig: () => ipcRenderer.invoke('webdav:getConfig'),
  saveWebDavConfig: (config: WebDavConfig) => ipcRenderer.invoke('webdav:saveConfig', config),
  testWebDav: (config: WebDavConfig) => ipcRenderer.invoke('webdav:test', config),
  pushWebDavBackup: (config: WebDavConfig, jsonContent: string) =>
    ipcRenderer.invoke('webdav:push', config, jsonContent),
  pullWebDavBackup: (config: WebDavConfig) => ipcRenderer.invoke('webdav:pull', config),
  getUpdateConfig: () => ipcRenderer.invoke('updater:getConfig'),
  saveUpdateConfig: (config: UpdateConfig) => ipcRenderer.invoke('updater:saveConfig', config),
  checkForUpdates: () => ipcRenderer.invoke('updater:check'),
  downloadUpdate: () => ipcRenderer.invoke('updater:download'),
  installUpdateNow: () => ipcRenderer.invoke('updater:installNow'),
  onUpdateStatus: (callback: (event: UpdateStatusEvent) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: UpdateStatusEvent): void => {
      callback(payload)
    }
    ipcRenderer.on('updater:status', listener)
    return () => {
      ipcRenderer.removeListener('updater:status', listener)
    }
  },
  chatStream: (reqId: string, params: ChatStreamParams) =>
    ipcRenderer.invoke('chat:stream', reqId, params),
  chatAbort: (reqId: string) => ipcRenderer.invoke('chat:abort', reqId),
  respondToolApproval: (approvalId: string, decision: ToolApprovalDecision) =>
    ipcRenderer.invoke('chat:toolApprovalResponse', approvalId, decision),
  onChatChunk: (reqId: string, callback: (event: ChatChunkEvent) => void) => {
    const channel = `chat-chunk:${reqId}`
    const listener = (_event: Electron.IpcRendererEvent, payload: ChatChunkEvent): void => {
      callback(payload)
    }
    ipcRenderer.on(channel, listener)
    return () => {
      ipcRenderer.removeListener(channel, listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
