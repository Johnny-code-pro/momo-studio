import type { BrowserWindow as ElectronBrowserWindow, Session as ElectronSession } from 'electron'
import { assertSafePublicHttpUrl, isLiterallyUnsafePublicUrl } from './urlSafety'
import { fetchWebPageText } from './webSearch'

const RENDER_WAIT_MS = 1500
const TOTAL_TIMEOUT_MS = 12000
const hardenedEphemeralSessions = new WeakSet<ElectronSession>()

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
  try {
    await assertSafePublicHttpUrl(trimmed)
  } catch (err) {
    return {
      ok: false,
      output: `Error: ${err instanceof Error ? err.message : '非法或受限的网页地址'}`
    }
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

          // 安全加固：禁止弹窗、禁止跳转或重定向到非公开外网 URL（防 file:// 与 SSRF 重定向攻击）
          holder.win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
          holder.win.webContents.on('will-navigate', (navEvent, targetUrl) => {
            if (isLiterallyUnsafePublicUrl(targetUrl)) {
              navEvent.preventDefault()
            }
          })
          holder.win.webContents.on('will-redirect', (navEvent, targetUrl) => {
            if (isLiterallyUnsafePublicUrl(targetUrl)) {
              navEvent.preventDefault()
            }
          })

          // 按 session 仅绑定一次，避免反复抓取引发监听器泄漏，并拒绝页面请求摄像头/定位/通知等权限
          const ses = holder.win.webContents.session
          if (!hardenedEphemeralSessions.has(ses)) {
            hardenedEphemeralSessions.add(ses)
            ses.on('will-download', (dlEvent) => {
              dlEvent.preventDefault()
            })
            ses.setPermissionRequestHandler((_wc, _perm, callback) => {
              callback(false)
            })
          }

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
