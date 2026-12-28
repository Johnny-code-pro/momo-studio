import assert from 'node:assert/strict'
import http from 'node:http'
import { streamAnthropicRound } from '../src/main/anthropicClient'
import { streamGeminiRound } from '../src/main/geminiClient'
import {
  buildGpuModelRecommendations,
  formatHardwarePromptSummary,
  probeLocalHardware
} from '../src/main/hardware'
import {
  createAdaptiveOpenAiStreamState,
  createOpenAIClient,
  openAdaptiveOpenAiStream
} from '../src/main/openaiClient'
import type { ReasoningEffort } from '../src/types'
import { buildReasoningPromptSection } from '../src/utils/reasoning'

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
  console.log('=== 思考强度循环验证 + 本地显卡探测专项测试开始 ===')

  // 1. Anthropic 原生协议：循环验证 off / low / medium / high 真实出站 JSON 载荷与 400 自动降级
  const anthropicPayloads: Array<Record<string, unknown>> = []
  let anthropicRejectThinking = false

  const { server: anthServer, baseUrl: anthBase } = await startMockServer((_req, res, body) => {
    const parsed = JSON.parse(body) as Record<string, unknown>
    anthropicPayloads.push(parsed)
    if (anthropicRejectThinking && parsed.thinking) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'thinking is not supported by this model' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(
      `data: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } })}\n\n`
    )
    res.end()
  })

  try {
    const cases: Array<{ effort: ReasoningEffort; expectedBudget: number | null }> = [
      { effort: 'off', expectedBudget: null },
      { effort: 'low', expectedBudget: 2048 },
      { effort: 'medium', expectedBudget: 8192 },
      { effort: 'high', expectedBudget: 20480 }
    ]

    for (const c of cases) {
      const beforeLen = anthropicPayloads.length
      const round = await streamAnthropicRound({
        baseURL: anthBase,
        apiKey: 'sk-ant-test',
        model: 'claude-sonnet-4-20250514',
        messages: [{ role: 'user', content: 'test' }],
        temperature: 0.6,
        topP: 1,
        reasoningEffort: c.effort,
        signal: new AbortController().signal,
        onDelta: () => {},
        onReasoning: () => {}
      })
      const sent = anthropicPayloads[beforeLen]
      if (c.expectedBudget === null) {
        assert.equal(sent.thinking, undefined)
        assert.equal(sent.temperature, 0.6)
        assert.equal(round.nativeReasoningApplied, false)
      } else {
        const thinking = sent.thinking as { type: string; budget_tokens: number }
        assert.equal(thinking.type, 'enabled')
        assert.equal(thinking.budget_tokens, c.expectedBudget)
        // Anthropic 规范校验：启用 thinking 时必须省略 temperature，且 max_tokens > budget_tokens
        assert.equal(sent.temperature, undefined)
        assert.ok(Number(sent.max_tokens) > c.expectedBudget)
        assert.equal(round.nativeReasoningApplied, true)
        assert.equal(round.thinkingBudgetTokens, c.expectedBudget)
      }
    }

    // 验证旧版模型不支持 thinking 返回 400 时自动剥离重试成功
    anthropicRejectThinking = true
    const fallbackRound = await streamAnthropicRound({
      baseURL: anthBase,
      apiKey: 'sk-ant-test',
      model: 'claude-3-5-haiku-20241022',
      messages: [{ role: 'user', content: 'test fallback' }],
      temperature: 0.7,
      topP: 1,
      reasoningEffort: 'high',
      signal: new AbortController().signal,
      onDelta: () => {},
      onReasoning: () => {}
    })
    assert.equal(fallbackRound.text, 'OK')
    assert.equal(fallbackRound.nativeReasoningApplied, false)
    console.log('  [PASS] Anthropic: off/low(2048)/medium(8192)/high(20480) 参数实发与 400 自动降级全通过')
  } finally {
    anthServer.close()
  }

  // 2. Google Gemini 原生协议：循环验证 off / low / medium / high 真实 thinkingConfig 与 400 自动降级
  const geminiPayloads: Array<Record<string, unknown>> = []
  let geminiRejectThinking = false

  const { server: gemServer, baseUrl: gemBase } = await startMockServer((_req, res, body) => {
    const parsed = JSON.parse(body) as Record<string, unknown>
    geminiPayloads.push(parsed)
    const gc = parsed.generationConfig as Record<string, unknown> | undefined
    if (geminiRejectThinking && gc?.thinkingConfig) {
      res.writeHead(400, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ error: { message: 'Invalid JSON payload: Unknown name "thinkingConfig"' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(
      `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'GEM_OK' }] } }] })}\n\n`
    )
    res.end()
  })

  try {
    const gemCases: Array<{ effort: ReasoningEffort; expectedBudget: number }> = [
      { effort: 'off', expectedBudget: 0 },
      { effort: 'low', expectedBudget: 1024 },
      { effort: 'medium', expectedBudget: 8192 },
      { effort: 'high', expectedBudget: 24576 }
    ]

    for (const c of gemCases) {
      const beforeLen = geminiPayloads.length
      const round = await streamGeminiRound({
        baseURL: gemBase,
        apiKey: 'gem-test',
        model: 'gemini-2.5-flash',
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        temperature: 0.7,
        topP: 0.95,
        reasoningEffort: c.effort,
        signal: new AbortController().signal,
        onDelta: () => {},
        onReasoning: () => {}
      })
      const gc = geminiPayloads[beforeLen].generationConfig as {
        thinkingConfig?: { thinkingBudget: number; includeThoughts?: boolean }
      }
      assert.equal(gc.thinkingConfig?.thinkingBudget, c.expectedBudget)
      if (c.effort !== 'off') {
        assert.equal(gc.thinkingConfig?.includeThoughts, true)
      }
      assert.equal(round.nativeReasoningApplied, true)
      assert.equal(round.thinkingBudgetTokens, c.expectedBudget)
    }

    geminiRejectThinking = true
    const gemFallback = await streamGeminiRound({
      baseURL: gemBase,
      apiKey: 'gem-test',
      model: 'gemini-1.5-pro',
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      temperature: 0.7,
      topP: 0.95,
      reasoningEffort: 'high',
      signal: new AbortController().signal,
      onDelta: () => {},
      onReasoning: () => {}
    })
    assert.equal(gemFallback.text, 'GEM_OK')
    assert.equal(gemFallback.nativeReasoningApplied, false)
    console.log('  [PASS] Gemini: off(0)/low(1024)/medium(8192)/high(24576) 参数实发与 400 自动降级全通过')
  } finally {
    gemServer.close()
  }

  // 3. OpenAI 兼容 & Ollama 协议：循环验证 off/low/medium/high、混合模型 enable_thinking、Ollama GPU options 与模糊 400 自愈
  const openaiPayloads: Array<Record<string, unknown>> = []
  let openaiRejectExtra = false
  const { server: oaiServer, baseUrl: oaiBase } = await startMockServer((_req, res, body) => {
    const parsed = JSON.parse(body) as Record<string, unknown>
    openaiPayloads.push(parsed)
    if (openaiRejectExtra && (parsed.reasoning_effort || parsed.enable_thinking !== undefined)) {
      res.writeHead(400, { 'content-type': 'application/json' })
      // 模拟严苛第三方中转站返回模糊的 400 报错（不点名具体字段）
      res.end(JSON.stringify({ error: { message: 'bad request body' } }))
      return
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.write(
      `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 1, model: String(parsed.model), choices: [{ index: 0, delta: { content: 'OAI_OK' }, finish_reason: 'stop' }] })}\n\n`
    )
    res.write('data: [DONE]\n\n')
    res.end()
  })

  try {
    const oaiClient = createOpenAIClient({
      baseURL: `${oaiBase}/v1`,
      apiKey: 'sk-test',
      type: 'openai-compatible'
    })

    for (const effort of ['off', 'low', 'medium', 'high'] as ReasoningEffort[]) {
      const idx = openaiPayloads.length
      const state = createAdaptiveOpenAiStreamState({
        providerType: 'openai-compatible',
        modelId: 'o3-mini',
        reasoningEffort: effort,
        ollamaFullGpu: true,
        hasAnyTools: false,
        temperature: 0.7,
        topP: 1
      })
      const stream = await openAdaptiveOpenAiStream({
        client: oaiClient,
        modelId: 'o3-mini',
        messages: [{ role: 'user', content: 'hi' }],
        reasoningEffort: effort,
        tools: [],
        state,
        signal: new AbortController().signal
      })
      for await (const _chunk of stream) {
        // drain
      }
      const sent = openaiPayloads[idx]
      if (effort === 'off') {
        assert.equal(sent.reasoning_effort, undefined)
      } else {
        assert.equal(sent.reasoning_effort, effort)
      }
    }

    // 验证 Ollama 模式发送 options.num_gpu=99 与 think=true/false
    const ollamaClient = createOpenAIClient({
      baseURL: `${oaiBase}/v1`,
      apiKey: '',
      type: 'ollama'
    })
    const ollamaIdx = openaiPayloads.length
    const ollamaState = createAdaptiveOpenAiStreamState({
      providerType: 'ollama',
      modelId: 'qwen3:8b',
      reasoningEffort: 'high',
      ollamaFullGpu: true,
      hasAnyTools: false,
      temperature: 0.7,
      topP: 1
    })
    const ollamaStream = await openAdaptiveOpenAiStream({
      client: ollamaClient,
      modelId: 'qwen3:8b',
      messages: [{ role: 'user', content: 'hi' }],
      reasoningEffort: 'high',
      tools: [],
      state: ollamaState,
      signal: new AbortController().signal
    })
    for await (const _chunk of ollamaStream) {
      // drain
    }
    const ollamaSent = openaiPayloads[ollamaIdx]
    assert.equal(ollamaSent.think, true)
    assert.equal(ollamaSent.reasoning_effort, 'high')
    assert.deepEqual(ollamaSent.options, { num_gpu: 99 })

    // 验证严苛中转站返回模糊 400 时自动剥离思考参数无感重试成功
    openaiRejectExtra = true
    const strictState = createAdaptiveOpenAiStreamState({
      providerType: 'openai-compatible',
      modelId: 'qwen3-235b',
      reasoningEffort: 'high',
      ollamaFullGpu: false,
      hasAnyTools: false,
      temperature: 0.7,
      topP: 1
    })
    const strictStream = await openAdaptiveOpenAiStream({
      client: oaiClient,
      modelId: 'qwen3-235b',
      messages: [{ role: 'user', content: 'strict relay' }],
      reasoningEffort: 'high',
      tools: [],
      state: strictState,
      signal: new AbortController().signal
    })
    let strictText = ''
    for await (const chunk of strictStream) {
      strictText += chunk.choices?.[0]?.delta?.content || ''
    }
    assert.equal(strictText, 'OAI_OK')
    assert.equal(strictState.sendReasoningEffort, false)
    assert.equal(strictState.sendEnableThinking, false)
    console.log(
      '  [PASS] OpenAI/Ollama: off/low/medium/high、GPU num_gpu=99、模糊 400 自动自愈重试全通过'
    )
  } finally {
    oaiServer.close()
  }

  // 4. 提示词深度规划引导校验
  assert.equal(buildReasoningPromptSection('off'), '')
  assert.ok(buildReasoningPromptSection('low').includes('低思考'))
  assert.ok(buildReasoningPromptSection('medium').includes('中思考'))
  assert.ok(buildReasoningPromptSection('high').includes('高思考'))
  console.log('  [PASS] 思考强度策略引导（off/low/medium/high）区分明确')

  // 4. 本地显卡探测与显存推荐校验（实跑当前电脑硬件！）
  const hw = await probeLocalHardware(true)
  assert.ok(hw.cpuCores >= 1)
  assert.ok(hw.systemRamTotalGB > 0)
  assert.ok(hw.recommendations.length >= 3)
  assert.ok(
    !hw.gpus.some((g) => /todesk|gameviewer/i.test(g.name)),
    '虚拟远程显示器不应污染真实显卡列表'
  )
  const recs8g = buildGpuModelRecommendations(8151)
  assert.ok(recs8g.some((r) => r.model === 'qwen3:8b'))
  assert.ok(recs8g.some((r) => r.model === 'bge-m3'))
  const summaryText = formatHardwarePromptSummary(hw)
  assert.ok(summaryText.length > 0)
  console.log(
    `  [PASS] 本地硬件实测: primaryGpu=${hw.primaryGpu?.name ?? 'none'} (${hw.primaryGpu?.vramTotalMB ?? 0} MiB), ollamaRunning=${hw.ollamaRunning}`
  )

  console.log('=== 思考强度与本地显卡专项测试全部通过 ✓ ===')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
