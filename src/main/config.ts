/**
 * 只读复用 Claude Code 的配置：`~/.claude/settings.json`、`claude auth status`。
 * 本模块不写任何 Claude Code 自己的文件。
 */
import { execFile } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  AuthSnapshot,
  CliSnapshot,
  ModelOption,
  SettingsSnapshot
} from '../shared/types'
import { isEffortLevel, isPersistedEffortLevel, parseModelEffortSettings } from '../shared/effort'

/** 应用注入给 CLI 子进程的 entrypoint 标识（见 docs/PLAN.md §10.1） */
export const APP_ENTRYPOINT = 'cc-go'

export interface RunResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
}

export function cliEnvironment(base: NodeJS.ProcessEnv = process.env): Record<string, string> {
  // CLI 自行读取用户设置。避免旧终端中的供应商、凭据或模型覆盖文件中的值。
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(base)) {
    if (/^(ANTHROPIC_|CLAUDE_CODE_(?:USE_|SUBAGENT_MODEL$|MODEL_|EFFORT_LEVEL$|AUTO_COMPACT_WINDOW$|OAUTH_TOKEN)|CLAUDE_CONFIG_DIR$)/i.test(key)) continue
    if (typeof value === 'string') env[key] = value
  }
  return env
}

/**
 * 运行本机 `claude` CLI（只用于预检：auth status / --version）。
 * Windows 上通过 cmd.exe 解析 PATH 中的 `.exe` / `.cmd`，避免 shell:true 的参数拼接告警。
 */
export function runClaude(args: string[], timeoutMs = 8000): Promise<RunResult> {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32'
    const file = isWin ? 'cmd.exe' : 'claude'
    const argv = isWin ? ['/d', '/s', '/c', 'claude', ...args] : args
    execFile(
      file,
      argv,
      { env: cliEnvironment(), timeout: timeoutMs, windowsHide: true },
      (err, stdout, stderr) => {
        const code = err && typeof (err as NodeJS.ErrnoException & { code?: unknown }).code === 'number'
          ? Number((err as unknown as { code: number }).code)
          : err
            ? null
            : 0
        resolve({ ok: !err, code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') })
      }
    )
  })
}

export async function readAuthStatus(): Promise<AuthSnapshot> {
  const r = await runClaude(['auth', 'status'])
  const text = (r.stdout || '').trim()
  if (!text) return { error: r.stderr.trim() || 'claude auth status 没有输出' }
  try {
    const j = JSON.parse(text)
    return {
      loggedIn: j.loggedIn,
      authMethod: j.authMethod,
      apiProvider: j.apiProvider,
      configDirectory: j.configDirectory,
      projectsDirectory: j.projectsDirectory
    }
  } catch {
    return { error: `无法解析 claude auth status 输出：${text.slice(0, 120)}` }
  }
}

export async function resolveClaudeHome(): Promise<string> {
  return path.join(os.homedir(), '.claude')
}

export async function readSettings(claudeHome: string): Promise<SettingsSnapshot> {
  const configPath = path.join(claudeHome, 'settings.json')
  const base: SettingsSnapshot = {
    configPath,
    exists: false,
    authTokenPresent: false,
    envKeys: [],
    modelPicker: [],
    envModels: [],
    modelCapabilities: {}
  }
  let raw: string
  try {
    raw = await readFile(configPath, 'utf8')
  } catch {
    return base
  }
  try {
    const j = JSON.parse(raw.replace(/^\uFEFF/, '')) as Record<string, unknown>
    const env = (j.env ?? {}) as Record<string, string>
    const envModels = Object.entries(env)
      .filter(([key, value]) =>
        /^(ANTHROPIC_(MODEL|DEFAULT_[A-Z0-9_]+_MODEL)|CLAUDE_CODE_SUBAGENT_MODEL)$/.test(key)
        && typeof value === 'string' && value.trim())
      .map(([, value]) => value.trim())
    const picker = (j.modelPicker as { options?: Array<Record<string, string>> } | undefined)?.options ?? []
    const capsRaw = env.CLAUDE_CODE_MODEL_CAPABILITIES ?? ''
    const modelCapabilities: Record<string, string[]> = {}
    for (const part of capsRaw.split(';')) {
      const eq = part.indexOf('=')
      if (eq <= 0) continue
      const modelId = part.slice(0, eq).trim()
      const tokens = part
        .slice(eq + 1)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
      if (modelId && tokens.length) modelCapabilities[modelId] = tokens
    }
    const modelSettings = parseModelEffortSettings(j.modelSettings)
    return {
      ...base,
      exists: true,
      model: (typeof j.model === 'string' && j.model.trim()) || env.ANTHROPIC_MODEL?.trim() || undefined,
      envModels,
      // effortLevel 是持久化的默认思考强度；maxEffortLevel 只是上限（缺省/钳制用），不能当默认值
      effortLevel: isPersistedEffortLevel(j.effortLevel) ? j.effortLevel : undefined,
      maxEffortLevel: isEffortLevel(j.maxEffortLevel) ? j.maxEffortLevel : undefined,
      ...(Object.keys(modelSettings).length ? { modelSettings } : {}),
      autoCompactWindow: typeof j.autoCompactWindow === 'number' ? j.autoCompactWindow : undefined,
      baseUrl: env.ANTHROPIC_BASE_URL,
      authTokenPresent: Boolean(env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY),
      envKeys: Object.keys(env),
      modelPicker: picker
        .filter((o) => typeof o?.model === 'string' && o.model.trim().length > 0)
        .map<ModelOption>((o) => ({
          model: o.model.trim(),
          label: o.label,
          description: o.description,
          source: 'modelPicker'
        })),
      modelCapabilities
    }
  } catch {
    return { ...base, exists: true, error: 'settings.json 解析失败，请检查 JSON 格式和字段类型' }
  }
}

export async function readCliSnapshot(): Promise<CliSnapshot> {
  const snapshot: CliSnapshot = {}
  const r = await runClaude(['--version'], 6000)
  const m = /(\d+\.\d+\.\d+)/.exec(r.stdout || '')
  if (m) snapshot.systemVersion = m[1]
  else if (!r.ok) snapshot.error = r.stderr.trim() || 'claude --version 失败'
  try {
    const { createRequire } = await import('node:module')
    const require = createRequire(import.meta.url)
    const sdkPkg = require('@anthropic-ai/claude-agent-sdk/package.json') as { claudeCodeVersion?: string }
    snapshot.bundledCliVersion = sdkPkg.claudeCodeVersion
    try {
      const platName = `@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`
      const platPkg = require(platName) as { version?: string }
      snapshot.platformPackageVersion = platPkg.version
    } catch {
      /* 平台包可选，忽略 */
    }
  } catch (err) {
    snapshot.error = [snapshot.error, (err as Error).message].filter(Boolean).join(' | ')
  }
  return snapshot
}

/** 保留显式选项的标签，按完整模型名去重（包括 [1m] 后缀）。 */
export function listModels(settings: SettingsSnapshot): ModelOption[] {
  const models = new Map<string, ModelOption>()
  function add(option: ModelOption): void {
    if (!models.has(option.model)) models.set(option.model, option)
  }
  settings.modelPicker.forEach(add)
  if (settings.model) add({ model: settings.model, source: 'current' })
  for (const model of settings.envModels) add({ model, source: 'env' })
  return [...models.values()]
}
