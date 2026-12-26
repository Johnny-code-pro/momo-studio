import { dialog, ipcMain } from 'electron'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ImportedSkillPayload } from '../../types'

/**
 * 提取 YAML frontmatter 标量字段，完整支持单行值、引号值以及多行折叠/保留块（>、>-、|、|-）。
 */
function parseYamlFrontmatter(fm: string): Record<string, string> {
  const fields: Record<string, string> = {}
  const lines = fm.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const match = /^([a-zA-Z0-9_-]+):\s*(.*)$/.exec(lines[i])
    if (!match) continue
    const key = match[1].toLowerCase()
    const rest = match[2].trim()

    if (/^[>|][+-]?$/.test(rest)) {
      const isFolded = rest.startsWith('>')
      const blockLines: string[] = []
      let baseIndent: number | null = null
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1]
        if (nextLine.trim() === '') {
          blockLines.push('')
          i++
          continue
        }
        const indentMatch = /^(\s+)/.exec(nextLine)
        if (!indentMatch) break
        const indent = indentMatch[1].length
        if (baseIndent === null) baseIndent = indent
        if (indent < baseIndent) break
        blockLines.push(nextLine.slice(baseIndent))
        i++
      }
      const joined = isFolded
        ? blockLines
            .join('\n')
            .replace(/\n{2,}/g, '\u0000')
            .replace(/\n/g, ' ')
            .replace(/\u0000/g, '\n')
            .replace(/\s+/g, ' ')
            .trim()
        : blockLines.join('\n').trim()
      fields[key] = joined
    } else if (rest === '') {
      // 可能是多行隐式续行或列表
      const blockLines: string[] = []
      while (i + 1 < lines.length) {
        const nextLine = lines[i + 1]
        if (!/^\s+/.test(nextLine)) break
        blockLines.push(nextLine.trim().replace(/^-\s*/, ''))
        i++
      }
      fields[key] = blockLines.join(', ').trim()
    } else {
      fields[key] = rest.replace(/^['"]|['"]$/g, '').trim()
    }
  }

  return fields
}

