import { ipcMain } from 'electron'
import fs from 'node:fs/promises'
import type OpenAI from 'openai'
import type {
  ChatChunkEvent,
  ChatMessageInput,
  ChatStreamParams,
  CodeDiffPreview,
  PermissionMode,
  TokenUsage,
  ToolApprovalDecision,
  ToolApprovalKind,
  ToolCallRecord
} from '../../types'
import { buildCodeDiffPreview } from '../../utils/codeDiff'
import { isEmbeddingOrRerankModel } from '../../utils/providerPresets'
import {
  buildReasoningPromptSection,
  getReasoningMeta,
  normalizeReasoningEffort
} from '../../utils/reasoning'
import { estimateTextTokens } from '../../utils/tokenStats'
import {
  type AnthropicMessageParam,
  type AnthropicToolSchema,
  streamAnthropicRound
} from '../anthropicClient'
import {
  type GeminiContentParam,
  type GeminiToolSchema,
  streamGeminiRound
} from '../geminiClient'
import {
  buildDynamicEnvironmentPrompt,
  invalidateWorkspaceTreeCache
} from '../envContext'
import { formatHardwarePromptSummary, probeLocalHardware } from '../hardware'
import {
  type BoundMcpToolEntry,
  callBoundMcpTool,
  resolveBoundMcpTools
} from '../mcp'
import { buildMemoryPromptSection } from '../memory'
import {
  createAdaptiveOpenAiStreamState,
  createOpenAIClient,
  formatOpenAIError,
  isAbortError,
  openAdaptiveOpenAiStream
} from '../openaiClient'
import { getLocalGpuConfig, getMcpServers, getPermissionMode, getProviderById } from '../store'
import {
  executeWorkspaceTool,
  getUserDesktopPath,
  HIGH_RISK_TOOLS,
  isCatastrophicCommand,
  isDestructiveCommand,
  isSystemProtectedPath,
  MEMORY_TOOL_SCHEMA,
  OutOfWorkspaceError,
  resolveSafePath,
  WEB_TOOL_SCHEMAS,
  WORKSPACE_TOOL_SCHEMAS
} from '../tools'
import { formatWebSearchForPrompt, performWebSearch } from '../webSearch'

const activeControllers = new Map<string, AbortController>()
const pendingApprovals = new Map<string, (decision: ToolApprovalDecision) => void>()
/** 仅存在于主进程内存中的会话级放行集合（按 topicId 隔离，新会话/重启自动重置） */
const sessionAllowedTools = new Map<string, Set<string>>()

export const MAX_TOOL_ROUNDS = 25

function sendChunk(
  sender: Electron.WebContents,
  reqId: string,
  payload: ChatChunkEvent
): void {
  if (!sender.isDestroyed()) {
    sender.send(`chat-chunk:${reqId}`, payload)
  }
}

export function abortAllActiveStreams(): void {
  for (const controller of activeControllers.values()) {
    controller.abort()
  }
  activeControllers.clear()

  for (const resolve of pendingApprovals.values()) {
    resolve('deny')
  }
  pendingApprovals.clear()
}

interface PendingToolCall {
  id: string
  name: string
  arguments: string
}

class ThinkTagSplitter {
  private inThink = false
  private carry = ''

  push(chunk: string): { content: string; reasoning: string } {
    let text = this.carry + chunk
    this.carry = ''
    let content = ''
    let reasoning = ''

    while (text.length > 0) {
      if (!this.inThink) {
        const openIdx = text.indexOf('<think>')
        if (openIdx >= 0) {
          content += text.slice(0, openIdx)
          text = text.slice(openIdx + '<think>'.length)
          this.inThink = true
        } else {
          const partialIdx = this.findPartialSuffix(text, '<think>')
          if (partialIdx >= 0) {
            content += text.slice(0, partialIdx)
            this.carry = text.slice(partialIdx)
          } else {
            content += text
          }
          break
        }
      } else {
        const closeIdx = text.indexOf('</think>')
        if (closeIdx >= 0) {
          reasoning += text.slice(0, closeIdx)
          text = text.slice(closeIdx + '</think>'.length)
          this.inThink = false
        } else {
          const partialIdx = this.findPartialSuffix(text, '</think>')
          if (partialIdx >= 0) {
            reasoning += text.slice(0, partialIdx)
            this.carry = text.slice(partialIdx)
          } else {
            reasoning += text
          }
          break
        }
      }
    }

    return { content, reasoning }
  }

  flush(): { content: string; reasoning: string } {
    const rest = this.carry
    this.carry = ''
    if (!rest) return { content: '', reasoning: '' }
    return this.inThink ? { content: '', reasoning: rest } : { content: rest, reasoning: '' }
  }

  private findPartialSuffix(text: string, tag: string): number {
    const maxLen = Math.min(text.length, tag.length - 1)
    for (let len = maxLen; len >= 1; len--) {
      if (text.endsWith(tag.slice(0, len))) {
        return text.length - len
      }
    }
    return -1
  }
}

