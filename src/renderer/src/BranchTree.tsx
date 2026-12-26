import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { SessionSummary } from '../../shared/types'
import type { BranchLink } from './sessionTree'
import { T } from './i18n'
import { branchFamily, loadBranches, type BranchRow } from './branchFamily'
import './branch-tree.css'

interface Props {
  current: string
  links: BranchLink[]
  disabled: boolean
  onChoose: (s: SessionSummary) => Promise<void>
}

export function BranchTree(props: Props): React.JSX.Element {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className="branch-launch" aria-haspopup="dialog" title={T('当前会话所在的分支树')}
      onClick={() => setOpen(true)}>⑂ {T('分支树')}</button>
    {open && createPortal(<BranchDialog {...props} close={() => setOpen(false)} />, document.body)}
  </>
}

function BranchDialog({ current, links, disabled, onChoose, close }: Props & {close: () => void}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [rows, setRows] = useState<BranchRow[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [attempt, retry] = useState(0)
  const linksRef = useRef(links)
  linksRef.current = links
  const focus = (index: number): void => {
    const button = ref.current?.querySelectorAll<HTMLButtonElement>('.branch-node')[index]
    button?.focus({ preventScroll: true })
    button?.scrollIntoView({ block: 'nearest' })
  }
  const index = rows.findIndex(row => row.id === current)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setFailed(false)
    loadBranches(options => window.cc.listSessions(options), controller.signal)
      .then(sessions => {
        if (!controller.signal.aborted) setRows(branchFamily(current, sessions, linksRef.current))
      }).catch(() => {
        if (!controller.signal.aborted) setFailed(true)
      }).finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [current, attempt])
  useEffect(() => {
    if (!loading && !failed) focus(index)
  }, [loading, failed, index])

  return <dialog className="branch-map" ref={ref} aria-label={T('会话分支树')}
    onCancel={e => { e.preventDefault(); close() }}
    onKeyDown={e => e.stopPropagation()}>
    <header>
      <strong>{T('会话分支树')}</strong>
      <button disabled={loading || failed} onClick={() => focus(0)}>{T('定位根节点')}</button>
      <button disabled={loading || failed} onClick={() => focus(index)}>{T('定位当前会话')}</button>
      <button aria-label={T('关闭')} onClick={close}>×</button>
    </header>
    {loading ? <p role="status">{T('正在读取分支…')}</p>
      : failed ? <p role="alert">{T('分支读取不完整，请重试')} <button onClick={() => retry(n => n + 1)}>{T('重新读取分支')}</button></p>
      : <div className="branch-map-list">
        {rows.map((row, i) => {
          const here = row.id === current
          const blocked = disabled || !row.session
          return <button className="branch-node" key={row.id} data-session-id={row.id}
            aria-current={here ? 'location' : undefined} aria-disabled={blocked}
            style={{ paddingInlineStart: 12 + Math.min(row.depth, 7) * 15 }}
            title={[row.title, row.session?.cwd, row.id].filter(Boolean).join('\n')}
            onClick={() => {
              if (blocked || !row.session) return
              close()
              if (!here) void onChoose(row.session)
            }}
            onKeyDown={e => {
              let next = i
              switch (e.key) {
                case 'ArrowDown': next++; break
                case 'ArrowUp': next--; break
                case 'Home': next = 0; break
                case 'End': next = rows.length - 1; break
                case 'ArrowLeft': next = rows.findIndex(r => r.id === row.parent); break
                case 'ArrowRight': if (rows[i + 1]?.parent === row.id) next++; break
                default: return
              }
              e.preventDefault()
              focus(next)
            }}>
            <span aria-hidden>{row.depth ? '└─' : '●'}</span>
            <span className="branch-label">
              <b>{row.title || row.id}</b>
              <small>{row.id.slice(0, 8)}{row.session?.lastModified ? ' · ' + new Date(row.session.lastModified).toLocaleString() : ''}</small>
              {!row.session && <small>{T('缺少会话记录')}</small>}
              {row.cycle && <small>{T('关系成环，已在此断开')}</small>}
            </span>
            {here ? <strong>{T('当前分支')}</strong> : !i && !row.cycle && row.session && <small>{T('原始会话')}</small>}
          </button>
        })}
      </div>}
    <footer>{disabled ? T('请等待当前任务结束') : rows.length === 1 ? T('暂无其他分支') : T('↑ ↓ 移动 · ← 来源 · → 子分支 · Enter 打开')}</footer>
  </dialog>
}
