import type { CodeDiffPreview, DiffLine } from '../types'

const MAX_LCS_LINES = 260
const MAX_PREVIEW_LINES = 120

/**
 * 零依赖行级统一 Diff 预览生成器（用于 edit_file / write_file 审批前与执行后红绿代码对比）
 */
export function buildCodeDiffPreview(
  filePath: string,
  beforeText: string,
  afterText: string
): CodeDiffPreview {
  const beforeLines = beforeText === '' ? [] : beforeText.replace(/\r\n/g, '\n').split('\n')
  const afterLines = afterText === '' ? [] : afterText.replace(/\r\n/g, '\n').split('\n')

  // 超大文件跳过 O(N*M) LCS，采用快速首尾前缀/后缀剥离对比，确保主进程零卡顿
  let start = 0
  while (
    start < beforeLines.length &&
    start < afterLines.length &&
    beforeLines[start] === afterLines[start]
  ) {
    start++
  }

  let endBefore = beforeLines.length - 1
  let endAfter = afterLines.length - 1
  while (
    endBefore >= start &&
    endAfter >= start &&
    beforeLines[endBefore] === afterLines[endAfter]
  ) {
    endBefore--
    endAfter--
  }

  const midBefore = beforeLines.slice(start, endBefore + 1)
  const midAfter = afterLines.slice(start, endAfter + 1)

  const diffBody: DiffLine[] = []
  let addedCount = 0
  let removedCount = 0

  // 添加最多 2 行前上下文
  for (let i = Math.max(0, start - 2); i < start; i++) {
    diffBody.push({ type: 'ctx', text: beforeLines[i] })
  }

  if (midBefore.length <= MAX_LCS_LINES && midAfter.length <= MAX_LCS_LINES) {
    const m = midBefore.length
    const n = midAfter.length
    const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0))
    for (let i = m - 1; i >= 0; i--) {
      for (let j = n - 1; j >= 0; j--) {
        if (midBefore[i] === midAfter[j]) {
          dp[i][j] = dp[i + 1][j + 1] + 1
        } else {
          dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1]
        }
      }
    }

    let i = 0
    let j = 0
    while (i < m && j < n) {
      if (midBefore[i] === midAfter[j]) {
        diffBody.push({ type: 'ctx', text: midBefore[i] })
        i++
        j++
      } else if (dp[i + 1][j] >= dp[i][j + 1]) {
        diffBody.push({ type: 'del', text: midBefore[i] })
        removedCount++
        i++
      } else {
        diffBody.push({ type: 'add', text: midAfter[j] })
        addedCount++
        j++
      }
    }
    while (i < m) {
      diffBody.push({ type: 'del', text: midBefore[i++] })
      removedCount++
    }
    while (j < n) {
      diffBody.push({ type: 'add', text: midAfter[j++] })
      addedCount++
    }
  } else {
    for (const line of midBefore) {
      diffBody.push({ type: 'del', text: line })
      removedCount++
    }
    for (const line of midAfter) {
      diffBody.push({ type: 'add', text: line })
      addedCount++
    }
  }

  // 添加最多 2 行后上下文
  for (let i = endBefore + 1; i <= Math.min(beforeLines.length - 1, endBefore + 2); i++) {
    diffBody.push({ type: 'ctx', text: beforeLines[i] })
  }

  const truncated = diffBody.length > MAX_PREVIEW_LINES
  return {
    filePath,
    lines: truncated ? diffBody.slice(0, MAX_PREVIEW_LINES) : diffBody,
    addedCount,
    removedCount,
    ...(truncated ? { truncated: true } : {})
  }
}
