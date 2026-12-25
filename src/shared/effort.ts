/**
 * 思考强度（effort）解析：Claude Code settings.json 语义（见 sdk.d.ts 的 Settings）。
 *
 * - `effortLevel`：持久化的默认思考强度（low / medium / high / xhigh，用户可改）→ cc-go 的初始值；
 * - `maxEffortLevel`：思考强度**上限**（low / medium / high / xhigh / max）——仅用于收窄可选档位、
 *   钳制默认/当前值，**不是默认值**（CLI 会把高于它的 /effort、--effort 等钳到它）；
 * - `modelSettings.<model>.effortLevel / maxEffortLevel`：同文件内按模型覆盖；per-model 的
 *   `maxEffortLevel: 'max'` 豁免顶层上限，per-model 的 `maxEffortLevel` 替换顶层值；
 * - 缺省回退到代码默认 `high`。
 *
 * 纯函数（无 Electron / React 依赖），主进程解析配置与渲染层选择档位共用。
 */
import type { EffortLevelName, SettingsSnapshot } from './types'

export const EFFORT_LEVELS: readonly EffortLevelName[] = ['low', 'medium', 'high', 'xhigh', 'max']
/** settings.json 的 `effortLevel`（持久化字段）不接受 `max`（SDK 类型只有 low..xhigh） */
const PERSISTED_EFFORT_LEVELS = new Set<string>(['low', 'medium', 'high', 'xhigh'])

export function isEffortLevel(value: unknown): value is EffortLevelName {
  return typeof value === 'string' && EFFORT_LEVELS.includes(value as EffortLevelName)
}

export function isPersistedEffortLevel(value: unknown): value is EffortLevelName {
  return typeof value === 'string' && PERSISTED_EFFORT_LEVELS.has(value)
}

export function effortRank(level: EffortLevelName): number {
  const rank = EFFORT_LEVELS.indexOf(level)
  return rank < 0 ? EFFORT_LEVELS.indexOf('high') : rank
}

/** 按上限钳制（cap 缺省或 max 时返回原值） */
export function clampEffort(level: EffortLevelName, cap?: EffortLevelName): EffortLevelName {
  if (!cap || !isEffortLevel(cap)) return level
  return effortRank(level) > effortRank(cap) ? cap : level
}

/**
 * 把思考强度收敛到可选档位：自身在选项里就保留；否则取「不高于它的最高档」；
 * 所有选项都高于它则取最低档。
 */
export function normalizeEffort(level: EffortLevelName, options: readonly EffortLevelName[]): EffortLevelName {
  if (!options.length) return level
  if (options.includes(level)) return level
  const target = effortRank(level)
  let below: EffortLevelName | undefined
  for (const option of options) {
    if (effortRank(option) <= target && (below === undefined || effortRank(option) > effortRank(below))) {
      below = option
    }
  }
  if (below !== undefined) return below
  return options.reduce((lowest, option) => (effortRank(option) < effortRank(lowest) ? option : lowest), options[0])
}

export interface ModelEffortSettings {
  effortLevel?: string
  maxEffortLevel?: string
}

/** 解析 settings.json 的 modelSettings：只保留有效的 effortLevel / maxEffortLevel */
export function parseModelEffortSettings(raw: unknown): Record<string, ModelEffortSettings> {
  const out: Record<string, ModelEffortSettings> = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!key || !value || typeof value !== 'object' || Array.isArray(value)) continue
    const source = value as Record<string, unknown>
    const entry: ModelEffortSettings = {}
    if (isPersistedEffortLevel(source.effortLevel)) entry.effortLevel = source.effortLevel
    if (isEffortLevel(source.maxEffortLevel)) entry.maxEffortLevel = source.maxEffortLevel
    if (entry.effortLevel !== undefined || entry.maxEffortLevel !== undefined) out[key] = entry
  }
  return out
}

/** 去掉模型 id 末尾的 `[1m]` 等缓存后缀（模型能力表的 key 不带后缀） */
export function stripModelCacheSuffix(model: string): string {
  return model.replace(/\[[^\]]*\]$/, '')
}

type EffortSettings = Pick<SettingsSnapshot, 'effortLevel' | 'maxEffortLevel' | 'modelCapabilities' | 'modelSettings'>

function modelSettingFor(
  settings: EffortSettings | null | undefined,
  model: string
): ModelEffortSettings {
  const map = settings?.modelSettings
  if (!map || !model) return {}
  if (map[model]) return map[model]
  const stripped = stripModelCacheSuffix(model)
  return stripped !== model && map[stripped] ? map[stripped] : {}
}

/**
 * 由 CLAUDE_CODE_MODEL_CAPABILITIES 的 token 推出该模型支持的档位：
 * `effort` → low/medium/high、`xhigh_effort` → xhigh、`max_effort` → max；
 * 没有能力表或没有已知 token 时退回全部 5 档。
 */
export function capabilityEfforts(tokens: unknown): EffortLevelName[] {
  if (!Array.isArray(tokens) || !tokens.length) return [...EFFORT_LEVELS]
  const set = new Set(tokens.map((token) => String(token).trim()).filter(Boolean))
  const levels: EffortLevelName[] = []
  if (set.has('effort')) levels.push('low', 'medium', 'high')
  if (set.has('xhigh_effort')) levels.push('xhigh')
  if (set.has('max_effort')) levels.push('max')
  return levels.length ? levels : [...EFFORT_LEVELS]
}

export interface EffortPlan {
  /** 当前模型可选档位（已按模型能力与 maxEffortLevel 上限过滤） */
  options: EffortLevelName[]
  /** 按 settings.json 的 effortLevel（及 modelSettings）解析出的初始档位，已按上限/模型能力钳制 */
  defaultEffort: EffortLevelName
  /** 生效的思考强度上限（缺省 = 无上限） */
  cap?: EffortLevelName
}

/** 为指定模型计算可选档位与默认思考强度（不读时钟、不读文件） */
export function resolveEffortPlan(
  settings: EffortSettings | null | undefined,
  model: string
): EffortPlan {
  const perModel = modelSettingFor(settings, model)
  const capRaw = perModel.maxEffortLevel ?? settings?.maxEffortLevel
  const cap = isEffortLevel(capRaw) ? capRaw : undefined

  const capabilities = settings?.modelCapabilities
  const tokens = capabilities && model
    ? (capabilities[stripModelCacheSuffix(model)] ?? capabilities[model])
    : undefined
  const base = capabilityEfforts(tokens)
  const filtered = cap ? base.filter((level) => effortRank(level) <= effortRank(cap)) : base
  const options = filtered.length ? filtered : base

  const modelDefault = perModel.effortLevel
  const topDefault = settings?.effortLevel
  const configured = isPersistedEffortLevel(modelDefault)
    ? modelDefault
    : isPersistedEffortLevel(topDefault)
      ? topDefault
      : 'high'
  const defaultEffort = normalizeEffort(configured, options)
  return { options, defaultEffort, ...(cap ? { cap } : {}) }
}
