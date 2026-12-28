import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { buildGeminiBaseUrl, fetchGeminiModels, streamGeminiRound } from '../src/main/geminiClient'
import { getRuntimeProxyConfig, proxiedFetch, setRuntimeProxyConfig } from '../src/main/proxy'
import { parseDocumentFile, rerankCandidates, retrieveFromChunks } from '../src/main/rag'
import type { KnowledgeChunk, Message, Provider } from '../src/types'
import { buildCodeDiffPreview } from '../src/utils/codeDiff'
import {
  aggregateTokenUsage,
  estimateCostCny,
  estimateTextTokens,
  formatCnyCost,
  formatTokenCount
} from '../src/utils/tokenStats'
import { formatTopicTime, groupTopicsByTime } from '../src/utils/topicGrouping'

function startMockServer(
  handler: (req: http.IncomingMessage, res: http.ServerResponse, body: string) => void
): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk.toString('utf8')
      })
      req.on('end', () => handler(req, res, body))
    })
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number }
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` })
    })
  })
}

async function run(): Promise<void> {
  console.log('=== MoMo Studio v0.6.0 升级专项测试开始 ===')

  // 1. 网络代理配置与本机回环自动直连校验
  setRuntimeProxyConfig({ mode: 'custom', url: 'http://127.0.0.1:19999' })
  assert.equal(getRuntimeProxyConfig().mode, 'custom')
  assert.equal(getRuntimeProxyConfig().url, 'http://127.0.0.1:19999')

  // 启动一个本地 HTTP 服务端，验证即使配置了无效外部代理，127.0.0.1 依然自动直连不走代理
  const { server: localEchoServer, baseUrl: localEchoUrl } = await startMockServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ ok: true, localBypass: true }))
  })
  try {
    const resp = await proxiedFetch(`${localEchoUrl}/ping`, { method: 'GET' })
    assert.equal(resp.status, 200)
    const json = (await resp.json()) as { localBypass: boolean }
    assert.equal(json.localBypass, true)
    console.log('  [PASS] Proxy: localhost / 127.0.0.1 自动直连绕过自定义代理')
  } finally {
    localEchoServer.close()
    setRuntimeProxyConfig({ mode: 'direct', url: '' })
  }

  // 2. Google Gemini 原生协议：URL 规范化 + 模型拉取 + SSE 流式（思考/正文/工具/usageMetadata）
  assert.equal(
    buildGeminiBaseUrl('https://generativelanguage.googleapis.com'),
    'https://generativelanguage.googleapis.com/v1beta'
  )
  assert.equal(
    buildGeminiBaseUrl('https://generativelanguage.googleapis.com/v1beta/openai/'),
    'https://generativelanguage.googleapis.com/v1beta'
  )

  const { server: geminiServer, baseUrl: geminiBase } = await startMockServer((req, res, body) => {
    assert.equal(req.headers['x-goog-api-key'], 'test-gemini-key')
    if (req.url?.startsWith('/v1beta/models?')) {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(
        JSON.stringify({
          models: [
            { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] }
          ]
        })
      )
      return
    }

    if (req.url?.includes(':streamGenerateContent?alt=sse')) {
      const parsed = JSON.parse(body) as {
        systemInstruction?: { parts: Array<{ text: string }> }
        tools?: Array<{ functionDeclarations: Array<{ name: string }> }>
      }
      assert.equal(parsed.systemInstruction?.parts?.[0]?.text, 'You are MoMo')
      assert.equal(parsed.tools?.[0]?.functionDeclarations?.[0]?.name, 'read_file')

      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache'
      })
      const frames = [
        {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [{ text: '先思考一下步骤', thought: true }]
              }
            }
          ]
        },
        {
          candidates: [
            {
              content: {
                role: 'model',
                parts: [
                  { text: '好的，我来读取文件。' },
                  { functionCall: { name: 'read_file', args: { path: 'README.md' } } }
                ]
              }
            }
          ],
          usageMetadata: {
            promptTokenCount: 120,
            candidatesTokenCount: 45,
            totalTokenCount: 165
          }
        }
      ]
      for (const f of frames) {
        res.write(`data: ${JSON.stringify(f)}\n\n`)
      }
      res.end()
      return
    }

    res.writeHead(404)
    res.end('not found')
  })

  try {
    const modelsRes = await fetchGeminiModels({
      baseURL: geminiBase,
      apiKey: 'test-gemini-key',
      type: 'gemini'
    })
    assert.equal(modelsRes.ok, true)
    assert.deepEqual(modelsRes.models, ['gemini-2.5-flash', 'gemini-2.5-pro'])

    let deltaBuf = ''
    let thoughtBuf = ''
    const controller = new AbortController()
    const round = await streamGeminiRound({
      baseURL: geminiBase,
      apiKey: 'test-gemini-key',
      model: 'gemini-2.5-pro',
      system: 'You are MoMo',
      contents: [{ role: 'user', parts: [{ text: '请读取 README.md' }] }],
      temperature: 0.5,
      topP: 0.95,
      tools: [
        {
          name: 'read_file',
          description: 'Read a file',
          parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] }
        }
      ],
      signal: controller.signal,
      onDelta: (t) => {
        deltaBuf += t
      },
      onReasoning: (t) => {
        thoughtBuf += t
      }
    })

    assert.equal(thoughtBuf, '先思考一下步骤')
    assert.equal(deltaBuf, '好的，我来读取文件。')
    assert.equal(round.toolCalls.length, 1)
    assert.equal(round.toolCalls[0].name, 'read_file')
    assert.deepEqual(JSON.parse(round.toolCalls[0].arguments), { path: 'README.md' })
    assert.equal(round.usage?.promptTokens, 120)
    assert.equal(round.usage?.completionTokens, 45)
    assert.equal(round.usage?.totalTokens, 165)
    assert.ok(!round.usage?.estimated)
    console.log('  [PASS] Gemini 原生协议: /models、thought 思考链、functionCall、usageMetadata 全通过')
  } finally {
    geminiServer.close()
  }

  // 3. RAG v2：.xlsx 与 .csv 文档解析 + Rerank 重排及失败自动回退
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-v6-test-'))
  try {
    const xlsxPath = path.join(tmpDir, 'sales.xlsx')
    const wb = XLSX.utils.book_new()
    const ws = XLSX.utils.aoa_to_sheet([
      ['产品', '营收'],
      ['MoMo Studio', 98000]
    ])
    XLSX.utils.book_append_sheet(wb, ws, 'Q4')
    XLSX.writeFile(wb, xlsxPath)

    const parsedXlsx = await parseDocumentFile(xlsxPath)
    assert.ok(parsedXlsx.includes('MoMo Studio') && parsedXlsx.includes('98000'))

    const csvPath = path.join(tmpDir, 'notes.csv')
    await fs.writeFile(csvPath, '名称,口令\n秘密项目,琥珀冰川88号\n', 'utf8')
    const parsedCsv = await parseDocumentFile(csvPath)
    assert.ok(parsedCsv.includes('琥珀冰川88号'))
    console.log('  [PASS] RAG v2: .xlsx / .csv 纯 JS 解析正常')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }

  const chunks: KnowledgeChunk[] = [
    { id: 'c1', kbId: 'kb1', sourceFile: 'a.md', chunkIndex: 0, text: 'MoMo 代理支持普通文本介绍' },
    { id: 'c2', kbId: 'kb1', sourceFile: 'b.md', chunkIndex: 0, text: 'MoMo 代理支持 HTTP 与 SOCKS5 协议隧道' },
    { id: 'c3', kbId: 'kb1', sourceFile: 'c.md', chunkIndex: 0, text: '完全无关的菜谱内容红烧肉' }
  ]

  let shouldFailRerank = false
  const { server: rerankServer, baseUrl: rerankBase } = await startMockServer((req, res) => {
    if (shouldFailRerank) {
      res.writeHead(500, { 'content-type': 'text/plain' })
      res.end('rerank overload')
      return
    }
    assert.equal(req.url, '/v1/rerank')
    res.writeHead(200, { 'content-type': 'application/json' })
    // 强制把 index=1 排第一
    res.end(
      JSON.stringify({
        results: [
          { index: 1, relevance_score: 0.96 },
          { index: 0, relevance_score: 0.42 }
        ]
      })
    )
  })

  try {
    const rerankProvider: Provider = {
      id: 'p_rerank',
      name: 'MockRerank',
      type: 'openai-compatible',
      baseURL: `${rerankBase}/v1`,
      apiKey: 'sk-mock',
      models: []
    }
    const directRes = await rerankCandidates({
      query: 'MoMo 代理协议',
      candidates: [
        { chunk: chunks[0], score: 0.6 },
        { chunk: chunks[1], score: 0.5 }
      ],
      topK: 2,
      rerankConfig: { enabled: true, providerId: 'p_rerank', model: 'BAAI/bge-reranker-v2-m3' },
      provider: rerankProvider
    })
    assert.equal(directRes[0].chunk.id, 'c2')
    assert.equal(directRes[0].score, 0.96)

    const retrieved = await retrieveFromChunks({
      query: 'MoMo 代理',
      chunks,
      topK: 2,
      embeddingConfig: { providerId: '', model: '' },
      rerankConfig: { enabled: true, providerId: 'p_rerank', model: 'BAAI/bge-reranker-v2-m3' },
      rerankProvider
    })
    assert.equal(retrieved.mode, 'rerank')
    assert.equal(retrieved.sources.length, 2)

    // Rerank 服务端 500 故障时，应无缝降级返回 BM25 粗排结果并带 warning
    shouldFailRerank = true
    const fallbackRes = await retrieveFromChunks({
      query: 'MoMo 代理',
      chunks,
      topK: 2,
      embeddingConfig: { providerId: '', model: '' },
      rerankConfig: { enabled: true, providerId: 'p_rerank', model: 'BAAI/bge-reranker-v2-m3' },
      rerankProvider
    })
    assert.equal(fallbackRes.mode, 'bm25')
    assert.ok(fallbackRes.sources.length >= 1)
    assert.ok(fallbackRes.warning?.includes('回退'))
    console.log('  [PASS] RAG v2: Rerank 精排与失败无缝降级回退校验通过')
  } finally {
    rerankServer.close()
  }

  // 4. 代码 Diff 预览生成器校验
  const diff = buildCodeDiffPreview(
    'src/demo.ts',
    'const a = 1\nconst b = 2\nconst c = 3\n',
    'const a = 1\nconst b = 42\nconst c = 3\nconst d = 4\n'
  )
  assert.equal(diff.filePath, 'src/demo.ts')
  assert.equal(diff.removedCount, 1)
  assert.equal(diff.addedCount, 2)
  assert.ok(diff.lines.some((l) => l.type === 'del' && l.text === 'const b = 2'))
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text === 'const b = 42'))
  assert.ok(diff.lines.some((l) => l.type === 'add' && l.text === 'const d = 4'))
  console.log('  [PASS] CodeDiff: 行级红绿增删 Diff 与统计校验通过')

  // 5. Token 估算、汇率估算与汇总看板校验
  const est = estimateTextTokens('你好世界 Hello MoMo Studio!')
  assert.ok(est >= 6 && est <= 20)
  const cost = estimateCostCny('deepseek-chat', {
    promptTokens: 100_000,
    completionTokens: 50_000,
    totalTokens: 150_000
  })
  assert.ok(Math.abs(cost - 0.6) < 0.001)
  assert.equal(formatTokenCount(1250), '1.3k')
  assert.equal(formatCnyCost(0.0042), '¥0.0042')

  const now = Date.now()
  const mockMsgs: Message[] = [
    {
      id: 'm1',
      topicId: 't1',
      role: 'assistant',
      content: 'hi',
      modelId: 'deepseek-chat',
      status: 'done',
      usage: { promptTokens: 1000, completionTokens: 500, totalTokens: 1500 },
      createdAt: now
    },
    {
      id: 'm2',
      topicId: 't1',
      role: 'assistant',
      content: 'old',
      modelId: 'gemini-2.5-flash',
      status: 'done',
      usage: { promptTokens: 2000, completionTokens: 1000, totalTokens: 3000 },
      createdAt: now - 10 * 24 * 3600 * 1000
    }
  ]
  const summary = aggregateTokenUsage(mockMsgs)
  assert.equal(summary.totalMessages, 2)
  assert.equal(summary.todayTokens, 1500)
  assert.equal(summary.sevenDayTokens, 1500)
  assert.equal(summary.allTimeTokens, 4500)
  assert.equal(summary.byModel.length, 2)
  assert.equal(summary.byModel[0].modelId, 'gemini-2.5-flash')
  console.log('  [PASS] TokenStats: 估算、费用计算与今日/7日/分模型看板聚合通过')

  // 6. 侧栏对话时间分层（置顶 / 今天 / 昨天 / 近 7 天 / 更早）
  const fixedNow = new Date(2026, 11, 28, 14, 30, 0).getTime()
  const dayMs = 24 * 60 * 60 * 1000
  const groups = groupTopicsByTime(
    [
      { id: 't_pin', assistantId: 'a1', title: '置顶项目', pinned: true, createdAt: fixedNow - 10 * dayMs, updatedAt: fixedNow - 10 * dayMs },
      { id: 't_today', assistantId: 'a1', title: '今日讨论', createdAt: fixedNow - 3600_000, updatedAt: fixedNow - 3600_000 },
      { id: 't_yest', assistantId: 'a1', title: '昨日回顾', createdAt: fixedNow - dayMs, updatedAt: fixedNow - dayMs },
      { id: 't_week', assistantId: 'a1', title: '本周规划', createdAt: fixedNow - 4 * dayMs, updatedAt: fixedNow - 4 * dayMs },
      { id: 't_old', assistantId: 'a1', title: '历史归档', createdAt: fixedNow - 20 * dayMs, updatedAt: fixedNow - 20 * dayMs }
    ],
    fixedNow
  )
  assert.deepEqual(
    groups.map((g) => g.key),
    ['pinned', 'today', 'yesterday', 'week', 'earlier']
  )
  assert.equal(formatTopicTime(fixedNow - 3600_000, fixedNow), '13:30')
  assert.equal(formatTopicTime(fixedNow - dayMs, fixedNow), '昨天')
  console.log('  [PASS] TopicGrouping: 置顶与时间分层及相对时间格式化校验通过')

  console.log('=== 全部 v0.6.0 升级专项测试通过 ✓ ===')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
