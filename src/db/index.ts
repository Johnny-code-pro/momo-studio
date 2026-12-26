import Dexie, { type Table } from 'dexie'
import type {
  Assistant,
  KnowledgeBase,
  KnowledgeChunk,
  KnowledgeFile,
  Message,
  Skill,
  Topic,
  TranslateHistoryItem
} from '../types'
import { createBuiltinSkills } from '../utils/skills'

class AIStudioDB extends Dexie {
  assistants!: Table<Assistant, string>
  topics!: Table<Topic, string>
  messages!: Table<Message, string>
  knowledgeBases!: Table<KnowledgeBase, string>
  kbFiles!: Table<KnowledgeFile, string>
  chunks!: Table<KnowledgeChunk, string>
  skills!: Table<Skill, string>
  translateHistory!: Table<TranslateHistoryItem, string>

  constructor() {
    super('ai_studio_desktop_db')
    this.version(1).stores({
      assistants: 'id, name, providerId',
      topics: 'id, assistantId, updatedAt, createdAt',
      messages: 'id, topicId, createdAt, status'
    })

    // Phase 2 平滑迁移：保留全部旧数据，为已有助手补齐工具开关默认值
    this.version(2)
      .stores({
        assistants: 'id, name, providerId',
        topics: 'id, assistantId, updatedAt, createdAt',
        messages: 'id, topicId, createdAt, status'
      })
      .upgrade(async (tx) => {
        await tx
          .table('assistants')
          .toCollection()
          .modify((assistant: Assistant) => {
            if (assistant.toolsEnabled === undefined) assistant.toolsEnabled = false
            if (assistant.allowShell === undefined) assistant.allowShell = false
            if (assistant.workspacePath === undefined) assistant.workspacePath = ''
          })
      })

    // Phase 3 平滑迁移：新增知识库与 chunks 表
    this.version(3)
      .stores({
        assistants: 'id, name, providerId',
        topics: 'id, assistantId, updatedAt, createdAt',
        messages: 'id, topicId, createdAt, status',
        knowledgeBases: 'id, name, createdAt, updatedAt',
        kbFiles: 'id, kbId, fileName, createdAt',
        chunks: 'id, kbId, sourceFile, [kbId+sourceFile]'
      })
      .upgrade(async (tx) => {
        await tx
          .table('assistants')
          .toCollection()
          .modify((assistant: Assistant) => {
            if (assistant.kbEnabled === undefined) assistant.kbEnabled = false
            if (!Array.isArray(assistant.kbIds)) assistant.kbIds = []
            if (assistant.kbTopK === undefined) assistant.kbTopK = 5
          })
      })

    // Phase 4 平滑迁移：新增 skills 表
    this.version(4)
      .stores({
        assistants: 'id, name, providerId',
        topics: 'id, assistantId, updatedAt, createdAt',
        messages: 'id, topicId, createdAt, status',
        knowledgeBases: 'id, name, createdAt, updatedAt',
        kbFiles: 'id, kbId, fileName, createdAt',
        chunks: 'id, kbId, sourceFile, [kbId+sourceFile]',
        skills: 'id, name, createdAt, updatedAt'
      })
      .upgrade(async (tx) => {
        await tx
          .table('assistants')
          .toCollection()
          .modify((assistant: Assistant) => {
            if (!Array.isArray(assistant.mcpServerIds)) assistant.mcpServerIds = []
            if (!Array.isArray(assistant.skillIds)) assistant.skillIds = []
          })
      })

    // Phase 5 平滑迁移：迁移 workspacePath -> workspacePaths，默认上下文数调优为 40
    this.version(5)
      .stores({
        assistants: 'id, name, providerId',
        topics: 'id, assistantId, updatedAt, createdAt',
        messages: 'id, topicId, createdAt, status',
        knowledgeBases: 'id, name, createdAt, updatedAt',
        kbFiles: 'id, kbId, fileName, createdAt',
        chunks: 'id, kbId, sourceFile, [kbId+sourceFile]',
        skills: 'id, name, createdAt, updatedAt'
      })
      .upgrade(async (tx) => {
        await tx
          .table('assistants')
          .toCollection()
          .modify((assistant: Assistant) => {
            if (!Array.isArray(assistant.workspacePaths)) {
              assistant.workspacePaths = assistant.workspacePath?.trim()
                ? [assistant.workspacePath.trim()]
                : []
            }
            if (!assistant.contextCount || assistant.contextCount === 15) {
              assistant.contextCount = 40
            }
          })
      })

    // Phase 6 平滑迁移（CherryStudio 复刻 + UI 焕新）：保留全部历史数据，新增 translateHistory 表
    this.version(6).stores({
      assistants: 'id, name, providerId',
      topics: 'id, assistantId, updatedAt, createdAt',
      messages: 'id, topicId, createdAt, status',
      knowledgeBases: 'id, name, createdAt, updatedAt',
      kbFiles: 'id, kbId, fileName, createdAt',
      chunks: 'id, kbId, sourceFile, [kbId+sourceFile]',
      skills: 'id, name, createdAt, updatedAt',
      translateHistory: 'id, createdAt'
    })
  }
}

export const db = new AIStudioDB()

export async function ensureBuiltinSkillsSeeded(): Promise<void> {
  const count = await db.skills.count()
  if (count > 0) return
  await db.skills.bulkPut(createBuiltinSkills())
}

export async function recoverInterruptedStreams(): Promise<void> {
  const stale = await db.messages.where('status').equals('streaming').toArray()
  if (stale.length === 0) return
  await db.transaction('rw', db.messages, async () => {
    for (const msg of stale) {
      const cleanedTools = msg.toolEvents?.map((te) =>
        te.status === 'running'
          ? { ...te, status: 'error' as const, result: '应用关闭导致执行中断' }
          : te
      )
      await db.messages.update(msg.id, {
        status: 'stopped',
        ...(cleanedTools ? { toolEvents: cleanedTools } : {})
      })
    }
  })
}
