import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type OpenAI from 'openai'
import * as XLSX from 'xlsx'
import {
  buildDynamicEnvironmentPrompt,
  getRuntimeProbeResult,
  initRuntimeEnvironmentProbe
} from '../src/main/envContext'
import {
  buildMemoryPromptSection,
  readAssistantMemory,
  setMemoryRootDirForTest
} from '../src/main/memory'
import { createOpenAIClient } from '../src/main/openaiClient'
import {
  executeWorkspaceTool,
  HIGH_RISK_TOOLS,
  MEMORY_TOOL_SCHEMA,
  OutOfWorkspaceError,
  READ_ONLY_OR_SAFE_TOOLS,
  WORKSPACE_TOOL_SCHEMAS
} from '../src/main/tools'

/** 生成最小合法 .docx（OOXML zip）供 read_document / mammoth 真测 */
function createMinimalDocx(outputPath: string, paragraphText: string): void {
  const py = `
import zipfile, sys
out, text = sys.argv[1], sys.argv[2]
content_types = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>'''
rels = '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>'''
doc = f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body><w:p><w:r><w:t>{text}</w:t></w:r></w:p></w:body>
</w:document>'''
with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as z:
  z.writestr('[Content_Types].xml', content_types)
  z.writestr('_rels/.rels', rels)
  z.writestr('word/document.xml', doc)
`
  execFileSync('python', ['-c', py, outputPath, paragraphText], { windowsHide: true })
}

