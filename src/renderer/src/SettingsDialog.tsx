import { ProjectData } from './ProjectData'
/**
 * M5.6：设置浮窗（仿 PI-Desktop 的设置窗口：左侧分类导航 + 右侧内容）。
 * 原则：只放「本应用自己的偏好」；~/.claude 里的模型 / 供应商 / 认证一律只读展示并指向来源文件。
 */
import { useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  DiagnosticsSnapshot,
  PreflightSnapshot,
  SessionCapabilities,
  ThemeMode
} from '../../shared/types'
import { THEME_LABEL } from './TitleBar'
import './settings.css'

type TabId = 'general' | 'chat' | 'sidebar' | 'shortcuts' | 'provider' | 'data' | 'about'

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

export interface SettingsDialogProps {
  open: boolean
  settings: AppSettings
  preflight: PreflightSnapshot | null
  snapshot: DiagnosticsSnapshot | null
  /** 当前会话 init 报告的能力清单（MCP 服务器 / 子代理 / 技能）；未开始会话时为 null */
  capabilities?: SessionCapabilities | null
  onChange: (patch: Partial<AppSettings>) => void | Promise<void>
  onOpenPath: (target: string) => void
  onOpenExternal: (url: string) => void
  onClearDiagnostics: () => void
  onClose: () => void
}

