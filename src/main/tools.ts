import { exec, execFile, type ChildProcess } from 'node:child_process'
import fs from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { TextDecoder } from 'node:util'
import type OpenAI from 'openai'
import type { CreateDocxSpec } from './docxGenerator'
import { fetchDynamicPageText } from './dynamicFetch'
import { writeAssistantMemory } from './memory'
import {
  checkLocalPort,
  findFreeLocalPort,
  listLocalListeningPorts,
  probeLocalHttpHealth
} from './portTools'
import type { CreatePptSpec } from './pptGenerator'
import { performWebSearch } from './webSearch'

async function loadMammoth(): Promise<typeof import('mammoth')> {
  const mod = await import('mammoth')
  return ((mod as unknown as { default?: typeof import('mammoth') }).default ?? mod) as typeof import('mammoth')
}

async function loadXlsx(): Promise<typeof import('xlsx')> {
  const mod = await import('xlsx')
  const maybeDefault = (mod as unknown as { default?: typeof import('xlsx') }).default
  return maybeDefault && maybeDefault.utils ? maybeDefault : mod
}

/** 高风险工具（审核模式下执行需确认弹窗；自动模式下工作区/桌面内可自动放行） */
export const HIGH_RISK_TOOLS = new Set<string>([
  'write_file',
  'edit_file',
  'multi_edit_file',
  'revert_last_edit',
  'create_ppt',
  'create_docx',
  'create_excel',
  'run_command'
])

/** 只读与记忆/联网/端口诊断工具（授权范围内免弹窗直接执行） */
export const READ_ONLY_OR_SAFE_TOOLS = new Set<string>([
  'list_dir',
  'read_file',
  'search_files',
  'read_document',
  'git_inspect',
  'check_port',
  'find_free_port',
  'list_listening_ports',
  'web_search',
  'fetch_url',
  'update_memory'
])

/** 自动编辑前滚动快照栈（用于 revert_last_edit 一键安全回滚，最多保留 30 份） */
interface FileEditSnapshot {
  existed: boolean
  content: string
  savedAt: number
}

const MAX_EDIT_SNAPSHOTS = 30
const fileEditSnapshots = new Map<string, FileEditSnapshot[]>()

function snapshotKey(filePath: string): string {
  const abs = path.resolve(filePath)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

async function recordPreEditSnapshot(targetPath: string): Promise<void> {
  const key = snapshotKey(targetPath)
  let snap: FileEditSnapshot
  try {
    const stat = await fs.stat(targetPath)
    if (!stat.isFile() || stat.size > 4 * 1024 * 1024) return
    const content = await fs.readFile(targetPath, 'utf-8')
    snap = { existed: true, content, savedAt: Date.now() }
  } catch {
    snap = { existed: false, content: '', savedAt: Date.now() }
  }
  const stack = fileEditSnapshots.get(key) ?? []
  stack.push(snap)
  if (stack.length > 5) stack.shift()
  fileEditSnapshots.set(key, stack)
  if (fileEditSnapshots.size > MAX_EDIT_SNAPSHOTS) {
    const oldestKey = fileEditSnapshots.keys().next().value
    if (oldestKey) fileEditSnapshots.delete(oldestKey)
  }
}

function runGitReadOnly(cwd: string, gitArgs: string[], timeoutMs = 8000): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    execFile(
      'git',
      gitArgs,
      { cwd, encoding: 'buffer', maxBuffer: 2 * 1024 * 1024, timeout: timeoutMs, windowsHide: true },
      (err, stdoutBuf, stderrBuf) => {
        const stdout = decodeShellBuffer(stdoutBuf).trim()
        const stderr = decodeShellBuffer(stderrBuf).trim()
        if (err) {
          resolve({
            ok: false,
            output: `Error: git 执行失败（${stderr || err.message}）`
          })
          return
        }
        resolve({ ok: true, output: stdout || '(无输出)' })
      }
    )
  })
}

const MAX_SEARCH_RESULTS = 50
const MAX_DOCUMENT_CHARS = 8000
const MAX_SHELL_STREAM_CHARS = 8000
const DEFAULT_SHELL_TIMEOUT_SEC = 60

const IGNORED_SEARCH_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'out',
  '.next',
  '__pycache__',
  '.venv',
  'venv'
])

export function getUserDesktopPath(): string {
  return path.join(os.homedir(), 'Desktop')
}

export function getUserDocumentsPath(): string {
  return path.join(os.homedir(), 'Documents')
}

export function getDefaultWorkspacePath(): string {
  return path.join(getUserDocumentsPath(), 'MoMo-Workspace')
}

/** 识别灾难级系统破坏命令（即便在全自动模式下也强制拦截弹窗审核） */
export function isCatastrophicCommand(command: string): boolean {
  const c = command.toLowerCase()
  const patterns = [
    /\bformat\s+[a-z]:/i,
    /\bformat-volume\b/i,
    /\bclear-disk\b/i,
    /\bdiskpart\b/i,
    /\bbcdedit\b/i,
    /\breg\s+delete\s+hklm/i,
    /\b(rd|rmdir)\s+.*(\/s|\/q).*(c:\\windows|c:\\program|c:\\$)/i,
    /\bremove-item\b.*(c:\\windows|c:\\program|c:\\users\\[^\\]+\s*$)/i,
    /\b(takeown|icacls)\b.*c:\\windows/i,
    /\brm\s+-[a-z]*r[a-z]*f?\s+\/(\s|$)/i,
    /\b(shutdown|stop-computer|restart-computer)\b/i,
    /\bcipher\s+\/w/i
  ]
  return patterns.some((re) => re.test(c))
}

/** 识别删除/不可逆覆盖命令（在审核模式和自动模式下均需人工确认） */
export function isDestructiveCommand(command: string): boolean {
  if (isCatastrophicCommand(command)) return true
  const patterns = [
    /(^|[;&|]\s*)(del|erase|rd|rmdir|remove-item|ri)\b/i,
    /(^|[;&|]\s*)rm\s+/i,
    /\bgit\s+reset\s+--hard\b/i,
    /\bgit\s+clean\s+-[a-z]*f/i,
    /\bclear-content\b/i
  ]
  return patterns.some((re) => re.test(command))
}

/** 识别系统核心受保护目录（禁止静默写入） */
export function isSystemProtectedPath(targetPath: string): boolean {
  if (process.platform !== 'win32') {
    const norm = path.resolve(targetPath)
    return norm.startsWith('/etc/') || norm.startsWith('/System/') || norm === '/etc'
  }
  const lower = path.resolve(targetPath).toLowerCase()
  const blocked = [
    'c:\\windows',
    'c:\\program files',
    'c:\\program files (x86)',
    'c:\\programdata'
  ]
  return blocked.some((prefix) => lower === prefix || lower.startsWith(`${prefix}\\`))
}

