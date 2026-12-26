import type { ChatMessageInput, Message } from '../types'

export const DEFAULT_TOPIC_TITLE = '新话题'

/**
 * 严格遵循项目宪法第 4 条：
 * messages = [当前助手 system prompt] + [该话题（最后一个上下文分隔线之后）最近 contextCount 条非空消息]（默认 40 条）。
 * 支持多模态图片（images）和文档附件文本拼接。
 */
export function buildContextMessages(
  systemPrompt: string,
  topicMessages: Message[],
  contextCount = 40,
  excludeMessageId?: string
): ChatMessageInput[] {
  const limit = Math.max(1, Math.floor(Number.isFinite(contextCount) ? contextCount : 40))

  // 若存在「清除上下文」分隔线，仅发送最后一条分隔线之后的消息
  let lastDividerIdx = -1
  for (let i = topicMessages.length - 1; i >= 0; i--) {
    if (topicMessages[i].isDivider) {
      lastDividerIdx = i
      break
    }
  }
  const activeSlice = lastDividerIdx >= 0 ? topicMessages.slice(lastDividerIdx + 1) : topicMessages

  const validHistory = activeSlice
    .filter((msg) => {
      if (excludeMessageId && msg.id === excludeMessageId) return false
      if (msg.isDivider) return false
      if (msg.role !== 'user' && msg.role !== 'assistant') return false
      if (msg.status === 'error') return false
      const hasAtt = Array.isArray(msg.attachments) && msg.attachments.length > 0
      return msg.content.trim().length > 0 || hasAtt
    })
    .slice(-limit)
    .map<ChatMessageInput>((msg) => {
      let textContent = msg.content
      const images: string[] = []

      if (msg.role === 'user' && Array.isArray(msg.attachments) && msg.attachments.length > 0) {
        const docBlocks: string[] = []
        for (const att of msg.attachments) {
          if (att.kind === 'image' && att.dataUrl) {
            images.push(att.dataUrl)
          } else if (att.kind === 'document' && att.textContent) {
            docBlocks.push(`[附件文档：${att.name}]\n${att.textContent}`)
          }
        }
        if (docBlocks.length > 0) {
          textContent = `${textContent.trim()}\n\n${docBlocks.join('\n\n')}`.trim()
        }
      }

      return {
        role: msg.role === 'user' ? 'user' : 'assistant',
        content: textContent,
        ...(images.length > 0 ? { images } : {})
      }
    })

  const trimmedSystem = systemPrompt.trim()
  if (trimmedSystem.length > 0) {
    return [{ role: 'system', content: trimmedSystem }, ...validHistory]
  }
  return validHistory
}

/**
 * 取首条用户消息前 20 字作为话题标题（不额外消耗模型额度）。
 */
export function deriveTopicTitle(userContent: string): string {
  const normalized = userContent.replace(/\s+/g, ' ').trim()
  if (!normalized) return DEFAULT_TOPIC_TITLE
  const chars = Array.from(normalized)
  if (chars.length <= 20) return normalized
  return `${chars.slice(0, 20).join('')}…`
}
