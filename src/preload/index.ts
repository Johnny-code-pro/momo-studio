import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type {
  AutomationTask,
  ChatChunkEvent,
  ChatStreamParams,
  DesktopBehaviorConfig,
  ElectronAPI,
  EmbeddingConfig,
  ImageGenerateInput,
  LocalGpuConfig,
  McpServerConfig,
  NetworkProxyConfig,
  NotificationChannelConfig,
  PermissionMode,
  Provider,
  ProviderEndpointInput,
  RagRetrieveInput,
  RemoteRelayConfig,
  RerankConfig,
  SelectionPopupPayload,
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
  getProxyConfig: () => ipcRenderer.invoke('network:getProxyConfig'),
  saveProxyConfig: (config: NetworkProxyConfig) =>
    ipcRenderer.invoke('network:saveProxyConfig', config),
  testProxy: (config: NetworkProxyConfig) => ipcRenderer.invoke('network:testProxy', config),
  scanLocalPorts: () => ipcRenderer.invoke('network:scanLocalPorts'),
  checkLocalPort: (port: number, host?: string) =>
    ipcRenderer.invoke('network:checkPort', port, host),
  getLocalHardwareInfo: (forceRefresh?: boolean) =>
    ipcRenderer.invoke('hardware:getInfo', forceRefresh),
  getLocalGpuConfig: () => ipcRenderer.invoke('hardware:getGpuConfig'),
  saveLocalGpuConfig: (config: LocalGpuConfig) =>
    ipcRenderer.invoke('hardware:saveGpuConfig', config),
  pullOllamaModel: (modelName: string) => ipcRenderer.invoke('hardware:pullOllamaModel', modelName),
  openSelectionPopup: (sampleText?: string) => ipcRenderer.invoke('selection:open', sampleText),
  closeSelectionPopup: () => ipcRenderer.invoke('selection:close'),
  sendSelectionToMainChat: (prompt: string) => ipcRenderer.invoke('selection:sendToChat', prompt),
  onSelectionPayload: (callback: (payload: SelectionPopupPayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: SelectionPopupPayload): void => {
      callback(payload)
    }
    ipcRenderer.on('selection:payload', listener)
    return () => {
      ipcRenderer.removeListener('selection:payload', listener)
    }
  },
  onSelectionInjectPrompt: (callback: (prompt: string) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, prompt: string): void => {
      callback(prompt)
    }
    ipcRenderer.on('selection:injectPrompt', listener)
    return () => {
      ipcRenderer.removeListener('selection:injectPrompt', listener)
    }
  },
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
  getRerankConfig: () => ipcRenderer.invoke('rag:getRerankConfig'),
  saveRerankConfig: (config: RerankConfig) => ipcRenderer.invoke('rag:saveRerankConfig', config),
  parseAndEmbedFile: (filePath: string) => ipcRenderer.invoke('rag:parseAndEmbedFile', filePath),
  parseAndEmbedUrl: (url: string) => ipcRenderer.invoke('rag:parseAndEmbedUrl', url),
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
  },
  listProcesses: () => ipcRenderer.invoke('process:list'),
  stopProcess: (processId: string) => ipcRenderer.invoke('process:stop', processId),
  getBrowserState: () => ipcRenderer.invoke('browser:getState'),
  toggleBrowserWindow: (visible: boolean) => ipcRenderer.invoke('browser:toggleWindow', visible),
  closeBrowserWindow: () => ipcRenderer.invoke('browser:closeWindow'),
  listAutomationTasks: () => ipcRenderer.invoke('automation:listTasks'),
  saveAutomationTask: (task: AutomationTask) => ipcRenderer.invoke('automation:saveTask', task),
  deleteAutomationTask: (id: string) => ipcRenderer.invoke('automation:deleteTask', id),
  runAutomationTaskNow: (id: string) => ipcRenderer.invoke('automation:runTaskNow', id),
  listAutomationLogs: () => ipcRenderer.invoke('automation:listLogs'),
  clearAutomationLogs: () => ipcRenderer.invoke('automation:clearLogs'),
  getNotificationConfig: () => ipcRenderer.invoke('notification:getConfig'),
  saveNotificationConfig: (config: NotificationChannelConfig) =>
    ipcRenderer.invoke('notification:saveConfig', config),
  testNotification: (config: NotificationChannelConfig) =>
    ipcRenderer.invoke('notification:test', config),
  getRemoteRelayConfig: () => ipcRenderer.invoke('remote:getConfig'),
  saveRemoteRelayConfig: (config: RemoteRelayConfig) =>
    ipcRenderer.invoke('remote:saveConfig', config),
  regenerateRemotePairToken: () => ipcRenderer.invoke('remote:regenerateToken'),
  getRemoteRelayStatus: () => ipcRenderer.invoke('remote:getStatus'),
  reconnectRemoteRelay: () => ipcRenderer.invoke('remote:reconnect'),
  onAutomationUpdated: (callback: () => void) => {
    const listener = (): void => callback()
    ipcRenderer.on('automation:updated', listener)
    return () => {
      ipcRenderer.removeListener('automation:updated', listener)
    }
  }
}

contextBridge.exposeInMainWorld('api', api)