/** 把 desktop/xxx、桌面/xxx、~/xxx 友好路径解析为真实绝对路径 */
export function expandFriendlyPath(rawPath: string): string {
  const trimmed = rawPath.trim()
  const desktop = getUserDesktopPath()
  const home = os.homedir()

  if (trimmed === '~' || trimmed === '~/') return home
  if (trimmed.startsWith('~/') || trimmed.startsWith('~\\')) {
    return path.join(home, trimmed.slice(2))
  }

  const lower = trimmed.toLowerCase()
  if (lower === 'desktop' || trimmed === '桌面') {
    return desktop
  }
  if (lower.startsWith('desktop/') || lower.startsWith('desktop\\')) {
    return path.join(desktop, trimmed.slice('desktop/'.length))
  }
  if (trimmed.startsWith('桌面/') || trimmed.startsWith('桌面\\')) {
    return path.join(desktop, trimmed.slice('桌面/'.length))
  }

  return trimmed
}

export class OutOfWorkspaceError extends Error {
  readonly rawPath: string
  readonly resolvedTarget: string
  readonly workspaceRoots: string[]

  constructor(rawPath: string, resolvedTarget: string, workspaceRoots: string[], message?: string) {
    super(
      message ||
        `路径越界被拒绝：'${rawPath}'（实际路径 '${resolvedTarget}'）超出已授权工作区`
    )
    this.name = 'OutOfWorkspaceError'
    this.rawPath = rawPath
    this.resolvedTarget = resolvedTarget
    this.workspaceRoots = workspaceRoots
  }
}

export interface WorkspaceToolOptions {
  /** 支持多个授权工作区目录（向后兼容单目录 workspacePath） */
  workspacePath?: string
  workspacePaths?: string[]
  assistantId?: string
  allowShell: boolean
  allowOutsideOnce?: boolean
  maxOutputChars?: number
  signal?: AbortSignal
}

export const MEMORY_TOOL_SCHEMA: OpenAI.Chat.Completions.ChatCompletionTool = {
  type: 'function',
  function: {
    name: 'update_memory',
    description:
      '覆盖写入当前助手的跨会话长期记忆文件 MEMORY.md（必须传入整理后的完整新版 Markdown 内容，而非追加）。当用户告诉你长期偏好、回答格式要求、重要事实或项目关键结论时请主动调用更新；只记长期有用的内容，严禁记录临时闲聊或临时开关/工具能力边界（如“未开启联网/没有网络能力”）；总字数请控制在 3000 字以内。',
    parameters: {
      type: 'object',
      properties: {
        content: {
          type: 'string',
          description: '整理后的完整新版 Markdown 记忆文本（将覆盖写入 MEMORY.md）。'
        }
      },
      required: ['content']
    }
  }
}

export const WEB_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description:
        '实时联网搜索互联网公开信息（免费零配置，支持中英文查询），返回标题、链接与摘要。用于查询最新新闻、技术文档、产品资料、价格行情等。',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: '搜索关键词。' },
          limit: { type: 'integer', description: '返回结果数量，默认 6（1~10）。' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'fetch_url',
      description: '抓取指定网页链接（http/https）的正文纯文本内容（最多 8000 字），用于深入阅读搜索到的参考页面。',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: '完整网页 URL（以 http:// 或 https:// 开头）。' }
        },
        required: ['url']
      }
    }
  }
]

