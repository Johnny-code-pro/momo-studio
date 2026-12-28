import fs from 'node:fs/promises'
import path from 'node:path'
import type { BrowserWindow as ElectronBrowserWindow, Session as ElectronSession } from 'electron'
import type OpenAI from 'openai'
import type { AgentBrowserState } from '../types'
import { resolveSafePath } from './tools'
import { assertSafePublicHttpUrl, isLiterallyUnsafePublicUrl } from './urlSafety'

const AGENT_BROWSER_PARTITION = 'persist:momo-agent-browser'
const hardenedBrowserSessions = new WeakSet<ElectronSession>()

let browserWin: ElectronBrowserWindow | null = null
let browserVisible = false
let lastScreenshotDataUrl: string | undefined

/**
 * 校验 Agent 浏览器允许访问的 URL：
 * - 允许本机开发预览地址 http://localhost:<port> / http://127.0.0.1:<port>（方便 Agent 验收自建网页）
 * - 允许合规公开外网 http(s) URL（经过 SSRF 校验）
 * - 严格拒绝 file://、javascript:、云元数据 IP 与局域网内网段
 */
export async function assertAllowedAgentBrowserUrl(rawUrl: string): Promise<URL> {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('URL 不能为空')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`无效 URL：${trimmed}（必须以 http:// 或 https:// 开头）`)
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`不支持的协议 ${parsed.protocol}，仅允许 http:// 或 https://`)
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1') {
    return parsed
  }
  return await assertSafePublicHttpUrl(trimmed)
}

function isAllowedNavTargetSync(targetUrl: string): boolean {
  try {
    const parsed = new URL(targetUrl)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1') return true
    return !isLiterallyUnsafePublicUrl(targetUrl)
  } catch {
    return false
  }
}

async function ensureBrowserWindow(showWindow?: boolean): Promise<ElectronBrowserWindow> {
  if (!process.versions?.electron) {
    throw new Error('内置可控浏览器仅可在 MoMo Studio 桌面客户端运行环境中使用。')
  }
  const { BrowserWindow, app } = await import('electron')
  if (!app?.isReady?.()) {
    throw new Error('Electron 主进程尚未就绪，暂时无法启动内置浏览器。')
  }

  if (browserWin && !browserWin.isDestroyed()) {
    if (showWindow === true) {
      browserVisible = true
      browserWin.show()
      browserWin.focus()
    }
    return browserWin
  }

  const shouldShow = Boolean(showWindow || browserVisible)
  browserVisible = shouldShow

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    show: shouldShow,
    title: 'MoMo Agent 浏览器（可围观 / 手动登录）',
    autoHideMenuBar: true,
    webPreferences: {
      partition: AGENT_BROWSER_PARTITION,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      javascript: true
    }
  })

  // 关闭按钮默认隐藏而不销毁会话，方便用户登录网站后继续交由 Agent 接管
  win.on('close', (e) => {
    if (browserWin === win) {
      e.preventDefault()
      browserVisible = false
      win.hide()
    }
  })

  win.on('closed', () => {
    if (browserWin === win) {
      browserWin = null
      browserVisible = false
    }
  })

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedNavTargetSync(url)) {
      void win.loadURL(url)
    }
    return { action: 'deny' }
  })

  win.webContents.on('will-navigate', (ev, targetUrl) => {
    if (!isAllowedNavTargetSync(targetUrl)) {
      ev.preventDefault()
    }
  })

  win.webContents.on('will-redirect', (ev, targetUrl) => {
    if (!isAllowedNavTargetSync(targetUrl)) {
      ev.preventDefault()
    }
  })

  const ses = win.webContents.session
  if (!hardenedBrowserSessions.has(ses)) {
    hardenedBrowserSessions.add(ses)
    ses.setPermissionRequestHandler((_wc, _perm, callback) => {
      callback(false)
    })
  }

  browserWin = win
  return win
}

export function getAgentBrowserState(): AgentBrowserState {
  if (!browserWin || browserWin.isDestroyed()) {
    return {
      open: false,
      visible: false,
      url: '',
      title: '',
      loading: false,
      lastScreenshotDataUrl
    }
  }
  return {
    open: true,
    visible: browserWin.isVisible(),
    url: browserWin.webContents.getURL() || '',
    title: browserWin.webContents.getTitle() || '',
    loading: browserWin.webContents.isLoading(),
    lastScreenshotDataUrl
  }
}

export async function toggleAgentBrowserWindow(visible: boolean): Promise<AgentBrowserState> {
  if (visible) {
    const win = await ensureBrowserWindow(true)
    if (!win.webContents.getURL()) {
      await win.loadURL('https://studio.momostation.asia').catch(() => {})
    }
    browserVisible = true
    win.show()
    win.focus()
  } else if (browserWin && !browserWin.isDestroyed()) {
    browserVisible = false
    browserWin.hide()
  }
  return getAgentBrowserState()
}

