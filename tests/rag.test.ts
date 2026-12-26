import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import {
  buildRagContextBlock,
  MAX_RAG_CONTEXT_CHARS,
  parseAndEmbedDocument,
  retrieveFromChunks,
  splitTextIntoChunks
} from '../src/main/rag'
import type { KnowledgeChunk, Provider } from '../src/types'
import { buildContextMessages } from '../src/utils/context'

/** 用简单的确定性 4 维伪向量模拟器测试 OpenAI 兼容 /v1/embeddings 主链路 */
function mockVectorFor(text: string): number[] {
  const hasSecret = text.includes('秘密') || text.includes('口令') || text.includes('蓝莓蛋糕')
  const hasWeather = text.includes('天气') || text.includes('下雨')
  const hasCode = text.includes('TypeScript') || text.includes('Electron')
  return [
    hasSecret ? 0.95 : 0.05,
    hasWeather ? 0.95 : 0.05,
    hasCode ? 0.95 : 0.05,
    0.1
  ]
}

async function testChunkingAndBudget(): Promise<void> {
  const md = [
    '# 第一章 背景',
    '这是第一段介绍文字。'.repeat(20),
    '',
    '## 第二章 核心机密',
    '本项目的秘密口令是蓝莓蛋糕42号。',
    '',
    '## 第三章 附录',
    '这是非常长的补充材料。'.repeat(50)
  ].join('\n')

  const chunks = splitTextIntoChunks(md, 500, 50)
  assert.ok(chunks.length >= 2, '长文档应被切成多个切片')
  assert.ok(chunks.some((c) => c.includes('蓝莓蛋糕42号')), '切片内容应完整保留原文')

  // 验证 3000 字上下文注入上限
  const hugeChunks: Array<{ chunk: KnowledgeChunk; score: number }> = Array.from(
    { length: 12 },
    (_, i) => ({
      chunk: {
        id: `huge_${i}`,
        kbId: 'kb_1',
        sourceFile: `doc_${i}.md`,
        chunkIndex: i,
        text: `第${i}段长文本内容。`.repeat(80)
      },
      score: 0.9 - i * 0.02
    })
  )
  const built = buildRagContextBlock(hugeChunks, 'vector', MAX_RAG_CONTEXT_CHARS)
  assert.ok(
    built.contextBlock.length <= MAX_RAG_CONTEXT_CHARS + 200,
    `注入检索文本长度应受控在 3000 字上限附近，实际 ${built.contextBlock.length}`
  )
  assert.ok(built.sources.length < hugeChunks.length, '超长切片应被预算截断而不是全部塞入')
  console.log('[PASS] Markdown 段落优先切片与 3000 字上下文截断保护')
}

