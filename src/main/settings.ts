/**
 * M4：桌面应用自身设置。
 * 存在 Electron 的 userData 目录（%APPDATA%/cc-go/settings.json），
 * 只放窗口/主题/通知这类「桌面端偏好」，**不写** `~/.claude` 里的任何配置。
 */
import { app, nativeTheme } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { AppSettings, PermissionModeName, ThemeMode } from '../shared/types'

const modes: readonly PermissionModeName[] = ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk', 'bypassPermissions']
function permissionMode(value: unknown): PermissionModeName {
  return modes.find(mode => mode === value) ?? 'default'
}

/** 仅返回白名单模式，不传递 Claude 配置，也不缓存文件内容。 */
export async function resolveNewPermission(home: string): Promise<PermissionModeName> {
  const settings = getSettings()
  if (settings.permissionStrategy === 'remember') return permissionMode(settings.lastPermissionMode)
  if (settings.permissionStrategy !== 'global') return permissionMode(settings.fixedPermissionMode)
  if (!home) return 'default'
  try {
    const raw = await fs.promises.readFile(path.join(home, 'settings.json'), 'utf8')
    const config = JSON.parse(raw.replace(/^\uFEFF/, ''))
    return permissionMode(config?.permissions?.defaultMode)
  } catch {
    return 'default'
  }
}

const DEFAULTS: AppSettings = {
  permissionStrategy: 'fixed',
  fixedPermissionMode: 'default',
  lastPermissionMode: 'default',
  theme: 'auto',
  notifications: true,
  minimizeToTray: false,
  pinnedProjects: [],
  pinnedSessions: [],
  archivedProjects: [],
  projectAliases: {},
  showArchived: false,
  projectSort: 'recent',
  showEmptyProjects: false,
  sidebarWidth: 268,
  compactSessions: true,
  showThinking: true,
  sendKey: 'enter',
  language: 'zh-CN',
  autoCheckUpdates: true,
  modelContextWindows: {}
}

export function appSettingsPath(): string {
  return path.join(app.getPath('userData'), 'settings.json')
}

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((v): v is string => typeof v === 'string' && v.length > 0)
}

function stringRecord(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k] = v
  }
  return out
}

/** 正数数值映射（模型 id → 上下文窗口 token 数） */
function numberRecord(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, number> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = Math.round(v)
  }
  return out
}

function coerce(raw: unknown): AppSettings {
  const o = (raw ?? {}) as Record<string, unknown>
  const theme: ThemeMode = o.theme === 'light' || o.theme === 'dark' || o.theme === 'auto' ? o.theme : DEFAULTS.theme
  return {
    theme,
    permissionStrategy: o.permissionStrategy === 'remember' || o.permissionStrategy === 'global' ? o.permissionStrategy : 'fixed',
    fixedPermissionMode: o.permissionStrategy === 'fixed' || o.permissionStrategy === 'remember' || o.permissionStrategy === 'global'
      ? permissionMode(o.fixedPermissionMode) : 'default',
    lastPermissionMode: permissionMode(o.lastPermissionMode),
    notifications: typeof o.notifications === 'boolean' ? o.notifications : DEFAULTS.notifications,
    minimizeToTray: typeof o.minimizeToTray === 'boolean' ? o.minimizeToTray : DEFAULTS.minimizeToTray,
    pinnedProjects: stringList(o.pinnedProjects),
    pinnedSessions: stringList(o.pinnedSessions),
    archivedProjects: stringList(o.archivedProjects),
    projectAliases: stringRecord(o.projectAliases),
    projectSort: o.projectSort === 'asc' || o.projectSort === 'desc' ? o.projectSort : DEFAULTS.projectSort,
    sidebarWidth: typeof o.sidebarWidth === 'number' && Number.isFinite(o.sidebarWidth)
      ? Math.min(460, Math.max(220, Math.round(o.sidebarWidth))) : DEFAULTS.sidebarWidth,
    compactSessions: o.compactSessions !== false,
    showThinking: o.showThinking !== false,
    showEmptyProjects: o.showEmptyProjects === true,
    showArchived: typeof o.showArchived === 'boolean' ? o.showArchived : DEFAULTS.showArchived,
    sendKey: o.sendKey === 'ctrl-enter' ? 'ctrl-enter' : DEFAULTS.sendKey,
    language: o.language === 'en-US' ? 'en-US' : DEFAULTS.language,
    autoCheckUpdates: o.autoCheckUpdates !== false,
    modelContextWindows: numberRecord(o.modelContextWindows)
  }
}

let cache: AppSettings | null = null

export function getSettings(): AppSettings {
  if (cache) return cache
  try {
    cache = coerce(JSON.parse(fs.readFileSync(appSettingsPath(), 'utf8')))
  } catch {
    cache = { ...DEFAULTS }
  }
  return cache
}

/** 让原生层（prefers-color-scheme、系统对话框）跟随设置 */
export function applyThemeSource(s: AppSettings): void {
  // Electron 的原生层用 'system' 表示跟随系统，UI 侧用 'auto'
  nativeTheme.themeSource = s.theme === 'auto' ? 'system' : s.theme
}

export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const next = coerce({ ...getSettings(), ...patch })
  cache = next
  try {
    fs.mkdirSync(path.dirname(appSettingsPath()), { recursive: true })
    fs.writeFileSync(appSettingsPath(), JSON.stringify(next, null, 2), 'utf8')
  } catch {
    /* 写不进去也不阻塞 UI，内存里仍生效 */
  }
  applyThemeSource(next)
  return next
}
