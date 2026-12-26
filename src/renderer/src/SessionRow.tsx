/**
 * 侧栏会话行 + 操作菜单（仿 PI-Desktop / ChatGPT Desktop）：
 *  hover 出现「⋯」，点击或右键弹出菜单：重命名 / 从此处分叉 / 归档(恢复) / 删除（带二次确认）。
 *  正在运行的会话禁止删除（等同 PI-Desktop 的 “Stop the running session before deleting it.”）。
 */
import { useEffect, useRef, useState } from 'react'
import type { SessionSummary } from '../../shared/types'
import { T } from './i18n'

export interface SessionRowProps {
  s: SessionSummary
  recent?: boolean
  parallel?: import('../../shared/types').ParallelActivity
  active: boolean
  running: boolean
  onOpen: () => void
  onRename: () => void
  onRecord: () => void
  onFork: () => void
  onExport: () => void
  onArchive: () => void
  onDelete: () => void
  /** 会话已置顶（显示在侧栏该项目最前） */
  pinned: boolean
  onTogglePin: () => void
  /** 批量管理模式：行首显示勾选框，点击行主体切换选中，隐藏 ⋯，禁用右键菜单 */
  bulkMode?: boolean
  /** 批量模式下是否已选中 */
  selected?: boolean
  /** 批量模式下点击行主体 */
  onToggleSelect?: () => void
  /** 侧栏层级深度：0 = 根，1 = 分叉自根，2 = 孙辈…（仅影响缩进，不改变行结构） */
  depth?: number
  /** 是否分叉会话（有父会话记录；父不可见时 depth 仍为 0，但会显示分叉标记） */
  forked?: boolean
  /** 父会话标题（用于分叉标记的提示） */
  forkedFrom?: string
}

interface MenuPos {
  x: number
  y: number
}

