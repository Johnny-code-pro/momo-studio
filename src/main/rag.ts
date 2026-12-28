import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import type {
  EmbeddingConfig,
  KnowledgeChunk,
  ParseAndEmbedResult,
  Provider,
  RagRetrieveResult,
  RagSource,
  RerankConfig
} from '../types'
import { fetchDynamicPageText } from './dynamicFetch'
import { createOpenAIClient, formatOpenAIError, normalizeBaseURL } from './openaiClient'
import { proxiedFetch } from './proxy'

async function loadMammoth(): Promise<typeof import('mammoth')> {
  const mod = await import('mammoth')
  return ((mod as unknown as { default?: typeof import('mammoth') }).default ?? mod) as typeof import('mammoth')
}

async function loadXlsx(): Promise<typeof import('xlsx')> {
  const mod = await import('xlsx')
  const maybeDefault = (mod as unknown as { default?: typeof import('xlsx') }).default
  return maybeDefault && maybeDefault.utils ? maybeDefault : mod
}

export const DEFAULT_CHUNK_SIZE = 500
export const DEFAULT_CHUNK_OVERLAP = 50
export const MAX_RAG_CONTEXT_CHARS = 3000
const EMBEDDING_BATCH_SIZE = 16

type PdfParseFn = (buffer: Uint8Array | Buffer) => Promise<{ text: string; numpages?: number }>

function loadPdfParser(): PdfParseFn {
  // 直接引入 lib/pdf-parse.js 绕过 pdf-parse@1.1.1 入口文件在无 module.parent 时读取测试 PDF 的已知缺陷
  const req = typeof require === 'function' ? require : createRequire(import.meta.url)
  const mod = req('pdf-parse/lib/pdf-parse.js') as PdfParseFn | { default?: PdfParseFn }
  if (typeof mod === 'function') return mod
  if (mod && typeof mod.default === 'function') return mod.default
  throw new Error('无法加载 pdf-parse 解析器')
}

export async function parseDocumentFile(filePath: string): Promise<string> {
  const ext = path.extname(filePath).toLowerCase()
  const supported = new Set(['.txt', '.md', '.pdf', '.docx', '.xlsx', '.xls', '.csv'])
  if (!supported.has(ext)) {
    throw new Error(`不支持的文件格式「${ext || '无扩展名'}」，支持 .txt / .md / .pdf / .docx / .xlsx / .csv`)
  }

  const stat = await fs.stat(filePath).catch(() => null)
  if (!stat || !stat.isFile()) {
    throw new Error(`文件不存在或无法读取：${filePath}`)
  }

  if (ext === '.txt' || ext === '.md' || ext === '.csv') {
    return await fs.readFile(filePath, 'utf-8')
  }

  const buffer = await fs.readFile(filePath)
  if (buffer.length === 0) {
    throw new Error('文件为空（0 字节）')
  }

  if (ext === '.docx') {
    const mammoth = await loadMammoth()
    const res = await mammoth.extractRawText({ buffer })
    return res.value || ''
  }

  if (ext === '.xlsx' || ext === '.xls') {
    const XLSX = await loadXlsx()
    const wb = XLSX.read(buffer, { type: 'buffer' })
    return (wb.SheetNames || [])
      .map((name) => {
        const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name], { blankrows: false }).trim()
        return csv ? `### ${name}\n${csv}` : ''
      })
      .filter(Boolean)
      .join('\n\n')
  }

  try {
    const parsePdf = loadPdfParser()
    const parsed = await parsePdf(Uint8Array.from(buffer))
    return parsed?.text ?? ''
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new Error(`PDF 解析失败（文件可能已损坏或加密）：${msg}`)
  }
}

/**
 * Markdown 段落优先切片：
 * - 先按 Markdown 标题（#..######）与空行拆分为自然段；
 * - 尽量合并短段至 chunkSize（默认 500 字），超长段落按句末标点或定长切分；
 * - 相邻切片保留 overlap（默认 50 字）上下文重叠。
 */