function requestUserApproval(args: {
  sender: Electron.WebContents
  reqId: string
  approvalId: string
  approvalKind: ToolApprovalKind
  toolCall: ToolCallRecord
  workspacePath: string
  outsideTargetPath?: string
  reason?: string
  diffPreview?: CodeDiffPreview
  signal: AbortSignal
}): Promise<ToolApprovalDecision> {
  const {
    sender,
    reqId,
    approvalId,
    approvalKind,
    toolCall,
    workspacePath,
    outsideTargetPath,
    reason,
    diffPreview,
    signal
  } = args

  return new Promise((resolve) => {
    if (signal.aborted || sender.isDestroyed()) {
      resolve('deny')
      return
    }

    const done = (decision: ToolApprovalDecision): void => {
      pendingApprovals.delete(approvalId)
      signal.removeEventListener('abort', onAbort)
      resolve(decision)
    }

    const onAbort = (): void => {
      done('deny')
    }

    pendingApprovals.set(approvalId, done)
    signal.addEventListener('abort', onAbort, { once: true })

    sendChunk(sender, reqId, {
      type: 'tool-approval-request',
      request: {
        approvalId,
        reqId,
        approvalKind,
        toolCall,
        workspacePath,
        outsideTargetPath,
        reason,
        ...(diffPreview ? { diffPreview } : {})
      }
    })
  })
}

async function computeToolDiffPreview(
  toolName: string,
  rawArgs: string,
  workspacePaths: string[]
): Promise<CodeDiffPreview | undefined> {
  if (toolName !== 'edit_file' && toolName !== 'write_file' && toolName !== 'multi_edit_file') {
    return undefined
  }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(rawArgs || '{}') as Record<string, unknown>
  } catch {
    return undefined
  }
  const relPath = typeof parsed.path === 'string' ? parsed.path.trim() : ''
  if (!relPath) return undefined

  if (toolName === 'edit_file') {
    const oldText = typeof parsed.old_text === 'string' ? parsed.old_text : ''
    const newText = typeof parsed.new_text === 'string' ? parsed.new_text : ''
    if (!oldText && !newText) return undefined
    return buildCodeDiffPreview(relPath, oldText, newText)
  }

  if (toolName === 'multi_edit_file') {
    const edits = Array.isArray(parsed.edits)
      ? (parsed.edits as Array<{ old_text?: unknown; new_text?: unknown }>)
      : []
    if (edits.length === 0) return undefined
    const beforeParts: string[] = []
    const afterParts: string[] = []
    for (const item of edits) {
      const o = typeof item?.old_text === 'string' ? item.old_text : ''
      const n = typeof item?.new_text === 'string' ? item.new_text : ''
      if (o || n) {
        beforeParts.push(o)
        afterParts.push(n)
      }
    }
    if (beforeParts.length === 0) return undefined
    return buildCodeDiffPreview(relPath, beforeParts.join('\n...\n'), afterParts.join('\n...\n'))
  }

  // write_file：如目标文件已存在且在工作区内，展示覆盖前后 Diff；否则展示新增文件预览
  const content = typeof parsed.content === 'string' ? parsed.content : ''
  let beforeText = ''
  try {
    const target = await resolveSafePath(workspacePaths, relPath, false)
    const stat = await fs.stat(target).catch(() => null)
    if (stat && stat.isFile() && stat.size <= 512 * 1024) {
      beforeText = await fs.readFile(target, 'utf-8').catch(() => '')
    }
  } catch {
    // 越界或文件不存在时按新文件展示
  }
  return buildCodeDiffPreview(relPath, beforeText, content)
}

function resolveNormalizedWorkspaces(
  params: ChatStreamParams,
  permissionMode: PermissionMode
): string[] {
  const list: string[] = []
  if (Array.isArray(params.workspacePaths)) {
    for (const p of params.workspacePaths) {
      if (typeof p === 'string' && p.trim()) list.push(p.trim())
    }
  }
  if (typeof params.workspacePath === 'string' && params.workspacePath.trim()) {
    list.push(params.workspacePath.trim())
  }
  const desktop = getUserDesktopPath()
  // 自动/全自动模式默认包含桌面；若开启工具但未填工作区，兜底使用桌面目录，避免直接报错瘫痪
  if (
    (params.toolsEnabled && list.length === 0) ||
    permissionMode === 'auto' ||
    permissionMode === 'full-auto'
  ) {
    list.push(desktop)
  }
  return Array.from(new Set(list))
}

function extractCommandArg(rawArgs: string): string {
  try {
    const parsed = JSON.parse(rawArgs) as { command?: unknown }
    return typeof parsed.command === 'string' ? parsed.command : ''
  } catch {
    return ''
  }
}

