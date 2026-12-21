/** 自绘标题栏（仿 PI-Desktop / ChatGPT Desktop）：左侧导航、中间标题、右侧诊断/主题/窗口控制，整条为拖拽区 */
import { useEffect, useState } from 'react'
import type { ThemeMode } from '../../shared/types'
import { T } from './i18n'

function IconSidebar(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="1.5" y="2.5" width="13" height="11" rx="2" stroke="currentColor" strokeWidth="1.3" />
      <path d="M6 2.5v11" stroke="currentColor" strokeWidth="1.3" />
      <path d="M3.5 5.5h1M3.5 7.5h1M3.5 9.5h1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function IconPlus(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

function IconPulse(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M1.5 8.5h2.8l1.6-4 2.2 7 1.7-4.5h4.7"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconSun(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="3" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  )
}

function IconMoon(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path
        d="M13 10.2A5.6 5.6 0 0 1 5.8 3a5.6 5.6 0 1 0 7.2 7.2Z"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
    </svg>
  )
}

function IconAuto(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" stroke="currentColor" strokeWidth="1.3" />
      <path d="M8 2.4a5.6 5.6 0 0 1 0 11.2Z" fill="currentColor" />
    </svg>
  )
}

function IconGear(): React.JSX.Element {
  return (
    <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 2h4l.6 2.5 1.8.8 2.2-1.4 2.8 2.8-1.3 2.2.7 1.7 2.2.5v3.8l-2.2.5-.7 1.7 1.3 2.2-2.8 2.8-2.2-1.4-1.8.8L14 24h-4l-.6-2.5-1.8-.8-2.2 1.4-2.8-2.8 1.3-2.2-.7-1.7-2.2-.5v-3.8l2.2-.5.7-1.7-1.3-2.2 2.8-2.8 2.2 1.4 1.8-.8Z" transform="translate(0 -1)" />
      <circle cx="12" cy="12" r="3.7" />
    </svg>
  )
}

function IconMinimize(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M2 6h8" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

function IconMaximize(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1.2" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

function IconRestore(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <rect x="2.4" y="3.6" width="6" height="6" rx="1" stroke="currentColor" strokeWidth="1.2" />
      <path d="M4.4 3.4V2.9a1 1 0 0 1 1-1h3.7a1 1 0 0 1 1 1v3.7a1 1 0 0 1-1 1h-.5" stroke="currentColor" strokeWidth="1.2" />
    </svg>
  )
}

function IconClose(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
      <path d="M2.6 2.6l6.8 6.8M9.4 2.6L2.6 9.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

export const THEME_LABEL: Record<ThemeMode, string> = {
  auto: '跟随系统',
  dark: '深色',
  light: '浅色'
}

export interface TitleBarProps {
  title: string
  sidebarOpen: boolean
  theme: ThemeMode
  onToggleSidebar: () => void
  onNewSession: () => void
  onCycleTheme: () => void
  onOpenDiagnostics: () => void
  onOpenSettings: () => void
  onFind: () => void
}

export function TitleBar({
  title,
  sidebarOpen,
  theme,
  onToggleSidebar,
  onNewSession,
  onCycleTheme,
  onOpenDiagnostics,
  onOpenSettings,
  onFind
}: TitleBarProps): React.JSX.Element {
  const platform = window.cc.platform
  const [maximized, setMaximized] = useState(false)

  useEffect(() => {
    if (platform === 'darwin') return
    let alive = true
    void window.cc
      .windowControl('getState')
      .then((s) => {
        if (alive) setMaximized(s.maximized)
      })
      .catch(() => {
        /* 忽略 */
      })
    const off = window.cc.onWindowMaximized((s) => setMaximized(s.maximized))
    return () => {
      alive = false
      off()
    }
  }, [platform])

  return (
    <header className="titlebar">
      <div className="titlebar-left no-drag">
        <button
          className="title-nav-btn"
          title={T(sidebarOpen ? '收起侧栏 (Ctrl+B)' : '展开侧栏 (Ctrl+B)')}
          aria-label={T('切换侧栏')}
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <IconSidebar />
        </button>
        <button className="title-nav-btn" title={T('新会话 (Ctrl+N)')} aria-label={T('新会话')} onClick={onNewSession}>
          <IconPlus />
        </button>
      </div>

      <div className="titlebar-title" title={title}>
        {title}
      </div>

      <div className="titlebar-right no-drag">
        <button className="title-nav-btn" title={T('会话内查找 (Ctrl+F)')} aria-label={T('会话内查找')} onClick={onFind}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
            <circle cx="6.7" cy="6.7" r="4.9" /><path d="m10.4 10.4 4 4" />
          </svg>
        </button>
        <button
          className="title-nav-btn"
          title={T('诊断中心 (Ctrl+D)')}
          aria-label={T('诊断中心')}
          onClick={onOpenDiagnostics}
        >
          <IconPulse />
        </button>
        <button
          className="title-nav-btn"
          title={T('主题：{theme}（点击切换）', { theme: T(THEME_LABEL[theme]) })}
          aria-label={T('切换主题')}
          onClick={onCycleTheme}
        >
          {theme === 'light' ? <IconSun /> : theme === 'dark' ? <IconMoon /> : <IconAuto />}
        </button>
        <button
          className="title-nav-btn title-settings-btn"
          title={T('设置 (Ctrl+,)')}
          aria-label={T('设置')}
          onClick={onOpenSettings}
        >
          <IconGear />
        </button>
        {platform !== 'darwin' && (
          <div className="window-controls">
            <button
              className="window-control-btn"
              title={T('最小化')}
              aria-label={T('最小化')}
              onClick={() => void window.cc.windowControl('minimize')}
            >
              <IconMinimize />
            </button>
            <button
              className="window-control-btn"
              title={T(maximized ? '还原' : '最大化')}
              aria-label={T(maximized ? '还原' : '最大化')}
              onClick={() => {
                void window.cc.windowControl('toggleMaximize').then((s) => setMaximized(s.maximized))
              }}
            >
              {maximized ? <IconRestore /> : <IconMaximize />}
            </button>
            <button
              className="window-control-btn close"
              title={T('关闭')}
              aria-label={T('关闭')}
              onClick={() => void window.cc.windowControl('close')}
            >
              <IconClose />
            </button>
          </div>
        )}
      </div>
    </header>
  )
}
