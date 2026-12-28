import { exec } from 'node:child_process'
import os from 'node:os'
import type {
  GpuDeviceInfo,
  LocalGpuRecommendation,
  LocalHardwareInfo,
  OllamaRunningModel
} from '../types'

const VIRTUAL_GPU_PATTERN =
  /todesk|gameviewer|parsec|sunshine|oray|virtual|remote|microsoft basic|idd|spacedesk|luminon/i

function runShellCommand(cmd: string, timeoutMs = 4500): Promise<string | null> {
  return new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true }, (err, stdout) => {
      if (err) {
        resolve(null)
        return
      }
      const trimmed = (stdout || '').trim()
      resolve(trimmed || null)
    })
  })
}

async function probeNvidiaSmi(): Promise<GpuDeviceInfo[]> {
  const out = await runShellCommand(
    'nvidia-smi --query-gpu=name,memory.total,memory.used,memory.free,utilization.gpu,temperature.gpu,driver_version --format=csv,noheader,nounits',
    3500
  )
  if (!out) return []

  const devices: GpuDeviceInfo[] = []
  for (const rawLine of out.split(/\r?\n/)) {
    const parts = rawLine.split(',').map((s) => s.trim())
    if (parts.length < 4 || !parts[0]) continue
    const totalMiB = Number(parts[1]) || 0
    const usedMiB = Number(parts[2]) || 0
    const freeMiB = Number(parts[3]) || Math.max(0, totalMiB - usedMiB)
    const utilPct = parts[4] !== undefined && parts[4] !== '[N/A]' ? Number(parts[4]) : undefined
    const tempC = parts[5] !== undefined && parts[5] !== '[N/A]' ? Number(parts[5]) : undefined
    const driver = parts[6] || undefined

    devices.push({
      name: parts[0],
      vendor: 'nvidia',
      vramTotalMB: Math.round(totalMiB),
      vramUsedMB: Math.round(usedMiB),
      vramFreeMB: Math.round(freeMiB),
      utilizationPct: Number.isFinite(utilPct) ? utilPct : undefined,
      temperatureC: Number.isFinite(tempC) ? tempC : undefined,
      driverVersion: driver,
      cudaAvailable: true
    })
  }
  return devices
}

async function probeWindowsWmiGpus(): Promise<GpuDeviceInfo[]> {
  if (process.platform !== 'win32') return []
  const out = await runShellCommand(
    'powershell -NoProfile -Command "Get-CimInstance Win32_VideoController | Select-Object Name,AdapterRAM,DriverVersion | ConvertTo-Json -Compress"',
    4500
  )
  if (!out) return []
  try {
    const parsed = JSON.parse(out) as
      | { Name?: string; AdapterRAM?: number; DriverVersion?: string }
      | Array<{ Name?: string; AdapterRAM?: number; DriverVersion?: string }>
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    const devices: GpuDeviceInfo[] = []
    for (const row of rows) {
      const name = (row.Name || '').trim()
      if (!name || VIRTUAL_GPU_PATTERN.test(name)) continue
      const lower = name.toLowerCase()
      const vendor: GpuDeviceInfo['vendor'] = lower.includes('nvidia')
        ? 'nvidia'
        : lower.includes('amd') || lower.includes('radeon')
          ? 'amd'
          : lower.includes('intel')
            ? 'intel'
            : lower.includes('apple')
              ? 'apple'
              : 'other'
      // 注：Win32_VideoController AdapterRAM 为 32 位无符号整型，上限 ~4GB；NVIDIA 卡优先由 nvidia-smi 提供准确显存
      const ramBytes = Number(row.AdapterRAM) || 0
      const vramTotalMB = ramBytes > 0 ? Math.round(ramBytes / (1024 * 1024)) : 0
      devices.push({
        name,
        vendor,
        vramTotalMB,
        driverVersion: row.DriverVersion || undefined,
        cudaAvailable: vendor === 'nvidia'
      })
    }
    return devices
  } catch {
    return []
  }
}