export const WORKSPACE_TOOL_SCHEMAS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'create_ppt',
      description:
        '直接生成精美专业 16:9 PowerPoint 演示文稿（.pptx）文件（纯本地零依赖，无需 Python）。支持 5 套现代配色主题与 7 种丰富版式（title封面、cards亮点卡片、two-column双栏对比、bullets要点列表、table对比表格、quote金句、ending致谢尾页）。当用户要求制作 PPT 并保存到桌面或工作区时，请直接调用本工具生成完整 6~10 页内容，path 可直接写 "desktop/文件名.pptx" 或绝对路径！',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '输出文件路径，例如 "desktop/自我介绍.pptx" 或工作区相对路径 "report.pptx"。'
          },
          title: { type: 'string', description: '演示文稿主标题。' },
          subtitle: { type: 'string', description: '封面副标题（可选）。' },
          author: { type: 'string', description: '作者或品牌名（可选，默认 MoMo Studio）。' },
          theme: {
            type: 'string',
            enum: ['midnight-indigo', 'ocean-blue', 'emerald-clean', 'warm-sunset', 'minimal-light'],
            description: '视觉配色主题：科技深蓝 midnight-indigo、清爽商务 ocean-blue、清新翡翠 emerald-clean、创意暖紫 warm-sunset、极简白底 minimal-light。'
          },
          slides: {
            type: 'array',
            description: '幻灯片页面数组（建议 6~10 页，混搭 cards / two-column / table / bullets / ending 版式让排版更美观）。',
            items: {
              type: 'object',
              properties: {
                layout: {
                  type: 'string',
                  enum: ['title', 'bullets', 'two-column', 'cards', 'table', 'quote', 'ending']
                },
                title: { type: 'string' },
                subtitle: { type: 'string' },
                bullets: { type: 'array', items: { type: 'string' } },
                leftTitle: { type: 'string' },
                leftBullets: { type: 'array', items: { type: 'string' } },
                rightTitle: { type: 'string' },
                rightBullets: { type: 'array', items: { type: 'string' } },
                cards: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      title: { type: 'string' },
                      value: { type: 'string' },
                      description: { type: 'string' }
                    },
                    required: ['title', 'description']
                  }
                },
                tableHeaders: { type: 'array', items: { type: 'string' } },
                tableRows: {
                  type: 'array',
                  items: { type: 'array', items: { type: 'string' } }
                },
                quote: { type: 'string' },
                quoteAuthor: { type: 'string' },
                notes: { type: 'string' }
              },
              required: ['title']
            }
          }
        },
        required: ['path', 'title', 'slides']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_docx',
      description:
        '直接生成排版美观的专业 Word 文档（.docx）文件（纯本地零依赖，无需 Python/Office）。支持文档标题、副标题、多级标题（1/2/3）、正文段落、项目符号列表、浅蓝高亮提示框（callout）与样式化数据表格；path 可直接写 "desktop/方案书.docx" 或工作区路径。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '输出 .docx 文件路径，例如 "desktop/项目周报.docx"。'
          },
          title: { type: 'string', description: '文档主标题。' },
          subtitle: { type: 'string', description: '副标题（可选）。' },
          author: { type: 'string', description: '作者或部门名（可选）。' },
          sections: {
            type: 'array',
            description: '文档章节数组。',
            items: {
              type: 'object',
              properties: {
                heading: { type: 'string' },
                level: { type: 'integer', enum: [1, 2, 3] },
                paragraphs: { type: 'array', items: { type: 'string' } },
                bullets: { type: 'array', items: { type: 'string' } },
                callout: { type: 'string' },
                tableHeaders: { type: 'array', items: { type: 'string' } },
                tableRows: {
                  type: 'array',
                  items: { type: 'array', items: { type: 'string' } }
                }
              }
            }
          }
        },
        required: ['path', 'title', 'sections']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'create_excel',
      description:
        '直接创建多工作表 Excel 电子表格（.xlsx）文件（纯本地零依赖）。支持传入多个 Sheet 的表头与数据行，自动调整列宽；path 可写 "desktop/报表.xlsx" 或工作区路径。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '输出 .xlsx 文件路径，如 "desktop/销售汇总.xlsx"。' },
          sheets: {
            type: 'array',
            description: '工作表数组。',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string', description: 'Sheet 名称（如 Sheet1 / 汇总）。' },
                headers: { type: 'array', items: { type: 'string' } },
                rows: {
                  type: 'array',
                  items: { type: 'array', items: { type: 'string' } }
                }
              },
              required: ['name', 'headers', 'rows']
            }
          }
        },
        required: ['path', 'sheets']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_dir',
      description: '列出授权工作区或桌面指定目录的文件与子文件夹（支持 "."、"desktop"、相对路径或绝对路径）。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '目录路径，默认 "." 表示主工作区根目录；填 "desktop" 可查看桌面。'
          }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '按行号读取授权工作区内的纯文本文件（代码、Markdown、TXT、JSON、CSV 等）。若是 .pdf/.docx/.xlsx 请改用 read_document。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径。' },
          start_line: { type: 'integer', description: '起始行号（从 1 开始，默认 1）。' },
          end_line: { type: 'integer', description: '结束行号（默认 200）。' }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description:
        '在授权工作区内递归搜索文件：支持按文件名通配符（如 *.xlsx、*.docx、*report*）或按文件内容关键词搜索，自动忽略 node_modules 和 .git，最多返回 50 条命中结果。',
      parameters: {
        type: 'object',
        properties: {
          pattern: {
            type: 'string',
            description: '文件名通配符（例如 "*.xlsx"、"*总结*.md"），可与 query 单独或组合使用。'
          },
          query: {
            type: 'string',
            description: '要在文本文件内容中搜索的关键词（不区分大小写）。'
          },
          path: {
            type: 'string',
            description: '起始搜索目录，默认 "." 表示搜索全部已授权工作区。'
          }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'read_document',
      description:
        '读取并提取办公文档正文内容：支持 .pdf（提取文字）、.docx（提取 Word 正文）、.xlsx（读取每个 Sheet 转为 CSV 表格摘要）。单文件超过 8000 字自动截断并提示。',
      parameters: {
        type: 'object',
        properties: {
          path: {
            type: 'string',
            description: '文档文件路径（支持 .pdf / .docx / .xlsx / .txt / .md）。'
          }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description:
        '在授权工作区或桌面创建或覆盖写入文本文件（自动创建父目录）。可用于生成报告（如 summary.md）、HTML 网页、代码脚本或配置。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径，支持 "desktop/xxx.md" 或工作区路径。' },
          content: { type: 'string', description: '要写入的完整 UTF-8 文本内容。' }
        },
        required: ['path', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'edit_file',
      description: '精确替换授权工作区内文件中的一段文本（old_text 必须精确匹配；系统会自动留存修改前快照，可用 revert_last_edit 撤回）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径。' },
          old_text: { type: 'string', description: '待替换的原始文本片段。' },
          new_text: { type: 'string', description: '替换后的新文本片段。' }
        },
        required: ['path', 'old_text', 'new_text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'multi_edit_file',
      description:
        '原子批量修改同一个文件的多处片段（类似 Codex apply_patch）：先全部校验每一处 old_text 是否精确存在，全部匹配后才一次性落盘，若任意一处不匹配则零改动报错；自动留存快照支持 revert_last_edit 撤回。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '文件路径。' },
          edits: {
            type: 'array',
            description: '要依次应用的替换项数组（每项包含 old_text 和 new_text）。',
            items: {
              type: 'object',
              properties: {
                old_text: { type: 'string' },
                new_text: { type: 'string' }
              },
              required: ['old_text', 'new_text']
            }
          }
        },
        required: ['path', 'edits']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'revert_last_edit',
      description: '撤回对指定文件的最近一次 write_file / edit_file / multi_edit_file 改动，恢复到修改前完整内容（若原为新建文件则安全移除）。',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '要回滚的文件路径。' }
        },
        required: ['path']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'git_inspect',
      description:
        '只读查看授权工作区 Git 仓库状态（无需开启终端命令权限）：支持 status（工作树变更）、diff（未暂存或暂存区差异）、log（最近提交记录）与 branch（当前分支）。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['status', 'diff', 'log', 'branch'],
            description: '查看类型：status / diff / log / branch。'
          },
          path: {
            type: 'string',
            description: '可选工作区或子目录/文件路径，默认为主工作区根目录。'
          },
          staged: {
            type: 'boolean',
            description: '仅当 action=diff 时有效，true 查看暂存区 --cached 差异。'
          },
          limit: {
            type: 'integer',
            description: '仅当 action=log 时有效，返回最近提交条数（默认 10，最大 30）。'
          }
        },
        required: ['action']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'check_port',
      description:
        '检测本机指定 TCP 端口（127.0.0.1 / ::1）是否已被占用、占用进程 PID 与名称、以及操作系统是否允许绑定（自动识别 Windows Hyper-V 保留端口 EACCES）；可选 probe_http 顺便验证本机 HTTP 服务是否返回 200。启动任何本地开发服务器前务必先调用本工具！',
      parameters: {
        type: 'object',
        properties: {
          port: { type: 'integer', description: '要检测的端口号（1 ~ 65535）。' },
          host: { type: 'string', description: '本机地址，默认 127.0.0.1（仅限回环地址）。' },
          probe_http: {
            type: 'boolean',
            description: '可选，设为 true 时同时发送本机 HTTP GET 探测服务健康状态。'
          },
          http_path: {
            type: 'string',
            description: '配合 probe_http 使用的请求路径，默认 "/"。'
          }
        },
        required: ['port']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_free_port',
      description:
        '从指定起始端口开始自动扫描并返回下一个真正空闲且可绑定的本机安全端口（自动跳过被占用端口与 Windows 系统保留端口段）。需要启动本地服务或分配测试端口时直接调用。',
      parameters: {
        type: 'object',
        properties: {
          start_port: { type: 'integer', description: '起始端口号，默认 3000。' },
          end_port: { type: 'integer', description: '最大搜索端口号，默认 65535。' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_listening_ports',
      description: '列出当前本机正在监听的 TCP 端口清单及对应进程 PID / 名称，用于快速排查端口冲突与识别已运行的本地服务（如开发服务器、Ollama、代理端口等）。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: '最多返回条数，默认 40（上限 120）。' }
        },
        required: []
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_command',
      description:
        '在授权工作区内执行系统终端命令：可以调用 python/py、node、git 等系统命令进行复杂数据处理、脚本执行、代码测试与自动化任务（工作目录默认为主工作区，超时默认 60 秒）。重要安全提示：若要执行删除文件类命令（如 del / rm / Remove-Item），务必先向用户明确说明要删除的文件清单并获同意。',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: '要执行的终端命令。' },
          cwd: {
            type: 'string',
            description: '可选执行目录（必须在已授权工作区内），默认为主工作区根目录。'
          },
          timeout: { type: 'integer', description: '超时秒数，默认 60 秒（最大 300 秒）。' }
        },
        required: ['command']
      }
    }
  }
]