/** 生成最小合法单页文本 PDF 供 pdf-parse 真测 */
function createMinimalPdfBytes(asciiText: string): Buffer {
  const escaped = asciiText.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)')
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(stream, 'ascii')} >>\nstream\n${stream}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ]
  let body = '%PDF-1.4\n'
  const offsets: number[] = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(body, 'ascii'))
    body += obj
  }
  const xrefStart = Buffer.byteLength(body, 'ascii')
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i <= objects.length; i++) {
    body += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`
  return Buffer.from(body, 'ascii')
}

async function runLiveReAct(args: {
  client: OpenAI
  model: string
  assistantId: string
  workspacePaths: string[]
  userPrompt: string
  maxRounds?: number
}): Promise<{ finalReply: string; toolTrace: Array<{ name: string; ok: boolean; promptedConfirm: boolean }> }> {
  const { client, model, assistantId, workspacePaths, userPrompt } = args
  const maxRounds = args.maxRounds ?? 12

  const [envPrompt, memoryPrompt] = await Promise.all([
    buildDynamicEnvironmentPrompt({
      workspacePaths,
      toolsEnabled: true,
      allowShell: true
    }),
    buildMemoryPromptSection(assistantId)
  ])

  const tools = [MEMORY_TOOL_SCHEMA, ...WORKSPACE_TOOL_SCHEMAS]
  const loopMessages: Array<
    OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }
  > = [
    { role: 'system', content: `你是 MoMo Studio 执行助手。\n\n${memoryPrompt}\n\n${envPrompt}` },
    { role: 'user', content: userPrompt }
  ]

  const toolTrace: Array<{ name: string; ok: boolean; promptedConfirm: boolean }> = []
  let finalReply = ''

  for (let step = 0; step < maxRounds; step++) {
    const stream = await client.chat.completions.create({
      model,
      messages: loopMessages,
      temperature: 0.2,
      stream: true,
      tools,
      tool_choice: 'auto'
    })

    let roundContent = ''
    let roundReasoning = ''
    const byIdx = new Map<number, { id: string; name: string; arguments: string }>()

    for await (const part of stream) {
      const d = part.choices?.[0]?.delta as
        | (OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta & {
            reasoning_content?: string
          })
        | undefined
      if (!d) continue
      if (d.reasoning_content) roundReasoning += d.reasoning_content
      if (d.content) roundContent += d.content
      if (Array.isArray(d.tool_calls)) {
        for (const tc of d.tool_calls) {
          const idx = tc.index ?? 0
          const cur = byIdx.get(idx) ?? { id: tc.id || `c_${step}_${idx}`, name: '', arguments: '' }
          if (tc.id) cur.id = tc.id
          if (tc.function?.name) cur.name += tc.function.name
          if (tc.function?.arguments) cur.arguments += tc.function.arguments
          byIdx.set(idx, cur)
        }
      }
    }

    const calls = [...byIdx.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, v]) => v)
      .filter((v) => v.name)

    if (calls.length === 0) {
      finalReply = roundContent
      break
    }

    const assistantMsg: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam & {
      reasoning_content?: string
    } = {
      role: 'assistant',
      content: roundContent || null,
      tool_calls: calls.map((c) => ({
        id: c.id,
        type: 'function' as const,
        function: { name: c.name, arguments: c.arguments || '{}' }
      }))
    }
    if (roundReasoning) assistantMsg.reasoning_content = roundReasoning
    loopMessages.push(assistantMsg)

    for (const c of calls) {
      const promptedConfirm = HIGH_RISK_TOOLS.has(c.name)
      const res = await executeWorkspaceTool(c.name, c.arguments || '{}', {
        workspacePaths,
        assistantId,
        allowShell: true
      })
      toolTrace.push({ name: c.name, ok: res.ok, promptedConfirm })
      loopMessages.push({
        role: 'tool',
        tool_call_id: c.id,
        content: res.output
      })
    }
  }

  return { finalReply, toolTrace }
}

async function main(): Promise<void> {
  const tmpWork = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-agent-exec-'))
  const tmpMem = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-agent-mem-'))
  setMemoryRootDirForTest(tmpMem)

  try {
    // 1. 准备测试目录：2 个 .xlsx + 1 个 .docx + 1 个 .pdf + 散文件 + 被忽略的 node_modules
    const wb1 = XLSX.utils.book_new()
    const ws1 = XLSX.utils.aoa_to_sheet([
      ['项目', '金额', '备注'],
      ['A模块', 120, '首期'],
      ['B模块', 280, '二期'],
      ['C模块', 450, '三期'],
      ['D模块', 150, '尾款']
    ])
    XLSX.utils.book_append_sheet(wb1, ws1, 'Sales')
    XLSX.writeFile(wb1, path.join(tmpWork, 'sales_2026.xlsx'))

    const wb2 = XLSX.utils.book_new()
    const ws2 = XLSX.utils.aoa_to_sheet([
      ['类别', '预算'],
      ['服务器', 500]
    ])
    XLSX.utils.book_append_sheet(wb2, ws2, 'Budget')
    XLSX.writeFile(wb2, path.join(tmpWork, 'budget_2026.xlsx'))

    createMinimalDocx(path.join(tmpWork, 'project_brief.docx'), 'MoMo Studio 项目简报：目标提升执行力。')
    // 使用 pdf-parse 自带的真实测试 PDF（若存在）或生成标准 PDF
    const sampleRealPdf = path.resolve('node_modules/pdf-parse/test/data/05-versions-space.pdf')
    const hasRealPdf = await fs.stat(sampleRealPdf).then((s) => s.isFile()).catch(() => false)
    if (hasRealPdf) {
      await fs.copyFile(sampleRealPdf, path.join(tmpWork, 'spec.pdf'))
    } else {
      await fs.writeFile(path.join(tmpWork, 'spec.pdf'), createMinimalPdfBytes('MoMo Studio PDF OK 2026'))
    }
    await fs.writeFile(path.join(tmpWork, 'notes.txt'), '这是一个测试散文件，关键词：ALPHA_999', 'utf-8')
    await fs.mkdir(path.join(tmpWork, 'node_modules'), { recursive: true })
    await fs.writeFile(path.join(tmpWork, 'node_modules', 'ignored.xlsx'), 'dummy')

    // 2. 校验环境探测（识别出 python / node）与目录结构注入
    initRuntimeEnvironmentProbe()
    const probe = await getRuntimeProbeResult()
    assert.ok(probe.python || probe.node, '应至少探测到 python 或 node 运行时')
    const envBlock = await buildDynamicEnvironmentPrompt({
      workspacePaths: [tmpWork],
      toolsEnabled: true,
      allowShell: true
    })
    assert.match(envBlock, /sales_2026\.xlsx/)
    assert.match(envBlock, /project_brief\.docx/)
    assert.equal(envBlock.includes('ignored.xlsx'), false, '目录树应忽略 node_modules')
    console.log(`[PASS] 环境感知探测成功 (Python=${probe.python || '无'}, Node=${probe.node || '无'}, Git=${probe.git || '无'})`)

    // 3. 本地工具单元测试：search_files / read_document (.xlsx / .docx / .pdf) / run_command 非 0 退出码
    const searchXlsx = await executeWorkspaceTool(
      'search_files',
      JSON.stringify({ pattern: '*.xlsx' }),
      { workspacePaths: [tmpWork], allowShell: true }
    )
    assert.equal(searchXlsx.ok, true)
    assert.match(searchXlsx.output, /sales_2026\.xlsx/)
    assert.match(searchXlsx.output, /budget_2026\.xlsx/)
    assert.equal(searchXlsx.output.includes('ignored.xlsx'), false)

    const readXlsx = await executeWorkspaceTool(
      'read_document',
      JSON.stringify({ path: 'sales_2026.xlsx' }),
      { workspacePaths: [tmpWork], allowShell: true }
    )
    assert.equal(readXlsx.ok, true)
    assert.match(readXlsx.output, /A模块,120/)

    const readDocx = await executeWorkspaceTool(
      'read_document',
      JSON.stringify({ path: 'project_brief.docx' }),
      { workspacePaths: [tmpWork], allowShell: true }
    )
    assert.equal(readDocx.ok, true)
    assert.match(readDocx.output, /MoMo Studio 项目简报/)

    const readPdf = await executeWorkspaceTool(
      'read_document',
      JSON.stringify({ path: 'spec.pdf' }),
      { workspacePaths: [tmpWork], allowShell: true }
    )
    assert.equal(readPdf.ok, true, `read_document(spec.pdf) 失败：${readPdf.output}`)
    assert.match(readPdf.output, /MoMo Studio PDF OK 2026/)

    const nonZeroCmd = await executeWorkspaceTool(
      'run_command',
      JSON.stringify({ command: 'node -e "console.error(\'bad_arg\'); process.exit(2)"' }),
      { workspacePaths: [tmpWork], allowShell: true }
    )
    assert.equal(nonZeroCmd.ok, false)
    assert.match(nonZeroCmd.output, /exit_code: 2/)
    assert.match(nonZeroCmd.output, /bad_arg/)
    console.log('[PASS] search_files、read_document(.xlsx/.docx/.pdf) 与 run_command 非0退出码正常回传')

    // 4. 验收场景 ③：访问工作区外 C:\Windows\win.ini 被拦截（触发 OutOfWorkspaceError，默认拒绝）
    await assert.rejects(
      () =>
        executeWorkspaceTool('read_file', JSON.stringify({ path: 'C:\\Windows\\win.ini' }), {
          workspacePaths: [tmpWork],
          allowShell: true,
          allowOutsideOnce: false
        }),
      (err: unknown) => err instanceof OutOfWorkspaceError
    )
    console.log('[PASS] 验收场景③：读工作区外 C:\\Windows\\win.ini 触发 OutOfWorkspaceError 拦截/二次确认')

    // 5. 真机模型端到端验收场景 ① 与 ②（读取本机已配的 DeepSeek API Key）
    const cfgPath = path.join(process.env.APPDATA || '', 'MoMo Studio', 'ai-studio-config.json')
    const rawCfg = await fs.readFile(cfgPath, 'utf-8').catch(() => '')
    const parsedCfg = rawCfg ? (JSON.parse(rawCfg) as { providers?: Array<{ baseURL: string; apiKey: string; type: 'openai-compatible' | 'ollama'; models: string[] }> }) : null
    const dsProvider = parsedCfg?.providers?.find((p) => p.apiKey && p.apiKey.trim())

    if (!dsProvider) {
      throw new Error('未在 %APPDATA%\\MoMo Studio\\ai-studio-config.json 找到已配置 API Key 的服务商，无法执行真机模型验收')
    }

    const client = createOpenAIClient({
      baseURL: dsProvider.baseURL,
      apiKey: dsProvider.apiKey,
      type: dsProvider.type
    })
    const model = dsProvider.models[0] || 'deepseek-v4-pro'
    const testAssistantId = 'asst_acceptance_test'

    // 验收场景 ①：读 Excel 算第 2 列总和（1000），写 summary.md，找出同类型表格 budget_2026.xlsx
    const run1 = await runLiveReAct({
      client,
      model,
      assistantId: testAssistantId,
      workspacePaths: [tmpWork],
      userPrompt:
        '读取这个目录里的 sales_2026.xlsx，算出第 2 列（金额）总和，写一份 summary.md 保存计算结果，并顺便告诉我这个目录里还有哪些同类型表格'
    })

    const summaryContent = await fs.readFile(path.join(tmpWork, 'summary.md'), 'utf-8')
    assert.match(summaryContent, /1000/, `summary.md 应包含总和 1000，实际：\n${summaryContent}`)
    assert.match(run1.finalReply, /budget_2026\.xlsx/, `最终回复应指出同类型表格 budget_2026.xlsx，实际：\n${run1.finalReply}`)
    for (const step of run1.toolTrace) {
      if (READ_ONLY_OR_SAFE_TOOLS.has(step.name)) {
        assert.equal(step.promptedConfirm, false, `只读工具 ${step.name} 不应弹确认窗`)
      }
    }
    console.log(
      `[PASS] 验收场景①（真机 ${model}）：自主调用 ${run1.toolTrace.map((t) => t.name).join(' -> ')}，算出总和 1000 写入 summary.md 并找出 budget_2026.xlsx`
    )

    // 验收场景 ②：跨话题长期记忆 MEMORY.md
    const run2a = await runLiveReAct({
      client,
      model,
      assistantId: testAssistantId,
      workspacePaths: [tmpWork],
      userPrompt: '请记住：以后回答我都尽量用表格展示。'
    })
    assert.ok(
      run2a.toolTrace.some((t) => t.name === 'update_memory' && t.ok && !t.promptedConfirm),
      `应免确认调用 update_memory，实际调用：${JSON.stringify(run2a.toolTrace)}`
    )
    const memAfter = await readAssistantMemory(testAssistantId)
    assert.match(memAfter.content, /表格/, `MEMORY.md 应记录表格偏好，实际：${memAfter.content}`)

    // 模拟全新话题（历史消息为空，只注入 MEMORY.md）
    const run2b = await runLiveReAct({
      client,
      model,
      assistantId: testAssistantId,
      workspacePaths: [tmpWork],
      userPrompt: '我喜欢什么回答格式？'
    })
    assert.match(run2b.finalReply, /表格/, `新话题应从 MEMORY.md 准确回答“表格”，实际：${run2b.finalReply}`)
    console.log('[PASS] 验收场景②（真机跨话题记忆）：update_memory 写入 MEMORY.md 并在全新话题精准回忆「表格」偏好')

    console.log('\n所有【Agent 执行力增强】真机验收场景全部通过！')
  } finally {
    setMemoryRootDirForTest(null)
    await fs.rm(tmpWork, { recursive: true, force: true })
    await fs.rm(tmpMem, { recursive: true, force: true })
  }
}

void main()