export function buildGpuModelRecommendations(vramTotalMB: number): LocalGpuRecommendation[] {
  const gb = vramTotalMB / 1024
  if (gb >= 11.5) {
    return [
      {
        model: 'qwen3:14b',
        label: 'Qwen3 14B（思考 + 通用主力）',
        sizeHint: '~9.0 GB',
        purpose: 'chat',
        reason: '支持原生思考强度切换，适合 12GB+ 显存作为主力本地大模型'
      },
      {
        model: 'qwen2.5-coder:14b',
        label: 'Qwen2.5 Coder 14B（代码专家）',
        sizeHint: '~9.0 GB',
        purpose: 'code',
        reason: '极强的本地代码生成与重构能力，写脚本零 API 成本'
      },
      {
        model: 'deepseek-r1:14b',
        label: 'DeepSeek-R1 14B（深度推理）',
        sizeHint: '~9.0 GB',
        purpose: 'reasoning',
        reason: '强逻辑推理与数学分析，完全离线运行'
      },
      {
        model: 'bge-m3',
        label: 'BGE-M3（知识库多语向量）',
        sizeHint: '~1.2 GB',
        purpose: 'embedding',
        reason: '免费替代付费 Embedding，支持中英文高精度本地 RAG'
      }
    ]
  }
  if (gb >= 6.5) {
    return [
      {
        model: 'qwen3:8b',
        label: 'Qwen3 8B（思考 + 工具调用）',
        sizeHint: '~5.2 GB',
        purpose: 'chat',
        reason: '8GB 显存黄金甜点模型！支持思考开关与工具调用，RTX 显卡可达 60+ tok/s'
      },
      {
        model: 'qwen2.5-coder:7b',
        label: 'Qwen2.5 Coder 7B（本地写代码）',
        sizeHint: '~4.7 GB',
        purpose: 'code',
        reason: '8GB 显存满速全层 GPU 卸载，写 Python/TS 代码流畅零延迟'
      },
      {
        model: 'deepseek-r1:8b',
        label: 'DeepSeek-R1 8B（深度思考）',
        sizeHint: '~4.9 GB',
        purpose: 'reasoning',
        reason: '自带 <think> 思考过程，适合离线推理与云端欠费兜底'
      },
      {
        model: 'bge-m3',
        label: 'BGE-M3（知识库向量引擎）',
        sizeHint: '~1.2 GB',
        purpose: 'embedding',
        reason: '用本机显卡秒级向量化 PDF/Word/Excel 知识库，完全免费'
      }
    ]
  }
  return [
    {
      model: 'qwen3:4b',
      label: 'Qwen3 4B（轻量思考对话）',
      sizeHint: '~2.6 GB',
      purpose: 'chat',
      reason: '4GB 显存或核显友好，兼顾思考能力与极速响应'
    },
    {
      model: 'qwen2.5-coder:3b',
      label: 'Qwen2.5 Coder 3B（轻量编程）',
      sizeHint: '~1.9 GB',
      purpose: 'code',
      reason: '极低显存占用，适合简单脚本编写与代码补全'
    },
    {
      model: 'nomic-embed-text',
      label: 'Nomic Embed（轻量向量）',
      sizeHint: '~274 MB',
      purpose: 'embedding',
      reason: '超小体积本地知识库 Embedding，几乎不占显存'
    }
  ]
}

async function probeOllamaStatus(): Promise<{
  installed: boolean
  running: boolean
  version?: string
  models: string[]
  runningModels: OllamaRunningModel[]
}> {
  const versionOut = await runShellCommand('ollama --version', 2500)
  const installed = Boolean(versionOut)

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 2000)
  try {
    const [tagsResp, psResp] = await Promise.all([
      fetch('http://127.0.0.1:11434/api/tags', { signal: controller.signal }),
      fetch('http://127.0.0.1:11434/api/ps', { signal: controller.signal }).catch(() => null)
    ])
    if (!tagsResp.ok) {
      return { installed, running: false, version: versionOut || undefined, models: [], runningModels: [] }
    }
    const tagsData = (await tagsResp.json()) as { models?: Array<{ name?: string }> }
    const models = (tagsData.models || [])
      .map((m) => (m.name || '').trim())
      .filter((n) => n.length > 0)

    const runningModels: OllamaRunningModel[] = []
    if (psResp && psResp.ok) {
      const psData = (await psResp.json()) as {
        models?: Array<{ name?: string; size?: number; size_vram?: number }>
      }
      for (const m of psData.models || []) {
        if (!m.name) continue
        const totalSize = Number(m.size) || 0
        const vramSize = Number(m.size_vram) || 0
        runningModels.push({
          name: m.name,
          sizeMB: Math.round(totalSize / (1024 * 1024)),
          vramMB: Math.round(vramSize / (1024 * 1024)),
          gpuRatioPct: totalSize > 0 ? Math.round((vramSize / totalSize) * 100) : 0
        })
      }
    }

    return {
      installed: true,
      running: true,
      version: versionOut || undefined,
      models,
      runningModels
    }
  } catch {
    return {
      installed,
      running: false,
      version: versionOut || undefined,
      models: [],
      runningModels: []
    }
  } finally {
    clearTimeout(timer)
  }
}

