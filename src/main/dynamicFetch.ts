import type { BrowserWindow as ElectronBrowserWindow } from 'electron'
import { fetchWebPageText } from './webSearch'

const RENDER_WAIT_MS = 1500
const TOTAL_TIMEOUT_MS = 12000

function normalizeExtractedText(raw: string, maxChars: number): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!cleaned) return ''
  return cleaned.length > maxChars
    ? `${cleaned.slice(0, maxChars)}\n...[正文超过 ${maxChars} 字已截断]`
    : cleaned
}

export async function fetchDynamicPageText(
  url: string,
  maxChars = 8000
): Promise<{ ok: boolean; output: string }> {
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, output: 'Error: 仅支持 http:// 或 https:// 开头的网页地址' }
  }

  if (Boolean(process.versions?.electron)) {
    const holder: { win: ElectronBrowserWindow | null } = { win: null }
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const { BrowserWindow, app } = await import('electron')
      if (app?.isReady?.()) {
        const extracted = await new Promise<{ title: string; text: string }>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('动态页面抓取超时（12 秒）')), TOTAL_TIMEOUT_MS)
          holder.win = new BrowserWindow({
            show: false,
            width: 1280,
            height: 800,
            webPreferences: {
              partition: 'momo-fetch-ephemeral',
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              javascript: true
            }
          })

          // 安全加固：禁止弹窗、禁止跳转到非 http(s) 协议（阻止 file:// 等重定向攻击）
          holder.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
          holder.win.webContents.on('will-navigate', (navEvent, targetUrl) => {
            if (!/^https?:\/\//i.test(targetUrl)) {
              navEvent.preventDefault()
            }
          })
          holder.win.webContents.session.on('will-download', (dlEvent) => {
            dlEvent.preventDefault()
          })

          const loadAndExtract = async (): Promise<void> => {
            await holder.win!.loadURL(trimmed)
            await new Promise((r) => setTimeout(r, RENDER_WAIT_MS))
            const data = (await holder.win!.webContents.executeJavaScript(
              "({ title: document.title, text: document.body?.innerText || '' })"
            )) as { title: string; text: string }
            resolve(data)
          }
          void loadAndExtract().catch(reject)
        })

        const text = normalizeExtractedText(extracted.text || '', maxChars)
        if (text) {
          return {
            ok: true,
            output: `网页标题：${extracted.title || trimmed}\n链接：${trimmed}\n\n${text}`
          }
        }
      }
    } catch {
      // 动态渲染失败时回退到静态网页抓取
    } finally {
      if (timer) clearTimeout(timer)
      try {
        if (holder.win && !holder.win.isDestroyed()) {
          holder.win.destroy()
        }
      } catch {
        // 忽略窗口已失效的清理异常
      }
    }
  }

  return await fetchWebPageText(trimmed, maxChars)
}
