import type OpenAI from 'openai'
import {
  AgentLoopGuard,
  compactAnthropicLoopMessages,
  compactGeminiLoopMessages,
  compactOpenAiLoopMessages,
  parseAgentPlanArgs,
  repairToolArgumentsJson,
  UPDATE_PLAN_TOOL_SCHEMA
} from './agentHarness'
import {
  BROWSER_TOOL_NAMES,
  BROWSER_TOOL_SCHEMAS,
  executeAgentBrowserTool
} from './agentBrowser'
import {
  type AnthropicMessageParam,
  type AnthropicToolSchema,
  streamAnthropicRound
} from './anthropicClient'
import { buildDynamicEnvironmentPrompt } from './envContext'
import {
  type GeminiContentParam,
  type GeminiToolSchema,
  streamGeminiRound
} from './geminiClient'
import { buildMemoryPromptSection } from './memory'
import {
  createAdaptiveOpenAiStreamState,
  createOpenAIClient,
  formatOpenAIError,
  openAdaptiveOpenAiStream
} from './openaiClient'
import {
  listManagedProcesses,
  PROCESS_TOOL_SCHEMAS,
  readManagedProcessOutput,
  startManagedProcess,
  stopManagedProcess
} from './processManager'
import { getLocalGpuConfig, getProviderById } from './store'
import {
  executeWorkspaceTool,
  getDefaultWorkspacePath,
  getUserDesktopPath,
  isCatastrophicCommand,
  isDestructiveCommand,
  MEMORY_TOOL_SCHEMA,
  WEB_TOOL_SCHEMAS,
  WORKSPACE_TOOL_SCHEMAS
} from './tools'
import { formatWebSearchForPrompt, performWebSearch } from './webSearch'

export interface HeadlessAgentRunInput {
  prompt: string
  providerId: string
  modelId: string
  assistantId?: string
  workspacePaths?: string[]
  toolsEnabled?: boolean
  webSearchEnabled?: boolean
  browserEnabled?: boolean
  maxRounds?: number
  signal?: AbortSignal
  onProgress?: (event: { kind: 'step' | 'tool' | 'plan' | 'text'; message: string }) => void
}

export interface HeadlessAgentRunResult {
  ok: boolean
  output: string
  steps: string[]
  error?: string
}

/**
 * 无人值守/远程派活共用的主进程 Headless Agent 执行器：
 * - 完整复用智力引擎（JSON 自修复、死循环纠偏、长链路上下文折叠、任务规划板）
 * - 严格安全护栏：无人值守任务永远拦截灾难级与破坏性删除命令，且严守授权工作区边界
 */