async function testRagVectorBm25AndCorruptedPdf(): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-rag-test-'))

  const secretMdPath = path.join(tmpDir, 'secret_handbook.md')
  await fs.writeFile(
    secretMdPath,
    [
      '# 项目日常记录',
      '今天下午测试了天气预报模块，明天可能会下雨。',
      '',
      '# 保密配置',
      '本项目的秘密口令是蓝莓蛋糕42号。请妥善保管，切勿外传。',
      '',
      '# 技术栈',
      '前端使用 Electron 与 TypeScript 严格模式开发。'
    ].join('\n'),
    'utf-8'
  )

  const brokenPdfPath = path.join(tmpDir, 'corrupted_sample.pdf')
  await fs.writeFile(brokenPdfPath, Buffer.from('%PDF-1.4\nNOT_A_VALID_PDF_BINARY_CORRUPTED!!!'))

  // 启动本地 Mock OpenAI /v1/embeddings 服务
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/embeddings' && req.method === 'POST') {
      let body = ''
      req.on('data', (chunk) => {
        body += chunk
      })
      req.on('end', () => {
        const parsed = JSON.parse(body) as { input: string | string[]; model: string }
        const inputs = Array.isArray(parsed.input) ? parsed.input : [parsed.input]
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            object: 'list',
            model: parsed.model,
            data: inputs.map((text, index) => ({
              object: 'embedding',
              index,
              embedding: mockVectorFor(text)
            }))
          })
        )
      })
      return
    }
    res.writeHead(404)
    res.end('Not Found')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('无法监听 mock embedding 端口')

  const mockProvider: Provider = {
    id: 'prov_mock_emb',
    name: 'Mock Embedding',
    type: 'openai-compatible',
    baseURL: `http://127.0.0.1:${addr.port}/v1`,
    apiKey: 'sk-mock',
    models: ['text-embedding-3-small']
  }

  try {
    // 1. 向量主链路：导入 secret_handbook.md -> 查询“秘密口令是什么”
    const vecParsed = await parseAndEmbedDocument({
      filePath: secretMdPath,
      embeddingConfig: { providerId: mockProvider.id, model: 'text-embedding-3-small' },
      provider: mockProvider
    })
    assert.equal(vecParsed.ok, true)
    assert.equal(vecParsed.mode, 'vector')
    assert.ok(vecParsed.chunks.every((c) => Array.isArray(c.vector) && c.vector.length === 4))

    const storedVecChunks: KnowledgeChunk[] = vecParsed.chunks.map((c) => ({
      id: `vc_${c.chunkIndex}`,
      kbId: 'kb_secret',
      sourceFile: vecParsed.fileName,
      chunkIndex: c.chunkIndex,
      text: c.text,
      vector: c.vector
    }))

    const vecRetrieved = await retrieveFromChunks({
      query: '秘密口令是什么',
      chunks: storedVecChunks,
      topK: 3,
      embeddingConfig: { providerId: mockProvider.id, model: 'text-embedding-3-small' },
      provider: mockProvider
    })
    assert.equal(vecRetrieved.mode, 'vector')
    assert.ok(vecRetrieved.sources.length >= 1)
    assert.equal(vecRetrieved.sources[0].sourceFile, 'secret_handbook.md')
    assert.match(vecRetrieved.contextBlock, /蓝莓蛋糕42号/)
    assert.match(vecRetrieved.contextBlock, /仅根据已知信息和以下检索内容回答/)
    console.log('[PASS] OpenAI 兼容 /embeddings 向量主链路精准命中「蓝莓蛋糕42号」与来源标注')

    // 2. 无 Embedding 配置降级：自动提示并走纯本地 BM25 检索，同样精准命中
    const bm25Parsed = await parseAndEmbedDocument({
      filePath: secretMdPath,
      embeddingConfig: { providerId: '', model: 'text-embedding-3-small' },
      provider: undefined
    })
    assert.equal(bm25Parsed.ok, true)
    assert.equal(bm25Parsed.mode, 'keyword-only')
    assert.ok(bm25Parsed.warning && bm25Parsed.warning.includes('BM25'))

    const storedBm25Chunks: KnowledgeChunk[] = bm25Parsed.chunks.map((c) => ({
      id: `bc_${c.chunkIndex}`,
      kbId: 'kb_secret',
      sourceFile: bm25Parsed.fileName,
      chunkIndex: c.chunkIndex,
      text: c.text
    }))

    const bm25Retrieved = await retrieveFromChunks({
      query: '秘密口令是什么',
      chunks: storedBm25Chunks,
      topK: 3,
      embeddingConfig: { providerId: '', model: 'text-embedding-3-small' },
      provider: undefined
    })
    assert.equal(bm25Retrieved.mode, 'bm25')
    assert.ok(bm25Retrieved.sources.length >= 1)
    assert.equal(bm25Retrieved.sources[0].sourceFile, 'secret_handbook.md')
    assert.match(bm25Retrieved.contextBlock, /蓝莓蛋糕42号/)
    console.log('[PASS] 无 Embedding 自动降级纯本地 BM25 精准命中「蓝莓蛋糕42号」')

    // 3. 关掉知识库开关对照：系统提示词不包含任何检索内容
    const noRagMessages = buildContextMessages('你是普通助手', [], 15)
    assert.equal(noRagMessages.length, 1)
    assert.equal(noRagMessages[0].content.includes('蓝莓蛋糕42号'), false)
    console.log('[PASS] 关闭知识库开关时不注入任何检索片段')

    // 4. 损坏的 PDF 文件报可读错误且不抛异常，不影响正常文件
    const brokenPdfRes = await parseAndEmbedDocument({
      filePath: brokenPdfPath,
      embeddingConfig: { providerId: '', model: 'text-embedding-3-small' },
      provider: undefined
    })
    assert.equal(brokenPdfRes.ok, false)
    assert.match(brokenPdfRes.error || '', /PDF 解析失败/)
    console.log('[PASS] 损坏 PDF 返回可读错误且不影响其他文档与对话')
  } finally {
    server.close()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  await testChunkingAndBudget()
  await testRagVectorBm25AndCorruptedPdf()
  console.log('\nPhase 3 本地知识库 RAG 全部自测通过！')
}

void main()