export function splitTextIntoChunks(
  rawText: string,
  chunkSize = DEFAULT_CHUNK_SIZE,
  overlap = DEFAULT_CHUNK_OVERLAP
): string[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim()
  if (!normalized) return []

  const safeSize = Math.max(100, chunkSize)
  const safeOverlap = Math.max(0, Math.min(overlap, Math.floor(safeSize / 2)))

  // 按 Markdown 标题边界与双换行拆段
  const lines = normalized.split('\n')
  const blocks: string[] = []
  let buf: string[] = []

  const flushBuf = (): void => {
    const joined = buf.join('\n').trim()
    if (joined) blocks.push(joined)
    buf = []
  }

  for (const line of lines) {
    const isHeading = /^#{1,6}\s+/.test(line.trim())
    if (line.trim() === '') {
      flushBuf()
    } else if (isHeading && buf.length > 0) {
      flushBuf()
      buf.push(line)
    } else {
      buf.push(line)
    }
  }
  flushBuf()

  // 将超过 safeSize 的单个大段落继续细分
  const atomicUnits: string[] = []
  for (const block of blocks) {
    if (block.length <= safeSize) {
      atomicUnits.push(block)
      continue
    }

    const sentences = block.split(/(?<=[。！？.!?\n])/).filter((s) => s.length > 0)
    let cur = ''
    for (const seg of sentences) {
      if (seg.length > safeSize) {
        if (cur.trim()) {
          atomicUnits.push(cur.trim())
          cur = ''
        }
        const step = Math.max(1, safeSize - safeOverlap)
        for (let i = 0; i < seg.length; i += step) {
          const piece = seg.slice(i, i + safeSize).trim()
          if (piece) atomicUnits.push(piece)
          if (i + safeSize >= seg.length) break
        }
      } else if (cur.length + seg.length <= safeSize) {
        cur += seg
      } else {
        if (cur.trim()) atomicUnits.push(cur.trim())
        cur = seg
      }
    }
    if (cur.trim()) atomicUnits.push(cur.trim())
  }

  // 合并短段并在相邻切片间保留 overlap 字重叠
  const chunks: string[] = []
  let current = ''

  for (const unit of atomicUnits) {
    if (!current) {
      current = unit
      continue
    }
    if (current.length + 2 + unit.length <= safeSize) {
      current = `${current}\n\n${unit}`
    } else {
      chunks.push(current)
      const tail = safeOverlap > 0 ? current.slice(-safeOverlap).trim() : ''
      if (tail && tail.length + 1 + unit.length <= safeSize) {
        current = `${tail}\n${unit}`
      } else {
        current = unit
      }
    }
  }
  if (current.trim()) {
    chunks.push(current.trim())
  }

  return chunks
}

export async function embedTexts(
  provider: Provider,
  model: string,
  texts: string[]
): Promise<number[][]> {
  if (texts.length === 0) return []
  const client = createOpenAIClient({
    baseURL: provider.baseURL,
    apiKey: provider.apiKey,
    type: provider.type
  })

  const vectors: number[][] = []
  for (let i = 0; i < texts.length; i += EMBEDDING_BATCH_SIZE) {
    const batch = texts.slice(i, i + EMBEDDING_BATCH_SIZE)
    const resp = await client.embeddings.create({
      model,
      input: batch,
      encoding_format: 'float'
    })
    const ordered = [...resp.data].sort((a, b) => a.index - b.index)
    for (const item of ordered) {
      vectors.push(item.embedding)
    }
  }
  return vectors
}

export function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || a.length !== b.length) return 0
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    const av = a[i]
    const bv = b[i]
    dot += av * bv
    normA += av * av
    normB += bv * bv
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB)
  return denom === 0 ? 0 : dot / denom
}

/**
 * 轻量中英文混合分词器（供本地 BM25 降级检索使用，零外部依赖）：
 * - 英文/数字按词提取；
 * - 中文连续片段同时输出单字 + 二元组（bigram），兼顾精确短语与召回率。
 */
export function tokenizeForBm25(text: string): string[] {
  const lower = text.toLowerCase()
  const tokens: string[] = []

  const asciiMatches = lower.match(/[a-z0-9_]+/g)
  if (asciiMatches) {
    tokens.push(...asciiMatches)
  }

  const cjkRuns = lower.match(/[\u4e00-\u9fff]+/g)
  if (cjkRuns) {
    for (const run of cjkRuns) {
      const chars = Array.from(run)
      for (let i = 0; i < chars.length; i++) {
        tokens.push(chars[i])
        if (i + 1 < chars.length) {
          tokens.push(chars[i] + chars[i + 1])
        }
      }
    }
  }

  return tokens
}

