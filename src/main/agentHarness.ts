import type OpenAI from 'openai'
import type { AgentPlan, PlanStep, PlanStepStatus } from '../types'

export interface RepairedJsonResult {
  ok: boolean
  parsed: Record<string, unknown>
  repaired: boolean
  normalizedJson: string
  error?: string
}

/**
 * 轻量 JSON 参数容错修复器：
 * 救活中转站与中端模型在 tool_calls.arguments 中常见的格式毛病（Markdown 代码块包裹、字符串内未转义换行、末尾多余逗号、尾部杂字符）。
 */
export function repairToolArgumentsJson(raw: string | undefined | null): RepairedJsonResult {
  const input = (raw ?? '').trim()
  if (!input) {
    return { ok: true, parsed: {}, repaired: false, normalizedJson: '{}' }
  }

  // 1. 直接解析（正常路径零开销）
  try {
    const val = JSON.parse(input) as unknown
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return {
        ok: true,
        parsed: val as Record<string, unknown>,
        repaired: false,
        normalizedJson: JSON.stringify(val)
      }
    }
  } catch {
    // 进入容错修复路径
  }

  let candidate = input

  // 2. 剥离 ```json ... ``` 包裹
  const fenceMatch = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(candidate)
  if (fenceMatch) {
    candidate = fenceMatch[1].trim()
  }

  // 3. 截取最外层 { ... }（防止模型在 JSON 前后多吐解释文本）
  const firstBrace = candidate.indexOf('{')
  const lastBrace = candidate.lastIndexOf('}')
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    candidate = candidate.slice(firstBrace, lastBrace + 1)
  }

  // 4. 转义字符串字面量内部裸露的换行/回车/制表符
  candidate = escapeRawControlCharsInJsonStrings(candidate)

  // 5. 清理对象或数组闭合前的尾随逗号
  candidate = candidate.replace(/,\s*([}\]])/g, '$1')

  try {
    const val = JSON.parse(candidate) as unknown
    if (val && typeof val === 'object' && !Array.isArray(val)) {
      return {
        ok: true,
        parsed: val as Record<string, unknown>,
        repaired: true,
        normalizedJson: JSON.stringify(val)
      }
    }
  } catch {
    // 继续尝试补全未闭合括号
  }

  // 6. 尝试补齐截断的闭合引号/大括号（流式偶发丢尾时救回核心参数）
  const autoClosed = tryCloseTruncatedJsonObject(candidate)
  if (autoClosed) {
    try {
      const val = JSON.parse(autoClosed) as unknown
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        return {
          ok: true,
          parsed: val as Record<string, unknown>,
          repaired: true,
          normalizedJson: JSON.stringify(val)
        }
      }
    } catch {
      // fall through
    }
  }

  return {
    ok: false,
    parsed: {},
    repaired: false,
    normalizedJson: input,
    error: '工具参数 JSON 格式无效，请输出严格合法的 JSON 对象（确保双引号与换行正确转义）。'
  }
}

function escapeRawControlCharsInJsonStrings(text: string): string {
  let out = ''
  let inString = false
  let escaped = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) {
        out += ch
        escaped = false
      } else if (ch === '\\') {
        out += ch
        escaped = true
      } else if (ch === '"') {
        out += ch
        inString = false
      } else if (ch === '\n') {
        out += '\\n'
      } else if (ch === '\r') {
        out += '\\r'
      } else if (ch === '\t') {
        out += '\\t'
      } else {
        out += ch
      }
    } else {
      if (ch === '"') inString = true
      out += ch
    }
  }
  return out
}

function tryCloseTruncatedJsonObject(text: string): string | null {
  if (!text.startsWith('{')) return null
  let inString = false
  let escaped = false
  const stack: string[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inString) {
      if (escaped) escaped = false
      else if (ch === '\\') escaped = true
      else if (ch === '"') inString = false
    } else {
      if (ch === '"') inString = true
      else if (ch === '{') stack.push('}')
      else if (ch === '[') stack.push(']')
      else if (ch === '}' || ch === ']') {
        if (stack[stack.length - 1] === ch) stack.pop()
      }
    }
  }
  if (!inString && stack.length === 0) return null
  let fixed = text
  if (inString) fixed += '"'
  fixed = fixed.replace(/,\s*$/, '')
  while (stack.length > 0) {
    fixed += stack.pop()
  }
  return fixed
}

