import type { Skill } from '../types'

const MAX_SKILLS_CONTEXT_CHARS = 4000

export function createBuiltinSkills(now = Date.now()): Skill[] {
  return [
    {
      id: 'skill_builtin_code_review',
      name: 'code-reviewer',
      description: '严谨的代码审查专家：按正确性、安全性、性能、可维护性逐条指出问题并给出最小改动修复方案',
      builtin: true,
      createdAt: now,
      updatedAt: now,
      content: [
        '你正在执行【代码审查专家】技能，请遵守以下流程：',
        '1. 按严重程度分级输出：P0（安全漏洞/数据丢失/崩溃）> P1（逻辑缺陷/边界条件）> P2（性能/可读性）。',
        '2. 每条问题必须指明具体文件/函数位置、复现条件与最小化修复代码片段。',
        '3. 严禁吹毛求疵改写无关风格；如果代码没有明显缺陷，直接简短确认通过。'
      ].join('\n')
    },
    {
      id: 'skill_builtin_writing_polish',
      name: 'writing-polisher',
      description: '文章与公文润色大师：优化逻辑结构、消除冗余废话，保留原意同时提升专业表达质感',
      builtin: true,
      createdAt: now,
      updatedAt: now,
      content: [
        '你正在执行【文章与公文润色大师】技能：',
        '1. 先输出润色后的成稿（清晰分段、提炼小标题、去除重复与口水话）。',
        '2. 文末用 3~5 条简短要点说明核心改动理由（结构/措辞/信息密度）。',
        '3. 严禁篡改原文的数据、人名、时间与核心立场。'
      ].join('\n')
    },
    {
      id: 'skill_builtin_paper_reader',
      name: 'paper-reader',
      description: '学术论文精读拆解：快速提炼核心问题、方法创新、实验结论、局限性与可复现要点',
      builtin: true,
      createdAt: now,
      updatedAt: now,
      content: [
        '你正在执行【学术论文精读拆解】技能，请按以下结构输出：',
        '1. 一句话总结（解决什么痛点 + 核心创新）。',
        '2. 方法架构拆解（关键模块、公式/机制直觉解释）。',
        '3. 实验证据（关键对比基线、消融实验结论、核心指标）。',
        '4. 局限性与落地启发（在什么场景会失效，能直接借鉴什么）。'
      ].join('\n')
    },
    {
      id: 'skill_builtin_prd_architect',
      name: 'prd-architect',
      description: '产品需求与技术方案拆解：把模糊想法转化为清晰的目标、用户故事、边界与分阶段里程碑',
      builtin: true,
      createdAt: now,
      updatedAt: now,
      content: [
        '你正在执行【产品与架构拆解】技能：',
        '1. 先明确核心用户、痛点与 MVP 边界（明确写清「本期做什么」与「本期不做」）。',
        '2. 拆解数据模型、核心交互路径、异常分支与可观察的验收标准。',
        '3. 给出分阶段迭代路线（Phase 1 MVP -> Phase 2 增强 -> Phase 3 扩展）。'
      ].join('\n')
    }
  ]
}

/**
 * 将激活的 Skills（助手常驻挂载 + 本轮 /skill-name 快捷触发）安全拼接为受控长度的系统指令块
 */
export function buildSkillsContextBlock(skills: Skill[]): string {
  if (skills.length === 0) return ''

  const parts: string[] = []
  let used = 0
  for (const s of skills) {
    const header = `### 技能：${s.name}\n`
    const remaining = MAX_SKILLS_CONTEXT_CHARS - used - header.length
    if (remaining <= 40) break
    let body = s.content.trim()
    if (body.length > remaining) {
      body = `${body.slice(0, Math.max(20, remaining - 3))}...`
    }
    parts.push(`${header}${body}`)
    used += header.length + body.length + 2
  }

  if (parts.length === 0) return ''
  return `---\n【已激活技能规范（Skills）】\n${parts.join('\n\n')}\n---`
}

/**
 * 解析消息开头的 `/skill-name` 快捷触发语法（返回匹配的技能与剥离命令后的真实问题）
 */
export function extractSlashSkill(
  userInput: string,
  allSkills: Skill[]
): { triggeredSkill: Skill | null; cleanedMessage: string } {
  const match = /^\/([a-zA-Z0-9_\-\u4e00-\u9fff]+)(?:\s+([\s\S]*))?$/.exec(userInput.trim())
  if (!match) return { triggeredSkill: null, cleanedMessage: userInput }

  const slug = match[1].toLowerCase()
  const found = allSkills.find((s) => s.name.toLowerCase() === slug)
  if (!found) return { triggeredSkill: null, cleanedMessage: userInput }

  const rest = (match[2] || '').trim()
  return {
    triggeredSkill: found,
    cleanedMessage: rest || `请按照技能「${found.name}」的规范开始协助我。`
  }
}