export function bm25Rank(
  query: string,
  chunks: KnowledgeChunk[],
  topK: number
): Array<{ chunk: KnowledgeChunk; score: number }> {
  const queryTerms = Array.from(new Set(tokenizeForBm25(query)))
  if (queryTerms.length === 0 || chunks.length === 0) return []

  const docTokens = chunks.map((c) => tokenizeForBm25(c.text))
  const docCount = chunks.length
  const avgDocLen =
    docTokens.reduce((sum, toks) => sum + toks.length, 0) / Math.max(1, docCount)

  const docFreq = new Map<string, number>()
  for (const toks of docTokens) {
    const unique = new Set(toks)
    for (const term of queryTerms) {
      if (unique.has(term)) {
        docFreq.set(term, (docFreq.get(term) ?? 0) + 1)
      }
    }
  }

  const k1 = 1.5
  const b = 0.75
  const scored: Array<{ chunk: KnowledgeChunk; rawScore: number }> = []

  for (let i = 0; i < chunks.length; i++) {
    const toks = docTokens[i]
    if (toks.length === 0) continue

    const tfMap = new Map<string, number>()
    for (const t of toks) {
      tfMap.set(t, (tfMap.get(t) ?? 0) + 1)
    }

    let rawScore = 0
    for (const term of queryTerms) {
      const tf = tfMap.get(term) ?? 0
      if (tf === 0) continue
      const df = docFreq.get(term) ?? 0
      const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5))
      // 中文二元组与多字符英文词权重更高，提升精确命中
      const weight = term.length >= 2 ? 2.0 : 0.6
      const denom = tf + k1 * (1 - b + (b * toks.length) / Math.max(1, avgDocLen))
      rawScore += weight * idf * ((tf * (k1 + 1)) / denom)
    }

    if (rawScore > 0) {
      scored.push({ chunk: chunks[i], rawScore })
    }
  }

  scored.sort((a, b) => b.rawScore - a.rawScore)
  const top = scored.slice(0, Math.max(1, topK))
  return top.map(({ chunk, rawScore }) => ({
    chunk,
    // 平滑映射到 0~1 供相关度百分比展示
    score: Number((rawScore / (rawScore + 2.5)).toFixed(4))
  }))
}

export function buildRagContextBlock(
  ranked: Array<{ chunk: KnowledgeChunk; score: number }>,
  mode: 'vector' | 'bm25' | 'rerank',
  maxContextChars = MAX_RAG_CONTEXT_CHARS
): { sources: RagSource[]; contextBlock: string } {
  if (ranked.length === 0) {
    return { sources: [], contextBlock: '' }
  }

  const budget = Math.max(200, maxContextChars)
  const header =
    '---\n' +
    '【知识库检索参考资料】\n' +
    '指令：仅根据已知信息和以下检索内容回答，若检索内容与当前问题无关请忽略，严禁编造来源。\n'
  const footer = '\n---'

  const sources: RagSource[] = []
  const bodyParts: string[] = []
  let usedChars = 0

  for (let i = 0; i < ranked.length; i++) {
    const { chunk, score } = ranked[i]
    const pct = Math.round(Math.max(0, Math.min(1, score)) * 100)
    const label = `[参考 ${i + 1} | 来源：${chunk.sourceFile} | 相关度：${pct}%]\n`
    const remaining = budget - usedChars - label.length
    if (remaining <= 20) break

    let text = chunk.text.trim()
    if (text.length > remaining) {
      text = `${text.slice(0, Math.max(10, remaining - 3))}...`
    }

    bodyParts.push(`${label}${text}`)
    usedChars += label.length + text.length + 2

    sources.push({
      chunkId: chunk.id,
      kbId: chunk.kbId,
      sourceFile: chunk.sourceFile,
      chunkIndex: chunk.chunkIndex,
      score,
      mode,
      excerpt: chunk.text.slice(0, 140)
    })
  }

  if (bodyParts.length === 0) {
    return { sources: [], contextBlock: '' }
  }

  return {
    sources,
    contextBlock: `${header}${bodyParts.join('\n\n')}${footer}`
  }
}