function normalizeWorkspaceRoots(options: WorkspaceToolOptions): string[] {
  const list: string[] = []
  if (Array.isArray(options.workspacePaths)) {
    for (const p of options.workspacePaths) {
      if (typeof p === 'string' && p.trim()) list.push(path.resolve(p.trim()))
    }
  }
  if (typeof options.workspacePath === 'string' && options.workspacePath.trim()) {
    list.push(path.resolve(options.workspacePath.trim()))
  }
  return Array.from(new Set(list))
}

function isInsideRoot(realRoot: string, candidatePath: string): boolean {
  const normalizedRoot = process.platform === 'win32' ? realRoot.toLowerCase() : realRoot
  const normalizedCandidate =
    process.platform === 'win32' ? candidatePath.toLowerCase() : candidatePath

  const rel = path.relative(normalizedRoot, normalizedCandidate)
  if (rel === '') return true
  if (rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    return false
  }
  return true
}

function isInsideAnyRoot(realRoots: string[], candidatePath: string): boolean {
  return realRoots.some((root) => isInsideRoot(root, candidatePath))
}

/**
 * 严格路径防越界校验（支持多工作区 + 符号链接/NTFS Junction 检测 + 单次显式授权放行）：
 * - 越界时抛出 OutOfWorkspaceError，由主进程决定直接拒绝或弹出“允许本次访问工作区外路径”确认框。
 */
export async function resolveSafePath(
  workspaceRootsInput: string | string[],
  rawPath: string,
  allowOutsideOnce = false
): Promise<string> {
  if (!rawPath || rawPath.includes('\0')) {
    throw new Error('路径非法：包含空字节或为空')
  }

  const expanded = expandFriendlyPath(rawPath)
  const rawRoots = Array.isArray(workspaceRootsInput) ? workspaceRootsInput : [workspaceRootsInput]
  const realRoots: string[] = []
  for (const r of rawRoots) {
    if (!r.trim()) continue
    const resolved = path.resolve(r)
    const real = await fs.realpath(resolved).catch(() => resolved)
    realRoots.push(real)
  }

  if (realRoots.length === 0) {
    throw new Error('尚未配置授权工作目录')
  }

  const primaryRoot = realRoots[0]
  const lexicalTarget = path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(primaryRoot, expanded)

  if (allowOutsideOnce) {
    return lexicalTarget
  }

  if (!isInsideAnyRoot(realRoots, lexicalTarget)) {
    throw new OutOfWorkspaceError(
      rawPath,
      lexicalTarget,
      realRoots,
      `路径越界被拒绝：'${rawPath}' 超出已授权工作区 '${realRoots.join(' ; ')}'`
    )
  }

  // 检查目标路径或其最近存在祖先的真实物理指向，阻止符号链接/Junction 逃逸
  let cursor = lexicalTarget
  while (true) {
    const lstat = await fs.lstat(cursor).catch(() => null)
    if (lstat) {
      let realCursor: string
      try {
        realCursor = await fs.realpath(cursor)
      } catch {
        throw new OutOfWorkspaceError(
          rawPath,
          cursor,
          realRoots,
          `符号链接越界被拒绝：'${rawPath}' 指向无效或受限目标`
        )
      }
      if (!isInsideAnyRoot(realRoots, realCursor)) {
        throw new OutOfWorkspaceError(
          rawPath,
          realCursor,
          realRoots,
          `符号链接越界被拒绝：'${rawPath}' 实际指向工作区外部 '${realCursor}'`
        )
      }
      break
    }

    const parent = path.dirname(cursor)
    if (parent === cursor) break
    cursor = parent
  }

  return lexicalTarget
}

function truncateOutput(text: string, maxChars: number, label = '输出'): string {
  if (text.length <= maxChars) return text
  const omitted = text.length - maxChars
  return `${text.slice(0, maxChars)}\n...[${label}超过 ${maxChars} 字已截断，省略 ${omitted} 字]`
}

function globToRegExp(glob: string): RegExp {
  const escaped = glob
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.')
  return new RegExp(`^${escaped}$`, 'i')
}

type PdfParseFn = (buffer: Uint8Array | Buffer) => Promise<{ text: string; numpages?: number }>

function loadPdfParser(): PdfParseFn {
  const req = typeof require === 'function' ? require : createRequire(import.meta.url)
  const mod = req('pdf-parse/lib/pdf-parse.js') as PdfParseFn | { default?: PdfParseFn }
  if (typeof mod === 'function') return mod
  if (mod && typeof mod.default === 'function') return mod.default
  throw new Error('无法加载 pdf-parse 解析器')
}

const MAX_RICH_DOC_BYTES = 25 * 1024 * 1024