/** 从冗长描述中剥离触发词列表（Triggers on / Trigger keywords），分别返回简洁摘要与标签数组 */
function splitDescriptionAndKeywords(
  rawDesc: string,
  extraKeywordsRaw?: string
): { description: string; keywords: string[] } {
  const keywordsSet = new Set<string>()
  let desc = rawDesc.replace(/\s+/g, ' ').trim()

  const triggerMatch = /(?:Triggers?\s+on|Trigger\s+keywords?|触发词)\s*[:：]\s*(.+)$/i.exec(desc)
  if (triggerMatch) {
    desc = desc.slice(0, triggerMatch.index).replace(/[。.；;,\s]+$/, '').trim()
    for (const kw of triggerMatch[1].split(/[,，、;；|]+/)) {
      const cleaned = kw.trim().replace(/^[`'"]+|[`'".。]+$/g, '')
      if (cleaned && cleaned.length <= 40) keywordsSet.add(cleaned)
    }
  }

  if (extraKeywordsRaw) {
    for (const kw of extraKeywordsRaw.replace(/^\[|\]$/g, '').split(/[,，、;；|]+/)) {
      const cleaned = kw.trim().replace(/^[`'"]+|[`'"]+$/g, '')
      if (cleaned && cleaned.length <= 40) keywordsSet.add(cleaned)
    }
  }

  if (desc.length > 150) {
    const cut = desc.slice(0, 150)
    const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('. '), cut.lastIndexOf('；'))
    desc = lastStop >= 45 ? cut.slice(0, lastStop + 1).trim() : `${cut.trim()}…`
  }

  return {
    description: desc,
    keywords: Array.from(keywordsSet).slice(0, 12)
  }
}

/**
 * 解析标准 SKILL.md（支持 YAML frontmatter 的多行折叠块 >- / |、keywords 剥离与正文 Markdown）
 */
export function parseSkillMarkdown(raw: string, fallbackName: string, sourcePath: string): ImportedSkillPayload {
  const normalized = raw.replace(/\r\n/g, '\n').trim()
  let name = fallbackName
  let rawDescription = ''
  let extraKeywords = ''
  let content = normalized

  const fmMatch = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(normalized)
  if (fmMatch) {
    const fields = parseYamlFrontmatter(fmMatch[1])
    content = fmMatch[2].trim()
    if (fields.name) name = fields.name
    if (fields.description) rawDescription = fields.description
    if (fields.keywords || fields.tags) {
      extraKeywords = [fields.keywords, fields.tags].filter(Boolean).join(',')
    }
  }

  const { description: parsedDesc, keywords } = splitDescriptionAndKeywords(
    rawDescription,
    extraKeywords
  )
  let description = parsedDesc

  if (!description || /^[>|][+-]?$/.test(description)) {
    const firstNonEmpty = content
      .split('\n')
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find((l) => l.length > 0 && !l.startsWith('---'))
    description = (firstNonEmpty || name).slice(0, 120)
  }

  return {
    name,
    description,
    content,
    ...(keywords.length > 0 ? { keywords } : {}),
    sourcePath
  }
}

async function collectSkillFilesInDir(dirPath: string): Promise<ImportedSkillPayload[]> {
  const results: ImportedSkillPayload[] = []
  const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => [])

  for (const entry of entries) {
    const full = path.join(dirPath, entry.name)
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      const raw = await fs.readFile(full, 'utf-8').catch(() => '')
      if (raw.trim()) {
        const base = entry.name.toLowerCase() === 'skill.md'
          ? path.basename(dirPath)
          : path.basename(entry.name, '.md')
        results.push(parseSkillMarkdown(raw, base, full))
      }
    } else if (entry.isDirectory()) {
      const nestedSkill = path.join(full, 'SKILL.md')
      const raw = await fs.readFile(nestedSkill, 'utf-8').catch(() => '')
      if (raw.trim()) {
        results.push(parseSkillMarkdown(raw, entry.name, nestedSkill))
      }
    }
  }
  return results
}

export function registerSkillIpcHandlers(): void {
  ipcMain.handle('skills:importFiles', async (): Promise<ImportedSkillPayload[]> => {
    const picked = await dialog.showOpenDialog({
      title: '导入 SKILL.md 技能文件（支持多选）',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Skill Markdown (*.md)', extensions: ['md'] }]
    })
    if (picked.canceled || picked.filePaths.length === 0) return []

    const list: ImportedSkillPayload[] = []
    for (const filePath of picked.filePaths) {
      const raw = await fs.readFile(filePath, 'utf-8').catch(() => '')
      if (!raw.trim()) continue
      const fileName = path.basename(filePath)
      const fallback =
        fileName.toLowerCase() === 'skill.md'
          ? path.basename(path.dirname(filePath))
          : path.basename(fileName, path.extname(fileName))
      list.push(parseSkillMarkdown(raw, fallback, filePath))
    }
    return list
  })

  ipcMain.handle(
    'skills:scanDirectory',
    async (_event, dirPath?: string): Promise<ImportedSkillPayload[]> => {
      let targetDir = dirPath?.trim()
      if (!targetDir) {
        const defaultAgentsSkills = path.join(os.homedir(), '.agents', 'skills')
        const exists = await fs.stat(defaultAgentsSkills).then((s) => s.isDirectory()).catch(() => false)
        if (exists) {
          targetDir = defaultAgentsSkills
        } else {
          const picked = await dialog.showOpenDialog({
            title: '选择包含 SKILL.md 的技能目录',
            properties: ['openDirectory']
          })
          if (picked.canceled || picked.filePaths.length === 0) return []
          targetDir = picked.filePaths[0]
        }
      }
      return await collectSkillFilesInDir(targetDir)
    }
  )

  ipcMain.handle(
    'dialog:exportMarkdown',
    async (_event, defaultFileName: string, content: string): Promise<string | null> => {
      const saved = await dialog.showSaveDialog({
        title: '导出对话为 Markdown',
        defaultPath: `${defaultFileName.replace(/[\\/:*?"<>|]/g, '_') || 'conversation'}.md`,
        filters: [{ name: 'Markdown 文件', extensions: ['md'] }]
      })
      if (saved.canceled || !saved.filePath) return null
      await fs.writeFile(saved.filePath, content, 'utf-8')
      return saved.filePath
    }
  )
}
