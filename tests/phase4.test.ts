import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { streamAnthropicRound } from '../src/main/anthropicClient'
import { parseSkillMarkdown } from '../src/main/ipc/skills'
import {
  callBoundMcpTool,
  disconnectAllMcpServers,
  resolveBoundMcpTools,
  testAndDiscoverMcpTools
} from '../src/main/mcp'
import type { McpServerConfig } from '../src/types'
import { PROVIDER_PRESETS } from '../src/utils/providerPresets'
import {
  buildSkillsContextBlock,
  createBuiltinSkills,
  extractSlashSkill
} from '../src/utils/skills'

async function testProviderPresets(): Promise<void> {
  assert.ok(PROVIDER_PRESETS.length >= 15, '应内置至少 15 家主流 AI 服务商预设')
  const keys = new Set(PROVIDER_PRESETS.map((p) => p.key))
  for (const required of ['deepseek', 'volcengine', 'siliconflow', 'dashscope', 'moonshot', 'zhipu', 'openai', 'anthropic', 'gemini', 'ollama']) {
    assert.ok(keys.has(required), `缺少主流服务商预设: ${required}`)
  }
  console.log(`[PASS] 已内置 ${PROVIDER_PRESETS.length} 家主流 AI 服务商一键预设`)
}

async function testSkillsSystem(): Promise<void> {
  const builtins = createBuiltinSkills()
  assert.ok(builtins.length >= 4)

  const parsed = parseSkillMarkdown(
    '---\nname: sql-optimizer\ndescription: SQL 查询性能调优专家\n---\n# 调优步骤\n1. 先看 EXPLAIN',
    'fallback',
    '/tmp/SKILL.md'
  )
  assert.equal(parsed.name, 'sql-optimizer')
  assert.equal(parsed.description, 'SQL 查询性能调优专家')
  assert.match(parsed.content, /先看 EXPLAIN/)

  const slash = extractSlashSkill('/code-reviewer 请检查这段函数', builtins)
  assert.equal(slash.triggeredSkill?.name, 'code-reviewer')
  assert.equal(slash.cleanedMessage, '请检查这段函数')

  const block = buildSkillsContextBlock(builtins)
  assert.match(block, /已激活技能规范/)
  assert.ok(block.length <= 4200, 'Skills 上下文应受控在 4000 字预算内')
  console.log('[PASS] Skills 解析（SKILL.md）、内置预设与 /技能名 快捷触发')
}

async function testAnthropicNativeStream(): Promise<void> {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/messages' && req.method === 'POST') {
      assert.equal(req.headers['x-api-key'], 'sk-ant-test')
      res.writeHead(200, { 'Content-Type': 'text/event-stream' })
      const events = [
        { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '先分析问题...' } },
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '你好，' } },
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'MoMo！' } },
        { type: 'content_block_start', index: 2, content_block: { type: 'tool_use', id: 'toolu_1', name: 'read_file' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '{"path":' } },
        { type: 'content_block_delta', index: 2, delta: { type: 'input_json_delta', partial_json: '"demo.md"}' } },
        { type: 'message_stop' }
      ]
      for (const ev of events) {
        res.write(`data: ${JSON.stringify(ev)}\n\n`)
      }
      res.end()
      return
    }
    res.writeHead(404)
    res.end()
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const addr = server.address()
  if (!addr || typeof addr === 'string') throw new Error('无法监听端口')

  try {
    let streamedText = ''
    let streamedThinking = ''
    const controller = new AbortController()
    const result = await streamAnthropicRound({
      baseURL: `http://127.0.0.1:${addr.port}`,
      apiKey: 'sk-ant-test',
      model: 'claude-sonnet-4-20250514',
      system: '你是 MoMo',
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0.7,
      topP: 1,
      signal: controller.signal,
      onDelta: (t) => {
        streamedText += t
      },
      onReasoning: (r) => {
        streamedThinking += r
      }
    })

    assert.equal(streamedThinking, '先分析问题...')
    assert.equal(streamedText, '你好，MoMo！')
    assert.equal(result.toolCalls.length, 1)
    assert.equal(result.toolCalls[0].name, 'read_file')
    assert.equal(result.toolCalls[0].arguments, '{"path":"demo.md"}')
    console.log('[PASS] Anthropic 原生 /v1/messages 流式文本、深度思考与分片工具调用')
  } finally {
    server.close()
  }
}

async function testStandardMcpStdioClient(): Promise<void> {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-mcp-test-'))
  const serverScript = path.join(tmpDir, 'mock-mcp-server.mjs')

  // 写入一个符合标准 MCP JSON-RPC 2.0 协议的最小 STDIO Server
  await fs.writeFile(
    serverScript,
    `
import readline from 'node:readline';
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
function send(obj) { process.stdout.write(JSON.stringify(obj) + '\\n'); }
rl.on('line', (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'mock-echo-mcp', version: '1.0.0' }
      }
    });
  } else if (msg.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: {
        tools: [{
          name: 'echo_upper',
          description: 'Convert text to uppercase',
          inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] }
        }]
      }
    });
  } else if (msg.method === 'tools/call') {
    const t = String(msg.params?.arguments?.text || '').toUpperCase();
    send({
      jsonrpc: '2.0',
      id: msg.id,
      result: { content: [{ type: 'text', text: 'ECHO:' + t }] }
    });
  }
});
`,
    'utf-8'
  )

  const serverCfg: McpServerConfig = {
    id: 'mcp_test_echo',
    name: 'MockEcho',
    enabled: true,
    transport: 'stdio',
    command: process.execPath,
    args: [serverScript],
    env: {}
  }

  try {
    const discovered = await testAndDiscoverMcpTools(serverCfg)
    assert.equal(discovered.ok, true, discovered.message)
    assert.equal(discovered.tools.length, 1)
    assert.equal(discovered.tools[0].name, 'echo_upper')

    const resolved = await resolveBoundMcpTools([serverCfg])
    assert.equal(resolved.errors.length, 0)
    assert.equal(resolved.schemas.length, 1)
    const entry = resolved.entries.get('mcp__MockEcho__echo_upper')
    assert.ok(entry, '应生成带命名空间的 MCP 工具入口')

    const callRes = await callBoundMcpTool(entry, JSON.stringify({ text: 'momo studio' }))
    assert.equal(callRes.ok, true)
    assert.equal(callRes.output, 'ECHO:MOMO STUDIO')
    console.log('[PASS] 标准 MCP STDIO 客户端连接、工具发现与实际调用')
  } finally {
    await disconnectAllMcpServers()
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  await testProviderPresets()
  await testSkillsSystem()
  await testAnthropicNativeStream()
  await testStandardMcpStdioClient()
  console.log('\nPhase 4（主流 API 预设 + Anthropic + MCP + Skills）全部自测通过！')
}

void main()