let cachedHardware: LocalHardwareInfo | null = null
let cachedHardwareAt = 0

export async function probeLocalHardware(forceRefresh = false): Promise<LocalHardwareInfo> {
  if (!forceRefresh && cachedHardware && Date.now() - cachedHardwareAt < 12_000) {
    return cachedHardware
  }

  const [nvidiaGpus, wmiGpus, ollama] = await Promise.all([
    probeNvidiaSmi(),
    probeWindowsWmiGpus(),
    probeOllamaStatus()
  ])

  // 合并 GPU 列表：NVIDIA 以 nvidia-smi 精确显存与温度为准，并保留 AMD/Intel 辅卡
  const gpus: GpuDeviceInfo[] = [...nvidiaGpus]
  const existingNames = new Set(nvidiaGpus.map((g) => g.name.toLowerCase()))
  for (const wg of wmiGpus) {
    if (wg.vendor === 'nvidia' && nvidiaGpus.length > 0) continue
    if (!existingNames.has(wg.name.toLowerCase())) {
      gpus.push(wg)
    }
  }

  // 主显卡优先选独立 NVIDIA/AMD 显卡
  const primaryGpu =
    gpus.find((g) => g.vendor === 'nvidia') ??
    gpus.find((g) => g.vendor === 'amd') ??
    gpus[0] ??
    null

  let electronGpuAccelerated = false
  if (process.versions?.electron) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const electron = require('electron') as {
        app?: { getGPUFeatureStatus?: () => Record<string, string> }
      }
      const status = electron?.app?.getGPUFeatureStatus?.()
      if (status) {
        const values = Object.values(status).join(' ').toLowerCase()
        electronGpuAccelerated = values.includes('enabled')
      }
    } catch {
      // ignore
    }
  }

  const cpus = os.cpus()
  const info: LocalHardwareInfo = {
    gpus,
    primaryGpu,
    cpuModel: cpus[0]?.model?.trim() || 'Unknown CPU',
    cpuCores: cpus.length,
    systemRamTotalGB: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
    systemRamFreeGB: Math.round((os.freemem() / 1024 ** 3) * 10) / 10,
    electronGpuAccelerated,
    ollamaInstalled: ollama.installed,
    ollamaRunning: ollama.running,
    ollamaVersion: ollama.version,
    ollamaModels: ollama.models,
    ollamaRunningModels: ollama.runningModels,
    recommendations: buildGpuModelRecommendations(primaryGpu?.vramTotalMB ?? 0),
    probedAt: Date.now()
  }

  cachedHardware = info
  cachedHardwareAt = Date.now()
  return info
}

export async function pullOllamaModel(
  modelName: string
): Promise<{ ok: boolean; message: string }> {
  const clean = (modelName || '').trim()
  if (!clean) return { ok: false, message: '模型名称不能为空' }

  try {
    const resp = await fetch('http://127.0.0.1:11434/api/pull', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: clean, stream: false })
    })
    const text = await resp.text()
    if (!resp.ok) {
      return { ok: false, message: `Ollama 拉取失败（HTTP ${resp.status}）：${text || resp.statusText}` }
    }
    cachedHardware = null
    return { ok: true, message: `模型「${clean}」已成功拉取至本机 Ollama，可立即使用本机显卡推理！` }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      message: `无法连接本机 Ollama 服务（http://127.0.0.1:11434）：${msg}。请先安装并启动 Ollama。`
    }
  }
}

export function formatHardwarePromptSummary(hw: LocalHardwareInfo): string {
  const parts: string[] = []
  if (hw.primaryGpu) {
    const totalGb = (hw.primaryGpu.vramTotalMB / 1024).toFixed(1)
    const freeGb =
      hw.primaryGpu.vramFreeMB !== undefined
        ? `，当前空闲 ${(hw.primaryGpu.vramFreeMB / 1024).toFixed(1)} GB`
        : ''
    const cudaTag = hw.primaryGpu.cudaAvailable ? '，支持 CUDA/NVENC 硬件加速' : ''
    parts.push(`${hw.primaryGpu.name}（显存 ${totalGb} GB${freeGb}${cudaTag}）`)
  } else {
    parts.push('未检测到独立显卡')
  }
  if (hw.ollamaRunning) {
    parts.push(
      `本机 Ollama GPU 推理服务运行中（已装 ${hw.ollamaModels.length} 个模型${hw.ollamaModels.length > 0 ? `：${hw.ollamaModels.slice(0, 5).join(', ')}` : ''}）`
    )
  } else if (hw.ollamaInstalled) {
    parts.push('本机已安装 Ollama（当前未启动）')
  }
  return parts.join(' | ')
}