async function embedOrKeywordPackage(args: {
  fileName: string
  rawText: string
  embeddingConfig: EmbeddingConfig
  provider?: Provider
}): Promise<ParseAndEmbedResult> {
  const { fileName, rawText, embeddingConfig, provider } = args
  const textChunks = splitTextIntoChunks(rawText, DEFAULT_CHUNK_SIZE, DEFAULT_CHUNK_OVERLAP)
  if (textChunks.length === 0) {
    return {
      ok: false,
      fileName,
      chunks: [],
      mode: 'keyword-only',
      error: '内容为空或未能提取到有效文本'
    }
  }

  const canUseEmbedding = Boolean(
    provider &&
      provider.type !== 'anthropic' &&
      provider.type !== 'gemini' &&
      embeddingConfig.model.trim() &&
      (provider.type === 'ollama' || provider.apiKey.trim().length > 0)
  )

  if (!canUseEmbedding || !provider) {
    return {
      ok: true,
      fileName,
      chunks: textChunks.map((text, idx) => ({ chunkIndex: idx, text })),
      mode: 'keyword-only',
      warning:
        '未配置可用的 Embedding 服务商或 API Key，已自动以本地关键词模式（BM25）入库，仍可正常检索。'
    }
  }

  try {
    const vectors = await embedTexts(provider, embeddingConfig.model.trim(), textChunks)
    return {
      ok: true,
      fileName,
      chunks: textChunks.map((text, idx) => ({
        chunkIndex: idx,
        text,
        vector: vectors[idx]
      })),
      mode: 'vector',
      embeddingModel: embeddingConfig.model.trim()
    }
  } catch (err) {
    const formatted = formatOpenAIError(err)
    return {
      ok: true,
      fileName,
      chunks: textChunks.map((text, idx) => ({ chunkIndex: idx, text })),
      mode: 'keyword-only',
      warning: `Embedding 接口调用失败（${formatted.message}），已自动降级为本地关键词模式（BM25）入库。`
    }
  }
}

