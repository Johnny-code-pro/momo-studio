import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  AgentLoopGuard,
  compactAnthropicLoopMessages,
  compactGeminiLoopMessages,
  compactOpenAiLoopMessages,
  foldBulkyToolOutput,
  parseAgentPlanArgs,
  repairToolArgumentsJson
} from '../src/main/agentHarness'
import { assertAllowedAgentBrowserUrl } from '../src/main/agentBrowser'
import { buildRemoteMobileUrl, computeNextRunAt } from '../src/main/automation'
import { createAdaptiveOpenAiStreamState } from '../src/main/openaiClient'
import {
  listManagedProcesses,
  readManagedProcessOutput,
  startManagedProcess,
  stopAllManagedProcesses,
  stopManagedProcess
} from '../src/main/processManager'

async function main(): Promise<void> {
  console.log('=== [v0.8.0 Test 1] JSON 参数自修复（中转站/轻量模型容错） ===')
  const ok1 = repairToolArgumentsJson('```json\n{"path": "demo.txt", "content": "line1\nline2",}\n```')
  assert.equal(ok1.ok, true)
  assert.equal(ok1.repaired, true)
  assert.equal(ok1.parsed.path, 'demo.txt')
  assert.equal(ok1.parsed.content, 'line1\nline2')

  const ok2 = repairToolArgumentsJson('{"command": "echo hi"')
  assert.equal(ok2.ok, true)
  assert.equal(ok2.parsed.command, 'echo hi')

  const bad = repairToolArgumentsJson('not even close to json')
  assert.equal(bad.ok, false)
  console.log('[PASS] JSON 自修复与非法 JSON 清晰兜底通过')

  console.log('=== [v0.8.0 Test 2] 死循环守卫与战术纠偏 ===')
  const guard = new AgentLoopGuard()
  assert.equal(guard.record('edit_file', '{"path":"a.ts"}', false), null)
  const hint = guard.record('edit_file', '{"path":"a.ts"}', false)
  assert.ok(hint && hint.includes('系统纠偏'))
  assert.equal(guard.record('edit_file', '{"path":"b.ts"}', true), null)
  console.log('[PASS] 连续相同失败自动触发纠偏提示')

  console.log('=== [v0.8.0 Test 3] 长链路工具输出智能折叠（保留关键标记与最近轮次） ===')
  const bulky = `${'A'.repeat(1200)}\n[GENERATED_FILE]: C:\\demo\\out.pptx\n${'B'.repeat(1200)}`
  const folded = foldBulkyToolOutput(bulky, 850)
  assert.ok(folded.length < bulky.length)
  assert.ok(folded.includes('[GENERATED_FILE]: C:\\demo\\out.pptx'))

  const openaiMsgs = [
    { role: 'system' as const, content: 'sys' },
    { role: 'user' as const, content: 'go' },
    { role: 'tool' as const, tool_call_id: '1', content: bulky },
    { role: 'tool' as const, tool_call_id: '2', content: bulky },
    { role: 'tool' as const, tool_call_id: '3', content: bulky },
    { role: 'tool' as const, tool_call_id: '4', content: bulky },
    { role: 'tool' as const, tool_call_id: '5', content: bulky }
  ]
  const compactedOai = compactOpenAiLoopMessages(openaiMsgs, 3, 1000)
  assert.ok(String(compactedOai[2].content).includes('智能折叠'))
  assert.equal(String(compactedOai[6].content), bulky)

  const anthMsgs = [
    { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: '1', content: bulky }] },
    { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: '2', content: bulky }] },
    { role: 'user' as const, content: [{ type: 'tool_result', tool_use_id: '3', content: bulky }] }
  ]
  const compactedAnth = compactAnthropicLoopMessages(anthMsgs, 2, 1000)
  assert.ok(
    String((compactedAnth[0].content as Array<{ content: string }>)[0].content).includes('智能折叠')
  )
  assert.equal((compactedAnth[2].content as Array<{ content: string }>)[0].content, bulky)

  const gemMsgs = [
    {
      role: 'user' as const,
      parts: [{ functionResponse: { name: 'read_file', response: { ok: true, output: bulky } } }]
    },
    {
      role: 'user' as const,
      parts: [{ functionResponse: { name: 'read_file', response: { ok: true, output: bulky } } }]
    },
    {
      role: 'user' as const,
      parts: [{ functionResponse: { name: 'read_file', response: { ok: true, output: bulky } } }]
    }
  ]
  const compactedGem = compactGeminiLoopMessages(gemMsgs, 2, 1000)
  assert.ok(
    String(
      (compactedGem[0].parts[0].functionResponse as { response: { output: string } }).response
        .output
    ).includes('智能折叠')
  )
  console.log('[PASS] OpenAI / Anthropic / Gemini 三协议长链路上下文保鲜通过')

  console.log('=== [v0.8.0 Test 4] 任务规划板参数解析与严格温度钳制 ===')
  const plan = parseAgentPlanArgs({
    goal: '构建前端页面',
    steps: [
      { title: '初始化结构', status: 'done' },
      { title: '实现交互', status: 'in_progress', note: '进行中' }
    ]
  })
  assert.ok(plan && plan.steps.length === 2 && plan.steps[0].status === 'completed')
  assert.equal(parseAgentPlanArgs({ goal: '空', steps: [] }), null)

  const snState = createAdaptiveOpenAiStreamState({
    providerType: 'openai-compatible',
    modelId: 'sensenova-6.9-flash',
    reasoningEffort: 'medium',
    ollamaFullGpu: false,
    hasAnyTools: true,
    temperature: 1.4,
    topP: 1
  })
  assert.ok(snState.reqTemp !== undefined && snState.reqTemp <= 1 && snState.reqTemp >= 0)
  console.log('[PASS] 任务规划板解析与严格模型温度钳制通过')

  console.log('=== [v0.8.0 Test 5] 后台进程全生命周期（启动 → 嗅探端口 → 读日志 → 强杀） ===')
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-proc-test-'))
  try {
    const startRes = await startManagedProcess({
      command:
        'node -e "const http=require(\'http\');const s=http.createServer((_,r)=>r.end(\'ok\'));s.listen(0,\'127.0.0.1\',()=>{console.log(\'Ready at http://127.0.0.1:\'+s.address().port)});setTimeout(()=>{},60000);"',
      workspacePaths: [tmpDir],
      waitMs: 1800
    })
    assert.equal(startRes.ok, true, startRes.output)
    assert.ok(startRes.info && startRes.info.status === 'running')
    assert.ok(startRes.info.detectedPorts.length === 1)

    const logRes = readManagedProcessOutput(startRes.info.id)
    assert.equal(logRes.ok, true)
    assert.ok(logRes.output.includes('http://127.0.0.1:'))

    const listed = listManagedProcesses()
    assert.ok(listed.some((p) => p.id === startRes.info!.id && p.status === 'running'))

    const stopRes = stopManagedProcess(startRes.info.id)
    assert.equal(stopRes.ok, true)
    assert.equal(readManagedProcessOutput(startRes.info.id).info?.status, 'killed')
  } finally {
    stopAllManagedProcesses()
    await new Promise((r) => setTimeout(r, 300))
    fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 120 })
  }
  console.log('[PASS] 后台进程启动、端口嗅探、日志读取与进程树清理通过')

  console.log('=== [v0.8.0 Test 6] 内置浏览器 URL 安全护栏 ===')
  await assertAllowedAgentBrowserUrl('http://127.0.0.1:5173/dashboard')
  await assertAllowedAgentBrowserUrl('http://localhost:3000/')
  await assert.rejects(() => assertAllowedAgentBrowserUrl('file:///C:/Windows/win.ini'))
  await assert.rejects(() => assertAllowedAgentBrowserUrl('javascript:alert(1)'))
  await assert.rejects(() => assertAllowedAgentBrowserUrl('http://169.254.169.254/latest/meta-data/'))
  await assert.rejects(() => assertAllowedAgentBrowserUrl('http://192.168.1.1/admin'))
  console.log('[PASS] 内置浏览器允许本机预览并拦截 file:// / 云元数据 / 内网 SSRF')

  console.log('=== [v0.8.0 Test 7] Cron 调度计算与微信远程链接锚点安全 ===')
  const base = new Date('2026-12-28T08:00:00+08:00').getTime()
  const dailyNext = computeNextRunAt('daily', '08:30', base)
  assert.ok(dailyNext && dailyNext - base === 30 * 60_000)

  const intervalNext = computeNextRunAt('interval', '45', base)
  assert.ok(intervalNext && intervalNext - base === 45 * 60_000)

  const cronNext = computeNextRunAt('cron', '15 9 * * 1-5', base)
  assert.ok(cronNext && new Date(cronNext).getHours() === 9 && new Date(cronNext).getMinutes() === 15)

  const mobileUrl = buildRemoteMobileUrl({
    enabled: true,
    serverUrl: 'https://studio.momostation.asia/',
    pairToken: 'abc123secret',
    providerId: 'p1',
    modelId: 'm1',
    workspacePaths: [],
    toolsEnabled: true,
    webSearchEnabled: true,
    browserEnabled: true,
    pushResultToWeChat: true
  })
  assert.equal(mobileUrl, 'https://studio.momostation.asia/remote/#token=abc123secret')
  assert.ok(!mobileUrl.includes('?token='))
  console.log('[PASS] Cron 调度与微信专属派活链接 #fragment 安全校验通过')

  console.log('\n🎉 ALL v0.8.0 HARNESS + BROWSER + AUTOMATION TESTS PASSED!')
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