export function closeAgentBrowserWindow(): AgentBrowserState {
  const win = browserWin
  browserWin = null
  browserVisible = false
  if (win && !win.isDestroyed()) {
    win.destroy()
  }
  return getAgentBrowserState()
}

async function waitForPageSettle(ms = 900): Promise<void> {
  await new Promise((r) => setTimeout(r, ms))
}

async function extractInteractiveSnapshot(
  win: ElectronBrowserWindow,
  maxChars = 5500
): Promise<{ title: string; url: string; summary: string }> {
  const script = `(() => {
    const isVisible = (el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
      const rect = el.getBoundingClientRect();
      return rect.width > 2 && rect.height > 2 && rect.bottom >= 0 && rect.top <= window.innerHeight * 2.5;
    };
    document.querySelectorAll('[data-momo-idx]').forEach((el) => el.removeAttribute('data-momo-idx'));
    const selector = 'a[href], button, input, textarea, select, [role="button"], [role="link"], [role="tab"], [contenteditable="true"]';
    const nodes = Array.from(document.querySelectorAll(selector)).filter(isVisible);
    const items = [];
    let idx = 1;
    for (const el of nodes) {
      if (idx > 65) break;
      const tag = el.tagName.toLowerCase();
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (tag === 'input' && type === 'hidden') continue;
      el.setAttribute('data-momo-idx', String(idx));
      const label = (
        el.getAttribute('aria-label') ||
        el.getAttribute('placeholder') ||
        el.innerText ||
        el.value ||
        el.getAttribute('title') ||
        ''
      ).replace(/\\s+/g, ' ').trim().slice(0, 70);
      const href = tag === 'a' ? (el.getAttribute('href') || '').slice(0, 80) : '';
      const extra = type ? ' type=' + type : '';
      const hrefPart = href ? ' href=' + href : '';
      items.push('[' + idx + '] <' + tag + extra + hrefPart + '> ' + (label || '(无文本)'));
      idx++;
    }
    const bodyText = (document.body?.innerText || '')
      .replace(/\\r\\n?/g, '\\n')
      .replace(/[ \\t]+\\n/g, '\\n')
      .replace(/\\n{3,}/g, '\\n\\n')
      .trim();
    return {
      title: document.title || '',
      url: location.href || '',
      scrollY: Math.round(window.scrollY),
      scrollHeight: Math.round(document.documentElement.scrollHeight),
      viewportHeight: window.innerHeight,
      items,
      bodyText: bodyText.slice(0, ${Math.min(9000, Math.max(1200, maxChars))})
    };
  })()`

  const data = (await win.webContents.executeJavaScript(script, true)) as {
    title: string
    url: string
    scrollY: number
    scrollHeight: number
    viewportHeight: number
    items: string[]
    bodyText: string
  }

  const lines = [
    `页面标题：${data.title || '(无标题)'}`,
    `当前链接：${data.url}`,
    `滚动位置：${data.scrollY}px / ${data.scrollHeight}px（视口高 ${data.viewportHeight}px）`,
    '',
    `可交互元素（共 ${data.items.length} 个，可用 browser_click / browser_type 传 index 精准操作）：`,
    data.items.length > 0 ? data.items.join('\n') : '(当前视口内未发现可交互控件)',
    '',
    '页面正文摘要：',
    data.bodyText || '(页面正文为空)'
  ]
  return {
    title: data.title,
    url: data.url,
    summary: lines.join('\n')
  }
}

export interface BrowserToolExecResult {
  ok: boolean
  output: string
  screenshotDataUrl?: string
}

export const BROWSER_TOOL_NAMES = new Set([
  'browser_open',
  'browser_snapshot',
  'browser_click',
  'browser_type',
  'browser_scroll',
  'browser_screenshot'
])

