/**
 * 侧栏项目行 + 项目右键菜单（1:1 对齐 PI-Desktop 的 `project.openActions`）：
 *
 *  打开文件夹 / 编辑项目 / 置顶项目(取消置顶) / 归档项目(恢复项目)
 *  / 复制 ▸ 复制项目名称 · 复制项目路径 / 危险操作 ▸ 删除项目
 *
 * 说明：PI-Desktop 的 Git 子菜单来自它的「会话 worktree」功能，CC Go 没有该机制，未包含。
 * 悬停行尾的 ＋ 是「在 <项目> 中新建会话」（对应 PI-Desktop 的 projectNewTask 按钮）。
 */
import { useEffect, useRef, useState } from 'react'
import { T } from './i18n'
import './project.css'

export interface ProjectRowProps {
  /** 项目目录（绝对路径） */
  cwd: string
  /** 显示名称（别名优先，否则文件夹名） */
  name: string
  /** 文件夹原名（别名输入框的 placeholder） */
  baseName: string
  open: boolean
  current: boolean
  pinned: boolean
  archived: boolean
  /** 当前可见的会话数 */
  count: number
  total: number
  onToggle: () => void
  onNewTask: () => void
  onRecord: () => void
  onOpenFolder: () => void
  onEdit: () => void
  onTogglePin: () => void
  onToggleArchive: () => void
  onCopyName: () => void
  onCopyPath: () => void
  onDelete: () => void
  /** 批量管理模式：行首显示勾选框，点击行首切换选中，隐藏 ＋ 与 ⋯，禁用右键菜单 */
  bulkMode?: boolean
  /** 批量模式下是否已选中 */
  selected?: boolean
  /** 批量模式下点击行首 */
  onToggleSelect?: () => void
}

type SubId = 'copy' | 'danger'
interface MenuPos {
  x: number
  y: number
}

