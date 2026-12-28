import { exec } from 'node:child_process'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import type OpenAI from 'openai'
import type { McpServerConfig, McpTestResult, McpToolSummary } from '../types'
import { formatFriendlyError } from '../utils/errorMessages'
import { checkLocalPort } from './portTools'

const MCP_CONNECT_TIMEOUT_MS = 15_000

function checkCommandExists(cmd: string): Promise<boolean> {
  return new Promise((resolve) => {
    const check = process.platform === 'win32' ? `where ${cmd}` : `which ${cmd}`
    exec(check, { timeout: 3000, windowsHide: true }, (err) => {
      resolve(!err)
    })
  })
}

interface ActiveMcpConnection {
  client: Client
  configKey: string
  close: () => Promise<void>
}

const connectionPool = new Map<string, ActiveMcpConnection>()

function buildConfigKey(server: McpServerConfig): string {
  return JSON.stringify({
    transport: server.transport,
    command: server.command,
    args: server.args,
    env: server.env,
    url: server.url,
    headers: server.headers
  })
}

async function createMcpConnection(server: McpServerConfig): Promise<ActiveMcpConnection> {
  const client = new Client(
    { name: 'momo-studio', version: '0.6.0' },
    { capabilities: {} }
  )

  let transport: StdioClientTransport | SSEClientTransport | StreamableHTTPClientTransport

  if (server.transport === 'stdio') {
    const command = (server.command || '').trim()
    if (!command) {
      throw new Error('STDIO 模式下启动命令（command）不能为空')
    }
    // 提前检测 uvx / npx 等本地运行时是否存在，给出清晰中文安装指引
    const baseCmd = command.replace(/^['"]|['"]$/g, '')
    if (!baseCmd.includes('/') && !baseCmd.includes('\\')) {
      const exists = await checkCommandExists(baseCmd)
      if (!exists) {
        if (baseCmd.toLowerCase() === 'uvx' || baseCmd.toLowerCase() === 'uv') {
          throw new Error(
            '未检测到 uvx 命令（官方 Fetch MCP 为 Python 包）。请先在终端运行：pip install uv 或 powershell -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"，安装后重启 MoMo Studio。'
          )
        }
        throw new Error(`未在本机 PATH 中找到启动命令「${baseCmd}」，请确认对应运行时已安装。`)
      }
    }
    const mergedEnv: Record<string, string> = {}
    for (const [k, v] of Object.entries(process.env)) {
      if (typeof v === 'string') mergedEnv[k] = v
    }
    if (server.env) {
      for (const [k, v] of Object.entries(server.env)) {
        if (k.trim()) mergedEnv[k.trim()] = v
      }
    }
    transport = new StdioClientTransport({
      command,
      args: server.args ?? [],
      env: mergedEnv
    })
  } else {
    const rawUrl = (server.url || '').trim()
    if (!rawUrl) {
      throw new Error('远程 MCP 服务 URL 不能为空')
    }
    let parsedUrl: URL
    try {
      parsedUrl = new URL(rawUrl)
    } catch {
      throw new Error(`MCP 服务 URL 格式无效：${rawUrl}`)
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error(`不支持的协议 ${parsedUrl.protocol}，仅支持 http:// 或 https://`)
    }

    // 针对本机 MCP 服务（localhost / 127.0.0.1 / ::1）提前做快速 TCP 端口连通检查，避免白等 15 秒超时
    const hostLower = parsedUrl.hostname.toLowerCase()
    if (hostLower === 'localhost' || hostLower === '127.0.0.1' || hostLower === '::1' || hostLower === '[::1]') {
      const port = Number(parsedUrl.port) || (parsedUrl.protocol === 'https:' ? 443 : 80)
      const cleanHost = hostLower === '[::1]' ? '::1' : hostLower
      const check = await checkLocalPort(port, cleanHost, { timeoutMs: 500, includeOwner: false })
      if (!check.inUse) {
        throw new Error(
          `本地 MCP 服务端口 ${parsedUrl.hostname}:${port} 未在监听，请先启动对应的本地 MCP 服务进程再重试。`
        )
      }
    }

    const requestInit: RequestInit | undefined =
      server.headers && Object.keys(server.headers).length > 0
        ? { headers: server.headers }
        : undefined

    if (server.transport === 'sse') {
      transport = new SSEClientTransport(parsedUrl, { requestInit })
    } else {
      transport = new StreamableHTTPClientTransport(parsedUrl, { requestInit })
    }
  }

  await Promise.race([
    client.connect(transport),
    new Promise<never>((_resolve, reject) =>
      setTimeout(() => reject(new Error(`连接 MCP 服务超时（>${MCP_CONNECT_TIMEOUT_MS / 1000}s）`)), MCP_CONNECT_TIMEOUT_MS)
    )
  ])

  return {
    client,
    configKey: buildConfigKey(server),
    close: async () => {
      try {
        await client.close()
      } catch {
        // ignore close errors
      }
    }
  }
}

async function getOrConnectMcp(server: McpServerConfig): Promise<Client> {
  const key = buildConfigKey(server)
  const existing = connectionPool.get(server.id)
  if (existing && existing.configKey === key) {
    return existing.client
  }
  if (existing) {
    await existing.close()
    connectionPool.delete(server.id)
  }

  const conn = await createMcpConnection(server)
  connectionPool.set(server.id, conn)
  return conn.client
}

export async function disconnectMcpServer(serverId: string): Promise<void> {
  const existing = connectionPool.get(serverId)
  if (existing) {
    connectionPool.delete(serverId)
    await existing.close()
  }
}

export async function disconnectAllMcpServers(): Promise<void> {
  const all = Array.from(connectionPool.values())
  connectionPool.clear()
  await Promise.all(all.map((c) => c.close()))
}

export async function testAndDiscoverMcpTools(server: McpServerConfig): Promise<McpTestResult> {
  let tempConn: ActiveMcpConnection | null = null
  try {
    tempConn = await createMcpConnection(server)
    const listed = await tempConn.client.listTools()
    const tools: McpToolSummary[] = (listed.tools || []).map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: (t.inputSchema as Record<string, unknown>) || { type: 'object', properties: {} }
    }))

    return {
      ok: true,
      tools,
      message: `连接成功，发现 ${tools.length} 个 MCP 工具`
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err)
    const friendly = formatFriendlyError(rawMsg)
    return {
      ok: false,
      tools: [],
      message: friendly.summary,
      rawError: friendly.detail
    }
  } finally {
    if (tempConn) {
      await tempConn.close()
    }
  }
}

