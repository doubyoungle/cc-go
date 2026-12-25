/**
 * 会话顶栏快捷操作（参考 DeepSeek Harness 的会话头部）：
 * 左侧是当前权限模式芯片，右侧一排图标按钮：导出 HTML / 置顶 / 记录文件 / 重命名 / 分叉 / 归档(恢复) / 压缩上下文 / 设置 / 删除。
 * 所有动作都复用会话菜单 / 设置里已有的处理逻辑。
 */
import type { PermissionModeName, SessionSummary } from '../../shared/types'
import { PermissionChip } from './ComposerControls'
import { T } from './i18n'
import './session-toolbar.css'

function IconDownload(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2.5v7.4m0 0 3-3m-3 3-3-3M3 11.5v1.3a.7.7 0 0 0 .7.7h8.6a.7.7 0 0 0 .7-.7v-1.3" />
    </svg>
  )
}

function IconStar({ filled }: { filled: boolean }): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m8 2.1 1.8 3.7 4.1.6-3 2.9.7 4.1L8 11.5l-3.6 1.9.7-4.1-3-2.9 4.1-.6Z" fill={filled ? 'currentColor' : 'none'} />
    </svg>
  )
}

function IconClock(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="5.6" />
      <path d="M8 4.7V8l2.2 1.4" />
    </svg>
  )
}

function IconTag(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8.7 2.5H3.4a.9.9 0 0 0-.9.9v5.3l5.4 5.4 6.2-6.2-5.4-5.4Z" />
      <circle cx="5.4" cy="5.4" r="1" />
    </svg>
  )
}

function IconSwap(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 5.6h11m0 0-3-3m3 3-3 3M13.5 10.4h-11m0 0 3-3m-3 3 3 3" />
    </svg>
  )
}

function IconArchive(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2.3" y="2.7" width="11.4" height="3.1" rx="1" />
      <path d="M3.5 5.8v6.1a1.4 1.4 0 0 0 1.4 1.4h6.2a1.4 1.4 0 0 0 1.4-1.4V5.8M6.6 9h2.8" />
    </svg>
  )
}

function IconCompact(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6.4h3.4V3M13 6.4h-3.4V3M3 9.6h3.4V13M13 9.6h-3.4V13" />
    </svg>
  )
}

function IconSliders(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.2h6.2M11.2 4.2h2.3M2.5 8h1.7M6.8 8h6.7M2.5 11.8h5.4M10.5 11.8h3" />
      <circle cx="10" cy="4.2" r="1.3" />
      <circle cx="5.5" cy="8" r="1.3" />
      <circle cx="9.2" cy="11.8" r="1.3" />
    </svg>
  )
}

function IconTrash(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.8 4.4h10.4M6.4 4.4V2.9h3.2v1.5M4.4 4.4l.6 8.2a1 1 0 0 0 1 .9h4a1 1 0 0 0 1-.9l.6-8.2M6.8 6.9v3.8M9.2 6.9v3.8" />
    </svg>
  )
}

export interface SessionToolbarProps {
  session: SessionSummary
  permissionMode: PermissionModeName
  permissionDisabled?: boolean
  onPermissionMode: (mode: PermissionModeName) => void
  /** 会话正在运行：禁止删除，与侧栏会话菜单一致 */
  running: boolean
  pinned: boolean
  onPin: () => void
  onRename: () => void
  onExport: () => void
  onRecord: () => void
  onFork: () => void
  onArchive: () => void
  /** 压缩上下文：发送 /compact（保留输入框草稿） */
  onCompact: () => void
  /** 运行中 / 切换会话中禁用压缩 */
  compactDisabled?: boolean
  /** 禁用时的提示文案（缺省为「先停止正在运行的会话再压缩上下文」） */
  compactDisabledReason?: string
  onSettings: () => void
  onDelete: () => void
}

export function SessionToolbar(props: SessionToolbarProps): React.JSX.Element {
  const { session, running, pinned } = props
  return (
    <div className="session-toolbar" role="toolbar" aria-label={T('会话快捷操作')}>
      <div className="session-toolbar-left">
        <PermissionChip
          mode={props.permissionMode}
          onChange={props.onPermissionMode}
          disabled={props.permissionDisabled}
        />
        {session.archived && <span className="session-toolbar-badge">{T('已归档')}</span>}
      </div>
      <div className="session-toolbar-actions">
        <button type="button" className="session-toolbar-btn" title={T('导出 HTML')} aria-label={T('导出 HTML')} onClick={props.onExport}>
          <IconDownload />
        </button>
        <button
          type="button"
          className={`session-toolbar-btn${pinned ? ' is-active' : ''}`}
          title={T(pinned ? '取消置顶会话' : '置顶会话')}
          aria-label={T(pinned ? '取消置顶会话' : '置顶会话')}
          aria-pressed={pinned}
          onClick={props.onPin}
        >
          <IconStar filled={pinned} />
        </button>
        <button type="button" className="session-toolbar-btn" title={T('打开会话记录文件')} aria-label={T('打开会话记录文件')} onClick={props.onRecord}>
          <IconClock />
        </button>
        <button type="button" className="session-toolbar-btn" title={T('重命名会话')} aria-label={T('重命名会话')} onClick={props.onRename}>
          <IconTag />
        </button>
        <button type="button" className="session-toolbar-btn" title={T('从此处分叉')} aria-label={T('从此处分叉')} onClick={props.onFork}>
          <IconSwap />
        </button>
        <button
          type="button"
          className={`session-toolbar-btn${session.archived ? ' is-active' : ''}`}
          title={T(session.archived ? '恢复会话' : '归档会话')}
          aria-label={T(session.archived ? '恢复会话' : '归档会话')}
          aria-pressed={Boolean(session.archived)}
          onClick={props.onArchive}
        >
          <IconArchive />
        </button>
        <button
          type="button"
          className="session-toolbar-btn"
          title={
            props.compactDisabled
              ? (props.compactDisabledReason ?? T('先停止正在运行的会话再压缩上下文'))
              : T('压缩上下文')
          }
          aria-label={T('压缩上下文')}
          disabled={props.compactDisabled}
          onClick={props.onCompact}
        >
          <IconCompact />
        </button>
        <button type="button" className="session-toolbar-btn" title={T('设置 (Ctrl+,)')} aria-label={T('设置')} onClick={props.onSettings}>
          <IconSliders />
        </button>
        <button
          type="button"
          className="session-toolbar-btn danger"
          title={running ? T('先停止正在运行的会话再删除') : T('删除会话')}
          aria-label={T('删除会话')}
          disabled={running}
          onClick={props.onDelete}
        >
          <IconTrash />
        </button>
      </div>
    </div>
  )
}