/**
 * 死循环检测与战术纠偏守卫：
 * 当模型连续用相同参数或连续在同一个工具上失败 2 次及以上时，注入清晰的自纠建议，打破原地打转。
 */
export class AgentLoopGuard {
  private lastSignature = ''
  private repeatCount = 0
  private consecutiveErrorByTool = new Map<string, number>()

  record(toolName: string, normalizedArgs: string, ok: boolean): string | null {
    const sig = `${toolName}::${normalizedArgs}`
    if (sig === this.lastSignature) {
      this.repeatCount += 1
    } else {
      this.lastSignature = sig
      this.repeatCount = 1
    }

    if (ok) {
      this.consecutiveErrorByTool.set(toolName, 0)
      if (this.repeatCount >= 3) {
        return `[系统纠偏] 你已连续 ${this.repeatCount} 次使用完全相同参数调用 ${toolName}，请推进下一步或直接总结结果，不要重复同一查询。`
      }
      return null
    }

    const errCount = (this.consecutiveErrorByTool.get(toolName) ?? 0) + 1
    this.consecutiveErrorByTool.set(toolName, errCount)

    if (this.repeatCount >= 2) {
      return `[系统纠偏] ${toolName} 使用相同参数已连续失败 ${this.repeatCount} 次。请立刻改变策略（例如先 read_file 核对原文/行号、检查路径或命令语法，或改用其他工具），禁止重复相同调用。`
    }
    if (errCount >= 2) {
      return `[系统纠偏] ${toolName} 已连续出错 ${errCount} 次。请先停下核对上下文、文件内容或报错原因，再发起下一次修正后的调用。`
    }
    return null
  }
}

/**
 * 折叠较早轮次的冗长工具输出，保留高价值线索（文件路径、产出标记、退出码、首尾片段），
 * 防止 10~25 轮长工具链把上下文窗撑爆导致模型“注意力发散变笨”。
 */
export function foldBulkyToolOutput(raw: string, maxFoldedChars = 900): string {
  if (!raw || raw.length <= maxFoldedChars) return raw

  const importantLines: string[] = []
  const lines = raw.split(/\r?\n/)
  for (const line of lines) {
    if (
      /\[GENERATED_FILE\]:|\[BROWSER_SCREENSHOT\]:|退出码|exitCode|Error:|ERROR|FAIL|http:\/\/127\.0\.0\.1|http:\/\/localhost/i.test(
        line
      )
    ) {
      importantLines.push(line.trim())
      if (importantLines.length >= 6) break
    }
  }

  const headLen = Math.floor(maxFoldedChars * 0.48)
  const tailLen = Math.floor(maxFoldedChars * 0.34)
  const head = raw.slice(0, headLen).trimEnd()
  const tail = raw.slice(-tailLen).trimStart()
  const omitted = raw.length - headLen - tailLen
  const highlights =
    importantLines.length > 0 ? `\n[关键线索]\n${importantLines.join('\n')}\n` : ''

  return `${head}\n\n...[历史工具输出已智能折叠 ${omitted} 字以保持专注，如需原文可重新读取]...${highlights}\n${tail}`
}

/**
 * 对 OpenAI 协议循环消息进行轻量保鲜：
 * 始终完整保留 system、所有用户消息、以及最近 keepRecentToolMessages 条工具返回；
 * 更早的大块工具返回自动折叠，防止长链路上下文膨胀。
 */
