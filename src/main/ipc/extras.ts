import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron'
import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  ChatAttachment,
  DesktopBehaviorConfig,
  GeneratedImageRecord,
  ImageGenerateInput,
  ImageGenerateResult,
  LocalFileEntry,
  LocalGpuConfig,
  LocalHardwareInfo,
  LocalPortDiagnosticsReport,
  NetworkProxyConfig,
  PermissionMode,
  PortCheckResult,
  ProxyTestResult,
  SystemPaths,
  WebDavActionResult,
  WebDavConfig
} from '../../types'
import { probeLocalHardware, pullOllamaModel } from '../hardware'
import { createOpenAIClient, formatOpenAIError } from '../openaiClient'
import { checkLocalPort, scanLocalServicesAndProxies } from '../portTools'
import { applyElectronProxyConfig, proxiedFetch, testProxyConnection } from '../proxy'
import type { SelectionAssistantController } from '../selectionAssistant'
import {
  getDesktopBehaviorConfig,
  getLocalGpuConfig,
  getPermissionMode,
  getProviderById,
  getProxyConfig,
  getWebDavConfig,
  isDpapiEncryptionAvailable,
  saveDesktopBehaviorConfig,
  saveLocalGpuConfig,
  saveProxyConfig,
  saveWebDavConfig,
  setPermissionMode
} from '../store'
import {
  getDefaultWorkspacePath,
  getUserDesktopPath,
  getUserDocumentsPath,
  readRichDocument
} from '../tools'
import { assertSafePublicHttpUrl } from '../urlSafety'
import type { TrayController } from '../tray'

let activeTrayController: TrayController | null = null
let activeSelectionController: SelectionAssistantController | null = null
let sendToMainChatHandler: ((prompt: string) => void) | null = null

export function bindTrayController(controller: TrayController | null): void {
  activeTrayController = controller
}

export function bindSelectionAssistant(
  controller: SelectionAssistantController | null,
  onSendToMainChat: ((prompt: string) => void) | null
): void {
  activeSelectionController = controller
  sendToMainChatHandler = onSendToMainChat
}

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif'])
const BLOCKED_OPEN_EXTS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.vbs',
  '.vbe',
  '.js',
  '.jse',
  '.msi',
  '.msp',
  '.com',
  '.scr',
  '.hta',
  '.lnk',
  '.reg'
])
const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024

function getGeneratedImagesDir(): string {
  return path.join(app.getPath('userData'), 'generated-images')
}

function getGeneratedImagesIndexPath(): string {
  return path.join(getGeneratedImagesDir(), 'index.json')
}

async function readImageIndex(): Promise<GeneratedImageRecord[]> {
  try {
    const raw = await fs.readFile(getGeneratedImagesIndexPath(), 'utf-8')
    const parsed = JSON.parse(raw) as unknown
    return Array.isArray(parsed) ? (parsed as GeneratedImageRecord[]) : []
  } catch {
    return []
  }
}

async function writeImageIndex(items: GeneratedImageRecord[]): Promise<void> {
  const dir = getGeneratedImagesDir()
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(getGeneratedImagesIndexPath(), JSON.stringify(items, null, 2), 'utf-8')
}

function mimeFromExt(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    case '.gif':
      return 'image/gif'
    case '.pdf':
      return 'application/pdf'
    case '.docx':
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    case '.xlsx':
      return 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    default:
      return 'text/plain'
  }
}

function buildWebDavUrl(config: WebDavConfig): string {
  const base = config.url.replace(/\/+$/, '')
  const rel = config.remotePath.startsWith('/') ? config.remotePath : `/${config.remotePath}`
  return `${base}${rel}`
}

function buildBasicAuthHeader(config: WebDavConfig): Record<string, string> {
  const headers: Record<string, string> = {}
  if (config.username || config.password) {
    const token = Buffer.from(`${config.username}:${config.password}`, 'utf-8').toString('base64')
    headers['Authorization'] = `Basic ${token}`
  }
  return headers
}

