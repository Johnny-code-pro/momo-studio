import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import http from 'node:http'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { buildDynamicEnvironmentPrompt, invalidateWorkspaceTreeCache } from '../src/main/envContext'
import {
  checkLocalPort,
  findFreeLocalPort,
  listLocalListeningPorts,
  probeLocalHttpHealth,
  scanLocalServicesAndProxies
} from '../src/main/portTools'
import { testProxyConnection } from '../src/main/proxy'
import { executeWorkspaceTool, HIGH_RISK_TOOLS, READ_ONLY_OR_SAFE_TOOLS } from '../src/main/tools'

function startEphemeralHttpServer(): Promise<{ server: http.Server; port: number }> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'ok', app: 'momo-test' }))
        return
      }
      res.writeHead(404)
      res.end('not found')
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      if (!addr || typeof addr === 'string') {
        reject(new Error('failed to bind ephemeral port'))
        return
      }
      resolve({ server, port: addr.port })
    })
  })
}

function getUnusedEphemeralPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer()
    s.once('error', reject)
    s.listen(0, '127.0.0.1', () => {
      const addr = s.address()
      const port = addr && typeof addr !== 'string' ? addr.port : 0
      s.close(() => resolve(port))
    })
  })
}

async function main(): Promise<void> {
  console.log('=== [Codex + Port Tools] 1. 本机端口占用检测 / 空闲分配 / HTTP 健康探测 ===')
  const { server, port: busyPort } = await startEphemeralHttpServer()
  try {
    const busyCheck = await checkLocalPort(busyPort, '127.0.0.1')
    assert.equal(busyCheck.inUse, true, 'occupied port must be detected as inUse')
    assert.equal(busyCheck.bindable, false, 'occupied port must not be bindable')

    const freeAlloc = await findFreeLocalPort(busyPort, busyPort + 40)
    assert.equal(freeAlloc.ok, true, 'must allocate a free port skipping busyPort')
    assert.ok(
      typeof freeAlloc.port === 'number' && freeAlloc.port !== busyPort,
      `allocated port ${freeAlloc.port} must skip occupied port ${busyPort}`
    )

    const httpOk = await probeLocalHttpHealth(busyPort, '/health')
    assert.equal(httpOk.ok, true, 'HTTP 200 health endpoint must report ok=true')
    assert.equal(httpOk.status, 200)
    assert.ok(httpOk.preview?.includes('momo-test'))

    const toolCheck = await executeWorkspaceTool(
      'check_port',
      JSON.stringify({ port: busyPort, probe_http: true, http_path: '/health' }),
      { allowShell: false }
    )
    assert.equal(toolCheck.ok, true)
    assert.ok(toolCheck.output.includes('in_use: true'))
    assert.ok(toolCheck.output.includes('HTTP 200'))

    const toolFree = await executeWorkspaceTool(
      'find_free_port',
      JSON.stringify({ start_port: busyPort }),
      { allowShell: false }
    )
    assert.equal(toolFree.ok, true)
    assert.ok(toolFree.output.includes('port: '))

    // 安全边界：check_port 严禁探测公网或非回环主机
    const badHost = await executeWorkspaceTool(
      'check_port',
      JSON.stringify({ port: 80, host: '8.8.8.8' }),
      { allowShell: false }
    )
    assert.equal(badHost.ok, false)
    assert.ok(badHost.output.includes('仅允许本机回环地址'))

    const listening = await listLocalListeningPorts(30)
    assert.ok(Array.isArray(listening))

    const diag = await scanLocalServicesAndProxies()
    assert.ok(diag.services.length >= 10)
    assert.ok(diag.scannedAt > 0)
  } finally {
    await new Promise<void>((r) => server.close(() => r()))
  }
  console.log('[PASS] 本机端口占用、bind 试探、空闲分配、HTTP 健康与安全回环限制全部通过')

  console.log('=== [Codex + Port Tools] 2. 代理测试前本地未监听端口快速失败检测 ===')
  const deadPort = await getUnusedEphemeralPort()
  const proxyRes = await testProxyConnection({ mode: 'custom', url: `http://127.0.0.1:${deadPort}` })
  assert.equal(proxyRes.ok, false)
  assert.ok(proxyRes.message.includes('未处于监听状态'), `unexpected proxy msg: ${proxyRes.message}`)
  console.log('[PASS] 本地代理未启动时在毫秒级给出清晰端口未监听诊断')

  console.log('=== [Codex + Port Tools] 3. 原子批量修改 multi_edit_file & 一键回滚 revert_last_edit ===')
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'momo-codex-'))
  try {
    const targetFile = path.join(tmpDir, 'demo.ts')
    const initialText = 'const a = 1\nconst b = 2\nconst price = "$10"\n'
    await fs.writeFile(targetFile, initialText, 'utf-8')

    // 原子失败测试：第 2 处不匹配时，第 1 处绝不落盘
    const failEdit = await executeWorkspaceTool(
      'multi_edit_file',
      JSON.stringify({
        path: 'demo.ts',
        edits: [
          { old_text: 'const a = 1', new_text: 'const a = 100' },
          { old_text: 'NON_EXISTENT_LINE', new_text: 'broken' }
        ]
      }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(failEdit.ok, false)
    assert.equal(await fs.readFile(targetFile, 'utf-8'), initialText, 'atomic failure must leave file unchanged')

    // 原子成功测试（含 $& / $$ 特殊字符保护）
    const okEdit = await executeWorkspaceTool(
      'multi_edit_file',
      JSON.stringify({
        path: 'demo.ts',
        edits: [
          { old_text: 'const a = 1', new_text: 'const a = 42' },
          { old_text: 'const price = "$10"', new_text: 'const price = "$& $$99"' }
        ]
      }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(okEdit.ok, true)
    const afterEdit = await fs.readFile(targetFile, 'utf-8')
    assert.ok(afterEdit.includes('const a = 42'))
    assert.ok(afterEdit.includes('const price = "$& $$99"'))

    // 一键回滚测试：精准还原 initialText
    const reverted = await executeWorkspaceTool(
      'revert_last_edit',
      JSON.stringify({ path: 'demo.ts' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(reverted.ok, true)
    assert.equal(await fs.readFile(targetFile, 'utf-8'), initialText)

    // 新建文件回滚测试：安全移除新建文件
    const created = await executeWorkspaceTool(
      'write_file',
      JSON.stringify({ path: 'temp_new.txt', content: 'hello' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(created.ok, true)
    const revertNew = await executeWorkspaceTool(
      'revert_last_edit',
      JSON.stringify({ path: 'temp_new.txt' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(revertNew.ok, true)
    const stillExists = await fs
      .stat(path.join(tmpDir, 'temp_new.txt'))
      .then(() => true)
      .catch(() => false)
    assert.equal(stillExists, false, 'reverting brand-new file should remove it cleanly')
    console.log('[PASS] multi_edit_file 原子事务保护与 revert_last_edit 快照回滚通过')

    console.log('=== [Codex + Port Tools] 4. 只读 git_inspect 与工作区 AGENTS.md 自动发现 ===')
    execFileSync('git', ['init'], { cwd: tmpDir, windowsHide: true })
    execFileSync('git', ['config', 'user.email', 'test@momo.local'], { cwd: tmpDir, windowsHide: true })
    execFileSync('git', ['config', 'user.name', 'MoMo Tester'], { cwd: tmpDir, windowsHide: true })
    await fs.writeFile(
      path.join(tmpDir, 'AGENTS.md'),
      '# Workspace Rules\nAlways check ports before starting dev server.',
      'utf-8'
    )
    execFileSync('git', ['add', '.'], { cwd: tmpDir, windowsHide: true })
    execFileSync('git', ['commit', '-m', 'init workspace'], { cwd: tmpDir, windowsHide: true })
    await fs.writeFile(targetFile, `${initialText}// modified line\n`, 'utf-8')

    const gitStatus = await executeWorkspaceTool(
      'git_inspect',
      JSON.stringify({ action: 'status' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(gitStatus.ok, true)
    assert.ok(gitStatus.output.includes('demo.ts'))

    const gitDiff = await executeWorkspaceTool(
      'git_inspect',
      JSON.stringify({ action: 'diff', path: 'demo.ts' }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(gitDiff.ok, true)
    assert.ok(gitDiff.output.includes('+// modified line'))

    const gitLog = await executeWorkspaceTool(
      'git_inspect',
      JSON.stringify({ action: 'log', limit: 5 }),
      { workspacePaths: [tmpDir], allowShell: false }
    )
    assert.equal(gitLog.ok, true)
    assert.ok(gitLog.output.includes('init workspace'))

    invalidateWorkspaceTreeCache()
    const envPrompt = await buildDynamicEnvironmentPrompt({
      workspacePaths: [tmpDir],
      toolsEnabled: true,
      allowShell: false
    })
    assert.ok(envPrompt.includes('AGENTS.md'), 'must auto-discover AGENTS.md in workspace')
    assert.ok(envPrompt.includes('Always check ports before starting dev server'))
    assert.ok(envPrompt.includes('check_port'))
    assert.ok(envPrompt.includes('multi_edit_file'))
    assert.ok(envPrompt.includes('git_inspect'))

    // 验证工具安全分级
    assert.equal(READ_ONLY_OR_SAFE_TOOLS.has('check_port'), true)
    assert.equal(READ_ONLY_OR_SAFE_TOOLS.has('find_free_port'), true)
    assert.equal(READ_ONLY_OR_SAFE_TOOLS.has('list_listening_ports'), true)
    assert.equal(READ_ONLY_OR_SAFE_TOOLS.has('git_inspect'), true)
    assert.equal(HIGH_RISK_TOOLS.has('multi_edit_file'), true)
    assert.equal(HIGH_RISK_TOOLS.has('revert_last_edit'), true)
    console.log('[PASS] git_inspect 只读 Git 检视、AGENTS.md 自动注入与工具分级校验通过')
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }

  console.log('\n🎉 ALL CODEX & PORT DIAGNOSTICS TESTS PASSED!')
}

void main()
