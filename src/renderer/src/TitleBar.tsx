/** 自绘标题栏（仿 PI-Desktop / ChatGPT Desktop）：左侧导航、中间标题、右侧窗口控制，整条为拖拽区 */
import { useEffect, useState } from 'react'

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

export interface TitleBarProps {
  title: string
  sidebarOpen: boolean
  onToggleSidebar: () => void
  onNewSession: () => void
}

export function TitleBar({ title, sidebarOpen, onToggleSidebar, onNewSession }: TitleBarProps): React.JSX.Element {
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
          title={sidebarOpen ? '收起侧栏' : '展开侧栏'}
          aria-label="切换侧栏"
          aria-pressed={sidebarOpen}
          onClick={onToggleSidebar}
        >
          <IconSidebar />
        </button>
        <button className="title-nav-btn" title="新会话" aria-label="新会话" onClick={onNewSession}>
          <IconPlus />
        </button>
      </div>

      <div className="titlebar-title" title={title}>
        {title}
      </div>

      <div className="titlebar-right no-drag">
        {platform !== 'darwin' && (
          <div className="window-controls">
            <button
              className="window-control-btn"
              title="最小化"
              aria-label="最小化"
              onClick={() => void window.cc.windowControl('minimize')}
            >
              <IconMinimize />
            </button>
            <button
              className="window-control-btn"
              title={maximized ? '还原' : '最大化'}
              aria-label={maximized ? '还原' : '最大化'}
              onClick={() => {
                void window.cc.windowControl('toggleMaximize').then((s) => setMaximized(s.maximized))
              }}
            >
              {maximized ? <IconRestore /> : <IconMaximize />}
            </button>
            <button
              className="window-control-btn close"
              title="关闭"
              aria-label="关闭"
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
