import { formatFriendlyError } from '../utils/errorMessages'

export interface WebSearchResultItem {
  title: string
  url: string
  snippet: string
}

export interface WebSearchResponse {
  ok: boolean
  query: string
  engine: string
  results: WebSearchResultItem[]
  error?: string
}

const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim()
}

function parseBingHtml(html: string, limit: number): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = []
  const blockRegex = /<li class="b_algo"[\s\S]*?<\/li>/gi
  const blocks = html.match(blockRegex) || []

  for (const block of blocks) {
    if (results.length >= limit) break
    const linkMatch = /<h2[^>]*>[\s\S]*?<a[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(
      block
    )
    if (!linkMatch) continue
    const url = decodeHtmlEntities(linkMatch[1])
    const title = stripTags(linkMatch[2])
    const snippetMatch =
      /<div class="b_caption"[^>]*>[\s\S]*?<p[^>]*>([\s\S]*?)<\/p>/i.exec(block) ||
      /<p[^>]*>([\s\S]*?)<\/p>/i.exec(block)
    const snippet = snippetMatch ? stripTags(snippetMatch[1]) : ''

    if (title && url) {
      results.push({ title, url, snippet })
    }
  }
  return results
}

function parseDuckDuckGoHtml(html: string, limit: number): WebSearchResultItem[] {
  const results: WebSearchResultItem[] = []
  const linkRegex =
    /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi
  const snippetRegex = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi

  const links: Array<{ url: string; title: string }> = []
  let m: RegExpExecArray | null
  while ((m = linkRegex.exec(html)) !== null && links.length < limit) {
    let url = decodeHtmlEntities(m[1])
    if (url.includes('uddg=')) {
      try {
        const parsed = new URL(url.startsWith('//') ? `https:${url}` : url)
        const uddg = parsed.searchParams.get('uddg')
        if (uddg) url = uddg
      } catch {
        // ignore
      }
    }
    const title = stripTags(m[2])
    if (title && url.startsWith('http')) {
      links.push({ url, title })
    }
  }

  const snippets: string[] = []
  while ((m = snippetRegex.exec(html)) !== null && snippets.length < limit) {
    snippets.push(stripTags(m[1]))
  }

  for (let i = 0; i < links.length; i++) {
    results.push({
      title: links[i].title,
      url: links[i].url,
      snippet: snippets[i] || ''
    })
  }
  return results
}

async function fetchWithTimeout(url: string, timeoutMs = 10000): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': USER_AGENT,
        'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
      }
    })
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`)
    }
    return await res.text()
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 零配置联网搜索：优先 Bing（国内直连稳定），失败自动降级 DuckDuckGo HTML
 */
export async function performWebSearch(
  query: string,
  limit = 6
): Promise<WebSearchResponse> {
  const cleaned = query.trim()
  if (!cleaned) {
    return { ok: false, query: cleaned, engine: 'none', results: [], error: '搜索关键词为空' }
  }

  const capped = Math.max(1, Math.min(10, limit))
  const errors: string[] = []

  // 1. Bing 搜索（5s 超时避免首字卡顿）
  try {
    const bingUrl = `https://cn.bing.com/search?q=${encodeURIComponent(cleaned)}&count=${capped}`
    const html = await fetchWithTimeout(bingUrl, 5000)
    const results = parseBingHtml(html, capped)
    if (results.length > 0) {
      return { ok: true, query: cleaned, engine: 'Bing', results }
    }
  } catch (err) {
    errors.push(`Bing: ${err instanceof Error ? err.message : String(err)}`)
  }

  // 2. DuckDuckGo HTML 降级（5s 超时）
  try {
    const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(cleaned)}`
    const html = await fetchWithTimeout(ddgUrl, 5000)
    const results = parseDuckDuckGoHtml(html, capped)
    if (results.length > 0) {
      return { ok: true, query: cleaned, engine: 'DuckDuckGo', results }
    }
  } catch (err) {
    errors.push(`DuckDuckGo: ${err instanceof Error ? err.message : String(err)}`)
  }

  return {
    ok: false,
    query: cleaned,
    engine: 'none',
    results: [],
    error:
      errors.length > 0
        ? `实时联网搜索暂不可用，请检查网络连接或稍后重试。\n原始报错：${errors.join(' ; ')}`
        : '未检索到公开结果'
  }
}

export async function fetchWebPageText(url: string, maxChars = 8000): Promise<{ ok: boolean; output: string }> {
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) {
    return { ok: false, output: 'Error: 仅支持 http:// 或 https:// 开头的网页地址' }
  }

  try {
    const html = await fetchWithTimeout(trimmed, 12000)
    const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
    const title = titleMatch ? stripTags(titleMatch[1]) : trimmed

    const cleanedHtml = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replace(/<(br|p|div|li|h[1-6]|tr)[^>]*>/gi, '\n')
    const text = stripTags(cleanedHtml)
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim()

    if (!text) {
      return { ok: true, output: `网页「${title}」(${trimmed}) 未提取到正文内容（可能是纯前端动态渲染页面）。` }
    }

    const body =
      text.length > maxChars
        ? `${text.slice(0, maxChars)}\n...[正文超过 ${maxChars} 字已截断]`
        : text
    return {
      ok: true,
      output: `网页标题：${title}\n链接：${trimmed}\n\n${body}`
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    const friendly = formatFriendlyError(rawMsg)
    return {
      ok: false,
      output: `Error: ${friendly.summary}${friendly.detail ? `\n原始报错：${friendly.detail}` : ''}`
    }
  }
}

export function formatWebSearchForPrompt(res: WebSearchResponse): string {
  if (!res.ok || res.results.length === 0) return ''
  const lines = [
    '---',
    `【联网实时搜索参考（引擎：${res.engine}，查询：${res.query}）】`,
    '以下是刚刚从互联网检索到的最新网页摘要，请结合这些信息回答用户问题，并在回答末尾用 Markdown 链接标明参考来源；若与问题无关可忽略：'
  ]
  res.results.forEach((item, idx) => {
    lines.push(`${idx + 1}. **${item.title}**`)
    lines.push(`   链接：${item.url}`)
    if (item.snippet) {
      lines.push(`   摘要：${item.snippet}`)
    }
  })
  lines.push('---')
  return lines.join('\n')
}
