export interface FriendlyErrorResult {
  summary: string
  detail?: string
}

/**
 * 统一错误中文化映射：将底层网络/MCP/HTTP 英文报错转为中文可操作建议，
 * 原始错误保留在 detail 中供折叠区展开排查。
 */
export function formatFriendlyError(rawInput: unknown): FriendlyErrorResult {
  const raw = (rawInput instanceof Error ? rawInput.message : String(rawInput ?? '')).trim()
  if (!raw) {
    return { summary: '操作未能完成，请稍后重试。' }
  }

  const lower = raw.toLowerCase()

  if (lower.includes('uvx') && (lower.includes('enoent') || lower.includes('not recognized') || lower.includes('未检测到'))) {
    return {
      summary:
        '未检测到 uvx 运行时（官方 Fetch MCP 为 Python 包）。请先在终端安装 uv（pip install uv 或参考 astral.sh/uv），重启 MoMo Studio 后重试。',
      detail: raw
    }
  }

  if (lower.includes('npx') && (lower.includes('enoent') || lower.includes('not recognized'))) {
    return {
      summary: '未检测到 Node.js / npx 命令，请先安装 Node.js 并重启应用后重试。',
      detail: raw
    }
  }

  if (lower.includes('404 not found') || lower.includes('is not in this registry')) {
    return {
      summary: '请求的资源或依赖包不存在（404），请检查接口地址、模型名称或 MCP 包名是否正确。',
      detail: raw
    }
  }

  if (lower.includes('mcp error -32000') || lower.includes('connection closed')) {
    return {
      summary:
        'MCP 服务连接已断开（子进程意外退出或启动参数有误）。请检查命令、包名与目标目录是否存在，并确认本地已安装所需运行时。',
      detail: raw
    }
  }

  if (
    lower.includes('fetch failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('err_connection') ||
    lower.includes('socket hang up')
  ) {
    return {
      summary: '网络请求失败，可能是目标站点无法访问、拒绝抓取或本地网络/代理异常，请检查网络或更换链接后重试。',
      detail: raw
    }
  }

  if (lower.includes('etimedout') || lower.includes('timeout') || lower.includes('超时') || lower.includes('aborted')) {
    return {
      summary: '请求超时，目标服务响应过慢或被网络拦截，请稍后重试。',
      detail: raw
    }
  }

  if (lower.includes('401') || lower.includes('unauthorized') || lower.includes('invalid api key') || lower.includes('invalid_api_key')) {
    return {
      summary: '身份认证失败（API Key 无效或已过期），请在「设置」中核对 Key 配置。',
      detail: raw
    }
  }

  if (lower.includes('403') || lower.includes('forbidden')) {
    return {
      summary: '访问被拒绝（HTTP 403），可能是站点反爬限制或当前 Key 缺少对应模型权限。',
      detail: raw
    }
  }

  if (lower.includes('429') || lower.includes('rate limit') || lower.includes('quota')) {
    return {
      summary: '触发服务商频率或额度限制（HTTP 429），请稍后重试或检查账户余额。',
      detail: raw
    }
  }

  if (lower.includes('does not exist') || lower.includes('model_not_found') || lower.includes('not supported')) {
    return {
      summary: '所选模型在当前服务商不可用或不支持该能力，请重新获取模型列表或切换模型。',
      detail: raw
    }
  }

  // 若本身已是易读中文报错且不含明显英文堆栈，直接展示
  if (/[\u4e00-\u9fa5]/.test(raw) && raw.length <= 160 && !raw.includes('\n    at ')) {
    return { summary: raw }
  }

  return {
    summary: '执行失败，请展开下方详情查看具体原因，或检查配置后重试。',
    detail: raw
  }
}