export function ProjectRow(props: ProjectRowProps): React.JSX.Element {
  const { cwd, name, open, current, pinned, archived, count, total } = props
  const [menu, setMenu] = useState<MenuPos | null>(null)
  const [sub, setSub] = useState<SubId | null>(null)
  const kebabRef = useRef<HTMLButtonElement | null>(null)

  useEffect(() => {
    if (!menu) return
    const close = (): void => {
      setMenu(null)
      setSub(null)
    }
    const onMouseDown = (e: MouseEvent): void => {
      const el = e.target as HTMLElement | null
      if (el && el.closest('.project-menu')) return
      if (el && el.closest('.project-kebab')) return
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

  const openFromButton = (): void => {
    const rect = kebabRef.current?.getBoundingClientRect()
    if (!rect) return
    setSub(null)
    setMenu(clamp(rect.right - MENU_W, rect.bottom + 4))
  }

  const openAtCursor = (e: React.MouseEvent): void => {
    e.preventDefault()
    setSub(null)
    setMenu(clamp(e.clientX, e.clientY))
  }

  const run = (fn: () => void): void => {
    setMenu(null)
    setSub(null)
    fn()
  }

  return (
    <div
      className={['project-row', current && 'current', archived && 'archived', props.selected && 'selected']
        .filter(Boolean)
        .join(' ')}
      onContextMenu={props.bulkMode ? undefined : openAtCursor}
    >
      <button
        className="project-head"
        onClick={props.bulkMode ? props.onToggleSelect : props.onToggle}
        title={[cwd, pinned ? T('已置顶') : '', archived ? T('已归档') : ''].filter(Boolean).join('\n')}
        aria-expanded={open}
        aria-pressed={props.bulkMode ? !!props.selected : undefined}
      >
        {props.bulkMode && (
          <span className="bulk-check" aria-hidden="true">
            {props.selected ? '☑' : '☐'}
          </span>
        )}
        <span className="caret">{open ? '▾' : '▸'}</span>
        <span className="project-name">{name}</span>
        {pinned && (
          <span className="project-pin" title={T('已置顶')} aria-label={T('已置顶')}>
            <svg width="11" height="11" viewBox="0 0 16 16" fill="none" aria-hidden="true">
              <path
                d="M9.6 1.8 14.2 6.4l-1.7.6-2 2 .4 3-1.1 1.1-2.9-2.9-3.3 3.3-.8-.8 3.3-3.3-2.9-2.9L4.3 5.4l3 .4 2-2 .3-2Z"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        )}
        {archived && <span className="project-archived-tag">{T('已归档')}</span>}
        <span className="count">{count === total ? total : `${count}/${total}`}</span>
      </button>

      {!props.bulkMode && (
        <>
          <button
            className="project-new"
            title={T('在 {name} 中新建会话', { name })}
            aria-label={T('在 {name} 中新建会话', { name })}
            onClick={(e) => {
              e.stopPropagation()
              props.onNewTask()
            }}
          >
            ＋
          </button>

          <button
            ref={kebabRef}
            className="project-kebab"
            title={T('项目操作')}
            aria-label={T('打开“{name}”的操作菜单', { name })}
            aria-haspopup="menu"
            aria-expanded={menu !== null}
            onClick={(e) => {
              e.stopPropagation()
              if (menu) {
                setMenu(null)
                setSub(null)
              } else openFromButton()
            }}
          >
            ⋯
          </button>
        </>
      )}

      {!props.bulkMode && menu && (
        <div
          className="session-menu project-menu"
          role="menu"
          aria-label={T('打开“{name}”的操作菜单', { name })}
          style={{ left: Math.max(8, menu.x), top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button role="menuitem" onClick={() => run(props.onRecord)}>{T('打开项目会话记录文件夹')}</button>
          <button role="menuitem" onClick={() => run(props.onOpenFolder)}>
            {T('打开文件夹')}
          </button>
          <button role="menuitem" onClick={() => run(props.onEdit)}>
            {T('编辑项目')}
          </button>
          <button role="menuitem" onClick={() => run(props.onTogglePin)}>
            {pinned ? T('取消置顶') : T('置顶项目')}
          </button>
          <button role="menuitem" onClick={() => run(props.onToggleArchive)}>
            {archived ? T('恢复项目') : T('归档项目')}
          </button>
          <div className="session-menu-sep" />

          <div
            className="menu-group"
            onMouseEnter={() => setSub('copy')}
            onMouseLeave={() => setSub((s) => (s === 'copy' ? null : s))}
          >
            <button
              role="menuitem"
              className="has-sub"
              aria-haspopup="menu"
              aria-expanded={sub === 'copy'}
              onClick={() => setSub('copy')}
            >
              {T('复制')}
              <span className="sub-arrow" aria-hidden="true">
                ›
              </span>
            </button>
            {sub === 'copy' && (
              <div className="session-menu submenu" role="menu" aria-label={T('复制')}>
                <button role="menuitem" onClick={() => run(props.onCopyName)}>
                  {T('复制项目名称')}
                </button>
                <button role="menuitem" onClick={() => run(props.onCopyPath)}>
                  {T('复制项目路径')}
                </button>
              </div>
            )}
          </div>

          <div className="session-menu-sep" />

          <div
            className="menu-group"
            onMouseEnter={() => setSub('danger')}
            onMouseLeave={() => setSub((s) => (s === 'danger' ? null : s))}
          >
            <button
              role="menuitem"
              className="has-sub danger"
              aria-haspopup="menu"
              aria-expanded={sub === 'danger'}
              onClick={() => setSub('danger')}
            >
              {T('危险操作')}
              <span className="sub-arrow" aria-hidden="true">
                ›
              </span>
            </button>
            {sub === 'danger' && (
              <div className="session-menu submenu" role="menu" aria-label={T('危险操作')}>
                <button role="menuitem" className="danger" onClick={() => run(props.onDelete)}>
                  {T('删除项目')}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

const MENU_W = 200
const MENU_H = 310

function clamp(x: number, y: number): MenuPos {
  const vw = window.innerWidth
  const vh = window.innerHeight
  return {
    x: Math.max(8, Math.min(x, vw - MENU_W - 8)),
    y: Math.max(8, Math.min(y, vh - MENU_H - 8))
  }
}
