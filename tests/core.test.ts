import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createOpenAIClient, formatOpenAIError, isAbortError, normalizeBaseURL } from '../src/main/openaiClient'
import { executeWorkspaceTool, OutOfWorkspaceError, WORKSPACE_TOOL_SCHEMAS } from '../src/main/tools'
import type { Message } from '../src/types'
import { buildContextMessages, deriveTopicTitle } from '../src/utils/context'

async function testContextAndTitle(): Promise<void> {
  const messages: Message[] = Array.from({ length: 20 }, (_, i) => ({
    id: `m_${i}`,
    topicId: 'topic_a',
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `第 ${i + 1} 条消息`,
    modelId: 'deepseek-v4-pro',
    status: 'done',
    createdAt: i
  }))

  // 混入空消息和失败消息，验证过滤与 contextCount=5 截断
  messages.push({
    id: 'm_empty',
    topicId: 'topic_a',
    role: 'assistant',
    content: '   ',
    modelId: 'deepseek-v4-pro',
    status: 'streaming',
    createdAt: 21
  })
  messages.push({
    id: 'm_err',
    topicId: 'topic_a',
    role: 'assistant',
    content: 'partial',
    modelId: 'deepseek-v4-pro',
    status: 'error',
    errorText: 'HTTP 500',
    createdAt: 22
  })

  const built = buildContextMessages('你是猫咪，每句话结尾加喵', messages, 5)
  assert.equal(built.length, 6, '应为 1 条 system + 最近 5 条有效消息')
  assert.equal(built[0].role, 'system')
  assert.equal(built[0].content, '你是猫咪，每句话结尾加喵')
  assert.equal(built[1].content, '第 16 条消息')
  assert.equal(built[5].content, '第 20 条消息')

  // 验证标题截取前 20 字
  assert.equal(deriveTopicTitle('你好世界'), '你好世界')
  assert.equal(
    deriveTopicTitle('这是一条超过二十个字的超级长的用户提问用来测试标题截断功能'),
    '这是一条超过二十个字的超级长的用户提问用…'
  )
  console.log('[PASS] 上下文截断、过滤与自动话题标题')
}

async function testUrlValidation(): Promise<void> {
  assert.equal(normalizeBaseURL('https://api.deepseek.com/v1/'), 'https://api.deepseek.com/v1')
  assert.equal(
    normalizeBaseURL('https://api.deepseek.com/v1/chat/completions'),
    'https://api.deepseek.com/v1'
  )
  assert.throws(() => normalizeBaseURL('not-a-url'), /格式无效/)
  assert.throws(() => normalizeBaseURL('ftp://example.com/v1'), /不支持的协议/)
  console.log('[PASS] Base URL 规范化与非法 URL 拦截')
}

async function testOpenAISdkStreamAndAbort(): Promise<void> {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models' && req.method === 'GET') {
      if (req.headers.authorization === 'Bearer bad-key') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Invalid API key provided' } }))
        return
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          object: 'list',
          data: [
            { id: 'deepseek-v4-pro', object: 'model' },
            { id: 'deepseek-flash', object: 'model' }
          ]
        })
      )
      return
    }

    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive'
      })

      const chunks = ['第一段', '第二段', '第三段', '第四段']
      let idx = 0
      const timer = setInterval(() => {
        if (idx >= chunks.length) {
          res.write('data: [DONE]\n\n')
          res.end()
          clearInterval(timer)
          return
        }
        const payload = {
          id: 'chatcmpl_test',
          object: 'chat.completion.chunk',
          choices: [{ index: 0, delta: { content: chunks[idx++] }, finish_reason: null }]
        }
        res.write(`data: ${JSON.stringify(payload)}\n\n`)
      }, 40)

      req.on('close', () => clearInterval(timer))
      return
    }

    res.writeHead(404)
    res.end('Not Found')
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') {
    throw new Error('无法获取测试服务端口')
  }
  const baseURL = `http://127.0.0.1:${address.port}/v1`

  try {
    // 1. 正常拉取模型
    const okClient = createOpenAIClient({ baseURL, apiKey: 'sk-ok', type: 'openai-compatible' })
    const list = await okClient.models.list()
    assert.deepEqual(
      list.data.map((m) => m.id),
      ['deepseek-v4-pro', 'deepseek-flash']
    )

    // 2. 401 错误返回状态码与原始报错
    const badClient = createOpenAIClient({ baseURL, apiKey: 'bad-key', type: 'openai-compatible' })
    try {
      await badClient.models.list()
      assert.fail('预期触发 401 错误')
    } catch (err) {
      const formatted = formatOpenAIError(err)
      assert.equal(formatted.status, 401)
      assert.match(formatted.rawError, /Invalid API key provided/)
    }

    // 3. 流式输出中途 AbortController 中止并保留已输出内容
    const controller = new AbortController()
    let accumulated = ''
    let abortedCaught = false
    try {
      const stream = await okClient.chat.completions.create(
        {
          model: 'deepseek-v4-pro',
          messages: [{ role: 'user', content: '测试中断' }],
          stream: true
        },
        { signal: controller.signal }
      )
      for await (const part of stream) {
        const delta = part.choices?.[0]?.delta?.content
        if (delta) {
          accumulated += delta
          if (accumulated.includes('第二段')) {
            controller.abort()
          }
        }
      }
    } catch (err) {
      abortedCaught = isAbortError(err, controller.signal)
    }

    assert.equal(controller.signal.aborted, true, 'AbortController 必须进入 aborted 状态')
    assert.equal(accumulated, '第一段第二段', '中止后应保留已生成的增量内容')
    assert.equal(abortedCaught || controller.signal.aborted, true)
    console.log('[PASS] 主进程 OpenAI SDK 拉取模型、401 原始报错解析与流式 AbortController 中止')
  } finally {
    server.close()
  }
}

