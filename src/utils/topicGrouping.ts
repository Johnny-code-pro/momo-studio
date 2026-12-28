import type { Topic } from '../types'

export type TopicGroupKey = 'pinned' | 'today' | 'yesterday' | 'week' | 'earlier'

export interface TopicGroup {
  key: TopicGroupKey
  label: string
  topics: Topic[]
}

function getStartOfLocalDay(ts: number): number {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * 将话题按「置顶 → 今天 → 昨天 → 近 7 天 → 更早」自动分层，保持组内按最近活跃倒序
 */
export function groupTopicsByTime(topics: Topic[], now = Date.now()): TopicGroup[] {
  const todayStart = getStartOfLocalDay(now)
  const yesterdayStart = todayStart - DAY_MS
  const weekStart = todayStart - 6 * DAY_MS

  const buckets: Record<TopicGroupKey, Topic[]> = {
    pinned: [],
    today: [],
    yesterday: [],
    week: [],
    earlier: []
  }

  for (const topic of topics) {
    if (topic.pinned) {
      buckets.pinned.push(topic)
      continue
    }
    const ts = topic.updatedAt || topic.createdAt || 0
    if (ts >= todayStart) {
      buckets.today.push(topic)
    } else if (ts >= yesterdayStart) {
      buckets.yesterday.push(topic)
    } else if (ts >= weekStart) {
      buckets.week.push(topic)
    } else {
      buckets.earlier.push(topic)
    }
  }

  const orderedDefs: Array<{ key: TopicGroupKey; label: string }> = [
    { key: 'pinned', label: '置顶对话' },
    { key: 'today', label: '今天' },
    { key: 'yesterday', label: '昨天' },
    { key: 'week', label: '近 7 天' },
    { key: 'earlier', label: '更早' }
  ]

  return orderedDefs
    .filter((def) => buckets[def.key].length > 0)
    .map((def) => ({
      key: def.key,
      label: def.label,
      topics: buckets[def.key]
    }))
}

/**
 * 格式化对话列表右侧安静的相对时间标签（今天显示 HH:mm，昨天显示 昨天，当年显示 MM/DD，跨年显示 YY/MM）
 */
export function formatTopicTime(ts: number, now = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const todayStart = getStartOfLocalDay(now)
  const yesterdayStart = todayStart - DAY_MS
  const d = new Date(ts)
  const nowDate = new Date(now)

  const pad = (n: number): string => String(n).padStart(2, '0')

  if (ts >= todayStart) {
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`
  }
  if (ts >= yesterdayStart) {
    return '昨天'
  }
  if (d.getFullYear() === nowDate.getFullYear()) {
    return `${d.getMonth() + 1}/${d.getDate()}`
  }
  return `${String(d.getFullYear()).slice(-2)}/${pad(d.getMonth() + 1)}`
}
