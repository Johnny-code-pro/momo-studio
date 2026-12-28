import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  executeWorkspaceTool,
  isCatastrophicCommand,
  isSystemProtectedPath
} from '../src/main/tools'
import {
  assertSafePublicHttpUrl,
  isLiterallyUnsafePublicUrl,
  isPrivateOrReservedIp,
  validateUpdateFeedUrl
} from '../src/main/urlSafety'
import { fetchDynamicPageText } from '../src/main/dynamicFetch'

async function run(): Promise<void> {
  console.log('=== MoMo Studio 安全漏洞与逻辑回归专项测试开始 ===')

  // 1. SSRF 防护：拦截环回、内网段、云元数据、IPv6 私有段、内嵌凭证与非法协议
  assert.equal(isPrivateOrReservedIp('127.0.0.1'), true)
  assert.equal(isPrivateOrReservedIp('169.254.169.254'), true)
  assert.equal(isPrivateOrReservedIp('10.0.0.5'), true)
  assert.equal(isPrivateOrReservedIp('172.16.0.1'), true)
  assert.equal(isPrivateOrReservedIp('192.168.1.10'), true)
  assert.equal(isPrivateOrReservedIp('::1'), true)
  assert.equal(isPrivateOrReservedIp('fc00::1'), true)
  assert.equal(isPrivateOrReservedIp('fe80::1'), true)
  assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true)
  assert.equal(isPrivateOrReservedIp('8.8.8.8'), false)

  const blockedUrls = [
    'http://127.0.0.1:11434/api/tags',
    'http://localhost:3000/admin',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.1/',
    'http://[::1]:8080/',
    'http://user:pass@example.com/',
    'file:///C:/Windows/win.ini',
    'javascript:alert(1)'
  ]
  for (const u of blockedUrls) {
    assert.ok(isLiterallyUnsafePublicUrl(u), `应拦截不安全 URL: ${u}`)
    await assert.rejects(() => assertSafePublicHttpUrl(u))
    const fetched = await fetchDynamicPageText(u)
    assert.equal(fetched.ok, false, `fetchDynamicPageText 应拒绝 ${u}`)
  }
  console.log('  [PASS] SSRF 防护: 本机/内网/云元数据/IPv6/file:// 全部拦截')

  // 2. 自动更新源 HTTPS 强制校验
  assert.equal(
    validateUpdateFeedUrl('https://studio.momostation.asia/releases/', true),
    'https://studio.momostation.asia/releases/'
  )
  assert.throws(() => validateUpdateFeedUrl('http://evil.example.com/releases/', true))
  assert.throws(() => validateUpdateFeedUrl('file:///C:/temp/', true))
  assert.equal(validateUpdateFeedUrl('http://127.0.0.1:8080/releases/', false), 'http://127.0.0.1:8080/releases/')
  console.log('  [PASS] 自动更新源: 生产环境强制 HTTPS，拒绝明文 HTTP 与 file://')

  // 3. 灾难级 PowerShell / Windows 系统破坏指令拦截
  assert.equal(isCatastrophicCommand('Remove-Item -Recurse -Force C:\\Windows\\System32'), true)
  assert.equal(isCatastrophicCommand('Stop-Computer -Force'), true)
  assert.equal(isCatastrophicCommand('Clear-Disk -Number 0'), true)
  assert.equal(isCatastrophicCommand('Format-Volume -DriveLetter C'), true)
  assert.equal(isCatastrophicCommand('takeown /f C:\\Windows\\explorer.exe'), true)
  assert.equal(isCatastrophicCommand('npm run build'), false)
  console.log('  [PASS] 灾难级命令拦截: PowerShell Remove-Item/Clear-Disk/Stop-Computer 全部命中')

  // 4. 系统保护目录守卫覆盖 write_file / edit_file / create_excel
  if (process.platform === 'win32') {
    assert.equal(isSystemProtectedPath('C:\\Windows\\Temp\\evil.txt'), true)
    assert.equal(isSystemProtectedPath('C:\\Program Files\\test.xlsx'), true)
  }

  // 5. edit_file `$&` / `$$` / `$'` 特殊替换符防损坏测试 + read_file 越界行号处理
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-sec-test-'))
  try {
    const filePath = path.join(tmpDir, 'script.ts')
    await fs.writeFile(filePath, 'const price = "OLD"\nconst line2 = 2\n', 'utf-8')

    // 若未用回调形式 replace，"$&" 会被错误展开成 "OLD" 导致代码损坏！
    const editRes = await executeWorkspaceTool(
      'edit_file',
      JSON.stringify({
        path: 'script.ts',
        old_text: '"OLD"',
        new_text: '"$& $$ $\' $` $100"'
      }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(editRes.ok, true)
    const afterText = await fs.readFile(filePath, 'utf-8')
    assert.ok(
      afterText.includes('const price = "$& $$ $\' $` $100"'),
      `edit_file 不应破坏 $ 特殊字符，实际内容：${afterText}`
    )

    const oobRead = await executeWorkspaceTool(
      'read_file',
      JSON.stringify({ path: 'script.ts', start_line: 999, end_line: 1020 }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(oobRead.ok, true)
    assert.ok(oobRead.output.includes('超出文件末尾'))
    console.log('  [PASS] 工具逻辑修复: edit_file $ 符号零损坏 + read_file 越界行号清晰提示')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }

  // 6. 检查 MarkdownRenderer 预览 iframe 注入离线 CSP & SelectionPopup 导航守卫源码存在
  const mdCode = await fs.readFile(
    path.join(process.cwd(), 'src/renderer/src/components/MarkdownRenderer.tsx'),
    'utf-8'
  )
  assert.ok(
    /default-src\s+\\?'none\\?'/.test(mdCode),
    'HTML/SVG 预览 iframe 必须注入离线安全 CSP'
  )

  const selCode = await fs.readFile(
    path.join(process.cwd(), 'src/main/selectionAssistant.ts'),
    'utf-8'
  )
  assert.ok(selCode.includes("on('will-navigate'"), '划词助手窗口必须挂载 will-navigate 导航白名单')
  console.log('  [PASS] 渲染沙箱守卫: HTML/SVG 预览离线 CSP + 划词窗口 will-navigate 守卫均就位')

  console.log('=== 全部安全漏洞与逻辑回归专项测试通过 ✓ ===')
}

run().catch((err) => {
  console.error(err)
  process.exit(1)
})