export async function runHeadlessAgentTask(
  input: HeadlessAgentRunInput
): Promise<HeadlessAgentRunResult> {
  const steps: string[] = []
  const emit = (kind: 'step' | 'tool' | 'plan' | 'text', message: string): void => {
    steps.push(message)
    input.onProgress?.({ kind, message })
  }

  const provider = getProviderById(input.providerId)
  if (!provider) {
    return { ok: false, output: '', steps, error: '未找到配置的模型服务商，请在「自动化」面板中重新选择。' }
  }
  const modelId = (input.modelId || provider.models[0] || '').trim()
  if (!modelId) {
    return { ok: false, output: '', steps, error: '未指定模型 ID。' }
  }

  const normalizedWs = Array.from(
    new Set(
      [
        ...(Array.isArray(input.workspacePaths) ? input.workspacePaths : []),
        getDefaultWorkspacePath(),
        getUserDesktopPath()
      ]
        .map((p) => p.trim())
        .filter((p) => p.length > 0)
    )
  )

  const useWorkspaceTools = input.toolsEnabled !== false
  const useWeb = Boolean(input.webSearchEnabled)
  const useBrowser = Boolean(input.browserEnabled)
  const controller = new AbortController()
  const onParentAbort = (): void => controller.abort()
  input.signal?.addEventListener('abort', onParentAbort, { once: true })

  const allTools: OpenAI.Chat.Completions.ChatCompletionTool[] = [MEMORY_TOOL_SCHEMA]
  if (useWorkspaceTools || useBrowser) {
    allTools.push(UPDATE_PLAN_TOOL_SCHEMA)
  }
  if (useWorkspaceTools) {
    allTools.push(...WORKSPACE_TOOL_SCHEMAS, ...PROCESS_TOOL_SCHEMAS)
  }
  if (useWeb) {
    allTools.push(...WEB_TOOL_SCHEMAS)
  }
  if (useBrowser) {
    allTools.push(...BROWSER_TOOL_SCHEMAS)
  }

  const loopGuard = new AgentLoopGuard()
  const maxRounds = Math.min(20, Math.max(1, input.maxRounds ?? 14))
  const gpuConfig = getLocalGpuConfig()

  const runTool = async (name: string, rawArgs: string): Promise<{ ok: boolean; output: string }> => {
    const repaired = repairToolArgumentsJson(rawArgs)
    if (!repaired.ok) {
      const msg = `Error: ${repaired.error || '参数 JSON 解析失败'}`
      const coach = loopGuard.record(name, rawArgs, false)
      return { ok: false, output: coach ? `${msg}\n\n${coach}` : msg }
    }

    if (name === 'update_plan') {
      const plan = parseAgentPlanArgs(repaired.parsed)
      if (!plan) return { ok: false, output: 'Error: update_plan 缺少 steps' }
      const doneCount = plan.steps.filter((s) => s.status === 'completed').length
      emit('plan', `计划更新（${doneCount}/${plan.steps.length}）：${plan.goal}`)
      return { ok: true, output: `规划板已更新（${doneCount}/${plan.steps.length} 完成）` }
    }

    // 无人值守安全红线：始终拒绝灾难级与删除/不可逆终端命令
    if (name === 'run_command' || name === 'start_process') {
      const cmd = typeof repaired.parsed.command === 'string' ? repaired.parsed.command : ''
      if (isCatastrophicCommand(cmd) || isDestructiveCommand(cmd)) {
        return {
          ok: false,
          output: 'Error: 无人值守/远程任务安全策略已拦截删除或高危系统命令，请改用只读或非破坏性方案。'
        }
      }
    }

    emit('tool', `正在调用工具：${name}`)

    let res: { ok: boolean; output: string }
    try {
      if (BROWSER_TOOL_NAMES.has(name)) {
        const bRes = await executeAgentBrowserTool(name, repaired.parsed, normalizedWs, false)
        res = { ok: bRes.ok, output: bRes.output }
      } else if (name === 'start_process') {
        const pRes = await startManagedProcess({
          command: String(repaired.parsed.command || ''),
          cwd: typeof repaired.parsed.cwd === 'string' ? repaired.parsed.cwd : undefined,
          workspacePaths: normalizedWs,
          allowOutsideOnce: false,
          waitMs: Number(repaired.parsed.wait_ms) || undefined
        })
        res = { ok: pRes.ok, output: pRes.output }
      } else if (name === 'read_process_output') {
        const pRes = readManagedProcessOutput(
          String(repaired.parsed.process_id || ''),
          Number(repaired.parsed.tail_chars) || 6000
        )
        res = { ok: pRes.ok, output: pRes.output }
      } else if (name === 'stop_process') {
        res = stopManagedProcess(String(repaired.parsed.process_id || ''))
      } else if (name === 'list_processes') {
        const list = listManagedProcesses()
        res = {
          ok: true,
          output:
            list.length === 0
              ? '当前无托管后台进程。'
              : list.map((p) => `- ${p.id} | ${p.status} | ${p.command}`).join('\n')
        }
      } else {
        res = await executeWorkspaceTool(name, repaired.normalizedJson, {
          workspacePaths: normalizedWs,
          assistantId: input.assistantId || 'automation',
          allowShell: useWorkspaceTools,
          allowOutsideOnce: false,
          signal: controller.signal
        })
      }
    } catch (err) {
      res = { ok: false, output: `Error: ${err instanceof Error ? err.message : String(err)}` }
    }

    const coach = loopGuard.record(name, repaired.normalizedJson, res.ok)
    if (coach) {
      res = { ...res, output: `${res.output}\n\n${coach}` }
    }
    return res
  }

  try {
    emit('step', `启动任务（模型：${modelId}）`)
    const [wsRes, memoryPrompt, envPrompt] = await Promise.all([
      useWeb ? performWebSearch(input.prompt.trim(), 5).catch(() => null) : Promise.resolve(null),
      buildMemoryPromptSection(input.assistantId || 'automation'),
      buildDynamicEnvironmentPrompt({
        workspacePaths: normalizedWs,
        toolsEnabled: useWorkspaceTools,
        allowShell: useWorkspaceTools,
        webSearchEnabled: useWeb,
        browserEnabled: useBrowser,
        permissionMode: 'auto',
        injectedToolNames: allTools.map((t) => t.function.name)
      })
    ])

    const systemPrompt = [
      '你是 MoMo Studio 后台自动化执行 Agent，正在无人值守或响应用户手机微信远程指令执行任务。请直接动手完成任务，最后给出结构清晰、重点突出的中文总结（方便在手机微信阅读）。',
      wsRes && wsRes.ok && wsRes.results.length > 0 ? formatWebSearchForPrompt(wsRes) : '',
      memoryPrompt,
      envPrompt
    ]
      .filter((s) => s.trim().length > 0)
      .join('\n\n')

    let finalOutput = ''

    if (provider.type === 'anthropic') {
      const msgs: AnthropicMessageParam[] = [{ role: 'user', content: input.prompt }]
      const tools: AnthropicToolSchema[] = allTools.map((t) => ({
        name: t.function.name,
        description: t.function.description || t.function.name,
        input_schema: (t.function.parameters as Record<string, unknown>) || { type: 'object', properties: {} }
      }))
      for (let step = 0; step < maxRounds; step++) {
        if (controller.signal.aborted) break
        const round = await streamAnthropicRound({
          baseURL: provider.baseURL,
          apiKey: provider.apiKey,
          model: modelId,
          system: systemPrompt,
          messages: step > 0 ? compactAnthropicLoopMessages(msgs) : msgs,
          temperature: 0.4,
          topP: 1,
          reasoningEffort: 'medium',
          tools,
          signal: controller.signal,
          onDelta: () => {},
          onReasoning: () => {}
        })
        if (round.text) finalOutput = round.text
        if (round.toolCalls.length === 0) break
        const blocks: Array<Record<string, unknown>> = []
        if (round.text) blocks.push({ type: 'text', text: round.text })
        for (const tc of round.toolCalls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.name,
            input: repairToolArgumentsJson(tc.arguments).parsed
          })
        }
        msgs.push({ role: 'assistant', content: blocks })
        const results: Array<Record<string, unknown>> = []
        for (const tc of round.toolCalls) {
          const r = await runTool(tc.name, tc.arguments)
          results.push({ type: 'tool_result', tool_use_id: tc.id, content: r.output, is_error: !r.ok })
        }
        msgs.push({ role: 'user', content: results })
      }
    } else if (provider.type === 'gemini') {
      const contents: GeminiContentParam[] = [{ role: 'user', parts: [{ text: input.prompt }] }]
      const tools: GeminiToolSchema[] = allTools.map((t) => ({
        name: t.function.name,
        description: t.function.description || t.function.name,
        parameters: t.function.parameters as Record<string, unknown> | undefined
      }))
      for (let step = 0; step < maxRounds; step++) {
        if (controller.signal.aborted) break
        const round = await streamGeminiRound({
          baseURL: provider.baseURL,
          apiKey: provider.apiKey,
          model: modelId,
          system: systemPrompt,
          contents: step > 0 ? compactGeminiLoopMessages(contents) : contents,
          temperature: 0.4,
          topP: 1,
          reasoningEffort: 'medium',
          tools,
          signal: controller.signal,
          onDelta: () => {},
          onReasoning: () => {}
        })
        if (round.text) finalOutput = round.text
        if (round.toolCalls.length === 0) break
        const modelParts: Array<Record<string, unknown>> = []
        if (round.text) modelParts.push({ text: round.text })
        for (const tc of round.toolCalls) {
          modelParts.push({
            functionCall: { name: tc.name, args: repairToolArgumentsJson(tc.arguments).parsed }
          })
        }
        contents.push({ role: 'model', parts: modelParts })
        const respParts: Array<Record<string, unknown>> = []
        for (const tc of round.toolCalls) {
          const r = await runTool(tc.name, tc.arguments)
          respParts.push({ functionResponse: { name: tc.name, response: { ok: r.ok, output: r.output } } })
        }
        contents.push({ role: 'user', parts: respParts })
      }
    } else {
      const client = createOpenAIClient({
        baseURL: provider.baseURL,
        apiKey: provider.apiKey,
        type: provider.type
      })
      const loopMessages: Array<
        OpenAI.Chat.Completions.ChatCompletionMessageParam & { reasoning_content?: string }
      > = [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: input.prompt }
      ]
      const streamState = createAdaptiveOpenAiStreamState({
        providerType: provider.type,
        modelId,
        reasoningEffort: 'medium',
        ollamaFullGpu: gpuConfig.ollamaFullGpu,
        hasAnyTools: true,
        temperature: 0.4,
        topP: 1
      })

      for (let step = 0; step < maxRounds; step++) {
        if (controller.signal.aborted) break
        const stream = await openAdaptiveOpenAiStream({
          client,
          modelId,
          messages: step > 0 ? compactOpenAiLoopMessages(loopMessages) : loopMessages,
          reasoningEffort: 'medium',
          tools: allTools,
          state: streamState,
          signal: controller.signal
        })

        let roundText = ''
        let roundReasoning = ''
        const pendingByIndex = new Map<number, { id: string; name: string; arguments: string }>()
        for await (const part of stream) {
          if (controller.signal.aborted) break
          const delta = part.choices?.[0]?.delta as
            | (OpenAI.Chat.Completions.ChatCompletionChunk.Choice.Delta & {
                reasoning_content?: string
              })
            | undefined
          if (!delta) continue
          if (typeof delta.reasoning_content === 'string') roundReasoning += delta.reasoning_content
          if (typeof delta.content === 'string') roundText += delta.content
          if (Array.isArray(delta.tool_calls)) {
            for (const tcDelta of delta.tool_calls) {
              const idx = tcDelta.index ?? 0
              const cur = pendingByIndex.get(idx) ?? {
                id: tcDelta.id || `auto_${step}_${idx}`,
                name: '',
                arguments: ''
              }
              if (tcDelta.id) cur.id = tcDelta.id
              if (tcDelta.function?.name) cur.name += tcDelta.function.name
              if (tcDelta.function?.arguments) cur.arguments += tcDelta.function.arguments
              pendingByIndex.set(idx, cur)
            }
          }
        }
        if (roundText.trim()) finalOutput = roundText.trim()

        const toolCalls = Array.from(pendingByIndex.entries())
          .sort((a, b) => a[0] - b[0])
          .map(([, v]) => v)
          .filter((tc) => tc.name.trim().length > 0)

        if (toolCalls.length === 0) break

        loopMessages.push({
          role: 'assistant',
          content: roundText || null,
          ...(roundReasoning ? { reasoning_content: roundReasoning } : {}),
          tool_calls: toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function' as const,
            function: { name: tc.name, arguments: tc.arguments || '{}' }
          }))
        })
        for (const tc of toolCalls) {
          const r = await runTool(tc.name, tc.arguments)
          loopMessages.push({ role: 'tool', tool_call_id: tc.id, content: r.output })
        }
      }
    }

    return {
      ok: true,
      output: finalOutput || '任务已执行完毕（未产生文本总结）。',
      steps
    }
  } catch (err) {
    const formatted = formatOpenAIError(err)
    return {
      ok: false,
      output: '',
      steps,
      error: formatted.message
    }
  } finally {
    input.signal?.removeEventListener('abort', onParentAbort)
  }
}