async function testWorkspaceTools(): Promise<void> {
  assert.ok(WORKSPACE_TOOL_SCHEMAS.length >= 7, '应提供至少 7 个内置工作区工具')
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-studio-tools-'))

  try {
    const w = await executeWorkspaceTool(
      'write_file',
      JSON.stringify({ path: 'sub/demo.txt', content: 'hello\nworld\n' }),
      { workspacePath: tmpDir, allowShell: false }
    )
    assert.equal(w.ok, true)

    const r = await executeWorkspaceTool(
      'read_file',
      JSON.stringify({ path: 'sub/demo.txt', start_line: 1, end_line: 10 }),
      { workspacePath: tmpDir, allowShell: false }
    )
    assert.equal(r.ok, true)
    assert.match(r.output, /hello/)

    const e = await executeWorkspaceTool(
      'edit_file',
      JSON.stringify({ path: 'sub/demo.txt', old_text: 'world', new_text: 'ai-studio' }),
      { workspacePath: tmpDir, allowShell: false }
    )
    assert.equal(e.ok, true)

    const l = await executeWorkspaceTool('list_dir', JSON.stringify({ path: 'sub' }), {
      workspacePath: tmpDir,
      allowShell: false
    })
    assert.equal(l.ok, true)
    assert.match(l.output, /\[FILE\] demo\.txt/)

    // 路径穿越拦截：../ 上级目录（抛出 OutOfWorkspaceError 交由主进程拦截/弹窗确认）
    await assert.rejects(
      () =>
        executeWorkspaceTool('read_file', JSON.stringify({ path: '../outside.txt' }), {
          workspacePath: tmpDir,
          allowShell: false
        }),
      (err: unknown) => err instanceof OutOfWorkspaceError && /路径越界被拒绝/.test(err.message)
    )

    // 路径穿越拦截：绝对路径（如 C:\Windows\win.ini）
    await assert.rejects(
      () =>
        executeWorkspaceTool('read_file', JSON.stringify({ path: 'C:\\Windows\\win.ini' }), {
          workspacePath: tmpDir,
          allowShell: false
        }),
      (err: unknown) => err instanceof OutOfWorkspaceError && /路径越界被拒绝/.test(err.message)
    )

    // 符号链接 / Windows Junction 逃逸拦截
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ai-studio-outside-'))
    try {
      await fs.writeFile(path.join(outsideDir, 'secret.txt'), 'TOP_SECRET', 'utf-8')
      const linkPath = path.join(tmpDir, 'escape-link')
      await fs.symlink(outsideDir, linkPath, 'junction')

      await assert.rejects(
        () =>
          executeWorkspaceTool(
            'read_file',
            JSON.stringify({ path: 'escape-link/secret.txt' }),
            { workspacePath: tmpDir, allowShell: false }
          ),
        (err: unknown) =>
          err instanceof OutOfWorkspaceError && /符号链接越界被拒绝/.test(err.message)
      )
    } finally {
      await fs.rm(outsideDir, { recursive: true, force: true })
    }

    // 非法 JSON 参数兜底
    const badJson = await executeWorkspaceTool('read_file', '{not valid json', {
      workspacePath: tmpDir,
      allowShell: false
    })
    assert.equal(badJson.ok, false)
    assert.match(badJson.output, /JSON 解析失败/)

    // allowShell=false 拦截
    const deniedShell = await executeWorkspaceTool(
      'run_command',
      JSON.stringify({ command: 'echo hi' }),
      { workspacePath: tmpDir, allowShell: false }
    )
    assert.equal(deniedShell.ok, false)
    assert.match(deniedShell.output, /未开启/)

    // allowShell=true 执行
    const allowedShell = await executeWorkspaceTool(
      'run_command',
      JSON.stringify({ command: 'echo tool-ok' }),
      { workspacePath: tmpDir, allowShell: true }
    )
    assert.equal(allowedShell.ok, true)
    assert.match(allowedShell.output, /tool-ok/)

    // AbortController 真实中止运行中的子进程树
    const abortCtrl = new AbortController()
    const abortTimer = setTimeout(() => abortCtrl.abort(), 300)
    const startMs = Date.now()
    const abortedRun = await executeWorkspaceTool(
      'run_command',
      JSON.stringify({ command: 'node -e "setTimeout(() => {}, 15000)"', timeout: 15 }),
      { workspacePath: tmpDir, allowShell: true, signal: abortCtrl.signal }
    )
    clearTimeout(abortTimer)
    assert.equal(abortedRun.ok, false)
    assert.match(abortedRun.output, /已被用户中止/)
    assert.ok(Date.now() - startMs < 4000, '中止子进程不应等到 15 秒超时')

    // 命令超时强制终止子进程树
    const timeoutRun = await executeWorkspaceTool(
      'run_command',
      JSON.stringify({ command: 'node -e "setTimeout(() => {}, 15000)"', timeout: 1 }),
      { workspacePath: tmpDir, allowShell: true }
    )
    assert.equal(timeoutRun.ok, false)
    assert.match(timeoutRun.output, /命令执行超时/)

    console.log('[PASS] Phase 2 路径越界/绝对路径/符号链接拦截、非法 JSON 兜底、子进程中止与超时强杀')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  await testContextAndTitle()
  await testUrlValidation()
  await testOpenAISdkStreamAndAbort()
  await testWorkspaceTools()
  console.log('\n所有核心模块（Phase 1 + Phase 2）自测通过！')
}

void main()