export function SettingsDialog(props: SettingsDialogProps): React.JSX.Element | null {
  const { open, settings, preflight, snapshot, capabilities } = props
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
        aria-label="设置"
        tabIndex={-1}
      >
        <aside className="settings-nav" aria-label="设置分类">
          <div className="settings-nav-title">设置</div>
          {TABS.map((t) => (
            <button
              key={t.id}
              className={`settings-nav-item ${tab === t.id ? 'active' : ''}`}
              aria-current={tab === t.id ? 'page' : undefined}
              onClick={() => setTab(t.id)}
            >
              {t.label}
            </button>
          ))}
          <div className="settings-nav-foot">
            {preflight?.appVersion ? `CC Go v${preflight.appVersion}` : 'CC Go'}
          </div>
        </aside>

        <section className="settings-body">
          <header className="settings-head">
            <h2>{TABS.find((t) => t.id === tab)?.label ?? '设置'}</h2>
            <button className="settings-close" aria-label="关闭设置" title="关闭 (Esc)" onClick={props.onClose}>
              ×
            </button>
          </header>

          <div className="settings-content">
            {tab === 'general' && (
              <>
                <div className="set-row">
                  <div>
                    <div className="set-label">主题</div>
                    <div className="set-desc">跟随系统，或固定为深色 / 浅色。</div>
                  </div>
                  <select value={theme} onChange={(e) => set({ theme: e.target.value as ThemeMode })}>
                    <option value="auto">跟随系统（{THEME_LABEL.auto}）</option>
                    <option value="dark">深色</option>
                    <option value="light">浅色</option>
                  </select>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">回合结束通知</div>
                    <div className="set-desc">回合完成或出错时，如果窗口不在前台，发一条系统通知。</div>
                  </div>
                  <button
                    className={`switch ${settings.notifications ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.notifications}
                    aria-label="回合结束通知"
                    onClick={() => set({ notifications: !settings.notifications })}
                  />
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">关闭窗口时最小化到托盘</div>
                    <div className="set-desc">开启后点关闭按钮只是隐藏窗口，从托盘菜单退出。</div>
                  </div>
                  <button
                    className={`switch ${settings.minimizeToTray ? 'on' : ''}`}
                    role="switch"
                    aria-checked={settings.minimizeToTray}
                    aria-label="关闭窗口时最小化到托盘"
                    onClick={() => set({ minimizeToTray: !settings.minimizeToTray })}
                  />
                </div>
              </>
            )}

            {tab === 'chat' && (
              <>
                <div className="set-row">
                  <div>
                    <div className="set-label">发送键</div>
                    <div className="set-desc">
                      选择 Enter 发送（Shift+Enter 换行），或 Ctrl+Enter 发送（Enter 换行）。
                    </div>
                  </div>
                  <select
                    value={settings.sendKey}
                    onChange={(e) => set({ sendKey: e.target.value === 'ctrl-enter' ? 'ctrl-enter' : 'enter' })}
                  >
                    <option value="enter">Enter 发送</option>
                    <option value="ctrl-enter">Ctrl + Enter 发送</option>
                  </select>
                </div>
                <p className="set-hint">
                  输入框里输入 <code>/</code> 唤起斜杠命令，<code>@</code> 联想工作目录里的文件；模型、effort 与权限模式在输入壳下方的三个下拉里切换。
                </p>
              </>
            )}

            {tab === 'sidebar' && (
              <div className="set-row">
                <div>
                  <div className="set-label">置顶 / 归档 / 别名</div>
                  <div className="set-desc">
                    项目右键菜单里设置，存在本应用设置中（不动 <code>~/.claude</code>）。
                  </div>
                </div>
                <div className="set-readout">
                  置顶 {(settings.pinnedProjects ?? []).length} · 归档 {(settings.archivedProjects ?? []).length} · 别名{' '}
                  {Object.keys(settings.projectAliases ?? {}).length}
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
                      <td>{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            {tab === 'provider' && (
              <>
                <p className="set-hint">
                  下面这些全部来自 <code>~/.claude/settings.json</code> 与 Claude Code CLI，本应用只读展示、不保存副本；要改请编辑该文件或在终端里运行 <code>claude</code>。
                </p>
                <div className="set-kv">
                  <div>
                    <span>设置文件</span>
                    <code>{preflight?.settings.configPath ?? '—'}</code>
                  </div>
                  <div>
                    <span>默认模型</span>
                    <code>{preflight?.settings.model ?? '—'}</code>
                  </div>
                  <div>
                    <span>供应商</span>
                    <code>{preflight?.settings.baseUrl ?? '（未设置，使用 Anthropic 官方端点）'}</code>
                  </div>
                  <div>
                    <span>认证</span>
                    <code>
                      {preflight?.auth.loggedIn ? `已登录 · ${preflight.auth.authMethod ?? '未知方式'}` : '未登录'}
                      {preflight?.settings.authTokenPresent ? ' · 有 token' : ''}
                    </code>
                  </div>
                  <div>
                    <span>模型列表</span>
                    <code>
                      {preflight?.models.length ?? 0} 项（{preflight?.settings.modelPicker.length ?? 0} 项来自 modelPicker）
                    </code>
                  </div>
                  <div>
                    <span>CLI 版本</span>
                    <code>
                      系统 {preflight?.cli.systemVersion ?? '—'} · SDK 自带 {preflight?.cli.bundledCliVersion ?? '—'}
                    </code>
                  </div>
                </div>
                <div className="set-capability">
                  <h3>当前会话能力</h3>
                  {capabilities ? (
                    <div className="set-kv">
                      <div>
                        <span>MCP 服务器</span>
                        <code>
                          {capabilities.mcpServers.length
                            ? capabilities.mcpServers
                                .map((s) => (s.status ? `${s.name}（${s.status}）` : s.name))
                                .join(' · ')
                            : '（无）'}
                        </code>
                      </div>
                      <div>
                        <span>子代理</span>
                        <code>{capabilities.agents.length ? capabilities.agents.join(' · ') : '（无）'}</code>
                      </div>
                      <div>
                        <span>技能</span>
                        <code>{capabilities.skills.length ? capabilities.skills.join(' · ') : '（无）'}</code>
                      </div>
                    </div>
                  ) : (
                    <p className="set-hint">开始一次对话后，这里会显示该会话可用的 MCP 服务器、子代理和技能。</p>
                  )}
                </div>
              </>
            )}

            {tab === 'data' && (
              <>
                <ProjectData />
                <div className="set-row">
                  <div>
                    <div className="set-label">应用设置文件</div>
                    <div className="set-desc">主题、通知、置顶 / 归档 / 别名等项目显示设置都存在这里。</div>
                  </div>
                  <div className="set-actions">
                    <code className="set-path">{snapshot?.settingsPath ?? '—'}</code>
                    <button onClick={() => snapshot?.settingsPath && props.onOpenPath(snapshot.settingsPath)}>
                      打开目录
                    </button>
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">Claude 配置目录</div>
                    <div className="set-desc">会话、设置与认证都在这里，由 Claude Code 管理。</div>
                  </div>
                  <div className="set-actions">
                    <code className="set-path">{snapshot?.claudeHome ?? '—'}</code>
                    <button onClick={() => snapshot?.claudeHome && props.onOpenPath(snapshot.claudeHome)}>
                      打开目录
                    </button>
                  </div>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">诊断缓冲</div>
                    <div className="set-desc">
                      最近事件 / stderr / API 错误只存在内存里；删除项目时 ~/.claude.json 的备份在
                      <code>backups</code> 目录。
                    </div>
                  </div>
                  <button onClick={props.onClearDiagnostics}>清空诊断缓冲</button>
                </div>
                <div className="set-row">
                  <div>
                    <div className="set-label">删除整个项目后的会话备份</div>
                    <div className="set-desc">
                      清理空项目登记请使用上方「恢复项目登记」。删除整个项目前会把 <code>~/.claude/projects/&lt;项目&gt;</code> 整个目录复制到这里（保留最近 10 份 /
                      30 天）；把子目录拷回原处即可恢复对话。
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
                      打开目录
                    </button>
                  </div>
                </div>
              </>
            )}

            {tab === 'about' && (
              <>
                <div className="set-kv">
                  <div>
                    <span>应用</span>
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
                    <span>平台</span>
                    <code>{snapshot?.platform ?? '—'}</code>
                  </div>
                </div>
                <p className="set-hint">
                  CC Go 把 Claude Code CLI（官方 Agent SDK）包成桌面 App：配置、认证、模型与供应商、会话全部直接复用{' '}
                  <code>~/.claude</code>，不另存模型库。
                </p>
                <button onClick={() => props.onOpenExternal('https://github.com/doubyoungle/cc-go')}>
                  打开 GitHub 仓库
                </button>
              </>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