export async function executeAgentBrowserTool(
  toolName: string,
  parsed: Record<string, unknown>,
  workspacePaths: string[],
  allowOutsideOnce = false
): Promise<BrowserToolExecResult> {
  try {
    if (toolName === 'browser_open') {
      const url = typeof parsed.url === 'string' ? parsed.url.trim() : ''
      const showWindow = parsed.show_window === true
      await assertAllowedAgentBrowserUrl(url)
      const win = await ensureBrowserWindow(showWindow)
      await Promise.race([
        win.loadURL(url),
        new Promise((_r, rej) => setTimeout(() => rej(new Error('页面加载超时（18 秒）')), 18_000))
      ])
      await waitForPageSettle(1000)
      const snap = await extractInteractiveSnapshot(win, 4500)
      return { ok: true, output: snap.summary }
    }

    if (!browserWin || browserWin.isDestroyed()) {
      return {
        ok: false,
        output: 'Error: 内置浏览器尚未打开页面，请先调用 browser_open 打开目标链接。'
      }
    }
    const win = browserWin

    if (toolName === 'browser_snapshot') {
      const maxChars = Math.min(8000, Math.max(1000, Number(parsed.max_chars) || 5500))
      const snap = await extractInteractiveSnapshot(win, maxChars)
      return { ok: true, output: snap.summary }
    }

    if (toolName === 'browser_click') {
      const index = parsed.index !== undefined ? Number(parsed.index) : NaN
      const selector = typeof parsed.selector === 'string' ? parsed.selector.trim() : ''
      if (!Number.isFinite(index) && !selector) {
        return { ok: false, output: 'Error: 请提供元素编号 index（来自 browser_snapshot）或 CSS selector。' }
      }
      const res = (await win.webContents.executeJavaScript(
        `(() => {
          const el = ${
            Number.isFinite(index)
              ? `document.querySelector('[data-momo-idx="${Math.floor(index)}"]')`
              : `document.querySelector(${JSON.stringify(selector)})`
          };
          if (!el) return { ok: false, msg: '未找到目标元素，请先调用 browser_snapshot 刷新最新元素编号。' };
          el.scrollIntoView({ behavior: 'instant', block: 'center' });
          el.focus?.();
          el.click();
          return { ok: true, tag: el.tagName.toLowerCase(), text: (el.innerText || el.value || el.getAttribute('aria-label') || '').trim().slice(0, 60) };
        })()`,
        true
      )) as { ok: boolean; msg?: string; tag?: string; text?: string }

      if (!res.ok) {
        return { ok: false, output: `Error: ${res.msg || '点击失败'}` }
      }
      await waitForPageSettle(900)
      const snap = await extractInteractiveSnapshot(win, 3500)
      return {
        ok: true,
        output: `已点击 <${res.tag}> ${res.text || ''}\n\n${snap.summary}`
      }
    }

    if (toolName === 'browser_type') {
      const index = parsed.index !== undefined ? Number(parsed.index) : NaN
      const selector = typeof parsed.selector === 'string' ? parsed.selector.trim() : ''
      const text = typeof parsed.text === 'string' ? parsed.text : ''
      const pressEnter = parsed.press_enter === true
      const clearFirst = parsed.clear_first !== false
      if (!Number.isFinite(index) && !selector) {
        return { ok: false, output: 'Error: 请提供输入框编号 index 或 CSS selector。' }
      }

      const res = (await win.webContents.executeJavaScript(
        `(() => {
          const el = ${
            Number.isFinite(index)
              ? `document.querySelector('[data-momo-idx="${Math.floor(index)}"]')`
              : `document.querySelector(${JSON.stringify(selector)})`
          };
          if (!el) return { ok: false, msg: '未找到目标输入框，请先调用 browser_snapshot 刷新编号。' };
          el.scrollIntoView({ behavior: 'instant', block: 'center' });
          el.focus();
          const textVal = ${JSON.stringify(text)};
          const clear = ${JSON.stringify(clearFirst)};
          if (el.isContentEditable) {
            el.textContent = clear ? textVal : (el.textContent || '') + textVal;
            el.dispatchEvent(new Event('input', { bubbles: true }));
          } else {
            const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
            const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
            const nextVal = clear ? textVal : String(el.value || '') + textVal;
            if (setter) setter.call(el, nextVal);
            else el.value = nextVal;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
          }
          if (${JSON.stringify(pressEnter)}) {
            el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
            el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
            if (el.form && typeof el.form.requestSubmit === 'function') {
              el.form.requestSubmit();
            }
          }
          return { ok: true };
        })()`,
        true
      )) as { ok: boolean; msg?: string }

      if (!res.ok) {
        return { ok: false, output: `Error: ${res.msg || '输入失败'}` }
      }
      await waitForPageSettle(pressEnter ? 1100 : 400)
      const snap = await extractInteractiveSnapshot(win, 3200)
      return {
        ok: true,
        output: `已在目标输入框填入内容${pressEnter ? '并提交回车' : ''}。\n\n${snap.summary}`
      }
    }

    if (toolName === 'browser_scroll') {
      const direction =
        typeof parsed.direction === 'string' ? parsed.direction.trim().toLowerCase() : 'down'
      const amount = Math.min(3000, Math.max(150, Number(parsed.amount) || 680))
      const pos = (await win.webContents.executeJavaScript(
        `(() => {
          const dir = ${JSON.stringify(direction)};
          const amt = ${amount};
          if (dir === 'top') window.scrollTo(0, 0);
          else if (dir === 'bottom') window.scrollTo(0, document.documentElement.scrollHeight);
          else if (dir === 'up') window.scrollBy(0, -amt);
          else window.scrollBy(0, amt);
          return { y: Math.round(window.scrollY), total: Math.round(document.documentElement.scrollHeight) };
        })()`,
        true
      )) as { y: number; total: number }
      await waitForPageSettle(350)
      const snap = await extractInteractiveSnapshot(win, 3500)
      return {
        ok: true,
        output: `已滚动页面（${direction}，当前位置 ${pos.y}px / ${pos.total}px）。\n\n${snap.summary}`
      }
    }

    if (toolName === 'browser_screenshot') {
      const image = await win.webContents.capturePage()
      const size = image.getSize()
      const resized = size.width > 1280 ? image.resize({ width: 1280, quality: 'good' }) : image
      const jpegBuf = resized.toJPEG(78)
      const dataUrl = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`
      lastScreenshotDataUrl = dataUrl

      let savedNote = ''
      const savePathRaw = typeof parsed.save_path === 'string' ? parsed.save_path.trim() : ''
      if (savePathRaw && workspacePaths.length > 0) {
        const target = await resolveSafePath(workspacePaths, savePathRaw, allowOutsideOnce)
        await fs.mkdir(path.dirname(target), { recursive: true })
        await fs.writeFile(target, jpegBuf)
        savedNote = `\n已保存到：${target}\n[GENERATED_FILE]: ${target}`
      }

      return {
        ok: true,
        screenshotDataUrl: dataUrl,
        output: `已截取当前页面画面（${win.webContents.getTitle() || win.webContents.getURL()}，${Math.round(jpegBuf.length / 1024)} KB）。截图已附带回传，可直接结合画面检查排版、对比度或操作状态。${savedNote}`
      }
    }

    return { ok: false, output: `Error: 未知浏览器工具 ${toolName}` }
  } catch (err) {
    return {
      ok: false,
      output: `Error: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}

export const BROWSER_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'browser_open',
      description:
        '【内置浏览器】在 MoMo Studio 内置 Chromium 浏览器中打开公开网页或本机开发预览地址（http://127.0.0.1:PORT / http://localhost:PORT），自动返回页面正文与带 [1][2] 编号的可交互元素清单。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '目标 http:// 或 https:// 地址' },
          show_window: {
            type: 'boolean',
            description: '是否弹出可视化浏览器窗口供用户围观或登录（默认 false 静默运行）'
          }
        },
        required: ['url']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_snapshot',
      description: '【内置浏览器·只读】提取当前页面的最新正文摘要与带 [1][2] 编号的可交互元素列表。',
      parameters: {
        type: 'object',
        properties: {
          max_chars: { type: 'number', description: '正文最大字符数（默认 5500）' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_click',
      description: '【内置浏览器】点击页面上的按钮、链接或标签（优先传 browser_snapshot 返回的整数 index）。',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '元素编号（如 1、2、3）' },
          selector: { type: 'string', description: '可选 CSS 选择器（当未传 index 时使用）' }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_type',
      description: '【内置浏览器】在输入框中填写文本，兼容 React/Vue 受控组件，可选自动回车提交。',
      parameters: {
        type: 'object',
        properties: {
          index: { type: 'number', description: '输入框元素编号' },
          selector: { type: 'string', description: '可选 CSS 选择器' },
          text: { type: 'string', description: '要输入的文本' },
          press_enter: { type: 'boolean', description: '输入后是否按回车提交（默认 false）' },
          clear_first: { type: 'boolean', description: '输入前是否先清空原内容（默认 true）' }
        },
        required: ['text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_scroll',
      description: '【内置浏览器】滚动当前网页（down / up / top / bottom）以查看更多内容。',
      parameters: {
        type: 'object',
        properties: {
          direction: {
            type: 'string',
            enum: ['down', 'up', 'top', 'bottom'],
            description: '滚动方向'
          },
          amount: { type: 'number', description: '滚动像素高度（默认 680）' }
        },
        required: ['direction']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'browser_screenshot',
      description:
        '【内置浏览器·视觉验收】对当前页面实时截图并回传给模型查看，用于检查自己开发的网页排版、亮暗模式对比度或网页交互结果；可选传 save_path 保存到工作区。',
      parameters: {
        type: 'object',
        properties: {
          save_path: {
            type: 'string',
            description: '可选保存路径（如 preview.jpg 或 desktop/page.jpg）'
          }
        }
      }
    }
  }
]