export async function readRichDocument(targetPath: string, displayPath: string): Promise<string> {
  const stat = await fs.stat(targetPath)
  if (stat.size > MAX_RICH_DOC_BYTES) {
    throw new Error(
      `文件体积过大（${(stat.size / (1024 * 1024)).toFixed(1)} MB > 25 MB 上限），已拒绝解析以防内存溢出`
    )
  }
  const ext = path.extname(targetPath).toLowerCase()
  const buffer = await fs.readFile(targetPath)

  if (ext === '.pdf') {
    if (buffer.length === 0) throw new Error('PDF 文件为空（0 字节）')
    const parsePdf = loadPdfParser()
    const parsed = await parsePdf(Uint8Array.from(buffer))
    const text = (parsed?.text || '').trim()
    if (!text) return `文件 ${displayPath}（PDF 共 ${parsed?.numpages ?? 0} 页，未提取到可选中文本）`
    const header = `文档 ${displayPath}（PDF，共 ${parsed?.numpages ?? '?'} 页，提取 ${text.length} 字）：\n`
    return header + truncateOutput(text, MAX_DOCUMENT_CHARS, '文档内容')
  }

  if (ext === '.docx') {
    const mammoth = await loadMammoth()
    const result = await mammoth.extractRawText({ buffer })
    const text = (result.value || '').trim()
    if (!text) return `文档 ${displayPath}（Word .docx 内容为空）`
    const header = `文档 ${displayPath}（Word .docx，共 ${text.length} 字）：\n`
    return header + truncateOutput(text, MAX_DOCUMENT_CHARS, '文档内容')
  }

  if (ext === '.xlsx' || ext === '.xls') {
    const XLSX = await loadXlsx()
    const workbook = XLSX.read(buffer, { type: 'buffer' })
    const sheetNames = workbook.SheetNames || []
    if (sheetNames.length === 0) return `表格 ${displayPath} 不包含任何工作表`

    const sections: string[] = []
    for (const name of sheetNames) {
      const sheet = workbook.Sheets[name]
      if (!sheet) continue
      const csv = XLSX.utils.sheet_to_csv(sheet, { blankrows: false }).trim()
      const rowCount = csv ? csv.split(/\r?\n/).length : 0
      sections.push(`=== Sheet: ${name}（共 ${rowCount} 行）===\n${csv || '(空表)'}`)
    }
    const combined = sections.join('\n\n')
    const header = `表格 ${displayPath}（共 ${sheetNames.length} 个 Sheet：${sheetNames.join(', ')}）：\n`
    return header + truncateOutput(combined, MAX_DOCUMENT_CHARS, '表格内容')
  }

  const text = buffer.toString('utf-8')
  return `文档 ${displayPath}（共 ${text.length} 字）：\n` + truncateOutput(text, MAX_DOCUMENT_CHARS, '文档内容')
}

function decodeShellBuffer(buf: Buffer | string | null | undefined): string {
  if (!buf) return ''
  if (typeof buf === 'string') return buf
  if (buf.length === 0) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf)
  } catch {
    try {
      return new TextDecoder('gb18030').decode(buf)
    } catch {
      return buf.toString('utf-8')
    }
  }
}

function killProcessTree(child: ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    const pid = child.pid
    if (!pid) {
      try {
        child.kill('SIGKILL')
      } catch {
        // ignore
      }
      resolve()
      return
    }

    if (process.platform === 'win32') {
      exec(`taskkill /PID ${pid} /T /F`, { windowsHide: true }, () => {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
        resolve()
      })
    } else {
      try {
        process.kill(-pid, 'SIGKILL')
      } catch {
        try {
          child.kill('SIGKILL')
        } catch {
          // ignore
        }
      }
      resolve()
    }
  })
}

function runShellCommand(
  command: string,
  cwd: string,
  timeoutSec: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; output: string }> {
  return new Promise((resolve) => {
    let settled = false
    const effectiveTimeoutSec = Math.max(
      1,
      Math.min(300, Math.floor(timeoutSec) || DEFAULT_SHELL_TIMEOUT_SEC)
    )

    const child = exec(
      command,
      {
        cwd,
        encoding: 'buffer',
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true
      },
      (error, stdoutBuf, stderrBuf) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        if (signal) signal.removeEventListener('abort', onAbort)

        const stdout = decodeShellBuffer(stdoutBuf).trim()
        const stderr = decodeShellBuffer(stderrBuf).trim()
        const exitCode = error && typeof error.code === 'number' ? error.code : error ? 1 : 0

        const parts: string[] = [`exit_code: ${exitCode}`, `cwd: ${cwd}`]
        if (stdout) {
          parts.push(`stdout:\n${truncateOutput(stdout, MAX_SHELL_STREAM_CHARS, 'stdout')}`)
        }
        if (stderr) {
          parts.push(`stderr:\n${truncateOutput(stderr, MAX_SHELL_STREAM_CHARS, 'stderr')}`)
        }
        if (error && !stderr) {
          parts.push(`error: ${error.message}`)
        }
        resolve({ ok: exitCode === 0, output: parts.join('\n') })
      }
    )

    const timer = setTimeout(() => {
      if (settled) return
      settled = true
      if (signal) signal.removeEventListener('abort', onAbort)
      void killProcessTree(child).then(() => {
        resolve({
          ok: false,
          output: `timed_out: true\nexit_code: -1\nerror: 命令执行超时（超过 ${effectiveTimeoutSec} 秒），已强制终止子进程树。请优化命令或拆分为更小步骤重试。`
        })
      })
    }, effectiveTimeoutSec * 1000)

    const onAbort = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      void killProcessTree(child).then(() => {
        resolve({
          ok: false,
          output: 'Error: 命令执行已被用户中止（子进程树已强制终止）'
        })
      })
    }

    if (signal) {
      if (signal.aborted) {
        onAbort()
      } else {
        signal.addEventListener('abort', onAbort, { once: true })
      }
    }
  })
}

async function searchInDirectories(args: {
  searchRoots: string[]
  realAllowedRoots: string[]
  pattern?: string
  query?: string
  allowOutsideOnce: boolean
}): Promise<string> {
  const { searchRoots, realAllowedRoots, pattern, query, allowOutsideOnce } = args
  const nameRegex = pattern?.trim() ? globToRegExp(pattern.trim()) : null
  const queryLower = query?.trim().toLowerCase() || ''

  if (!nameRegex && !queryLower) {
    return 'Error: search_files 至少需要提供 pattern（文件名通配符）或 query（内容关键词）之一'
  }

  const hits: string[] = []
  let truncated = false

  const walk = async (dir: string, displayBase: string): Promise<void> => {
    if (hits.length >= MAX_SEARCH_RESULTS) {
      truncated = true
      return
    }

    const entries = await fs.readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      if (hits.length >= MAX_SEARCH_RESULTS) {
        truncated = true
        return
      }
      if (IGNORED_SEARCH_DIRS.has(entry.name)) continue

      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        const realTarget = await fs.realpath(full).catch(() => null)
        if (!realTarget || (!allowOutsideOnce && !isInsideAnyRoot(realAllowedRoots, realTarget))) {
          continue
        }
      }

      if (entry.isDirectory()) {
        await walk(full, displayBase)
        continue
      }

      const relDisplay = path.relative(displayBase, full) || entry.name
      const nameMatched = nameRegex ? nameRegex.test(entry.name) || nameRegex.test(relDisplay) : true

      if (!nameMatched) continue

      if (!queryLower) {
        hits.push(`[FILE] ${relDisplay} (${full})`)
        continue
      }

      const stat = await fs.stat(full).catch(() => null)
      if (!stat || stat.size > 2 * 1024 * 1024) continue
      const buf = await fs.readFile(full).catch(() => null)
      if (!buf || buf.includes(0)) continue

      const lines = buf.toString('utf-8').split(/\r?\n/)
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].toLowerCase().includes(queryLower)) {
          hits.push(`${relDisplay}:${i + 1}: ${lines[i].trim().slice(0, 160)}`)
          if (hits.length >= MAX_SEARCH_RESULTS) {
            truncated = true
            return
          }
        }
      }
    }
  }

  for (const root of searchRoots) {
    await walk(root, root)
    if (hits.length >= MAX_SEARCH_RESULTS) break
  }

  if (hits.length === 0) {
    return '未找到匹配的文件或内容。'
  }

  return `共找到 ${hits.length} 条命中${truncated ? `（已达上限 ${MAX_SEARCH_RESULTS} 条，结果已截断）` : ''}：\n${hits.join('\n')}`
}