export function compactOpenAiLoopMessages(
  messages: Array<OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }>,
  keepRecentToolMessages = 4,
  foldThresholdChars = 1100
): Array<OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }> {
  const toolIndices: number[] = []
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].role === 'tool') toolIndices.push(i)
  }
  if (toolIndices.length <= keepRecentToolMessages) return messages

  const foldCutoff = toolIndices[toolIndices.length - keepRecentToolMessages]
  return messages.map((msg, idx) => {
    if (idx < foldCutoff && msg.role === 'tool' && typeof msg.content === 'string') {
      if (msg.content.length > foldThresholdChars) {
        return {
          ...msg,
          content: foldBulkyToolOutput(msg.content, 850)
        }
      }
    }
    return msg
  })
}

/** 对 Anthropic 循环消息折叠较早轮次的大块 tool_result */
export function compactAnthropicLoopMessages(
  messages: Array<{ role: 'user' | 'assistant'; content: string | Array<Record<string, unknown>> }>,
  keepRecentToolRounds = 2,
  foldThresholdChars = 1100
): Array<{ role: 'user' | 'assistant'; content: string | Array<Record<string, unknown>> }> {
  const toolResultMsgIndices: number[] = []
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i]
    if (
      m.role === 'user' &&
      Array.isArray(m.content) &&
      m.content.some((b) => b.type === 'tool_result')
    ) {
      toolResultMsgIndices.push(i)
    }
  }
  if (toolResultMsgIndices.length <= keepRecentToolRounds) return messages
  const foldCutoff = toolResultMsgIndices[toolResultMsgIndices.length - keepRecentToolRounds]

  return messages.map((m, idx) => {
    if (idx < foldCutoff && m.role === 'user' && Array.isArray(m.content)) {
      return {
        ...m,
        content: m.content.map((block) => {
          if (
            block.type === 'tool_result' &&
            typeof block.content === 'string' &&
            block.content.length > foldThresholdChars
          ) {
            return { ...block, content: foldBulkyToolOutput(block.content, 850) }
          }
          return block
        })
      }
    }
    return m
  })
}

/** 对 Gemini 循环消息折叠较早轮次的大块 functionResponse */
export function compactGeminiLoopMessages(
  contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }>,
  keepRecentToolRounds = 2,
  foldThresholdChars = 1100
): Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> {
  const respIndices: number[] = []
  for (let i = 0; i < contents.length; i++) {
    if (contents[i].parts.some((p) => Boolean(p.functionResponse))) {
      respIndices.push(i)
    }
  }
  if (respIndices.length <= keepRecentToolRounds) return contents
  const foldCutoff = respIndices[respIndices.length - keepRecentToolRounds]

  return contents.map((c, idx) => {
    if (idx < foldCutoff && c.parts.some((p) => Boolean(p.functionResponse))) {
      return {
        ...c,
        parts: c.parts.map((part) => {
          const fr = part.functionResponse as
            | { name: string; response?: { ok?: boolean; output?: string } }
            | undefined
          if (fr?.response && typeof fr.response.output === 'string' && fr.response.output.length > foldThresholdChars) {
            return {
              ...part,
              functionResponse: {
                ...fr,
                response: {
                  ...fr.response,
                  output: foldBulkyToolOutput(fr.response.output, 850)
                }
              }
            }
          }
          return part
        })
      }
    }
    return c
  })
}

/** 规划板工具 Schema：强迫复杂任务先拆步后执行，并在 UI 实时展示进度卡片 */
export const UPDATE_PLAN_TOOL_SCHEMA: OpenAI.Chat.Completions.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'update_plan',
    description:
      '【任务规划板（免确认）】面对需要 3 步以上的复杂任务时，先调用此工具拆解清晰步骤并在每完成一步后更新状态（pending / in_progress / completed / failed），帮助保持全局专注并让用户实时看到进度。简单一问一答无需调用。',
    parameters: {
      type: 'object',
      properties: {
        goal: {
          type: 'string',
          description: '本次任务的简明总目标（1 句话）'
        },
        steps: {
          type: 'array',
          description: '有序步骤列表（建议 3~8 步）',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string', description: '步骤短 ID（如 s1, s2）' },
              title: { type: 'string', description: '步骤标题（简短可执行）' },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'completed', 'failed'],
                description: '步骤当前状态'
              },
              note: { type: 'string', description: '可选进度备注' }
            },
            required: ['title', 'status']
          }
        }
      },
      required: ['goal', 'steps']
    }
  }
}

