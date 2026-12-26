import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fetchDynamicPageText } from '../src/main/dynamicFetch'
import { executeWorkspaceTool } from '../src/main/tools'

async function main(): Promise<void> {
  console.log('=== [v0.4.0] 1. create_docx + read_document(mammoth) 闭环测试 ===')
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-v4-'))
  try {
    const docxRes = await executeWorkspaceTool(
      'create_docx',
      JSON.stringify({
        path: 'MoMo_项目周报.docx',
        title: 'MoMo Studio v0.4.0 升级周报',
        subtitle: '本地优先桌面 AI 工作站里程碑交付',
        author: 'MoMo Agent',
        sections: [
          {
            heading: '一、核心升级摘要',
            level: 1,
            paragraphs: ['本周完成了 Word 文档原生生成、系统托盘常驻、全局快捷键与全站 UI 统一。'],
            callout: '重要结论：PPT、Word、Excel 办公三件套已实现纯 JS 零依赖本地生成！'
          },
          {
            heading: '二、功能验收矩阵',
            level: 2,
            bullets: ['支持 Ctrl+V 粘贴截图', '支持文件拖拽上传', '支持 Alt+Space 秒呼出'],
            tableHeaders: ['模块', '状态', '备注'],
            tableRows: [
              ['create_docx', '已通过', '纯 JS docx 生成'],
              ['系统托盘', '已通过', '支持右键切换权限']
            ]
          }
        ]
      }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(docxRes.ok, true, docxRes.output)
    assert.ok(docxRes.output.includes('[GENERATED_FILE]:'))

    const docxPath = path.join(tmpDir, 'MoMo_项目周报.docx')
    const stat = await fs.stat(docxPath)
    assert.ok(stat.size > 4000, `docx 文件体积异常: ${stat.size}`)

    const readBack = await executeWorkspaceTool(
      'read_document',
      JSON.stringify({ path: 'MoMo_项目周报.docx' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(readBack.ok, true, readBack.output)
    assert.ok(readBack.output.includes('办公三件套'), '应能通过 mammoth 正确读回 Word 正文')
    assert.ok(readBack.output.includes('Alt+Space'), '应包含列表项正文')
    console.log(`✓ create_docx 生成（${(stat.size / 1024).toFixed(1)} KB）并经 mammoth 读回校验通过`)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
  }

  console.log('=== [v0.4.0] 2. dynamicFetch 非 Electron 优雅降级与协议校验 ===')
  const badUrl = await fetchDynamicPageText('file:///C:/Windows/win.ini')
  assert.equal(badUrl.ok, false, '应拦截非 http/https 协议')
  const livePage = await fetchDynamicPageText('https://example.com', 2000)
  assert.equal(livePage.ok, true, livePage.output)
  assert.ok(livePage.output.includes('Example Domain'), '应成功抓取示例网页正文')
  console.log('✓ dynamicFetch 协议校验与回退抓取通过')

  console.log('\n🎉 ALL v0.4.0 TESTS PASSED!')
}

main().catch((err) => {
  console.error('❌ v0.4.0 TEST FAILED:', err)
  process.exit(1)
})
