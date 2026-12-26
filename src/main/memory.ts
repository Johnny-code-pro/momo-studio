import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const MAX_MEMORY_INJECT_CHARS = 3000

let customMemoryRootDir: string | null = null

/** 仅用于自动化测试覆写记忆存储根目录 */
export function setMemoryRootDirForTest(dir: string | null): void {
  customMemoryRootDir = dir
}

function resolveMemoryRootDir(): string {
  if (customMemoryRootDir) return customMemoryRootDir

  try {
    // 动态获取 Electron userData，兼容纯 Node 测试环境（tsx）
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { app?: { getPath?: (name: string) => string } }
    if (electron?.app && typeof electron.app.getPath === 'function') {
      return path.join(electron.app.getPath('userData'), 'memories')
    }
  } catch {
    // 非 Electron 环境降级到用户目录
  }

  return path.join(os.homedir(), '.momo-studio-memories')
}

function sanitizeAssistantId(assistantId: string): string {
  const cleaned = assistantId.replace(/[^a-zA-Z0-9_-]/g, '_')
  return cleaned || 'default'
}

export function getAssistantMemoryFilePath(assistantId: string): string {
  return path.join(resolveMemoryRootDir(), sanitizeAssistantId(assistantId), 'MEMORY.md')
}

/** 读取指定助手的 MEMORY.md（若不存在则自动创建空文件） */
export async function readAssistantMemory(assistantId: string): Promise<{
  filePath: string
  content: string
  totalChars: number
  truncated: boolean
}> {
  const filePath = getAssistantMemoryFilePath(assistantId)
  await fs.mkdir(path.dirname(filePath), { recursive: true })

  let raw = ''
  try {
    raw = await fs.readFile(filePath, 'utf-8')
  } catch {
    await fs.writeFile(filePath, '', 'utf-8')
    raw = ''
  }

  const trimmed = raw.trim()
  const totalChars = trimmed.length
  const truncated = totalChars > MAX_MEMORY_INJECT_CHARS
  const content = truncated ? trimmed.slice(0, MAX_MEMORY_INJECT_CHARS) : trimmed

  return { filePath, content, totalChars, truncated }
}

const CAPABILITY_BOUNDARY_RE =
  /(?:没有联网|无法联网|无法访问互联网|不能联网|不能上网|未开启联网|没有网络(?:访问)?能力|不具备联网|no internet|cannot browse|without web access|web_search\s*未开启)/i

/** 过滤禁止写入长期记忆的“临时工具能力边界”条目，防止单次开关状态污染后续所有会话 */
function stripCapabilityBoundaryLines(raw: string): { filtered: string; strippedCount: number } {
  const lines = raw.replace(/\r\n/g, '\n').split('\n')
  const kept: string[] = []
  let strippedCount = 0
  for (const line of lines) {
    if (CAPABILITY_BOUNDARY_RE.test(line)) {
      strippedCount += 1
      continue
    }
    kept.push(line)
  }
  return {
    filtered: kept.join('\n').replace(/\n{3,}/g, '\n\n').trim(),
    strippedCount
  }
}

/** 覆盖写入指定助手的 MEMORY.md（全文覆盖而非追加，防止无限膨胀） */
export async function writeAssistantMemory(
  assistantId: string,
  newContent: string
): Promise<{ filePath: string; chars: number; warning?: string }> {
  const filePath = getAssistantMemoryFilePath(assistantId)
  await fs.mkdir(path.dirname(filePath), { recursive: true })

  const { filtered: cleaned, strippedCount } = stripCapabilityBoundaryLines(newContent)
  await fs.writeFile(filePath, cleaned ? `${cleaned}\n` : '', 'utf-8')

  const warnings: string[] = []
  if (strippedCount > 0) {
    warnings.push(
      `已自动过滤 ${strippedCount} 条涉及临时能力边界（如联网/工具开关状态）的条目，长期记忆仅应记录用户的持久偏好与项目事实。`
    )
  }
  if (cleaned.length > MAX_MEMORY_INJECT_CHARS) {
    warnings.push(
      `注意：当前记忆共 ${cleaned.length} 字，超过 ${MAX_MEMORY_INJECT_CHARS} 字注入上限，下次请精简合并旧条目。`
    )
  }

  return {
    filePath,
    chars: cleaned.length,
    warning: warnings.length > 0 ? warnings.join(' ') : undefined
  }
}

export async function buildMemoryPromptSection(assistantId: string): Promise<string> {
  const mem = await readAssistantMemory(assistantId)
  if (!mem.content) {
    return [
      '---',
      '【你的长期记忆（MEMORY.md）】',
      '（当前为空。当用户告知长期偏好、回答格式要求、重要事实或项目关键结论时，请主动调用 update_memory 工具保存；严禁将“当前能否联网/有无工具”等临时能力边界写入长期记忆。）',
      '---'
    ].join('\n')
  }

  const lines = [
    '---',
    '【你的长期记忆（MEMORY.md）】',
    mem.content
  ]
  if (mem.truncated) {
    lines.push(
      `\n（提示：记忆原文共 ${mem.totalChars} 字，已截断至前 ${MAX_MEMORY_INJECT_CHARS} 字，请择机调用 update_memory 精简旧记忆。）`
    )
  }
  lines.push('---')
  return lines.join('\n')
}