export function parseAgentPlanArgs(parsed: Record<string, unknown>): AgentPlan | null {
  const goal = typeof parsed.goal === 'string' ? parsed.goal.trim() : ''
  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : []
  const validStatuses = new Set<PlanStepStatus>(['pending', 'in_progress', 'completed', 'failed'])

  const steps: PlanStep[] = []
  for (let i = 0; i < rawSteps.length && steps.length < 12; i++) {
    const item = rawSteps[i]
    if (!item || typeof item !== 'object') continue
    const rec = item as Record<string, unknown>
    const title = typeof rec.title === 'string' ? rec.title.trim() : ''
    if (!title) continue
    const rawStatus = typeof rec.status === 'string' ? rec.status.trim() : 'pending'
    const status: PlanStepStatus = validStatuses.has(rawStatus as PlanStepStatus)
      ? (rawStatus as PlanStepStatus)
      : rawStatus === 'done'
        ? 'completed'
        : 'pending'
    const id =
      typeof rec.id === 'string' && rec.id.trim() ? rec.id.trim() : `step_${i + 1}`
    const note = typeof rec.note === 'string' && rec.note.trim() ? rec.note.trim().slice(0, 120) : undefined
    steps.push({ id, title: title.slice(0, 120), status, ...(note ? { note } : {}) })
  }

  if (steps.length === 0) return null
  return {
    goal: goal || steps[0].title,
    steps,
    updatedAt: Date.now()
  }
}

/**
 * 顶级 Agent 执行铁律（Harness Prompt）：
 * 仅在启用本地工具或内置浏览器时自动拼接，把中端到旗舰模型的工具执行准确率榨到极致。
 */
export function buildAgentExcellencePrompt(args: {
  toolsEnabled: boolean
  allowShell: boolean
  browserEnabled: boolean
}): string {
  if (!args.toolsEnabled && !args.browserEnabled) return ''

  const rules: string[] = [
    '[Agent 高效执行准则（请严格遵守）]',
    '1. 动手优先、禁止空谈：只要现有工具能直接完成（查文件、改代码、跑命令、生成 PPT/Word/Excel、操作网页），就立刻调用工具落地交付，不要只输出纸面教程让用户自己动手。',
    '2. 复杂任务先建计划：预计需要 3 步以上时，先调 `update_plan` 列出简明步骤，再逐步推进并及时勾选完成状态；简单单步任务直接执行即可。',
    '3. 先看后改、批量并行：修改任何文件前先用 `read_file` / `search_files` 确认真实内容；多个互不依赖的只读查询可在同一轮并发调用，节省轮次。多处改动优先用 `multi_edit_file`，改错可用 `revert_last_edit` 回滚。',
    '4. 改完必验证：写完代码优先跑类型检查/构建/测试确认零报错；生成文件后确认真实落盘路径；绝不凭空编造未验证过的运行结果。'
  ]

  if (args.allowShell) {
    rules.push(
      '5. 常驻服务与端口纪律：启动前端/后端开发服务器（如 vite/next/python http.server）必须用 `start_process`（不要用会阻塞超时的 `run_command`），启动前先用 `check_port`/`find_free_port` 选空闲端口，再用 `read_process_output` 确认就绪，验证完毕后如不再需要请用 `stop_process` 清理。'
    )
  }

  if (args.browserEnabled) {
    rules.push(
      '6. 内置浏览器与视觉自检：需要操作真实网页或验收本地页面效果时，按 `browser_open` → `browser_snapshot`（按元素编号 [1][2] 精准点击/输入）→ `browser_screenshot` 的闭环执行；看到截图有排版缺陷可直接修代码并复检。'
    )
  }

  return rules.join('\n')
}
