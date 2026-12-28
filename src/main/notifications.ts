import type { NotificationChannelConfig } from '../types'
import { proxiedFetch } from './proxy'
import { assertSafePublicHttpUrl } from './urlSafety'

const PUSH_TIMEOUT_MS = 15_000

export async function sendWeChatNotification(
  config: NotificationChannelConfig,
  title: string,
  markdownBody: string
): Promise<{ ok: boolean; message: string }> {
  if (!config || config.channel === 'none') {
    return { ok: false, message: '未启用微信/消息推送通道。' }
  }
  const secret = (config.secretOrUrl || '').trim()
  if (!secret) {
    return { ok: false, message: '请先填写推送密钥（SendKey / Token）或 Webhook 地址。' }
  }

  const prefix = (config.titlePrefix || 'MoMo Studio').trim()
  const fullTitle = `${prefix ? `[${prefix}] ` : ''}${title.trim() || '任务完成通知'}`.slice(0, 120)
  const safeBody = (markdownBody || '').trim().slice(0, 10_000) || '(无输出内容)'

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), PUSH_TIMEOUT_MS)

  try {
    if (config.channel === 'serverchan') {
      const url = /^https?:\/\//i.test(secret)
        ? secret
        : `https://sctapi.ftqq.com/${encodeURIComponent(secret)}.send`
      await assertSafePublicHttpUrl(url)
      const resp = await proxiedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: fullTitle, desp: safeBody }),
        signal: controller.signal
      })
      const text = await resp.text().catch(() => '')
      if (!resp.ok) {
        return { ok: false, message: `Server酱 推送失败（HTTP ${resp.status}）：${text.slice(0, 200)}` }
      }
      try {
        const json = JSON.parse(text) as { code?: number; message?: string; info?: string }
        if (json.code !== undefined && json.code !== 0) {
          return {
            ok: false,
            message: `Server酱 返回错误（code=${json.code}）：${json.message || json.info || text.slice(0, 160)}`
          }
        }
      } catch {
        // non-json 200 ok
      }
      return { ok: true, message: '已通过 Server酱 推送到你的微信。' }
    }

    if (config.channel === 'pushplus') {
      const url = 'https://www.pushplus.plus/send'
      const resp = await proxiedFetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: secret,
          title: fullTitle,
          content: safeBody,
          template: 'markdown'
        }),
        signal: controller.signal
      })
      const text = await resp.text().catch(() => '')
      if (!resp.ok) {
        return { ok: false, message: `PushPlus 推送失败（HTTP ${resp.status}）：${text.slice(0, 200)}` }
      }
      try {
        const json = JSON.parse(text) as { code?: number; msg?: string }
        if (json.code !== undefined && json.code !== 200) {
          return { ok: false, message: `PushPlus 返回错误：${json.msg || text.slice(0, 160)}` }
        }
      } catch {
        // ignore
      }
      return { ok: true, message: '已通过 PushPlus 推送到你的微信。' }
    }

    // 企微 / 飞书 / 钉钉 / 通用 Webhook 均需校验公网 HTTPS/HTTP 安全地址
    await assertSafePublicHttpUrl(secret)

    let payload: Record<string, unknown>
    if (config.channel === 'wecom') {
      payload = {
        msgtype: 'markdown',
        markdown: {
          content: `**${fullTitle}**\n${safeBody.slice(0, 3800)}`
        }
      }
    } else if (config.channel === 'feishu') {
      payload = {
        msg_type: 'text',
        content: {
          text: `${fullTitle}\n\n${safeBody.slice(0, 3800)}`
        }
      }
    } else if (config.channel === 'dingtalk') {
      payload = {
        msgtype: 'markdown',
        markdown: {
          title: fullTitle,
          text: `### ${fullTitle}\n\n${safeBody.slice(0, 3800)}`
        }
      }
    } else {
      payload = {
        source: 'momo-studio',
        title: fullTitle,
        content: safeBody,
        timestamp: Date.now()
      }
    }

    const resp = await proxiedFetch(secret, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal
    })
    const text = await resp.text().catch(() => '')
    if (!resp.ok) {
      return { ok: false, message: `Webhook 推送失败（HTTP ${resp.status}）：${text.slice(0, 200)}` }
    }
    return { ok: true, message: '推送发送成功。' }
  } catch (err) {
    return {
      ok: false,
      message: `推送异常：${err instanceof Error ? err.message : String(err)}`
    }
  } finally {
    clearTimeout(timer)
  }
}
