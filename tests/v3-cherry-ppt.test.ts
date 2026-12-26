import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { buildDynamicEnvironmentPrompt } from '../src/main/envContext'
import { createOpenAIClient } from '../src/main/openaiClient'
import {
  executeWorkspaceTool,
  expandFriendlyPath,
  getUserDesktopPath,
  isCatastrophicCommand,
  isDestructiveCommand,
  isSystemProtectedPath,
  resolveSafePath,
  WORKSPACE_TOOL_SCHEMAS
} from '../src/main/tools'
import { performWebSearch } from '../src/main/webSearch'
import type { Message } from '../src/types'
import { buildContextMessages } from '../src/utils/context'

async function main(): Promise<void> {
  console.log('=== [v0.3.0] 1. 权限安全与友好路径单元测试 ===')
  const desktop = getUserDesktopPath()
  assert.equal(expandFriendlyPath('desktop/demo.pptx'), path.join(desktop, 'demo.pptx'))
  assert.equal(expandFriendlyPath('桌面/自我介绍.pptx'), path.join(desktop, '自我介绍.pptx'))
  assert.equal(isCatastrophicCommand('format C: /q'), true)
  assert.equal(isCatastrophicCommand('rm -rf /'), true)
  assert.equal(isCatastrophicCommand('node -v'), false)
  assert.equal(isDestructiveCommand('del /f test.txt'), true)
  assert.equal(isDestructiveCommand('Remove-Item foo.txt'), true)
  assert.equal(isDestructiveCommand('python script.py'), false)
  assert.equal(isSystemProtectedPath('C:\\Windows\\System32\\cmd.exe'), true)
  assert.equal(isSystemProtectedPath(path.join(desktop, 'demo.pptx')), false)

  // 验证工作区越界仍会被拦截
  let caughtOutside = false
  try {
    await resolveSafePath([desktop], 'C:\\Windows\\win.ini', false)
  } catch {
    caughtOutside = true
  }
  assert.equal(caughtOutside, true, '工作区外路径应被拦截')
  console.log('✓ 权限安全规则与路径解析通过')

  console.log('=== [v0.3.0] 2. 清除上下文分隔线 & 多模态附件拼接测试 ===')
  const msgs: Message[] = [
    { id: '1', topicId: 't1', role: 'user', content: '旧问题', modelId: 'm', status: 'done', createdAt: 1 },
    { id: '2', topicId: 't1', role: 'assistant', content: '旧回答', modelId: 'm', status: 'done', createdAt: 2 },
    { id: '3', topicId: 't1', role: 'system', content: '清除上下文', modelId: '', status: 'done', isDivider: true, createdAt: 3 },
    {
      id: '4',
      topicId: 't1',
      role: 'user',
      content: '新问题',
      modelId: 'm',
      status: 'done',
      attachments: [
        { id: 'a1', name: 'pic.png', kind: 'image', mimeType: 'image/png', size: 100, dataUrl: 'data:image/png;base64,AAAA' },
        { id: 'a2', name: 'note.txt', kind: 'document', mimeType: 'text/plain', size: 20, textContent: '附件正文内容XYZ' }
      ],
      createdAt: 4
    }
  ]
  const ctx = buildContextMessages('系统提示', msgs, 40)
  assert.equal(ctx.length, 2, '分隔线之前的消息不得发送给模型')
  assert.equal(ctx[1].images?.length, 1, '图片附件应透传为 images')
  assert.ok(ctx[1].content.includes('附件正文内容XYZ'), '文档附件文本应注入用户消息')
  console.log('✓ 清除上下文分隔线与多模态附件拼接通过')

  console.log('=== [v0.3.0] 3. create_excel + read_document 闭环测试 ===')
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-v3-'))
  try {
    const excelRes = await executeWorkspaceTool(
      'create_excel',
      JSON.stringify({
        path: 'sales.xlsx',
        sheets: [
          {
            name: 'Q1',
            headers: ['产品', '销量'],
            rows: [
              ['MoMo Pro', '120'],
              ['MoMo Lite', '340']
            ]
          }
        ]
      }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(excelRes.ok, true, excelRes.output)
    assert.ok(excelRes.output.includes('[GENERATED_FILE]:'))

    const readRes = await executeWorkspaceTool(
      'read_document',
      JSON.stringify({ path: 'sales.xlsx' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(readRes.ok, true)
    assert.ok(readRes.output.includes('MoMo Pro') && readRes.output.includes('340'))
    console.log('✓ create_excel 与 read_document 闭环通过')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }

  console.log('=== [v0.3.0] 4. 免费联网搜索测试 ===')
  const webRes = await performWebSearch('Cherry Studio AI desktop', 3)
  console.log(`  联网引擎=${webRes.engine}, 命中=${webRes.results.length} 条`)
  assert.equal(webRes.ok, true, webRes.error || '联网搜索失败')
  assert.ok(webRes.results.length > 0, '联网搜索应返回至少 1 条结果')
  console.log('✓ 零配置联网搜索通过')

  console.log('=== [v0.3.0] 5. 真机实测：调用用户已配置的 DeepSeek Agent 制作介绍 PPT 并保存到桌面 ===')
  const cfgPath = path.join(process.env.APPDATA || '', 'MoMo Studio', 'ai-studio-config.json')
  const rawCfg = await fs.readFile(cfgPath, 'utf-8')
  const cfg = JSON.parse(rawCfg) as {
    providers: Array<{ id: string; name: string; type: 'openai-compatible' | 'ollama' | 'anthropic'; baseURL: string; apiKey: string; models: string[] }>
  }
  const ds = cfg.providers.find((p) => p.type === 'openai-compatible' && p.apiKey.trim())
  assert.ok(ds, '未找到已配置的云端服务商')

  const envPrompt = await buildDynamicEnvironmentPrompt({
    workspacePaths: [desktop],
    toolsEnabled: true,
    allowShell: true,
    webSearchEnabled: true,
    permissionMode: 'auto'
  })
  assert.ok(envPrompt.includes('create_ppt'), '环境提示应包含 create_ppt 工具引导')
  assert.ok(envPrompt.includes(desktop), '环境提示应包含真实桌面路径')

  const client = createOpenAIClient({ baseURL: ds.baseURL, apiKey: ds.apiKey, type: ds.type })
  const model = ds.models[0] || 'deepseek-v4-pro'
  const targetPptName = 'MoMo_Studio_自我介绍.pptx'
  const expectedPptPath = path.join(desktop, targetPptName)
  await fs.unlink(expectedPptPath).catch(() => {})

  const completion = await client.chat.completions.create({
    model,
    messages: [
      {
        role: 'system',
        content: `你是 MoMo Studio 全能助手。\n\n${envPrompt}`
      },
      {
        role: 'user',
        content: `请帮我制作一份介绍你自己（MoMo Studio）的精美 6 页 PPT，主题用 midnight-indigo，直接保存到桌面文件 "desktop/${targetPptName}"。请立即调用 create_ppt 工具完成。`
      }
    ],
    tools: WORKSPACE_TOOL_SCHEMAS,
    tool_choice: 'auto',
    temperature: 0.4
  })

  const toolCalls = completion.choices[0]?.message?.tool_calls || []
  const pptCall = toolCalls.find((tc) => tc.function.name === 'create_ppt')
  assert.ok(pptCall, `模型应主动调用 create_ppt，实际调用: ${toolCalls.map((t) => t.function.name).join(', ')}`)

  const pptExec = await executeWorkspaceTool('create_ppt', pptCall.function.arguments, {
    workspacePaths: [desktop],
    allowShell: true
  })
  console.log('  create_ppt 执行结果:', pptExec.output)
  assert.equal(pptExec.ok, true, pptExec.output)

  const stat = await fs.stat(expectedPptPath)
  assert.ok(stat.size > 20000, `生成的 PPT 文件大小异常: ${stat.size} 字节`)
  const headerBuf = (await fs.readFile(expectedPptPath)).subarray(0, 2)
  assert.equal(headerBuf.toString('ascii'), 'PK', 'PPTX 文件必须是合法 OpenXML ZIP 格式')

  console.log(`✓ 真机 PPT 已成功生成并落盘桌面：${expectedPptPath}（${(stat.size / 1024).toFixed(1)} KB）`)
  console.log('\n🎉 ALL v0.3.0 TESTS PASSED!')
}

main().catch((err) => {
  console.error('❌ TEST FAILED:', err)
  process.exit(1)
})
