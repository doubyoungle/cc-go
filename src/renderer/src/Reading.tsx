import { Children, Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'
import {
  activeActivity,
  activityItemKey,
  resolveRunExpanded,
  runningActivityLabel,
  segmentActivity,
  segmentSummary,
  summarizeSegments
} from './activityGroups'
import './activity.css'

export type Run = {
  kind: 'run'
  id: number
  callId: string
  parts: ChatItem[]
  tools: number
  thoughts: number
  failed: number
  pending: boolean
}

// Only consecutive execution steps belong together. Never fold a reply, notice or turn boundary.
export function readingRows(items: ChatItem[]): (ChatItem | Run)[] {
  const rows: (ChatItem | Run)[] = []
  let parts: ChatItem[] = []
  function flush(): void {
    if (!parts.length) return
    const tools = parts.filter((p) => p.kind === 'tool')
    if (tools.length < 2) rows.push(...parts)
    else rows.push({
      kind: 'run', id: parts[0].id, callId: tools[0].callId, parts, tools: tools.length,
      thoughts: parts.length - tools.length,
      failed: tools.filter((t) => t.ok === false).length,
      pending: tools.some((t) => t.ok === undefined && t.result === undefined)
    })
    parts = []
  }
  for (const item of items) {
    if (item.kind === 'tool') parts.push(item)
    else if (item.kind === 'assistant' && !item.text.trim() && !item.open) {
      if (item.thinking.trim()) parts.push(item)
    } else {
      flush()
      rows.push(item)
    }
  }
  flush()
  return rows
}

export function ExecutionRun({ run, live, children }: {
  run: Run; live: boolean; children?: React.ReactNode
}): React.JSX.Element {
  const [chosen, setChosen] = useState<boolean>()
  const running = live && run.pending
  const expanded = resolveRunExpanded(chosen, running)
  const segments = useMemo(() => segmentActivity(run.parts), [run.parts])
  const summary = useMemo(() => summarizeSegments(segments), [segments])
  const active = useMemo(() => activeActivity(run.parts), [run.parts])
  const childList = Children.toArray(children)
  const aligned = childList.length === run.parts.length
  const state = running ? 'running' : run.failed > 0 ? 'failed' : run.pending ? 'incomplete' : 'done'
  const activeTool = active.tool

  return (
    <div
      className={`execution-run activity-run activity-${state}${run.failed > 0 ? ' has-error' : ''}${running ? ' is-running' : ''}`}
      data-run-state={state}
    >
      <button
        type="button"
        className="run-toggle activity-summary"
        data-call-id={run.callId}
        data-activity-summary=""
        aria-expanded={expanded}
        onClick={() => setChosen(!expanded)}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M6 3.5 10.5 8 6 12.5" />
        </svg>
        <span className="activity-summary-text">{summary || T('{n} 次工具调用', { n: run.tools })}</span>
        {running && (
          <span
            className="run-progress"
            role="status"
            aria-live="polite"
            data-active-call-id={activeTool?.callId}
            data-active-tool={activeTool?.name}
          >
            <span className="run-pulse" aria-hidden="true" />
            <span className="run-activity">{runningActivityLabel(active.text)}</span>
          </span>
        )}
        {run.failed > 0 && <span className="run-error">{T('{n} 次失败', { n: run.failed })}</span>}
        {!live && run.pending && <span className="run-error">{T('有调用未返回')}</span>}
      </button>
      {expanded && (
        <div className="run-steps">
          {aligned ? segments.map((segment) => {
            const label = segmentSummary(segment)
            const activeSegment = running && activeTool ? segment.items.includes(activeTool) : false
            return (
              <section
                key={segment.key}
                className={`activity-segment activity-segment-${segment.kind}${segment.failed > 0 ? ' has-error' : ''}${activeSegment ? ' is-active' : ''}`}
                data-activity-kind={segment.kind}
                data-activity-key={segment.key}
              >
                {label && (
                  <div className="activity-segment-head">
                    <span className="activity-segment-title">{label}</span>
                    {segment.failed > 0 && (
                      <span className="activity-segment-error">{T('{n} 次失败', { n: segment.failed })}</span>
                    )}
                  </div>
                )}
                <div className="activity-segment-items">
                  {segment.items.map((part, offset) => (
                    <Fragment key={activityItemKey(part)}>
                      {childList[segment.start + offset]}
                    </Fragment>
                  ))}
                </div>
              </section>
            )
          }) : children}
        </div>
      )}
    </div>
  )
}

export function CopyMessage({ text }: { text: string }): React.JSX.Element {
  const [status, setStatus] = useState('')
  const timer = useRef<number | undefined>(undefined)
  useLayoutEffect(() => () => clearTimeout(timer.current), [])
  async function copy(): Promise<void> {
    try {
      await window.cc.copyText(text)
      setStatus('已复制')
    } catch {
      setStatus('复制失败')
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setStatus(''), 1600)
  }
  return (
    <button className="message-copy" title={status ? T(status) : T('复制消息')} aria-label={status ? T(status) : T('复制消息')} onClick={copy}>
      {status ? T(status) : <svg width="15" height="15" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
        <rect x="6" y="6" width="10" height="10" rx="2" />
        <path d="M12 4V3a1 1 0 0 0-1-1H4a2 2 0 0 0-2 2v7a1 1 0 0 0 1 1h1" />
      </svg>}
    </button>
  )
}

export function SidebarGrip({ width, save }: { width: number; save: (value: number) => void }): React.JSX.Element {
  const clamp = (n: number): number => Math.max(220, Math.min(460, Math.round(n)))
  return (
    <div className="sidebar-grip" role="separator" aria-orientation="vertical" tabIndex={0}
      aria-label={T('调整侧栏宽度')} title={T('拖动调整侧栏宽度，双击还原')} aria-valuemin={220} aria-valuemax={460} aria-valuenow={width}
      onDoubleClick={() => save(268)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault()
          save(clamp(width + (e.key === 'ArrowLeft' ? -12 : 12)))
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        e.preventDefault()
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
        const aside = e.currentTarget.parentElement!
        aside.parentElement!.style.setProperty('--sidebar-width', clamp(e.clientX - aside.getBoundingClientRect().left) + 'px')
      }}
      onLostPointerCapture={(e) => save(clamp(e.currentTarget.parentElement!.offsetWidth))}
    />
  )
}