async function runSingleToolWithGate(args: {
  sender: Electron.WebContents
  reqId: string
  step: number
  sessionKey: string
  permissionMode: PermissionMode
  tc: PendingToolCall
  params: ChatStreamParams
  workspacePaths: string[]
  mcpEntries: Map<string, BoundMcpToolEntry>
  signal: AbortSignal
}): Promise<{ ok: boolean; output: string }> {
  const {
    sender,
    reqId,
    step,
    sessionKey,
    permissionMode,
    tc,
    params,
    workspacePaths,
    mcpEntries,
    signal
  } = args
  const mcpEntry = mcpEntries.get(tc.name)
  const isHighRisk = Boolean(mcpEntry) || HIGH_RISK_TOOLS.has(tc.name)

  const diffPreview = mcpEntry
    ? undefined
    : await computeToolDiffPreview(tc.name, tc.arguments || '{}', workspacePaths)

  const record: ToolCallRecord = {
    id: tc.id,
    name: tc.name,
    arguments: tc.arguments || '{}',
    status: 'running',
    ...(diffPreview ? { diffPreview } : {})
  }
  sendChunk(sender, reqId, { type: 'tool-call', toolCall: record })

  // 判断当前权限等级下是否需要弹窗审核
  const shellCmd = tc.name === 'run_command' ? extractCommandArg(tc.arguments || '{}') : ''
  const catastrophic = shellCmd ? isCatastrophicCommand(shellCmd) : false
  const destructive = shellCmd ? isDestructiveCommand(shellCmd) : false

  let needsApproval = false
  let approvalKind: ToolApprovalKind = 'high-risk'
  let approvalReason: string | undefined

  if (catastrophic) {
    // 灾难级系统命令：无论任何权限模式都强制拦截确认
    needsApproval = true
    approvalKind = 'destructive'
    approvalReason = '检测到高危系统破坏性指令（如格式化/关机/删除系统目录），任何模式下均须人工二次确认。'
  } else if (destructive && permissionMode !== 'full-auto') {
    needsApproval = true
    approvalKind = 'destructive'
    approvalReason = '检测到删除或不可逆修改命令，请核对将受影响的文件路径后再允许执行。'
  } else if (isHighRisk && permissionMode === 'review') {
    const allowedSet = sessionAllowedTools.get(sessionKey)
    const alreadyAllowed = Boolean(allowedSet?.has(tc.name))
    if (!alreadyAllowed) {
      needsApproval = true
      approvalKind = 'high-risk'
    }
  }
  // 注：permissionMode === 'auto' 时，工作区与桌面内常规读写/生成 PPT/运行非删除命令/MCP 自动放行！
  // permissionMode === 'full-auto' 时，仅灾难级指令与系统核心目录需要确认！

  if (needsApproval) {
    const approvalId = `${reqId}:${step}:${tc.id}`
    const decision = await requestUserApproval({
      sender,
      reqId,
      approvalId,
      approvalKind,
      toolCall: record,
      workspacePath: mcpEntry
        ? `MCP 服务：${mcpEntry.server.name}`
        : workspacePaths.join(' ; ') || '(未指定工作目录)',
      reason: approvalReason,
      diffPreview,
      signal
    })

    if (signal.aborted) {
      return { ok: false, output: 'Error: 操作已被用户中止' }
    }

    if (decision === 'deny') {
      const deniedMsg = `Error: 用户拒绝执行工具 '${tc.name}'`
      sendChunk(sender, reqId, {
        type: 'tool-result',
        id: tc.id,
        name: tc.name,
        status: 'error',
        result: deniedMsg
      })
      return { ok: false, output: deniedMsg }
    }

    if (decision === 'allow-session' && approvalKind === 'high-risk') {
      let set = sessionAllowedTools.get(sessionKey)
      if (!set) {
        set = new Set<string>()
        sessionAllowedTools.set(sessionKey, set)
      }
      set.add(tc.name)
    }
  }

  let execResult: { ok: boolean; output: string }
  // 全自动模式允许访问工作区外非系统核心目录；审核/自动模式默认受工作区+桌面防越界保护
  const effectiveAllowShell =
    Boolean(params.allowShell) || permissionMode === 'auto' || permissionMode === 'full-auto'

  if (mcpEntry) {
    execResult = await callBoundMcpTool(mcpEntry, tc.arguments || '{}')
  } else {
    try {
      execResult = await executeWorkspaceTool(tc.name, tc.arguments || '{}', {
        workspacePaths,
        assistantId: params.assistantId,
        allowShell: effectiveAllowShell,
        allowOutsideOnce: false,
        signal
      })
    } catch (err) {
      if (err instanceof OutOfWorkspaceError) {
        const isSysProtected = isSystemProtectedPath(err.resolvedTarget)
        // 全自动模式下，访问普通非系统目录自动放行；访问系统核心目录或审核/自动模式弹窗确认
        if (permissionMode === 'full-auto' && !isSysProtected) {
          execResult = await executeWorkspaceTool(tc.name, tc.arguments || '{}', {
            workspacePaths,
            assistantId: params.assistantId,
            allowShell: effectiveAllowShell,
            allowOutsideOnce: true,
            signal
          })
        } else {
          const approvalId = `${reqId}:${step}:${tc.id}:outside`
          const outsideDecision = await requestUserApproval({
            sender,
            reqId,
            approvalId,
            approvalKind: 'outside-workspace',
            toolCall: record,
            workspacePath: workspacePaths.join(' ; '),
            outsideTargetPath: err.resolvedTarget,
            reason: isSysProtected
              ? '目标路径位于操作系统受保护核心目录，请格外谨慎确认。'
              : undefined,
            diffPreview,
            signal
          })

          if (signal.aborted) {
            return { ok: false, output: 'Error: 操作已被用户中止' }
          }

          if (outsideDecision === 'allow-once') {
            execResult = await executeWorkspaceTool(tc.name, tc.arguments || '{}', {
              workspacePaths,
              assistantId: params.assistantId,
              allowShell: effectiveAllowShell,
              allowOutsideOnce: true,
              signal
            })
          } else {
            execResult = {
              ok: false,
              output: `Error: ${err.message}（用户已拒绝访问工作区外路径）`
            }
          }
        }
      } else {
        execResult = {
          ok: false,
          output: `Error: ${err instanceof Error ? err.message : String(err)}`
        }
      }
    }
  }

  if (!signal.aborted) {
    if (execResult.ok && HIGH_RISK_TOOLS.has(tc.name)) {
      invalidateWorkspaceTreeCache()
    }
    sendChunk(sender, reqId, {
      type: 'tool-result',
      id: tc.id,
      name: tc.name,
      status: execResult.ok ? 'done' : 'error',
      result: execResult.output,
      ...(diffPreview ? { diffPreview } : {})
    })
  }

  return execResult
}

