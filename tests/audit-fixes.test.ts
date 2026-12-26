import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildDynamicEnvironmentPrompt } from '../src/main/envContext'
import { parseSkillMarkdown } from '../src/main/ipc/skills'
import { readAssistantMemory, setMemoryRootDirForTest, writeAssistantMemory } from '../src/main/memory'
import { formatFriendlyError } from '../src/utils/errorMessages'
import {
  getProviderImageModels,
  isEmbeddingOrRerankModel,
  PROVIDER_PRESETS
} from '../src/utils/providerPresets'

async function main(): Promise<void> {
  console.log('=== [Audit Regression] 1. 服务商预设去污染校验 (P1-1 / P1-2) ===')
  const deepseek = PROVIDER_PRESETS.find((p) => p.key === 'deepseek')
  assert.ok(deepseek, 'DeepSeek preset must exist')
  assert.deepEqual(deepseek.models, ['deepseek-chat', 'deepseek-reasoner'])
  for (const preset of PROVIDER_PRESETS) {
    for (const model of preset.models) {
      assert.equal(
        isEmbeddingOrRerankModel(model),
        false,
        `Preset ${preset.name} should not contain embedding/rerank model: ${model}`
      )
    }
  }
  assert.equal(isEmbeddingOrRerankModel('text-embedding-3-small'), true)
  assert.equal(isEmbeddingOrRerankModel('BAAI/bge-m3'), true)
  assert.equal(isEmbeddingOrRerankModel('nomic-embed-text'), true)
  assert.equal(isEmbeddingOrRerankModel('deepseek-chat'), false)
  console.log('[PASS] DeepSeek 仅保留 2 个真实官方模型，全预设零向量模型污染')

  console.log('=== [Audit Regression] 2. 绘画页服务商与模型匹配校验 (P1-3) ===')
  assert.deepEqual(
    getProviderImageModels({
      id: 'ollama',
      name: 'Ollama 本地',
      type: 'ollama',
      baseURL: 'http://localhost:11434/v1',
      apiKey: '',
      models: []
    }),
    []
  )
  assert.deepEqual(
    getProviderImageModels({
      id: 'ds',
      name: 'DeepSeek',
      type: 'openai-compatible',
      baseURL: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
      models: ['deepseek-chat', 'deepseek-reasoner']
    }),
    []
  )
  const sfImages = getProviderImageModels({
    id: 'sf',
    name: '硅基流动 SiliconFlow',
    type: 'openai-compatible',
    baseURL: 'https://api.siliconflow.cn/v1',
    apiKey: 'sk-test',
    models: ['deepseek-ai/DeepSeek-V3']
  })
  assert.ok(sfImages.includes('black-forest-labs/FLUX.1-schnell'))
  console.log('[PASS] 绘画页自动跳过空 Ollama / 非生图服务商，准确匹配出图模型')

  console.log('=== [Audit Regression] 3. 联网开关与系统提示词同源 + 长期记忆防污染 (P1-8) ===')
  const envPromptOff = await buildDynamicEnvironmentPrompt({
    workspacePaths: [os.tmpdir()],
    toolsEnabled: true,
    allowShell: false,
    webSearchEnabled: false,
    injectedToolNames: ['update_memory', 'create_ppt', 'list_dir', 'read_file']
  })
  assert.ok(envPromptOff.includes('联网搜索开关：已关闭'))
  assert.ok(!envPromptOff.includes('web_search（实时联网搜索）'))
  assert.ok(envPromptOff.includes('create_ppt'))

  const tempMemRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'momo-audit-mem-'))
  try {
    setMemoryRootDirForTest(tempMemRoot)
    const writeRes = await writeAssistantMemory(
      'asst_audit',
      '- 用户喜欢用 Markdown 表格总结\n- 本助手没有联网能力，无法访问互联网\n- 项目使用 Electron 33'
    )
    assert.ok(writeRes.warning?.includes('过滤 1 条'))
    const readBack = await readAssistantMemory('asst_audit')
    assert.ok(readBack.content.includes('Markdown 表格总结'))
    assert.ok(readBack.content.includes('Electron 33'))
    assert.ok(!readBack.content.includes('没有联网能力'))
  } finally {
    setMemoryRootDirForTest(null)
    fs.rmSync(tempMemRoot, { recursive: true, force: true })
  }
  console.log('[PASS] 提示词与真实注入工具集同源；长期记忆自动拦截能力边界污染')

  console.log('=== [Audit Regression] 4. YAML 多行折叠块与关键词剥离 (P2-3) ===')
  const sampleSkill = [
    '---',
    'name: academic-paper-reviewer',
    'description: >-',
    '  Multi-perspective academic paper review with dynamic personas.',
    '  Triggers on: review paper, peer review, 審查論文, 논문 심사',
    '---',
    '# Body',
    'Content here.'
  ].join('\n')
  const parsedSkill = parseSkillMarkdown(sampleSkill, 'fallback', 'SKILL.md')
  assert.equal(parsedSkill.name, 'academic-paper-reviewer')
  assert.ok(!parsedSkill.description.startsWith('>-'))
  assert.ok(parsedSkill.description.includes('Multi-perspective academic paper review'))
  assert.ok(!parsedSkill.description.includes('논문 심사'))
  assert.ok(parsedSkill.keywords?.includes('review paper'))
  assert.ok(parsedSkill.keywords?.includes('審查論文'))
  console.log('[PASS] YAML frontmatter >- 多行折叠块解析与 keywords 独立标签拆分通过')

  console.log('=== [Audit Regression] 5. 错误信息中文化映射 (P1-11) ===')
  const e1 = formatFriendlyError('fetch failed')
  assert.ok(e1.summary.includes('网络请求失败'))
  assert.equal(e1.detail, 'fetch failed')
  const e2 = formatFriendlyError('MCP error -32000: Connection closed')
  assert.ok(e2.summary.includes('MCP 服务连接已断开'))
  const e3 = formatFriendlyError('404 Not Found - @modelcontextprotocol/server-fetch is not in this registry')
  assert.ok(e3.summary.includes('404'))
  console.log('[PASS] 底层英文报错统一映射为中文建议并保留原始详情')

  console.log('=== [Audit Regression] 6. Preload ↔ Main IPC 通道全对齐检查 ===')
  const rootDir = path.resolve(__dirname, '..')
  const preloadSrc = fs.readFileSync(path.join(rootDir, 'src/preload/index.ts'), 'utf-8')
  const invokedChannels = new Set<string>(
    Array.from(preloadSrc.matchAll(/ipcRenderer\.invoke\(\s*'([^']+)'/g)).map((m) => m[1])
  )

  const mainFiles: string[] = []
  const collectTs = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) collectTs(full)
      else if (entry.name.endsWith('.ts')) mainFiles.push(full)
    }
  }
  collectTs(path.join(rootDir, 'src/main'))

  const handledChannels = new Set<string>()
  for (const file of mainFiles) {
    const content = fs.readFileSync(file, 'utf-8')
    for (const m of content.matchAll(/ipcMain\.handle\(\s*'([^']+)'/g)) {
      handledChannels.add(m[1])
    }
  }

  for (const ch of invokedChannels) {
    assert.ok(handledChannels.has(ch), `Preload invoke channel '${ch}' missing ipcMain.handle`)
  }
  for (const ch of handledChannels) {
    assert.ok(invokedChannels.has(ch), `Main handle channel '${ch}' is orphaned (not invoked in preload)`)
  }
  console.log(`[PASS] Preload 与主进程共 ${invokedChannels.size} 条 IPC 通道 100% 一一对齐，零悬空零孤儿`)

  console.log('\n🎉 ALL AUDIT FIX REGRESSION TESTS PASSED!')
}

void main()