export function registerExtrasIpcHandlers(): void {
  ipcMain.handle('app:getSystemPaths', async (): Promise<SystemPaths> => {
    const defaultWorkspace = getDefaultWorkspacePath()
    await fs.mkdir(defaultWorkspace, { recursive: true }).catch(() => {})
    return {
      desktop: getUserDesktopPath(),
      documents: getUserDocumentsPath(),
      home: os.homedir(),
      userData: app.getPath('userData'),
      defaultWorkspace,
      dpapiEncrypted: isDpapiEncryptionAvailable()
    }
  })

  ipcMain.handle('app:getPermissionMode', (): PermissionMode => getPermissionMode())

  ipcMain.handle('app:setPermissionMode', (_event, mode: PermissionMode): PermissionMode => {
    const saved = setPermissionMode(mode)
    activeTrayController?.updateMenu()
    return saved
  })

  ipcMain.handle('app:getDesktopBehaviorConfig', (): DesktopBehaviorConfig => {
    return getDesktopBehaviorConfig()
  })

  ipcMain.handle(
    'app:saveDesktopBehaviorConfig',
    (
      _event,
      config: DesktopBehaviorConfig
    ): {
      config: DesktopBehaviorConfig
      shortcutOk: boolean
      shortcutError?: string
      selectionShortcutOk?: boolean
      selectionShortcutError?: string
    } => {
      const saved = saveDesktopBehaviorConfig(config)
      const res = activeTrayController
        ? activeTrayController.updateShortcuts(
            saved.globalShortcut,
            saved.selectionEnabled !== false,
            saved.selectionShortcut ?? 'Alt+Q'
          )
        : { ok: true, selectionOk: true }
      return {
        config: saved,
        shortcutOk: res.ok,
        shortcutError: res.error,
        selectionShortcutOk: res.selectionOk,
        selectionShortcutError: res.selectionError
      }
    }
  )

  ipcMain.handle('network:getProxyConfig', (): NetworkProxyConfig => getProxyConfig())

  ipcMain.handle(
    'network:saveProxyConfig',
    async (_event, config: NetworkProxyConfig): Promise<NetworkProxyConfig> => {
      const saved = saveProxyConfig(config)
      await applyElectronProxyConfig(saved)
      return saved
    }
  )

  ipcMain.handle(
    'network:testProxy',
    async (_event, config: NetworkProxyConfig): Promise<ProxyTestResult> => {
      return await testProxyConnection(config)
    }
  )

  ipcMain.handle(
    'network:scanLocalPorts',
    async (): Promise<LocalPortDiagnosticsReport> => {
      return await scanLocalServicesAndProxies()
    }
  )

  ipcMain.handle(
    'network:checkPort',
    async (_event, port: number, host?: string): Promise<PortCheckResult> => {
      return await checkLocalPort(port, host)
    }
  )

  ipcMain.handle(
    'hardware:getInfo',
    async (_event, forceRefresh?: boolean): Promise<LocalHardwareInfo> => {
      return await probeLocalHardware(Boolean(forceRefresh))
    }
  )

  ipcMain.handle('hardware:getGpuConfig', (): LocalGpuConfig => getLocalGpuConfig())

  ipcMain.handle(
    'hardware:saveGpuConfig',
    (_event, config: LocalGpuConfig): LocalGpuConfig => saveLocalGpuConfig(config)
  )

  ipcMain.handle(
    'hardware:pullOllamaModel',
    async (_event, modelName: string): Promise<{ ok: boolean; message: string }> => {
      return await pullOllamaModel(modelName)
    }
  )

  ipcMain.handle('selection:open', async (_event, sampleText?: string): Promise<boolean> => {
    if (!activeSelectionController) return false
    return await activeSelectionController.triggerCaptureAndOpen(sampleText)
  })

  ipcMain.handle('selection:close', (): boolean => {
    activeSelectionController?.hide()
    return true
  })

  ipcMain.handle('selection:sendToChat', (_event, prompt: string): boolean => {
    const trimmed = (prompt || '').trim()
    if (!trimmed) return false
    activeSelectionController?.hide()
    sendToMainChatHandler?.(trimmed)
    return true
  })

  ipcMain.handle('window:setTitleBarTheme', (event, isDark: boolean): void => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win || process.platform !== 'win32') return
    try {
      win.setTitleBarOverlay({
        color: '#00000000',
        symbolColor: isDark ? '#d4d4d8' : '#52525b',
        height: 40
      })
    } catch {
      // ignore if unsupported
    }
  })

  ipcMain.handle('shell:openExternal', async (_event, url: string): Promise<boolean> => {
    const trimmed = (url || '').trim()
    if (!/^(https?:|mailto:)/i.test(trimmed)) return false
    await shell.openExternal(trimmed)
    return true
  })

  ipcMain.handle(
    'shell:openPath',
    async (_event, filePath: string): Promise<{ ok: boolean; error?: string }> => {
      if (!filePath || !filePath.trim()) {
        return { ok: false, error: '文件路径为空' }
      }
      const resolved = path.resolve(filePath)
      const ext = path.extname(resolved).toLowerCase()
      // 安全加固：禁止直接执行可执行脚本/二进制，改为在资源管理器中定位
      if (BLOCKED_OPEN_EXTS.has(ext)) {
        shell.showItemInFolder(resolved)
        return { ok: false, error: `出于安全考虑，不允许直接执行 ${ext} 文件，已在文件夹中为你定位。` }
      }
      const errMsg = await shell.openPath(resolved)
      if (errMsg) return { ok: false, error: errMsg }
      return { ok: true }
    }
  )

  ipcMain.handle('shell:showItemInFolder', (_event, filePath: string): boolean => {
    if (!filePath || !filePath.trim()) return false
    shell.showItemInFolder(path.resolve(filePath))
    return true
  })

  const parseFilePathsToAttachments = async (filePaths: string[]): Promise<ChatAttachment[]> => {
    const attachments: ChatAttachment[] = []
    for (const filePath of filePaths.slice(0, 6)) {
      if (!filePath || !filePath.trim()) continue
      try {
        const stat = await fs.stat(filePath)
        if (!stat.isFile() || stat.size > MAX_ATTACHMENT_BYTES) continue
        const name = path.basename(filePath)
        const ext = path.extname(filePath).toLowerCase()
        const mimeType = mimeFromExt(ext)
        const id = `att_${crypto.randomUUID()}`

        if (IMAGE_EXTS.has(ext)) {
          if (stat.size > 10 * 1024 * 1024) continue
          const buf = await fs.readFile(filePath)
          const dataUrl = `data:${mimeType};base64,${buf.toString('base64')}`
          attachments.push({
            id,
            name,
            kind: 'image',
            mimeType,
            size: stat.size,
            dataUrl,
            filePath
          })
        } else {
          const textContent = await readRichDocument(filePath, name)
          attachments.push({
            id,
            name,
            kind: 'document',
            mimeType,
            size: stat.size,
            textContent,
            filePath
          })
        }
      } catch {
        // skip unreadable file
      }
    }
    return attachments
  }

  ipcMain.handle('dialog:selectChatAttachments', async (): Promise<ChatAttachment[]> => {
    const result = await dialog.showOpenDialog({
      title: '选择图片或文档附件',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: '图片与文档',
          extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'pdf', 'docx', 'xlsx', 'txt', 'md', 'csv', 'json', 'ts', 'js', 'py']
        },
        { name: '所有文件', extensions: ['*'] }
      ]
    })

    if (result.canceled || result.filePaths.length === 0) return []
    return await parseFilePathsToAttachments(result.filePaths)
  })

  ipcMain.handle(
    'files:parseAttachments',
    async (_event, filePaths: string[]): Promise<ChatAttachment[]> => {
      if (!Array.isArray(filePaths) || filePaths.length === 0) return []
      return await parseFilePathsToAttachments(filePaths)
    }
  )

  ipcMain.handle(
    'files:listRecent',
    async (_event, workspacePaths: string[]): Promise<LocalFileEntry[]> => {
      const results: LocalFileEntry[] = []
      const seen = new Set<string>()
      const desktop = getUserDesktopPath()
      const generatedDir = getGeneratedImagesDir()

      const IGNORED_FILE_EXTS = new Set(['.lnk', '.url', '.tmp', '.ini', '.db'])
      const defaultWorkspace = getDefaultWorkspacePath()

      const scanDir = async (
        dir: string,
        source: LocalFileEntry['source'],
        maxItems = 60
      ): Promise<void> => {
        const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
        const candidates: Array<{ name: string; full: string }> = []
        for (const e of entries) {
          if (candidates.length >= maxItems) break
          if (!e.isFile()) continue
          if (e.name.startsWith('.') || e.name === 'desktop.ini' || e.name === 'index.json') continue
          const ext = path.extname(e.name).toLowerCase()
          if (IGNORED_FILE_EXTS.has(ext)) continue
          const full = path.join(dir, e.name)
          const key = process.platform === 'win32' ? full.toLowerCase() : full
          if (seen.has(key)) continue
          seen.add(key)
          candidates.push({ name: e.name, full })
        }
        const stats = await Promise.all(
          candidates.map(async (c) => {
            const stat = await fs.stat(c.full).catch(() => null)
            return stat ? { ...c, stat } : null
          })
        )
        for (const item of stats) {
          if (!item) continue
          results.push({
            name: item.name,
            path: item.full,
            size: item.stat.size,
            modifiedAt: item.stat.mtimeMs,
            ext: path.extname(item.name).toLowerCase(),
            source
          })
        }
      }

      const workspaceDirs = Array.from(
        new Set([
          defaultWorkspace,
          ...(workspacePaths || [])
            .map((ws) => ws.trim())
            .filter((ws) => ws.length > 0 && path.resolve(ws).toLowerCase() !== path.resolve(desktop).toLowerCase())
            .map((ws) => path.resolve(ws))
        ])
      )

      await Promise.all([
        scanDir(generatedDir, 'generated', 50),
        ...workspaceDirs.map((ws) => scanDir(ws, 'workspace', 60)),
        scanDir(desktop, 'desktop', 80)
      ])

      return results.sort((a, b) => b.modifiedAt - a.modifiedAt).slice(0, 160)
    }
  )

  // AI 绘画（主进程统一走 OpenAI 兼容 /images/generations）
  ipcMain.handle(
    'images:generate',
    async (_event, input: ImageGenerateInput): Promise<ImageGenerateResult> => {
      const provider = getProviderById(input.providerId)
      if (!provider) {
        return { ok: false, error: '未找到所选服务商，请先在设置中配置。' }
      }
      if (provider.type !== 'ollama' && !provider.apiKey.trim()) {
        return { ok: false, error: `服务商「${provider.name}」尚未填写 API Key。` }
      }
      const prompt = (input.prompt || '').trim()
      if (!prompt) {
        return { ok: false, error: '请输入画面描述提示词。' }
      }

      try {
        const client = createOpenAIClient({
          baseURL: provider.baseURL,
          apiKey: provider.apiKey,
          type: provider.type
        })

        const size = (input.size || '1024x1024') as '1024x1024' | '1024x1792' | '1792x1024'
        const res = await client.images.generate({
          model: input.model.trim() || 'dall-e-3',
          prompt,
          n: 1,
          size,
          response_format: 'b64_json'
        })

        const first = res.data?.[0]
        let imgBuffer: Buffer | null = null
        if (first?.b64_json) {
          imgBuffer = Buffer.from(first.b64_json, 'base64')
        } else if (first?.url) {
          await assertSafePublicHttpUrl(first.url)
          const fetched = await proxiedFetch(first.url)
          if (!fetched.ok) throw new Error(`下载生成图片失败：HTTP ${fetched.status}`)
          imgBuffer = Buffer.from(await fetched.arrayBuffer())
        }

        if (!imgBuffer) {
          return { ok: false, error: '服务商未返回图片数据（请确认所选模型支持 /images/generations 接口）。' }
        }

        const id = `img_${crypto.randomUUID()}`
        const dir = getGeneratedImagesDir()
        await fs.mkdir(dir, { recursive: true })
        const filePath = path.join(dir, `${id}.png`)
        await fs.writeFile(filePath, imgBuffer)

        const dataUrl = `data:image/png;base64,${imgBuffer.toString('base64')}`
        const record: GeneratedImageRecord = {
          id,
          prompt,
          model: input.model.trim() || 'dall-e-3',
          size,
          filePath,
          dataUrl,
          createdAt: Date.now()
        }

        const existing = await readImageIndex()
        // index.json 不保存巨大 base64，读取时按 filePath 还原，避免文件膨胀
        const indexMeta = existing.map((item) => ({ ...item, dataUrl: '' }))
        await writeImageIndex([{ ...record, dataUrl: '' }, ...indexMeta].slice(0, 80))

        return { ok: true, record }
      } catch (err) {
        const formatted = formatOpenAIError(err)
        return { ok: false, error: formatted.message }
      }
    }
  )

  ipcMain.handle('images:list', async (): Promise<GeneratedImageRecord[]> => {
    const items = (await readImageIndex()).slice(0, 30)
    const loaded = await Promise.all(
      items.map(async (item) => {
        try {
          const buf = await fs.readFile(item.filePath)
          return {
            ...item,
            dataUrl: `data:image/png;base64,${buf.toString('base64')}`
          }
        } catch {
          return null
        }
      })
    )
    return loaded.filter((x): x is GeneratedImageRecord => x !== null)
  })

  ipcMain.handle('images:delete', async (_event, id: string): Promise<boolean> => {
    const items = await readImageIndex()
    const target = items.find((i) => i.id === id)
    if (target?.filePath) {
      // 安全边界：仅允许删除生成图目录内的文件，防止 index.json 被篡改导致任意文件删除
      const imgDir = path.resolve(getGeneratedImagesDir())
      const resolvedTarget = path.resolve(target.filePath)
      const rel = path.relative(imgDir, resolvedTarget)
      if (rel && !rel.startsWith('..') && !path.isAbsolute(rel)) {
        await fs.unlink(resolvedTarget).catch(() => {})
      }
    }
    const remaining = items.filter((i) => i.id !== id)
    await writeImageIndex(remaining)
    return true
  })

  // 本地 JSON 备份导出/导入
  ipcMain.handle(
    'backup:exportJson',
    async (_event, jsonContent: string): Promise<string | null> => {
      const dateTag = new Date().toISOString().slice(0, 10)
      const res = await dialog.showSaveDialog({
        title: '导出 MoMo Studio 数据备份',
        defaultPath: `MoMoStudio-Backup-${dateTag}.json`,
        filters: [{ name: 'JSON 备份文件', extensions: ['json'] }]
      })
      if (res.canceled || !res.filePath) return null
      await fs.writeFile(res.filePath, jsonContent, 'utf-8')
      return res.filePath
    }
  )

  ipcMain.handle('backup:importJson', async (): Promise<string | null> => {
    const res = await dialog.showOpenDialog({
      title: '导入 MoMo Studio 数据备份',
      properties: ['openFile'],
      filters: [{ name: 'JSON 备份文件', extensions: ['json'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    const stat = await fs.stat(res.filePaths[0])
    if (stat.size > 50 * 1024 * 1024) {
      throw new Error('备份文件体积超过 50 MB 上限，拒绝导入以防内存溢出。')
    }
    return await fs.readFile(res.filePaths[0], 'utf-8')
  })

  // WebDAV 云端同步（零额外依赖，原生 fetch 实现 PROPFIND / MKCOL / PUT / GET）
  ipcMain.handle('webdav:getConfig', (): WebDavConfig => getWebDavConfig())
  ipcMain.handle('webdav:saveConfig', (_event, config: WebDavConfig): WebDavConfig => {
    return saveWebDavConfig(config)
  })

  ipcMain.handle(
    'webdav:test',
    async (_event, config: WebDavConfig): Promise<WebDavActionResult> => {
      if (!config.url.trim()) return { ok: false, message: '请先填写 WebDAV 服务器地址。' }
      try {
        const res = await proxiedFetch(config.url.trim(), {
          method: 'PROPFIND',
          headers: {
            ...buildBasicAuthHeader(config),
            Depth: '0'
          }
        })
        if (res.ok || res.status === 207) {
          return { ok: true, message: `连接成功（HTTP ${res.status}）` }
        }
        return { ok: false, message: `连接失败：HTTP ${res.status} ${res.statusText}` }
      } catch (err) {
        return { ok: false, message: `网络异常：${err instanceof Error ? err.message : String(err)}` }
      }
    }
  )

  ipcMain.handle(
    'webdav:push',
    async (_event, config: WebDavConfig, jsonContent: string): Promise<WebDavActionResult> => {
      if (!config.url.trim()) return { ok: false, message: '请先填写 WebDAV 服务器地址。' }
      try {
        const targetUrl = buildWebDavUrl(config)
        const dirUrl = targetUrl.slice(0, targetUrl.lastIndexOf('/'))
        if (dirUrl && dirUrl !== config.url.replace(/\/+$/, '')) {
          await proxiedFetch(dirUrl, {
            method: 'MKCOL',
            headers: buildBasicAuthHeader(config)
          }).catch(() => {})
        }
        const res = await proxiedFetch(targetUrl, {
          method: 'PUT',
          headers: {
            ...buildBasicAuthHeader(config),
            'Content-Type': 'application/json; charset=utf-8'
          },
          body: jsonContent
        })
        if (res.ok || res.status === 201 || res.status === 204) {
          return { ok: true, message: `备份已上传至 WebDAV（${config.remotePath}）` }
        }
        return { ok: false, message: `上传失败：HTTP ${res.status} ${res.statusText}` }
      } catch (err) {
        return { ok: false, message: `上传异常：${err instanceof Error ? err.message : String(err)}` }
      }
    }
  )

  ipcMain.handle(
    'webdav:pull',
    async (_event, config: WebDavConfig): Promise<WebDavActionResult> => {
      if (!config.url.trim()) return { ok: false, message: '请先填写 WebDAV 服务器地址。' }
      try {
        const targetUrl = buildWebDavUrl(config)
        const res = await proxiedFetch(targetUrl, {
          method: 'GET',
          headers: buildBasicAuthHeader(config)
        })
        if (!res.ok) {
          return { ok: false, message: `拉取失败：HTTP ${res.status} ${res.statusText}` }
        }
        const data = await res.text()
        return { ok: true, message: '已成功拉取云端备份数据。', data }
      } catch (err) {
        return { ok: false, message: `拉取异常：${err instanceof Error ? err.message : String(err)}` }
      }
    }
  )
}