export function SessionRow(props: SessionRowProps): React.JSX.Element {
  const { s, active, parallel } = props
  const running = props.running || Boolean(parallel)
  const activity = parallel ? parallel.waiting ? T('其他窗口待审批') : parallel.busy ? T('其他窗口执行中') : T('其他窗口已连接') : props.recent && !running ? T('近期写入') : ''
  const branch = s.gitBranch && s.gitBranch !== 'HEAD' ? s.gitBranch : ''
  const meta = [branch, s.tag && '#' + s.tag, props.pinned && T('已置顶'), s.archived && T('已归档')].filter(Boolean)
  const forkDepth = Math.max(0, Math.floor(Number(props.depth) || 0))
  const forkMark = props.forked === true || forkDepth > 0
  const forkNote = forkMark
    ? (props.forkedFrom ? T('分叉自「{title}」', { title: props.forkedFrom }) : T('分叉会话'))
    : ''
  const [menu, setMenu] = useState<MenuPos | null>(null)
  const [confirming, setConfirming] = useState(false)
  const kebabRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = (): void => {
      setMenu(null)
      setConfirming(false)
    }
    const onMouseDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null
      if (el && el.closest('.session-menu')) return
      if (el && el.closest('.session-kebab')) return
      close()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', onMouseDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('resize', close)
    window.addEventListener('blur', close)
    return () => {
      window.removeEventListener('mousedown', onMouseDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('resize', close)
      window.removeEventListener('blur', close)
    }
  }, [menu])

  const openMenuFromButton = (): void => {
    const rect = kebabRef.current?.getBoundingClientRect()
    if (!rect) return
    setConfirming(false)
    setMenu(clampMenu(rect.right - MENU_W, rect.bottom + 4))
  }

  const openMenuAtCursor = (e: React.MouseEvent): void => {
    e.preventDefault()
    setConfirming(false)
    setMenu(clampMenu(e.clientX, e.clientY))
  }

  const runAndClose = (fn: () => void): void => {
    setMenu(null)
    setConfirming(false)
    fn()
  }

  return (
    <div
      className={['session', active && 'active', s.archived && 'archived', props.selected && 'selected', forkDepth > 0 && 'fork-child']
        .filter(Boolean)
        .join(' ')}
      style={forkDepth > 0 ? ({ '--fork-depth': String(forkDepth) } as React.CSSProperties) : undefined}
      onContextMenu={props.bulkMode ? undefined : openMenuAtCursor}
    >
      <button
        className="session-main"
        onClick={props.bulkMode ? props.onToggleSelect : props.onOpen}
        title={[s.title, forkNote, new Date(s.lastModified).toLocaleString(), ...meta, s.sessionId].filter(Boolean).join('\n')}
        aria-pressed={props.bulkMode ? !!props.selected : undefined}
      >
        {props.bulkMode && (
          <span className="bulk-check" aria-hidden="true">
            {props.selected ? '☑' : '☐'}
          </span>
        )}
        <span className="session-title">
          {props.pinned && <span className="session-pin-star" aria-hidden="true">★ </span>}
          {forkMark && <span className="session-fork-mark" title={forkNote} aria-label={forkNote}>↳ </span>}
          {s.title}
        </span>
        <span className="session-meta">
          {[activity, relTime(s.lastModified), ...meta].filter(Boolean).join(' · ')}
        </span>
      </button>

      {!props.bulkMode && (
        <button
          ref={kebabRef}
          className="session-kebab"
          title={T('更多操作')}
          aria-label={T('更多操作')}
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            e.stopPropagation()
            if (menu) setMenu(null)
            else openMenuFromButton()
          }}
        >
          ⋯
        </button>
      )}

      {!props.bulkMode && menu && (
        <div
          className="session-menu"
          role="menu"
          style={{ left: Math.max(8, menu.x), top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {typeof window.cc.windowSlot === 'number' && window.cc.newWindow && <button role="menuitem" onClick={() => runAndClose(() => void window.cc.newWindow?.(s))}>
            {parallel ? T('切到执行窗口') : T('在新窗口打开')}
          </button>}
          <button role="menuitem" onClick={() => runAndClose(props.onRename)}>
            {T('重命名')}
          </button>
          <button role="menuitem" onClick={() => runAndClose(props.onTogglePin)}>
            {props.pinned ? T('取消置顶会话') : T('置顶会话')}
          </button>
          <button role="menuitem" onClick={() => runAndClose(props.onRecord)}>{T('打开会话记录文件')}</button>
          <button role="menuitem" onClick={() => runAndClose(props.onFork)}>
            {T('从此处分叉')}
          </button>
          <button role="menuitem" onClick={() => runAndClose(props.onExport)}>
            {T('导出 HTML')}
          </button>
          <button role="menuitem" onClick={() => runAndClose(props.onArchive)}>
            {s.archived ? T('恢复') : T('归档')}
          </button>
          <div className="session-menu-sep" />
          {confirming ? (
            <button
              role="menuitem"
              className="danger confirm"
              onClick={() => runAndClose(props.onDelete)}
            >
              {T('确认删除（不可恢复）')}
            </button>
          ) : (
            <button
              role="menuitem"
              className="danger"
              disabled={running}
              title={running ? T('先停止正在运行的会话再删除') : undefined}
              onClick={() => setConfirming(true)}
            >
              {T('删除')}
            </button>
          )}
          {running && !confirming && <div className="session-menu-hint">{T('先停止正在运行的会话再删除')}</div>}
        </div>
      )}
    </div>
  )
}

function relTime(ms: number): string {
  const diff = Date.now() - ms
  const min = Math.round(diff / 60000)
  if (min < 1) return T('刚刚')
  if (min < 60) return T('{min} 分钟前', { min })
  const h = Math.round(min / 60)
  if (h < 24) return T('{h} 小时前', { h })
  const d = Math.round(h / 24)
  if (d < 30) return T('{d} 天前', { d })
  return new Date(ms).toLocaleDateString()
}

const MENU_W = 200
const MENU_H = 310

function clampMenu(x: number, y: number): MenuPos {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    x: Math.max(8, Math.min(x, vw - MENU_W - 8)),
    y: Math.max(8, Math.min(y, vh - MENU_H - 8))
  }
}