function appendDynamicSystemSections(
  messages: ChatMessageInput[],
  extraSections: string[]
): ChatMessageInput[] {
  const combinedExtra = extraSections.filter((s) => s.trim().length > 0).join('\n\n')
  if (!combinedExtra) return messages

  const copy = messages.map((m) => ({ ...m }))
  const sysIdx = copy.findIndex((m) => m.role === 'system')
  if (sysIdx >= 0) {
    copy[sysIdx] = {
      ...copy[sysIdx],
      content: `${copy[sysIdx].content.trim()}\n\n${combinedExtra}`
    }
    return copy
  }

  return [{ role: 'system', content: combinedExtra }, ...copy]
}

function toOpenAiMessageParam(
  m: ChatMessageInput
): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  if (m.role === 'user' && Array.isArray(m.images) && m.images.length > 0) {
    const parts: OpenAI.Chat.Completions.ChatCompletionContentPart[] = []
    if (m.content.trim()) {
      parts.push({ type: 'text', text: m.content })
    }
    for (const dataUrl of m.images) {
      parts.push({
        type: 'image_url',
        image_url: { url: dataUrl }
      })
    }
    return { role: 'user', content: parts }
  }
  return {
    role: m.role,
    content: m.content
  }
}

function toAnthropicMessageParam(m: ChatMessageInput): AnthropicMessageParam {
  if (m.role === 'user' && Array.isArray(m.images) && m.images.length > 0) {
    const blocks: Array<Record<string, unknown>> = []
    for (const dataUrl of m.images) {
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
      if (match) {
        blocks.push({
          type: 'image',
          source: {
            type: 'base64',
            media_type: match[1],
            data: match[2]
          }
        })
      }
    }
    if (m.content.trim()) {
      blocks.push({ type: 'text', text: m.content })
    }
    return { role: 'user', content: blocks }
  }
  return {
    role: m.role === 'assistant' ? 'assistant' : 'user',
    content: m.content
  }
}

function toGeminiContentParam(m: ChatMessageInput): GeminiContentParam {
  const parts: Array<Record<string, unknown>> = []
  if (m.role === 'user' && Array.isArray(m.images) && m.images.length > 0) {
    for (const dataUrl of m.images) {
      const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/.exec(dataUrl)
      if (match) {
        parts.push({
          inline_data: {
            mime_type: match[1],
            data: match[2]
          }
        })
      }
    }
  }
  if (m.content.trim() || parts.length === 0) {
    parts.push({ text: m.content || '' })
  }
  return {
    role: m.role === 'assistant' ? 'model' : 'user',
    parts
  }
}

