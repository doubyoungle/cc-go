import { ProjectData } from './ProjectData'
import { DeletedSessions } from './DeletedSessions'
/**
 * M5.6：设置浮窗（仿 PI-Desktop 的设置窗口：左侧分类导航 + 右侧内容）。
 * 原则：只放「本应用自己的偏好」；~/.claude 里的模型 / 供应商 / 认证一律只读展示并指向来源文件。
 * 文案走 i18n：T('中文原文')，英文见 i18n.en.ts。
 */
import { useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  DiagnosticsSnapshot,
  Locale,
  PreflightSnapshot,
  SessionCapabilities,
  ThemeMode,
  UpdateState
} from '../../shared/types'
import { T } from './i18n'
import { THEME_LABEL } from './TitleBar'
import { permissionLabels, validPermission } from './newPermission'
import './settings.css'

type TabId = 'general' | 'chat' | 'sidebar' | 'shortcuts' | 'provider' | 'data' | 'about'

/** label 是中文原文（i18n key），渲染时用 T() 转当前语言 */
const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'general', label: '通用' },
  { id: 'chat', label: '对话' },
  { id: 'sidebar', label: '侧栏与项目' },
  { id: 'shortcuts', label: '快捷键' },
  { id: 'provider', label: '模型与供应商' },
  { id: 'data', label: '路径与数据' },
  { id: 'about', label: '关于' }
]

const SHORTCUTS: Array<[string, string]> = [
  ['Ctrl + N', '新建会话'],
  ['Ctrl + B', '折叠 / 展开侧栏'],
  ['Ctrl + K', '全局搜索'],
  ['Ctrl + P', '快速切换最近会话'],
  ['Ctrl + F', '会话内查找'],
  ['Ctrl + L', '聚焦输入框'],
  ['Ctrl + .', '中断当前回合'],
  ['Ctrl + D', '诊断中心'],
  ['Ctrl + ,', '设置'],
  ['Enter', '发送消息（可在「对话」里改成 Ctrl + Enter）'],
  ['Shift + Enter', '输入框内换行'],
  ['Esc', '关闭弹窗 / 取消右键菜单']
]

/** 自动更新状态 → 一句可读文案 */
function updateText(u: UpdateState | null | undefined): string {
  if (!u) return T('尚未检查')
  switch (u.status) {
    case 'idle':
      return T('尚未检查')
    case 'checking':
      return T('正在检查更新…')
    case 'available':
      return T('发现新版本 {version}', { version: u.version ?? '' })
    case 'not-available':
      return T('已是最新版本')
    case 'downloading':
      return T('正在下载… {percent}%', { percent: u.percent ?? 0 })
    case 'downloaded':
      return T('已下载 {version}，重启应用即可安装', { version: u.version ?? '' })
    case 'error':
      return T('检查更新失败：{message}', { message: u.message ?? '' })
    case 'disabled':
      return T('开发模式不检查更新')
    default:
      return T('尚未检查')
  }
}

export interface SettingsDialogProps {
  open: boolean
  settings: AppSettings
  preflight: PreflightSnapshot | null
  snapshot: DiagnosticsSnapshot | null
  /** 当前会话 init 报告的能力清单（MCP 服务器 / 子代理 / 技能）；未开始会话时为 null */
  capabilities?: SessionCapabilities | null
  /** 自动更新状态（主进程广播） */
  update?: UpdateState | null
  onChange: (patch: Partial<AppSettings>) => void | Promise<void>
  onOpenPath: (target: string) => void
  onOpenExternal: (url: string) => void
  onClearDiagnostics: () => void
  onClose: () => void
}