export async function executeWorkspaceTool(
  name: string,
  rawArgs: string,
  options: WorkspaceToolOptions
): Promise<{ ok: boolean; output: string }> {
  const maxChars = options.maxOutputChars ?? 8000

  let args: Record<string, unknown> = {}
  if (rawArgs.trim()) {
    try {
      const parsed = JSON.parse(rawArgs) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        args = parsed as Record<string, unknown>
      } else {
        return { ok: false, output: `Error: 工具 '${name}' 参数必须是 JSON 对象` }
      }
    } catch (err) {
      return {
        ok: false,
        output: `Error: 工具 '${name}' 参数 JSON 解析失败: ${err instanceof Error ? err.message : String(err)}`
      }
    }
  }

  // 免工作区工具：长期记忆
  if (name === 'update_memory') {
    const content = typeof args.content === 'string' ? args.content : null
    if (content === null) {
      return { ok: false, output: 'Error: update_memory 缺少必填参数 content' }
    }
    const assistantId = options.assistantId || 'default'
    const res = await writeAssistantMemory(assistantId, content)
    return {
      ok: true,
      output: `已覆盖更新长期记忆 MEMORY.md（共 ${res.chars} 字）${res.warning ? `\n${res.warning}` : ''}`
    }
  }

  // 免工作区工具：联网搜索与网页抓取
  if (name === 'web_search') {
    const query = typeof args.query === 'string' ? args.query.trim() : ''
    const limit = Number(args.limit) || 6
    if (!query) return { ok: false, output: 'Error: web_search 缺少必填参数 query' }
    const res = await performWebSearch(query, limit)
    if (!res.ok) {
      return { ok: false, output: `Error: ${res.error || '联网搜索失败'}` }
    }
    const formatted = res.results
      .map((r, i) => `${i + 1}. ${r.title}\n   URL: ${r.url}\n   摘要: ${r.snippet || '(无摘要)'}`)
      .join('\n\n')
    return {
      ok: true,
      output: `联网搜索结果（引擎：${res.engine}，共 ${res.results.length} 条）：\n\n${truncateOutput(formatted, maxChars)}`
    }
  }

  if (name === 'fetch_url') {
    const url = typeof args.url === 'string' ? args.url.trim() : ''
    if (!url) return { ok: false, output: 'Error: fetch_url 缺少必填参数 url' }
    return await fetchDynamicPageText(url, maxChars)
  }

  // 免工作区只读诊断工具：本机端口检测、自动找空闲端口、列出已监听端口
  if (name === 'check_port') {
    const port = Number(args.port)
    const host = typeof args.host === 'string' && args.host.trim() ? args.host.trim() : '127.0.0.1'
    const probeHttp = Boolean(args.probe_http)
    const httpPath = typeof args.http_path === 'string' && args.http_path.trim() ? args.http_path.trim() : '/'
    try {
      const status = await checkLocalPort(port, host)
      const lines = [
        `端口检测结果: ${status.message}`,
        `in_use: ${status.inUse}`,
        `bindable: ${status.bindable}`,
        `latency_ms: ${status.latencyMs}`
      ]
      if (status.pid) lines.push(`pid: ${status.pid}`)
      if (status.processName) lines.push(`process: ${status.processName}`)
      if (status.errorCode) lines.push(`error_code: ${status.errorCode}`)
      if (probeHttp) {
        const httpRes = await probeLocalHttpHealth(status.port, httpPath)
        lines.push(`http_health: ${httpRes.message}`)
        if (httpRes.preview) lines.push(`http_preview: ${httpRes.preview}`)
      }
      return { ok: true, output: lines.join('\n') }
    } catch (err) {
      return { ok: false, output: `Error: ${err instanceof Error ? err.message : String(err)}` }
    }
  }

  if (name === 'find_free_port') {
    const startPort = args.start_port !== undefined ? Number(args.start_port) : 3000
    const endPort = args.end_port !== undefined ? Number(args.end_port) : 65535
    try {
      const res = await findFreeLocalPort(startPort, endPort)
      return {
        ok: res.ok,
        output: res.ok
          ? `${res.message}\nport: ${res.port}\nchecked_count: ${res.checkedCount}`
          : `Error: ${res.message}`
      }
    } catch (err) {
      return { ok: false, output: `Error: ${err instanceof Error ? err.message : String(err)}` }
    }
  }

  if (name === 'list_listening_ports') {
    const limit = args.limit !== undefined ? Number(args.limit) : 40
    const rows = await listLocalListeningPorts(limit)
    if (rows.length === 0) {
      return { ok: true, output: '当前未检测到本机监听中的 TCP 端口。' }
    }
    const formatted = rows
      .map(
        (r) =>
          `:${r.port} (${r.address})${r.processName || r.pid ? ` — ${r.processName || '未知进程'} (PID ${r.pid ?? '?'})` : ''}`
      )
      .join('\n')
    return {
      ok: true,
      output: truncateOutput(`本机监听端口（共 ${rows.length} 个）：\n${formatted}`, maxChars)
    }
  }

  const roots = normalizeWorkspaceRoots(options)
  if (roots.length === 0) {
    return { ok: false, output: 'Error: 当前助手尚未绑定任何授权工作目录' }
  }

  const allowOutsideOnce = Boolean(options.allowOutsideOnce)

  try {
    const realRoots: string[] = []
    for (const r of roots) {
      const stat = await fs.stat(r).catch(() => null)
      if (stat && stat.isDirectory()) {
        realRoots.push(await fs.realpath(r).catch(() => r))
      }
    }
    if (realRoots.length === 0) {
      return { ok: false, output: `Error: 授权工作目录不存在或不是文件夹: ${roots.join(' ; ')}` }
    }

    if (name === 'create_ppt') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      const slides = Array.isArray(args.slides) ? (args.slides as CreatePptSpec['slides']) : []
      if (!relPath || !title || slides.length === 0) {
        return {
          ok: false,
          output: 'Error: create_ppt 需要必填参数 path、title 与非空的 slides 数组'
        }
      }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(relPath, target, realRoots, `系统核心目录受保护，禁止写入：${target}`)
      }
      const { generatePresentationFile } = await import('./pptGenerator')
      const result = await generatePresentationFile(target, {
        title,
        subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
        author: typeof args.author === 'string' ? args.author : undefined,
        theme: typeof args.theme === 'string' ? (args.theme as CreatePptSpec['theme']) : undefined,
        slides
      })
      return {
        ok: true,
        output: `已成功生成专业 PPT 演示文稿（共 ${result.slideCount} 页，主题：${result.theme}）！\n[GENERATED_FILE]: ${result.outputPath}`
      }
    }

    if (name === 'create_docx') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const title = typeof args.title === 'string' ? args.title.trim() : ''
      const sections = Array.isArray(args.sections)
        ? (args.sections as CreateDocxSpec['sections'])
        : []
      if (!relPath || !title || sections.length === 0) {
        return {
          ok: false,
          output: 'Error: create_docx 需要必填参数 path、title 与非空的 sections 数组'
        }
      }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          relPath,
          target,
          realRoots,
          `系统核心目录受保护，禁止写入：${target}`
        )
      }
      const { generateWordDocument } = await import('./docxGenerator')
      const result = await generateWordDocument(target, {
        title,
        subtitle: typeof args.subtitle === 'string' ? args.subtitle : undefined,
        author: typeof args.author === 'string' ? args.author : undefined,
        sections
      })
      return {
        ok: true,
        output: `已成功生成专业 Word 文档（共 ${result.sectionCount} 个章节）！\n[GENERATED_FILE]: ${result.outputPath}`
      }
    }

    if (name === 'create_excel') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const sheets = Array.isArray(args.sheets)
        ? (args.sheets as Array<{ name: string; headers?: string[]; rows?: unknown[][] }>)
        : []
      if (!relPath || sheets.length === 0) {
        return { ok: false, output: 'Error: create_excel 需要必填参数 path 和非空 sheets 数组' }
      }
      const finalRel = relPath.toLowerCase().endsWith('.xlsx') ? relPath : `${relPath}.xlsx`
      const target = await resolveSafePath(realRoots, finalRel, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          finalRel,
          target,
          realRoots,
          `系统核心目录受保护，禁止写入：${target}`
        )
      }
      const XLSX = await loadXlsx()
      const wb = XLSX.utils.book_new()
      for (let i = 0; i < sheets.length; i++) {
        const s = sheets[i]
        const sheetName = (s.name || `Sheet${i + 1}`).slice(0, 31)
        const aoa: unknown[][] = []
        if (Array.isArray(s.headers) && s.headers.length > 0) aoa.push(s.headers)
        if (Array.isArray(s.rows)) aoa.push(...s.rows)
        const ws = XLSX.utils.aoa_to_sheet(aoa)
        // 自动列宽
        const colWidths = (aoa[0] || []).map((_col, cIdx) => {
          let maxLen = 10
          for (const row of aoa) {
            const val = String(row[cIdx] ?? '')
            maxLen = Math.max(maxLen, Math.min(45, val.length * 1.4 + 2))
          }
          return { wch: Math.ceil(maxLen) }
        })
        ws['!cols'] = colWidths
        XLSX.utils.book_append_sheet(wb, ws, sheetName)
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
      await fs.writeFile(target, buf)
      return {
        ok: true,
        output: `已成功生成 Excel 表格（共 ${sheets.length} 个工作表）！\n[GENERATED_FILE]: ${target}`
      }
    }

    if (name === 'list_dir') {
      const relPath = typeof args.path === 'string' && args.path.trim() ? args.path.trim() : '.'
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      const entries = await fs.readdir(target, { withFileTypes: true })
      if (entries.length === 0) return { ok: true, output: '(空目录)' }
      const sorted = [...entries].sort((a, b) => {
        if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1
        return a.name.localeCompare(b.name)
      })
      const lines = sorted.map((e) => `${e.isDirectory() ? '[DIR]' : '[FILE]'} ${e.name}`)
      return { ok: true, output: truncateOutput(lines.join('\n'), maxChars) }
    }

    if (name === 'read_file') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      if (!relPath) return { ok: false, output: 'Error: 缺少必填参数 path' }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      const text = await fs.readFile(target, 'utf-8')
      const lines = text.split(/\r?\n/)
      if (lines.length === 0) return { ok: true, output: '(空文件)' }
      const start = Math.max(1, Number(args.start_line) || 1)
      if (start > lines.length) {
        return {
          ok: true,
          output: `文件 ${relPath} 共 ${lines.length} 行，请求的起始行号 ${start} 超出文件末尾。`
        }
      }
      const end = Math.max(start, Number(args.end_line) || 200)
      const slice = lines.slice(start - 1, end)
      const numbered = slice.map((line, i) => `${start + i}: ${line}`).join('\n')
      const header = `文件 ${relPath}（显示第 ${start}-${Math.min(end, lines.length)} 行，共 ${lines.length} 行）：\n`
      return { ok: true, output: truncateOutput(header + numbered, maxChars) }
    }

    if (name === 'search_files') {
      const pattern = typeof args.pattern === 'string' ? args.pattern : undefined
      const query = typeof args.query === 'string' ? args.query : undefined
      const reqPath = typeof args.path === 'string' ? args.path.trim() : ''

      let searchRoots = realRoots
      if (reqPath && reqPath !== '.') {
        const target = await resolveSafePath(realRoots, reqPath, allowOutsideOnce)
        searchRoots = [target]
      }
      const output = await searchInDirectories({
        searchRoots,
        realAllowedRoots: realRoots,
        pattern,
        query,
        allowOutsideOnce
      })
      return { ok: !output.startsWith('Error:'), output: truncateOutput(output, maxChars) }
    }

    if (name === 'read_document') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      if (!relPath) return { ok: false, output: 'Error: 缺少必填参数 path' }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      const output = await readRichDocument(target, relPath)
      return { ok: true, output }
    }

    if (name === 'write_file') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const content = typeof args.content === 'string' ? args.content : null
      if (!relPath || content === null) {
        return { ok: false, output: 'Error: 缺少必填参数 path 或 content' }
      }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          relPath,
          target,
          realRoots,
          `系统核心目录受保护，禁止写入：${target}`
        )
      }
      await fs.mkdir(path.dirname(target), { recursive: true })
      if (!allowOutsideOnce) {
        await resolveSafePath(realRoots, relPath, false)
      }
      await recordPreEditSnapshot(target)
      await fs.writeFile(target, content, 'utf-8')
      return {
        ok: true,
        output: `已成功写入文件: ${relPath}（共 ${content.length} 字符）\n[GENERATED_FILE]: ${target}`
      }
    }

    if (name === 'edit_file') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const oldText = typeof args.old_text === 'string' ? args.old_text : ''
      const newText = typeof args.new_text === 'string' ? args.new_text : ''
      if (!relPath || !oldText) {
        return { ok: false, output: 'Error: 缺少必填参数 path 或 old_text' }
      }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          relPath,
          target,
          realRoots,
          `系统核心目录受保护，禁止修改：${target}`
        )
      }
      const original = await fs.readFile(target, 'utf-8')
      if (!original.includes(oldText)) {
        return {
          ok: false,
          output: `Error: 在 ${relPath} 中未找到精确匹配的 old_text，请先 read_file 确认内容。`
        }
      }
      await recordPreEditSnapshot(target)
      // 使用回调避免 newText 中包含 $& / $' / $$ 等字符被 String.replace 误解析破坏代码
      const updated = original.replace(oldText, () => newText)
      await fs.writeFile(target, updated, 'utf-8')
      return { ok: true, output: `已成功修改文件: ${relPath}\n[GENERATED_FILE]: ${target}` }
    }

    if (name === 'multi_edit_file') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      const rawEdits = Array.isArray(args.edits)
        ? (args.edits as Array<{ old_text?: unknown; new_text?: unknown }>)
        : []
      if (!relPath || rawEdits.length === 0) {
        return { ok: false, output: 'Error: multi_edit_file 需要必填参数 path 和非空 edits 数组' }
      }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          relPath,
          target,
          realRoots,
          `系统核心目录受保护，禁止修改：${target}`
        )
      }
      const original = await fs.readFile(target, 'utf-8')
      let working = original
      for (let i = 0; i < rawEdits.length; i++) {
        const oldText = typeof rawEdits[i]?.old_text === 'string' ? (rawEdits[i].old_text as string) : ''
        const newText = typeof rawEdits[i]?.new_text === 'string' ? (rawEdits[i].new_text as string) : ''
        if (!oldText) {
          return {
            ok: false,
            output: `Error: multi_edit_file 第 ${i + 1} 项缺少有效 old_text，已原子中止（原文件未被改动）`
          }
        }
        if (!working.includes(oldText)) {
          return {
            ok: false,
            output: `Error: multi_edit_file 第 ${i + 1} 项未在 ${relPath} 中找到精确匹配，已原子中止（原文件未被改动）。请先 read_file 核对内容。`
          }
        }
        working = working.replace(oldText, () => newText)
      }
      await recordPreEditSnapshot(target)
      await fs.writeFile(target, working, 'utf-8')
      return {
        ok: true,
        output: `已原子应用 ${rawEdits.length} 处修改到 ${relPath}（已自动留存回滚快照）\n[GENERATED_FILE]: ${target}`
      }
    }

    if (name === 'revert_last_edit') {
      const relPath = typeof args.path === 'string' ? args.path.trim() : ''
      if (!relPath) return { ok: false, output: 'Error: revert_last_edit 缺少必填参数 path' }
      const target = await resolveSafePath(realRoots, relPath, allowOutsideOnce)
      if (!allowOutsideOnce && isSystemProtectedPath(target)) {
        throw new OutOfWorkspaceError(
          relPath,
          target,
          realRoots,
          `系统核心目录受保护，禁止操作：${target}`
        )
      }
      const key = snapshotKey(target)
      const stack = fileEditSnapshots.get(key)
      if (!stack || stack.length === 0) {
        return {
          ok: false,
          output: `Error: 未找到 ${relPath} 的可回滚快照（仅支持撤回本次会话内经由 write_file / edit_file / multi_edit_file 产生的修改）`
        }
      }
      const snap = stack.pop()!
      if (snap.existed) {
        await fs.writeFile(target, snap.content, 'utf-8')
        return { ok: true, output: `已将 ${relPath} 回滚恢复至修改前快照（${snap.content.length} 字符）` }
      }
      await fs.unlink(target).catch(() => {})
      return { ok: true, output: `已撤回新建文件 ${relPath}（原文件不存在，已安全移除）` }
    }

    if (name === 'git_inspect') {
      const action = typeof args.action === 'string' ? args.action.trim().toLowerCase() : ''
      if (!['status', 'diff', 'log', 'branch'].includes(action)) {
        return { ok: false, output: 'Error: git_inspect 的 action 必须是 status / diff / log / branch 之一' }
      }
      const rawSubPath = typeof args.path === 'string' ? args.path.trim() : ''
      let gitCwd = realRoots[0]
      let targetFileForDiff = ''
      if (rawSubPath && rawSubPath !== '.') {
        const resolved = await resolveSafePath(realRoots, rawSubPath, allowOutsideOnce)
        const st = await fs.stat(resolved).catch(() => null)
        if (st?.isDirectory()) {
          gitCwd = resolved
        } else {
          gitCwd = path.dirname(resolved)
          targetFileForDiff = path.basename(resolved)
        }
      }

      let gitArgs: string[]
      if (action === 'status') {
        gitArgs = ['status', '--short', '--branch']
      } else if (action === 'branch') {
        gitArgs = ['branch', '--show-current']
      } else if (action === 'log') {
        const limit = Math.max(1, Math.min(30, Math.floor(Number(args.limit) || 10)))
        gitArgs = ['log', '-n', String(limit), '--oneline', '--decorate']
      } else {
        gitArgs = ['diff']
        if (Boolean(args.staged)) gitArgs.push('--cached')
        if (targetFileForDiff) gitArgs.push('--', targetFileForDiff)
      }

      const res = await runGitReadOnly(gitCwd, gitArgs)
      return { ok: res.ok, output: truncateOutput(res.output, maxChars, `git ${action}`) }
    }

    if (name === 'run_command') {
      if (!options.allowShell) {
        return {
          ok: false,
          output: 'Error: 当前助手未开启「允许执行终端命令」，如需执行请在顶部/工具栏或助手设置中打开开关。'
        }
      }
      const command = typeof args.command === 'string' ? args.command.trim() : ''
      if (!command) return { ok: false, output: 'Error: command 不能为空' }
      const rawCwd = typeof args.cwd === 'string' ? args.cwd.trim() : ''
      const resolvedCwd = rawCwd
        ? await resolveSafePath(realRoots, rawCwd, allowOutsideOnce)
        : realRoots[0]
      const timeout = Number(args.timeout) || DEFAULT_SHELL_TIMEOUT_SEC
      return await runShellCommand(command, resolvedCwd, timeout, options.signal)
    }

    return { ok: false, output: `Error: 未知工具 '${name}'` }
  } catch (err) {
    if (err instanceof OutOfWorkspaceError) {
      throw err
    }
    return {
      ok: false,
      output: `Error: ${err instanceof Error ? err.message : String(err)}`
    }
  }
}