export async function parseAndEmbedDocument(args: {
  filePath: string
  embeddingConfig: EmbeddingConfig
  provider?: Provider
}): Promise<ParseAndEmbedResult> {
  const { filePath, embeddingConfig, provider } = args
  const fileName = path.basename(filePath)

  try {
    const rawText = await parseDocumentFile(filePath)
    return await embedOrKeywordPackage({ fileName, rawText, embeddingConfig, provider })
  } catch (err) {
    return {
      ok: false,
      fileName,
      chunks: [],
      mode: 'keyword-only',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/** 抓取网页正文并切片入库（支持动态 SPA 页面与静态网页自动回退） */
export async function parseAndEmbedWebUrl(args: {
  url: string
  embeddingConfig: EmbeddingConfig
  provider?: Provider
}): Promise<ParseAndEmbedResult> {
  const trimmed = (args.url || '').trim()
  let parsedUrl: URL
  try {
    parsedUrl = new URL(trimmed)
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('仅支持 http:// 或 https:// 网页地址')
    }
  } catch (err) {
    return {
      ok: false,
      fileName: trimmed || '网页链接',
      chunks: [],
      mode: 'keyword-only',
      error: err instanceof Error ? err.message : '无效的网页 URL'
    }
  }

  const slug = `${parsedUrl.hostname}${parsedUrl.pathname === '/' ? '' : parsedUrl.pathname}`
    .replace(/\/+$/, '')
    .slice(0, 64)
  const fallbackName = `[网页] ${slug}`

  try {
    const fetched = await fetchDynamicPageText(trimmed, 60_000)
    if (!fetched.ok) {
      return {
        ok: false,
        fileName: fallbackName,
        chunks: [],
        mode: 'keyword-only',
        error: fetched.output.replace(/^Error:\s*/i, '') || '网页抓取失败'
      }
    }
    const titleMatch = /^网页标题：(.+)$/m.exec(fetched.output)
    const cleanTitle = titleMatch?.[1]?.trim().slice(0, 48)
    const fileName = cleanTitle ? `[网页] ${cleanTitle}` : fallbackName
    return await embedOrKeywordPackage({
      fileName,
      rawText: fetched.output,
      embeddingConfig: args.embeddingConfig,
      provider: args.provider
    })
  } catch (err) {
    return {
      ok: false,
      fileName: fallbackName,
      chunks: [],
      mode: 'keyword-only',
      error: err instanceof Error ? err.message : String(err)
    }
  }
}

/**
 * 调用兼容 OpenAI / SiliconFlow / Jina / Cohere 标准的 `{baseURL}/rerank` 接口进行精排
 */
export async function rerankCandidates(args: {
  query: string
  candidates: Array<{ chunk: KnowledgeChunk; score: number }>
  topK: number
  rerankConfig: RerankConfig
  provider: Provider
}): Promise<Array<{ chunk: KnowledgeChunk; score: number }>> {
  const { query, candidates, topK, rerankConfig, provider } = args
  if (candidates.length === 0) return []

  const base = normalizeBaseURL(provider.baseURL)
  const url = base.endsWith('/rerank') ? base : `${base}/rerank`
  const headers: Record<string, string> = {
    'content-type': 'application/json'
  }
  if (provider.apiKey.trim()) {
    headers['authorization'] = `Bearer ${provider.apiKey.trim()}`
  }

  const resp = await proxiedFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: rerankConfig.model.trim(),
      query,
      documents: candidates.map((c) => c.chunk.text),
      top_n: Math.min(topK, candidates.length)
    })
  })

  if (!resp.ok) {
    const raw = await resp.text().catch(() => '')
    throw new Error(`HTTP ${resp.status}: ${raw || resp.statusText}`)
  }

  const data = (await resp.json()) as {
    results?: Array<{ index: number; relevance_score?: number; score?: number }>
    data?: Array<{ index: number; relevance_score?: number; score?: number }>
  }
  const list = Array.isArray(data.results)
    ? data.results
    : Array.isArray(data.data)
      ? data.data
      : []

  if (list.length === 0) {
    return candidates.slice(0, topK)
  }

  return list
    .filter((item) => typeof item.index === 'number' && candidates[item.index])
    .map((item) => ({
      chunk: candidates[item.index].chunk,
      score: Number(
        typeof item.relevance_score === 'number'
          ? item.relevance_score
          : typeof item.score === 'number'
            ? item.score
            : candidates[item.index].score
      )
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
}

export async function retrieveFromChunks(args: {
  query: string
  chunks: KnowledgeChunk[]
  topK: number
  maxContextChars?: number
  embeddingConfig: EmbeddingConfig
  provider?: Provider
  rerankConfig?: RerankConfig
  rerankProvider?: Provider
}): Promise<RagRetrieveResult> {
  const { query, chunks, topK, embeddingConfig, provider, rerankConfig, rerankProvider } = args
  const maxContextChars = args.maxContextChars ?? MAX_RAG_CONTEXT_CHARS
  const safeTopK = Math.max(1, Math.min(20, Math.floor(topK) || 5))

  if (!query.trim() || chunks.length === 0) {
    return { mode: 'bm25', sources: [], contextBlock: '' }
  }

  const canRerank = Boolean(
    rerankConfig?.enabled &&
      rerankConfig.model.trim() &&
      rerankProvider &&
      (rerankProvider.type === 'ollama' || rerankProvider.apiKey.trim().length > 0)
  )
  // 启用 Rerank 时先扩大粗排召回池（3x topK，至少 15 条）再送精排模型重排
  const recallK = canRerank ? Math.min(chunks.length, Math.max(safeTopK * 3, 15)) : safeTopK

  const vectorChunks = chunks.filter((c) => Array.isArray(c.vector) && c.vector.length > 0)
  const canUseVector = Boolean(
    vectorChunks.length > 0 &&
      provider &&
      provider.type !== 'anthropic' &&
      provider.type !== 'gemini' &&
      embeddingConfig.model.trim() &&
      (provider.type === 'ollama' || provider.apiKey.trim().length > 0)
  )

  let primaryMode: 'vector' | 'bm25' = 'bm25'
  let primaryRanked: Array<{ chunk: KnowledgeChunk; score: number }> = []
  let warning: string | undefined

  if (canUseVector && provider) {
    try {
      const [queryVec] = await embedTexts(provider, embeddingConfig.model.trim(), [query])
      if (queryVec && queryVec.length > 0) {
        const compatible = vectorChunks.filter((c) => c.vector!.length === queryVec.length)
        if (compatible.length > 0) {
          primaryRanked = compatible
            .map((chunk) => ({
              chunk,
              score: cosineSimilarity(queryVec, chunk.vector!)
            }))
            .sort((a, b) => b.score - a.score)
            .slice(0, recallK)
          primaryMode = 'vector'
        }
      }
    } catch (err) {
      const formatted = formatOpenAIError(err)
      warning = `向量检索失败（${formatted.message}），已降级为本地 BM25 关键词检索`
    }
  }

  if (primaryRanked.length === 0) {
    primaryRanked = bm25Rank(query, chunks, recallK)
    primaryMode = 'bm25'
  }

  if (canRerank && rerankConfig && rerankProvider && primaryRanked.length > 1) {
    try {
      const reranked = await rerankCandidates({
        query,
        candidates: primaryRanked,
        topK: safeTopK,
        rerankConfig,
        provider: rerankProvider
      })
      const { sources, contextBlock } = buildRagContextBlock(reranked, 'rerank', maxContextChars)
      return { mode: 'rerank', sources, contextBlock, ...(warning ? { warning } : {}) }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      const rerankWarn = `Rerank 重排失败（${msg}），已自动回退粗排结果`
      warning = warning ? `${warning}；${rerankWarn}` : rerankWarn
    }
  }

  const finalRanked = primaryRanked.slice(0, safeTopK)
  const { sources, contextBlock } = buildRagContextBlock(finalRanked, primaryMode, maxContextChars)
  return { mode: primaryMode, sources, contextBlock, ...(warning ? { warning } : {}) }
}
