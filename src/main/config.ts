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
  GatewaySnapshot,
  ModelOption,
  SettingsSnapshot
} from '../shared/types'

/** 应用注入给 CLI 子进程的 entrypoint 标识（见 docs/PLAN.md §10.1） */
export const APP_ENTRYPOINT = 'cc-desktop'

export interface RunResult {
  ok: boolean
  code: number | null
  stdout: string
  stderr: string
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
      { timeout: timeoutMs, windowsHide: true },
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

export async function resolveClaudeHome(auth?: AuthSnapshot): Promise<string> {
  if (auth?.configDirectory) return auth.configDirectory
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
    modelCapabilities: {}
  }
  let raw: string
  try {
    raw = await readFile(configPath, 'utf8')
  } catch {
    return base
  }
  try {
    const j = JSON.parse(raw) as Record<string, unknown>
    const env = (j.env ?? {}) as Record<string, string>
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
    return {
      ...base,
      exists: true,
      model: typeof j.model === 'string' ? j.model : undefined,
      maxEffortLevel: typeof j.maxEffortLevel === 'string' ? j.maxEffortLevel : undefined,
      autoCompactWindow: typeof j.autoCompactWindow === 'number' ? j.autoCompactWindow : undefined,
      baseUrl: env.ANTHROPIC_BASE_URL,
      authTokenPresent: Boolean(env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY),
      envKeys: Object.keys(env),
      modelPicker: picker
        .filter((o) => typeof o?.model === 'string' && o.model.length > 0)
        .map<ModelOption>((o) => ({
          model: o.model,
          label: o.label,
          description: o.description,
          source: 'modelPicker'
        })),
      modelCapabilities
    }
  } catch (err) {
    return { ...base, exists: true, error: `settings.json 解析失败：${(err as Error).message}` }
  }
}

/** 探测 `ANTHROPIC_BASE_URL` 的 /v1/models（只读、2 秒超时，失败不影响主流程） */
export async function probeGateway(settings: SettingsSnapshot): Promise<GatewaySnapshot & { catalog: ModelOption[] }> {
  const baseUrl = settings.baseUrl
  if (!baseUrl) {
    return { reachable: true, modelCount: 0, catalog: [] }
  }
  const url = `${baseUrl.replace(/\/+$/, '')}/v1/models`
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        'anthropic-version': '2023-06-01',
        authorization: `Bearer ${await readToken(settings)}`,
        'x-api-key': await readToken(settings)
      },
      signal: AbortSignal.timeout(2000)
    })
    if (!res.ok) return { baseUrl, reachable: true, httpStatus: res.status, modelCount: 0, catalog: [], error: `HTTP ${res.status}` }
    const j = (await res.json()) as { data?: Array<Record<string, unknown>> }
    const catalog: ModelOption[] = (j.data ?? [])
      .filter((m) => typeof m.id === 'string')
      .map<ModelOption>((m) => ({
        model: String(m.id),
        label: typeof m.display_name === 'string' ? m.display_name : undefined,
        description: typeof m.owned_by === 'string' ? `via ${m.owned_by}` : undefined,
        source: 'gateway',
        contextWindow: typeof m.context_window === 'number' ? m.context_window : undefined
      }))
    return { baseUrl, reachable: true, httpStatus: res.status, modelCount: catalog.length, catalog }
  } catch (err) {
    return { baseUrl, reachable: false, modelCount: 0, catalog: [], error: (err as Error).message }
  }
}

/** 读取 settings.env 里的 token（仅用于本地探测，不落盘、不显示） */
async function readToken(settings: SettingsSnapshot): Promise<string> {
  try {
    const raw = await readFile(settings.configPath, 'utf8')
    const env = (JSON.parse(raw) as { env?: Record<string, string> }).env ?? {}
    return env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_API_KEY || ''
  } catch {
    return ''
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

/** 合并模型列表：modelPicker 优先 → env 别名 → 网关 /v1/models → 当前 model */
export async function listModels(settings: SettingsSnapshot, catalog: ModelOption[]): Promise<ModelOption[]> {
  const seen = new Set<string>()
  const out: ModelOption[] = []
  const push = (m: ModelOption): void => {
    if (seen.has(m.model)) return
    seen.add(m.model)
    out.push(m)
  }
  settings.modelPicker.forEach(push)
  if (settings.model) push({ model: settings.model, label: 'settings.json 的 model', source: 'current' })
  catalog.forEach(push)
  return out
}