export function SettingsDialog(props: SettingsDialogProps): React.JSX.Element | null {
  const { open, settings, preflight, snapshot, capabilities, update } = props
  const [tab, setTab] = useState<TabId>('general')
  const dialogRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) return
    setTab('general')
    dialogRef.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        props.onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null

  const set = (patch: Partial<AppSettings>): void => {
    void props.onChange(patch)
  }

  const theme: ThemeMode = settings.theme
  const strategy = settings.permissionStrategy ?? 'fixed'
  const fixed = settings.fixedPermissionMode ?? 'default'
  const last = settings.lastPermissionMode ?? 'default'

  return (
    <div
      className="settings-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) props.onClose()
      }}
    >
      <div
        ref={dialogRef}
        className="settings-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={T('设置')}
        tabIndex={-1}
      >
        <aside className="settings-nav" aria-label={T('设置分类')}>
          <div className="settings-nav-title">{T('设置')}</div>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`settings-nav-item ${tab === t.id ? 'active' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {T(t.label)}
            </button>
          ))}
          <div className="settings-nav-foot">
            {preflight?.appVersion ? `CC Go v${preflight.appVersion}` : 'CC Go'}
          </div>
        </aside>

        <section className="settings-body">
          <header className="settings-head">
            <h2>{T(TABS.find((t) => t.id === tab)?.label ?? '设置')}</h2>
            <button
              className="settings-close"
              aria-label={T('关闭设置')}
              title={T('关闭 (Esc)')}
              onClick={props.onClose}
            >
              ×
            </button>
          </header>

          <div className="settings-content">
            {tab === 'general' && (
              <>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('主题')}</div>
                    <div className="set-desc">{T('跟随系统，或固定为深色 / 浅色。')}</div>
                  </div>
                  <select value={theme} onChange={(e) => set({ theme: e.target.value as ThemeMode })}>
                    <option value="auto">{T('跟随系统')}</option>
                    <option value="dark">{T('深色')}</option>
                    <option value="light">{T('浅色')}</option>
                  </select>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('界面语言')}</div>
                    <div className="set-desc">{T('仅影响本应用界面，不改变 Claude Code 的输出。')}</div>
                  </div>
                  <select
                    value={settings.language}
                    onChange={(e) => set({ language: e.target.value as Locale })}
                  >
                    <option value="zh-CN">简体中文</option>
                    <option value="en-US">English</option>
                  </select>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('回合结束通知')}</div>
                    <div className="set-desc">{T('回合完成或出错时，如果窗口不在前台，发一条系统通知。')}</div>
                  </div>
                  <button
                    className={`switch ${settings.notifications ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.notifications}
                    aria-label={T('回合结束通知')}
                    onClick={() => set({ notifications: !settings.notifications })}
                  />
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('关闭窗口时最小化到托盘')}</div>
                    <div className="set-desc">{T('开启后点关闭按钮只是隐藏窗口，从托盘菜单退出。')}</div>
                  </div>
                  <button
                    className={`switch ${settings.minimizeToTray ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.minimizeToTray}
                    aria-label={T('关闭窗口时最小化到托盘')}
                    onClick={() => set({ minimizeToTray: !settings.minimizeToTray })}
                  />
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('启动时自动检查更新')}</div>
                    <div className="set-desc">{T('启动后自动检查一次新版本，发现后由你决定是否下载。')}</div>
                  </div>
                  <button
                    className={`switch ${settings.autoCheckUpdates ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.autoCheckUpdates}
                    aria-label={T('启动时自动检查更新')}
                    onClick={() => set({ autoCheckUpdates: !settings.autoCheckUpdates })}
                  />
                </div>
              </>
            )}

            {tab === 'chat' && (
              <>
                <div className="set-row set-permission">
                  <div>
                    <div className="set-label">{T('新对话默认权限')}</div>
                    <div className="set-desc">
                      {strategy === 'global' ? T('新建时只读 Claude Code 全局 settings.json 的 permissions.defaultMode。缺失或无效时逐次询问。')
                        : strategy === 'remember' ? T('上次手动选择：{mode}', { mode: T(permissionLabels[last]) })
                        : T('每次新建使用指定模式，仍可在输入框下方临时切换。')}
                    </div>
                  </div>
                  <select data-testid="permission-strategy" aria-label={T('新对话默认权限')} value={strategy}
                    onChange={e => set({ permissionStrategy: e.target.value as AppSettings['permissionStrategy'] })}>
                    <option value="global">{T('跟随 Claude Code 全局配置')}</option>
                    <option value="fixed">{T('指定权限模式')}</option>
                    <option value="remember">{T('记住上次选择')}</option>
                  </select>
                </div>
                {strategy === 'fixed' && <div className="set-row set-permission">
                  <div className="set-label">{T('指定权限模式')}</div>
                  <select data-testid="fixed-permission-mode" aria-label={T('指定权限模式')} value={fixed}
                    onChange={e => { if (validPermission(e.target.value)) set({ fixedPermissionMode: e.target.value }) }}>
                    {Object.entries(permissionLabels).map(([value, label]) =>
                      <option key={value} value={value}>{T(label)}</option>)}
                  </select>
                </div>}
                {(strategy === 'global' || (strategy === 'fixed' ? fixed : last) === 'bypassPermissions') &&
                  <p className="set-desc permission-warning">{T('若使用跳过全部权限，文件修改和命令可能未经确认直接执行。')}</p>}
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('发送键')}</div>
                    <div className="set-desc">
                      {T('选择 Enter 发送（Shift+Enter 换行），或 Ctrl+Enter 发送（Enter 换行）。')}
                    </div>
                  </div>
                  <select
                    value={settings.sendKey}
                    onChange={(e) => set({ sendKey: e.target.value === 'ctrl-enter' ? 'ctrl-enter' : 'enter' })}
                  >
                    <option value="enter">{T('Enter 发送')}</option>
                    <option value="ctrl-enter">{T('Ctrl + Enter 发送')}</option>
                  </select>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('显示思考过程')}</div>
                    <div className="set-desc">
                      {T('关闭后已完成的思考记录会隐藏，只在生成时保留一条实时摘录。')}
                    </div>
                  </div>
                  <button
                    className={`switch ${settings.showThinking ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.showThinking}
                    aria-label={T('显示思考过程')}
                    onClick={() => set({ showThinking: !settings.showThinking })}
                  />
                </div>
                <p className="set-hint">
                  {T('输入框里输入 / 唤起斜杠命令，@ 联想工作目录里的文件；模型、思考强度与权限在输入壳下方切换。')}
                </p>
              </>
            )}

            {tab === 'sidebar' && (
              <div className="set-row">
                <div>
                  <div className="set-label">{T('置顶 / 归档 / 别名')}</div>
                  <div className="set-desc">
                    {T('项目右键菜单里设置，存在本应用设置中（不动 ~/.claude）。')}
                  </div>
                </div>
                <div className="set-readout">
                  {T('置顶 {pinned} · 归档 {archived} · 别名 {aliases}', {
                    pinned: (settings.pinnedProjects ?? []).length,
                    archived: (settings.archivedProjects ?? []).length,
                    aliases: Object.keys(settings.projectAliases ?? {}).length
                  })}
                </div>
              </div>
            )}

            {tab === 'shortcuts' && (
              <table className="set-table">
                <tbody>
                  {SHORTCUTS.map(([key, desc]) => (
                    <tr key={key}>
                      <td>
                        <kbd>{key}</kbd>
                      </td>
                      <td>{T(desc)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'provider' && (
              <>
                <p className="set-hint">
                  {T('下面这些全部来自 ~/.claude/settings.json 与 Claude Code CLI，本应用只读展示、不保存副本；要改请编辑该文件或在终端里运行 claude。')}
                </p>
                <div className="set-kv">
                  <div>
                    <span>{T('设置文件')}</span>
                    <code>{preflight?.settings.configPath ?? '—'}</code>
                  </div>
                  <div>
                    <span>{T('默认模型')}</span>
                    <code>{preflight?.settings.model ?? '—'}</code>
                  </div>
                  <div>
                    <span>{T('供应商')}</span>
                    <code>
                      {preflight?.settings.baseUrl ?? T('（未设置，使用 Anthropic 官方端点）')}
                    </code>
                  </div>
                  <div>
                    <span>{T('认证')}</span>
                    <code>
                      {preflight?.auth.loggedIn
                        ? T('已登录 · {method}', { method: preflight.auth.authMethod ?? T('未知方式') })
                        : T('未登录')}
                      {preflight?.settings.authTokenPresent ? T(' · 有 token') : ''}
                    </code>
                  </div>
                  <div>
                    <span>{T('模型列表')}</span>
                    <code>
                      {T('{count} 项（{picker} 项来自 modelPicker）', {
                        count: preflight?.models.length ?? 0,
                        picker: preflight?.settings.modelPicker.length ?? 0
                      })}
                    </code>
                  </div>
                  <div>
                    <span>{T('CLI 版本')}</span>
                    <code>
                      {T('系统 {system} · SDK 自带 {bundled}', {
                        system: preflight?.cli.systemVersion ?? '—',
                        bundled: preflight?.cli.bundledCliVersion ?? '—'
                      })}
                    </code>
                  </div>
                </div>
                <div className="set-capability">
                  <h3>{T('当前会话能力')}</h3>
                  {capabilities ? (
                    <div className="set-kv">
                      <div>
                        <span>{T('MCP 服务器')}</span>
                        <code>
                          {capabilities.mcpServers.length
                            ? capabilities.mcpServers
                                .map((s) =>
                                  s.status ? T('{name}（{status}）', { name: s.name, status: s.status }) : s.name
                                )
                                .join(' · ')
                            : T('（无）')}
                        </code>
                      </div>
                      <div>
                        <span>{T('子代理')}</span>
                        <code>
                          {capabilities.agents.length ? capabilities.agents.join(' · ') : T('（无）')}
                        </code>
                      </div>
                      <div>
                        <span>{T('技能')}</span>
                        <code>
                          {capabilities.skills.length ? capabilities.skills.join(' · ') : T('（无）')}
                        </code>
                      </div>
                    </div>
                  ) : (
                    <p className="set-hint">
                      {T('开始一次对话后，这里会显示该会话可用的 MCP 服务器、子代理和技能。')}
                    </p>
                  )}
                </div>
              </>
            )}

            {tab === 'data' && (
              <>
                <ProjectData />
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('应用设置文件')}</div>
                    <div className="set-desc">
                      {T('主题、通知、置顶 / 归档 / 别名等项目显示设置都存在这里。')}
                    </div>
                  </div>
                  <div className="set-actions">
                    <code className="set-path">{snapshot?.settingsPath ?? '—'}</code>
                    <button onClick={() => snapshot?.settingsPath && props.onOpenPath(snapshot.settingsPath)}>
                      {T('打开目录')}
                    </button>
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('Claude 配置目录')}</div>
                    <div className="set-desc">{T('会话、设置与认证都在这里，由 Claude Code 管理。')}</div>
                  </div>
                  <div className="set-actions">
                    <code className="set-path">{snapshot?.claudeHome ?? '—'}</code>
                    <button onClick={() => snapshot?.claudeHome && props.onOpenPath(snapshot.claudeHome)}>
                      {T('打开目录')}
                    </button>
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('诊断缓冲')}</div>
                    <div className="set-desc">
                      {T('最近事件 / stderr / API 错误只存在内存里；删除项目时 ~/.claude.json 的备份在 backups 目录。')}
                    </div>
                  </div>
                  <button onClick={props.onClearDiagnostics}>{T('清空诊断缓冲')}</button>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">{T('删除整个项目后的会话备份')}</div>
                    <div className="set-desc">
                      {T('清理空项目登记请使用上方「恢复项目登记」。删除整个项目前会把 ~/.claude/projects/<项目> 整个目录复制到这里（保留最近 10 份 / 30 天）；把子目录拷回原处即可恢复对话。')}
                    </div>
                  </div>
                  <div className="set-actions">
                    <code className="set-path">
                      {preflight?.userData ? `${preflight.userData}\\backups\\deleted-projects` : '—'}
                    </code>
                    <button
                      onClick={() => {
                        const dir = preflight?.userData ? `${preflight.userData}\\backups\\deleted-projects` : ''
                        if (dir) props.onOpenPath(dir)
                      }}
                    >
                      {T('打开目录')}
                    </button>
                  </div>
                </div>

                <DeletedSessions userData={preflight?.userData} onOpenPath={props.onOpenPath} />
              </>
            )}

            {tab === 'about' && (
              <>
                <div className="set-kv">
                  <div>
                    <span>{T('应用')}</span>
                    <code>CC Go {preflight?.appVersion ?? snapshot?.appVersion ?? '—'}</code>
                  </div>
                  <div>
                    <span>Electron</span>
                    <code>{snapshot?.electron ?? '—'}</code>
                  </div>
                  <div>
                    <span>Chromium</span>
                    <code>{snapshot?.chrome ?? '—'}</code>
                  </div>
                  <div>
                    <span>Node</span>
                    <code>{snapshot?.node ?? '—'}</code>
                  </div>
                  <div>
                    <span>{T('平台')}</span>
                    <code>{snapshot?.platform ?? '—'}</code>
                  </div>
                </div>
                <div className="set-row set-update">
                  <div>
                    <div className="set-label">{T('自动更新')}</div>
                    <div className="set-desc" data-update-status={update?.status ?? 'idle'}>
                      {updateText(update)}
                    </div>
                  </div>
                  <div className="set-actions">
                    {update?.status === 'available' && (
                      <button onClick={() => void window.cc.downloadUpdate()}>{T('下载更新')}</button>
                    )}
                    {update?.status === 'downloaded' && (
                      <button className="primary" onClick={() => void window.cc.installUpdate()}>
                        {T('重启并安装')}
                      </button>
                    )}
                    <button
                      disabled={update?.status === 'checking' || update?.status === 'downloading'}
                      onClick={() => void window.cc.checkForUpdates()}
                    >
                      {T('检查更新')}
                    </button>
                  </div>
                </div>
                <p className="set-hint">
                  {T('CC Go 把 Claude Code CLI（官方 Agent SDK）包成桌面 App：配置、认证、模型与供应商、会话全部直接复用 ~/.claude，不另存模型库。')}
                </p>
                <button onClick={() => props.onOpenExternal('https://github.com/doubyoungle/cc-go')}>
                  {T('打开 GitHub 仓库')}
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