export function registerChatIpcHandlers(): void {
  ipcMain.handle(
    'chat:toolApprovalResponse',
    (_event, approvalId: string, decision: ToolApprovalDecision): boolean => {
      const resolver = pendingApprovals.get(approvalId)
      if (!resolver) return false
      resolver(decision)
      return true
    }
  )

  ipcMain.handle(
    'chat:stream',
    async (event, reqId: string, params: ChatStreamParams): Promise<void> => {
      const sender = event.sender

      const provider = getProviderById(params.providerId)
      if (!provider) {
        sendChunk(sender, reqId, {
          type: 'error',
          error: '未找到绑定的模型服务商，请先在「设置」中添加并绑定服务商。'
        })
        return
      }

      if (!params.modelId.trim()) {
        sendChunk(sender, reqId, {
          type: 'error',
          error: '当前助手未指定模型 ID，请在顶部模型下拉框或助手设置中选择模型。'
        })
        return
      }

      if (
        (provider.type === 'openai-compatible' ||
          provider.type === 'anthropic' ||
          provider.type === 'gemini') &&
        !provider.apiKey.trim()
      ) {
        sendChunk(sender, reqId, {
          type: 'error',
          error: `服务商「${provider.name}」尚未填写 API Key，请前往「设置」补充。`
        })
        return
      }

      // 权限模式与本地 GPU 配置始终从主进程权威配置读取
      const permissionMode = getPermissionMode()
      const gpuConfig = getLocalGpuConfig()
      const reasoningEffort = normalizeReasoningEffort(params.reasoningEffort)
      const reasoningMeta = getReasoningMeta(reasoningEffort)
      const workspacePaths = resolveNormalizedWorkspaces(params, permissionMode)
      const useWorkspaceTools = Boolean(params.toolsEnabled && workspacePaths.length > 0)

      const existing = activeControllers.get(reqId)
      if (existing) {
        existing.abort()
        activeControllers.delete(reqId)
      }

      const controller = new AbortController()
      activeControllers.set(reqId, controller)
      const sessionKey = params.topicId || reqId
      let enrichedMessages: ChatMessageInput[] = params.messages
      let generatedCharsAccumulator = ''

      try {
        // 性能优化：MCP 工具发现、联网搜索、长期记忆读取与硬件环境探测全部并发执行，大幅降低首字延迟（TTFT）
        // P1-8 同源原则：严格按「联网」开关决定是否注入 web_search / fetch_url，避免关闭联网却仍偷偷调用
        const allOpenAiTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [MEMORY_TOOL_SCHEMA]
        if (useWorkspaceTools) {
          allOpenAiTools.push(...WORKSPACE_TOOL_SCHEMAS)
        }
        if (params.webSearchEnabled) {
          allOpenAiTools.push(...WEB_TOOL_SCHEMAS)
        }

        const targetMcpServers =
          Array.isArray(params.mcpServerIds) && params.mcpServerIds.length > 0
            ? getMcpServers().filter((s) => params.mcpServerIds!.includes(s.id))
            : []

        const effectiveAllowShell =
          Boolean(params.allowShell) || permissionMode === 'auto' || permissionMode === 'full-auto'

        const [mcpResolved, wsRes, memoryPrompt, hwInfo] = await Promise.all([
          targetMcpServers.length > 0 ? resolveBoundMcpTools(targetMcpServers) : Promise.resolve(null),
          params.webSearchEnabled && params.latestUserQuery?.trim()
            ? performWebSearch(params.latestUserQuery.trim(), 5)
            : Promise.resolve(null),
          buildMemoryPromptSection(params.assistantId || 'default'),
          gpuConfig.injectGpuContext ? probeLocalHardware(false).catch(() => null) : Promise.resolve(null)
        ])

        let mcpEntries = new Map<string, BoundMcpToolEntry>()
        if (mcpResolved) {
          mcpEntries = mcpResolved.entries
          allOpenAiTools.push(...mcpResolved.schemas)
          if (mcpResolved.errors.length > 0) {
            sendChunk(sender, reqId, {
              type: 'delta',
              content: `> [MCP 提示] ${mcpResolved.errors.join('；')}\n\n`
            })
          }
        }

        let webSearchPromptSection = ''
        if (wsRes && wsRes.ok && wsRes.results.length > 0) {
          sendChunk(sender, reqId, { type: 'web-sources', sources: wsRes.results })
          webSearchPromptSection = formatWebSearchForPrompt(wsRes)
        }

        const envPrompt = await buildDynamicEnvironmentPrompt({
          workspacePaths,
          toolsEnabled: useWorkspaceTools,
          allowShell: effectiveAllowShell,
          webSearchEnabled: Boolean(params.webSearchEnabled),
          permissionMode,
          mcpToolNames: Array.from(mcpEntries.keys()),
          injectedToolNames: allOpenAiTools.map((t) => t.function.name),
          gpuSummary: hwInfo ? formatHardwarePromptSummary(hwInfo) : undefined
        })

        const reasoningPromptSection = buildReasoningPromptSection(reasoningEffort)

        enrichedMessages = appendDynamicSystemSections(params.messages, [
          webSearchPromptSection,
          memoryPrompt,
          reasoningPromptSection,
          envPrompt
        ])

        const hasAnyTools = allOpenAiTools.length > 0
        const maxRounds = hasAnyTools ? MAX_TOOL_ROUNDS : 1

        // Token 用量累计器（真实 usage 优先；服务商未返回时用透明估算兜底）
        let realPromptTokens = 0
        let realCompletionTokens = 0
        let hasRealUsage = false
        const addRealUsage = (u?: TokenUsage): void => {
          if (!u || u.totalTokens <= 0) return
          hasRealUsage = true
          realPromptTokens += u.promptTokens
          realCompletionTokens += u.completionTokens
        }

        // 分支 A：Anthropic 原生协议（/v1/messages）
        if (provider.type === 'anthropic') {
          const systemMsgs = enrichedMessages
            .filter((m) => m.role === 'system')
            .map((m) => m.content)
          const systemText = systemMsgs.join('\n\n')
          const anthropicMsgs: AnthropicMessageParam[] = enrichedMessages
            .filter((m) => m.role !== 'system')
            .map(toAnthropicMessageParam)

          const anthropicTools: AnthropicToolSchema[] = allOpenAiTools.map((t) => ({
            name: t.function.name,
            description: t.function.description || t.function.name,
            input_schema:
              (t.function.parameters as Record<string, unknown>) || {
                type: 'object',
                properties: {}
              }
          }))

          for (let step = 0; step < maxRounds; step++) {
            if (controller.signal.aborted) break

            const round = await streamAnthropicRound({
              baseURL: provider.baseURL,
              apiKey: provider.apiKey,
              model: params.modelId,
              system: systemText,
              messages: anthropicMsgs,
              temperature: params.temperature,
              topP: params.topP,
              reasoningEffort,
              tools: hasAnyTools ? anthropicTools : undefined,
              signal: controller.signal,
              onDelta: (c) => {
                generatedCharsAccumulator += c
                sendChunk(sender, reqId, { type: 'delta', content: c })
              },
              onReasoning: (r) => {
                generatedCharsAccumulator += r
                sendChunk(sender, reqId, { type: 'reasoning', content: r })
              }
            })
            if (step === 0) {
              const appliedLabel =
                reasoningEffort === 'off'
                  ? '关闭思考'
                  : round.nativeReasoningApplied
                    ? `${reasoningMeta.shortLabel} · 原生预算 ${round.thinkingBudgetTokens}t`
                    : `${reasoningMeta.shortLabel} · 策略引导`
              sendChunk(sender, reqId, { type: 'meta', reasoningApplied: appliedLabel })
            }
            addRealUsage(round.usage)

            if (controller.signal.aborted) break
            if (!hasAnyTools || round.toolCalls.length === 0) break

            const assistantBlocks: Array<Record<string, unknown>> = []
            if (round.text) assistantBlocks.push({ type: 'text', text: round.text })
            for (const tc of round.toolCalls) {
              let parsedInput: Record<string, unknown> = {}
              try {
                parsedInput = JSON.parse(tc.arguments) as Record<string, unknown>
              } catch {
                parsedInput = {}
              }
              assistantBlocks.push({
                type: 'tool_use',
                id: tc.id,
                name: tc.name,
                input: parsedInput
              })
            }
            anthropicMsgs.push({ role: 'assistant', content: assistantBlocks })

            const toolResultBlocks: Array<Record<string, unknown>> = []
            for (const tc of round.toolCalls) {
              if (controller.signal.aborted) break
              const res = await runSingleToolWithGate({
                sender,
                reqId,
                step,
                sessionKey,
                permissionMode,
                tc,
                params,
                workspacePaths,
                mcpEntries,
                signal: controller.signal
              })
              if (controller.signal.aborted) break
              toolResultBlocks.push({
                type: 'tool_result',
                tool_use_id: tc.id,
                content: res.output,
                is_error: !res.ok
              })
            }
            if (toolResultBlocks.length > 0) {
              anthropicMsgs.push({ role: 'user', content: toolResultBlocks })
            }

            if (step === maxRounds - 1 && !controller.signal.aborted) {
              sendChunk(sender, reqId, {
                type: 'delta',
                content: `\n\n> 已达到单次对话最大工具调用轮次（${MAX_TOOL_ROUNDS} 轮），请回复“继续”让我接着完成剩余步骤。`
              })
            }
          }
        } else if (provider.type === 'gemini') {
          // 分支 B：Google Gemini 原生协议（/models/{model}:streamGenerateContent?alt=sse）
          const systemText = enrichedMessages
            .filter((m) => m.role === 'system')
            .map((m) => m.content)
            .join('\n\n')
          const geminiContents: GeminiContentParam[] = enrichedMessages
            .filter((m) => m.role !== 'system')
            .map(toGeminiContentParam)
          const geminiTools: GeminiToolSchema[] = allOpenAiTools.map((t) => ({
            name: t.function.name,
            description: t.function.description || t.function.name,
            parameters: t.function.parameters as Record<string, unknown> | undefined
          }))

          for (let step = 0; step < maxRounds; step++) {
            if (controller.signal.aborted) break

            const round = await streamGeminiRound({
              baseURL: provider.baseURL,
              apiKey: provider.apiKey,
              model: params.modelId,
              system: systemText,
              contents: geminiContents,
              temperature: params.temperature,
              topP: params.topP,
              reasoningEffort,
              tools: hasAnyTools ? geminiTools : undefined,
              signal: controller.signal,
              onDelta: (c) => {
                generatedCharsAccumulator += c
                sendChunk(sender, reqId, { type: 'delta', content: c })
              },
              onReasoning: (r) => {
                generatedCharsAccumulator += r
                sendChunk(sender, reqId, { type: 'reasoning', content: r })
              }
            })
            if (step === 0) {
              const appliedLabel = round.nativeReasoningApplied
                ? reasoningEffort === 'off'
                  ? '关闭思考 · 原生 0t'
                  : `${reasoningMeta.shortLabel} · 原生预算 ${round.thinkingBudgetTokens}t`
                : reasoningEffort === 'off'
                  ? '关闭思考'
                  : `${reasoningMeta.shortLabel} · 策略引导`
              sendChunk(sender, reqId, { type: 'meta', reasoningApplied: appliedLabel })
            }
            addRealUsage(round.usage)

            if (controller.signal.aborted) break
            if (!hasAnyTools || round.toolCalls.length === 0) break

            const modelParts: Array<Record<string, unknown>> = []
            if (round.text) modelParts.push({ text: round.text })
            for (const tc of round.toolCalls) {
              let parsedArgs: Record<string, unknown> = {}
              try {
                parsedArgs = JSON.parse(tc.arguments) as Record<string, unknown>
              } catch {
                parsedArgs = {}
              }
              modelParts.push({
                functionCall: {
                  name: tc.name,
                  args: parsedArgs
                }
              })
            }
            geminiContents.push({ role: 'model', parts: modelParts })

            const responseParts: Array<Record<string, unknown>> = []
            for (const tc of round.toolCalls) {
              if (controller.signal.aborted) break
              const res = await runSingleToolWithGate({
                sender,
                reqId,
                step,
                sessionKey,
                permissionMode,
                tc,
                params,
                workspacePaths,
                mcpEntries,
                signal: controller.signal
              })
              if (controller.signal.aborted) break
              responseParts.push({
                functionResponse: {
                  name: tc.name,
                  response: {
                    ok: res.ok,
                    output: res.output
                  }
                }
              })
            }
            if (responseParts.length > 0) {
              geminiContents.push({ role: 'user', parts: responseParts })
            }

            if (step === maxRounds - 1 && !controller.signal.aborted) {
              sendChunk(sender, reqId, {
                type: 'delta',
                content: `\n\n> 已达到单次对话最大工具调用轮次（${MAX_TOOL_ROUNDS} 轮），请回复“继续”让我接着完成剩余步骤。`
              })
            }
          }
        } else {
          // 分支 C：OpenAI 兼容协议 & Ollama（官方 openai SDK）
          const client = createOpenAIClient({
            baseURL: provider.baseURL,
            apiKey: provider.apiKey,
            type: provider.type
          })

          const loopMessages: Array<
            OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }
          > = enrichedMessages.map(toOpenAiMessageParam)

          const streamState = createAdaptiveOpenAiStreamState({
            providerType: provider.type,
            modelId: params.modelId,
            reasoningEffort,
            ollamaFullGpu: gpuConfig.ollamaFullGpu,
            hasAnyTools,
            temperature: params.temperature,
            topP: params.topP
          })

          for (let step = 0; step < maxRounds; step++) {
            if (controller.signal.aborted) break

            const stream = await openAdaptiveOpenAiStream({
              client,
              modelId: params.modelId,
              messages: loopMessages,
              reasoningEffort,
              tools: allOpenAiTools,
              state: streamState,
              signal: controller.signal
            })
            if (step === 0) {
              const gpuTag = streamState.sendOllamaGpuOpt ? ' · 本机 GPU 加速' : ''
              const nativeSent =
                streamState.sendReasoningEffort ||
                streamState.sendEnableThinking ||
                streamState.sendOllamaThink
              const appliedLabel =
                reasoningEffort === 'off'
                  ? `关闭思考${nativeSent ? ' · 原生参数' : ''}${gpuTag}`
                  : nativeSent
                    ? `${reasoningMeta.shortLabel} · 原生参数${gpuTag}`
                    : `${reasoningMeta.shortLabel} · 策略引导${gpuTag}`
              sendChunk(sender, reqId, { type: 'meta', reasoningApplied: appliedLabel })
            }

            let roundContent = ''
            let roundReasoning = ''
            const pendingByIndex = new Map<number, PendingToolCall>()
            const splitter = new ThinkTagSplitter()

            for await (const part of stream) {
              if (controller.signal.aborted) break
              const partUsage = (
                part as OpenAI.Chat.Completions.ChatCompletionChunk & {
                  usage?: {
                    prompt_tokens?: number
                    completion_tokens?: number
                    total_tokens?: number
                  }
                }
              ).usage
              if (partUsage && (partUsage.total_tokens || partUsage.completion_tokens)) {
                const p = Number(partUsage.prompt_tokens) || 0
                const c = Number(partUsage.completion_tokens) || 0
                addRealUsage({
                  promptTokens: p,
                  completionTokens: c,
                  totalTokens: Number(partUsage.total_tokens) || p + c
                })
              }

              const choice = part.choices?.[0]
              const delta = choice?.delta as
                | (OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta & {
                    reasoning_content?: string
                    reasoning?: string
                  })
                | undefined
              if (!delta) continue

              const nativeReasoning = delta.reasoning_content ?? delta.reasoning
              if (typeof nativeReasoning === 'string' && nativeReasoning.length > 0) {
                roundReasoning += nativeReasoning
                generatedCharsAccumulator += nativeReasoning
                sendChunk(sender, reqId, { type: 'reasoning', content: nativeReasoning })
              }

              if (typeof delta.content === 'string' && delta.content.length > 0) {
                const split = splitter.push(delta.content)
                if (split.reasoning) {
                  roundReasoning += split.reasoning
                  generatedCharsAccumulator += split.reasoning
                  sendChunk(sender, reqId, { type: 'reasoning', content: split.reasoning })
                }
                if (split.content) {
                  roundContent += split.content
                  generatedCharsAccumulator += split.content
                  sendChunk(sender, reqId, { type: 'delta', content: split.content })
                }
              }

              if (hasAnyTools && Array.isArray(delta.tool_calls)) {
                for (const tcDelta of delta.tool_calls) {
                  const idx = tcDelta.index ?? 0
                  const current = pendingByIndex.get(idx) ?? {
                    id: tcDelta.id || `call_${step}_${idx}`,
                    name: '',
                    arguments: ''
                  }
                  if (tcDelta.id) current.id = tcDelta.id
                  if (tcDelta.function?.name) current.name += tcDelta.function.name
                  if (tcDelta.function?.arguments) current.arguments += tcDelta.function.arguments
                  pendingByIndex.set(idx, current)
                }
              }
            }

            const flushed = splitter.flush()
            if (flushed.reasoning) {
              roundReasoning += flushed.reasoning
              generatedCharsAccumulator += flushed.reasoning
              sendChunk(sender, reqId, { type: 'reasoning', content: flushed.reasoning })
            }
            if (flushed.content) {
              roundContent += flushed.content
              generatedCharsAccumulator += flushed.content
              sendChunk(sender, reqId, { type: 'delta', content: flushed.content })
            }

            if (controller.signal.aborted) break

            const toolCalls = Array.from(pendingByIndex.entries())
              .sort((a, b) => a[0] - b[0])
              .map(([, tc]) => tc)
              .filter((tc) => tc.name.trim().length > 0)

            if (!hasAnyTools || toolCalls.length === 0) {
              break
            }

            const assistantMsg: OpenAI.Chat.Completions.ChatCompletionAssistantMessageParam & {
              reasoning_content?: string
            } = {
              role: 'assistant',
              content: roundContent || null,
              tool_calls: toolCalls.map((tc) => ({
                id: tc.id,
                type: 'function' as const,
                function: {
                  name: tc.name,
                  arguments: tc.arguments || '{}'
                }
              }))
            }
            if (roundReasoning) {
              assistantMsg.reasoning_content = roundReasoning
            }
            loopMessages.push(assistantMsg)

            for (const tc of toolCalls) {
              if (controller.signal.aborted) break
              const execResult = await runSingleToolWithGate({
                sender,
                reqId,
                step,
                sessionKey,
                permissionMode,
                tc,
                params,
                workspacePaths,
                mcpEntries,
                signal: controller.signal
              })
              if (controller.signal.aborted) break

              loopMessages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: execResult.output
              })
            }

            if (step === maxRounds - 1 && !controller.signal.aborted) {
              sendChunk(sender, reqId, {
                type: 'delta',
                content: `\n\n> 已达到单次对话最大工具调用轮次（${MAX_TOOL_ROUNDS} 轮），请回复“继续”让我接着完成剩余步骤。`
              })
            }
          }
        }

        // 发送本轮 Token 用量统计（真实 usage 或透明估算兜底）
        if (hasRealUsage && realPromptTokens + realCompletionTokens > 0) {
          sendChunk(sender, reqId, {
            type: 'usage',
            usage: {
              promptTokens: realPromptTokens,
              completionTokens: realCompletionTokens,
              totalTokens: realPromptTokens + realCompletionTokens
            }
          })
        } else if (generatedCharsAccumulator.length > 0) {
          const promptEst = enrichedMessages.reduce(
            (sum, m) => sum + estimateTextTokens(m.content || ''),
            0
          )
          const compEst = estimateTextTokens(generatedCharsAccumulator)
          sendChunk(sender, reqId, {
            type: 'usage',
            usage: {
              promptTokens: promptEst,
              completionTokens: compEst,
              totalTokens: promptEst + compEst,
              estimated: true
            }
          })
        }

        if (controller.signal.aborted) {
          sendChunk(sender, reqId, { type: 'stopped' })
        } else {
          sendChunk(sender, reqId, { type: 'done' })
        }
      } catch (err) {
        if (isAbortError(err, controller.signal)) {
          sendChunk(sender, reqId, { type: 'stopped' })
        } else {
          // 云端 API 不可用且开启「本机显卡兜底」时，自动无缝切换本机 Ollama GPU 模型接管生成
          let handledByLocalGpu = false
          if (
            provider.type !== 'ollama' &&
            generatedCharsAccumulator.length === 0 &&
            gpuConfig.fallbackEnabled
          ) {
            try {
              const hw = await probeLocalHardware(false)
              if (hw.ollamaRunning && hw.ollamaModels.length > 0) {
                const chosenModel =
                  gpuConfig.fallbackModel && hw.ollamaModels.includes(gpuConfig.fallbackModel)
                    ? gpuConfig.fallbackModel
                    : hw.ollamaModels.find((m) => !isEmbeddingOrRerankModel(m)) || ''
                if (chosenModel) {
                  const primaryErr = formatOpenAIError(err).message
                  const gpuLabel = hw.primaryGpu?.name || '本机 GPU'
                  sendChunk(sender, reqId, {
                    type: 'meta',
                    reasoningApplied: `${reasoningMeta.shortLabel} · 本机显卡兜底 (${chosenModel})`,
                    fallbackUsed: chosenModel
                  })
                  sendChunk(sender, reqId, {
                    type: 'delta',
                    content: `> ⚡ 云端模型接口暂时不可用（${primaryErr}），已自动切换至本机显卡（${gpuLabel} · \`${chosenModel}\`）接管回复：\n\n`
                  })
                  const localClient = createOpenAIClient({
                    baseURL: 'http://127.0.0.1:11434/v1',
                    apiKey: '',
                    type: 'ollama'
                  })
                  const fallbackBody: Record<string, unknown> = {
                    model: chosenModel,
                    messages: enrichedMessages.map(toOpenAiMessageParam),
                    stream: true,
                    ...(gpuConfig.ollamaFullGpu ? { options: { num_gpu: 99 } } : {})
                  }
                  const localStream = await localClient.chat.completions.create(
                    fallbackBody as unknown as OpenAI.Chat.Completions.ChatCompletionCreateParamsStreaming,
                    { signal: controller.signal }
                  )
                  const splitter = new ThinkTagSplitter()
                  for await (const part of localStream) {
                    if (controller.signal.aborted) break
                    const delta = part.choices?.[0]?.delta as
                      | (OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta & {
                          reasoning_content?: string
                          reasoning?: string
                        })
                      | undefined
                    if (!delta) continue
                    const nr = delta.reasoning_content ?? delta.reasoning
                    if (typeof nr === 'string' && nr.length > 0) {
                      generatedCharsAccumulator += nr
                      sendChunk(sender, reqId, { type: 'reasoning', content: nr })
                    }
                    if (typeof delta.content === 'string' && delta.content.length > 0) {
                      const sp = splitter.push(delta.content)
                      if (sp.reasoning) {
                        generatedCharsAccumulator += sp.reasoning
                        sendChunk(sender, reqId, { type: 'reasoning', content: sp.reasoning })
                      }
                      if (sp.content) {
                        generatedCharsAccumulator += sp.content
                        sendChunk(sender, reqId, { type: 'delta', content: sp.content })
                      }
                    }
                  }
                  const rest = splitter.flush()
                  if (rest.reasoning) sendChunk(sender, reqId, { type: 'reasoning', content: rest.reasoning })
                  if (rest.content) sendChunk(sender, reqId, { type: 'delta', content: rest.content })
                  sendChunk(sender, reqId, {
                    type: controller.signal.aborted ? 'stopped' : 'done'
                  })
                  handledByLocalGpu = true
                }
              }
            } catch {
              // 本地兜底失败时继续向上汇报原始云端报错
            }
          }

          if (!handledByLocalGpu) {
            const formatted = formatOpenAIError(err)
            sendChunk(sender, reqId, {
              type: 'error',
              error: formatted.rawError
                ? `${formatted.message}${formatted.rawError !== formatted.message ? `\n原始报错：${formatted.rawError}` : ''}`
                : formatted.message
            })
          }
        }
      } finally {
        if (activeControllers.get(reqId) === controller) {
          activeControllers.delete(reqId)
        }
      }
    }
  )

  ipcMain.handle('chat:abort', (_event, reqId: string): boolean => {
    const controller = activeControllers.get(reqId)
    if (!controller) return false
    controller.abort()
    activeControllers.delete(reqId)
    return true
  })
}