export interface BoundMcpToolEntry {
  namespacedName: string
  server: McpServerConfig
  originalName: string
  schema: OpenAI.Chat.Completions.ChatCompletionTool
}

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_]/g, '_').slice(0, 24) || 'srv'
}

export async function resolveBoundMcpTools(
  servers: McpServerConfig[]
): Promise<{
  entries: Map<string, BoundMcpToolEntry>
  schemas: OpenAI.Chat.Completions.ChatCompletionTool[]
  errors: string[]
}> {
  const entries = new Map<string, BoundMcpToolEntry>()
  const schemas: OpenAI.Chat.Completions.ChatCompletionTool[] = []
  const errors: string[] = []

  for (const server of servers) {
    if (!server.enabled) continue
    try {
      const client = await getOrConnectMcp(server)
      const listed = await client.listTools()
      const slug = sanitizeSlug(server.name || server.id)

      for (const tool of listed.tools || []) {
        const namespacedName = `mcp__${slug}__${tool.name}`
        const schema: OpenAI.Chat.Completions.ChatCompletionTool = {
          type: 'function',
          function: {
            name: namespacedName,
            description: `[MCP: ${server.name}] ${tool.description || tool.name}`,
            parameters:
              (tool.inputSchema as Record<string, unknown>) || {
                type: 'object',
                properties: {}
              }
          }
        }
        entries.set(namespacedName, {
          namespacedName,
          server,
          originalName: tool.name,
          schema
        })
        schemas.push(schema)
      }
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : String(err)
      const friendly = formatFriendlyError(rawMsg)
      errors.push(`MCP「${server.name}」连接失败：${friendly.summary}`)
    }
  }

  return { entries, schemas, errors }
}

export async function callBoundMcpTool(
  entry: BoundMcpToolEntry,
  rawArgs: string,
  maxOutputChars = 8000
): Promise<{ ok: boolean; output: string }> {
  let parsedArgs: Record<string, unknown> = {}
  if (rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        parsedArgs = parsed as Record<string, unknown>
      } else {
        return { ok: false, output: `Error: MCP 工具 '${entry.originalName}' 参数必须是 JSON 对象` }
      }
    } catch (err) {
      return {
        ok: false,
        output: `Error: MCP 工具参数 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  }

  try {
    const client = await getOrConnectMcp(entry.server)
    const result = await client.callTool({
      name: entry.originalName,
      arguments: parsedArgs
    })

    const contentList = Array.isArray(result.content) ? result.content : []
    const textParts = contentList.map((item) => {
      if (item && typeof item === 'object' && 'text' in item && typeof item.text === 'string') {
        return item.text
      }
      return JSON.stringify(item)
    })

    let combined = textParts.join('\n').trim() || JSON.stringify(result)
    if (combined.length > maxOutputChars) {
      const omitted = combined.length - maxOutputChars
      combined = `${combined.slice(0, maxOutputChars)}\n...[输出过长，已截断省略 ${omitted} 字符]`
    }

    const isErr = Boolean(result.isError)
    return { ok: !isErr, output: combined }
  } catch (err) {
    // 连接异常时主动清理池中坏连接，下次可自动重连
    await disconnectMcpServer(entry.server.id)
    const rawMsg = err instanceof Error ? err.message : String(err)
    const friendly = formatFriendlyError(rawMsg)
    return {
      ok: false,
      output: `Error: MCP 工具 '${entry.originalName}' 调用失败：${friendly.summary}${friendly.detail ? `\n原始报错：${friendly.detail}` : ''}`
    }
  }
}
