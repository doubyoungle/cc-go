import { useEffect, useRef, useState } from 'react'
import type { FilePatch, PatchHunk } from '../../shared/types'
import { T } from './i18n'
import './tool-details.css'

type Change = { hunks: PatchHunk[]; source: string; preview?: boolean; approximate?: boolean }
type Side = { number: number; text: string; sign: string }
type Pair = { left?: Side; right?: Side }

function split(text: string): string[] {
  return text ? text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []
}

// For legacy tool inputs only. Trim common edges before computing the LCS.
function fromStrings(before: string, after: string): Change {
  const a = split(before), b = split(after)
  let start = 0, end = 0
  while (start < Math.min(a.length, b.length) && a[start] === b[start]) start++
  while (end < Math.min(a.length, b.length) - start && a[a.length-1-end] === b[b.length-1-end]) end++
  const n = a.length-start-end, m = b.length-start-end
  const approximate = n*m > 300000
  const lines = a.slice(0,start).map(l => ' ' + l)
  let i = 0, j = 0
  if (!approximate && n && m) {
    const dp = Array.from({ length:n+1 }, () => new Uint32Array(m+1))
    for (i=n-1; i>=0; i--) {
      for (j=m-1; j>=0; j--) {
        dp[i][j] = a[start+i] === b[start+j] ? dp[i+1][j+1]+1 : Math.max(dp[i+1][j],dp[i][j+1])
      }
    }
    i = j = 0
    while (i<n && j<m) {
      if (a[start+i] === b[start+j]) { lines.push(' ' + a[start+i++]); j++ }
      else if (dp[i+1][j] >= dp[i][j+1]) lines.push('-' + a[start+i++])
      else lines.push('+' + b[start+j++])
    }
  }
  while (i<n) lines.push('-' + a[start+i++])
  while (j<m) lines.push('+' + b[start+j++])
  for (let k=a.length-end; k<a.length; k++) lines.push(' ' + a[k])
  return { hunks: [{ oldStart:1, newStart:1, lines }], source:T('替换片段'), approximate }
}

export function fileChange(name: string, input: Record<string, unknown>, patch?: FilePatch): Change | null {
  if (!['Edit','MultiEdit','Write'].includes(name)) return null
  if (patch) return { hunks: patch.hunks, source: patch.created ? T('新建文件') : T('记录的差异') }
  if (name === 'Write') {
    return { hunks: [{ oldStart:1, newStart:1, lines:split(String(input.content ?? '')).map(l => ' ' + l) }],
      source: T('写入预览 · 无原文'), preview:true }
  }
  const edits = name === 'MultiEdit' && Array.isArray(input.edits) ? input.edits : [input]
  const changes = edits.map(e => fromStrings(String(e?.old_string ?? ''), String(e?.new_string ?? '')))
  const approximate = changes.some(c => c.approximate)
  return { hunks: changes.flatMap(c => c.hunks), approximate,
    source: approximate ? T('大段替换 · 未统计') : edits.some(e => e?.replace_all) ? T('单处替换预览 · 全部替换') : T('替换片段 · 相对行号') }
}

export function ChangeCount({ change }: {change: Change}): React.JSX.Element | null {
  if (change.preview || change.approximate) return null
  let added=0, removed=0
  for (const h of change.hunks) for (const l of h.lines) {
    if (l.startsWith('+')) added++
    if (l.startsWith('-')) removed++
  }
  return <span className="change-count"><span>+{added}</span> <span>−{removed}</span></span>
}

export function alignHunk(h: PatchHunk, sideBySide: boolean): Pair[] {
  const rows: Pair[] = []
  let before = h.oldStart, after = h.newStart
  let removed: Side[] = [], added: Side[] = []
  const flush = () => {
    if (sideBySide) {
      for (let i=0; i<Math.max(removed.length, added.length); i++) rows.push({ left:removed[i], right:added[i] })
    } else {
      for (const left of removed) rows.push({ left })
      for (const right of added) rows.push({ right })
    }
    removed = []; added = []
  }
  for (const line of h.lines) {
    const sign=line[0], text=line.slice(1)
    if (sign === '-') removed.push({ sign, text, number:before++ })
    else if (sign === '+') added.push({ sign, text, number:after++ })
    else if (sign !== '\\') {
      flush()
      rows.push({ left:{ number:before++, sign:' ', text }, right:{ number:after++, sign:' ', text } })
    }
  }
  flush()
  return rows
}

function diffText(change: Change): string {
  const rows: string[] = []
  for (const h of change.hunks) {
    rows.push(`@@ -${h.oldStart} +${h.newStart} @@`)
    rows.push(...h.lines)
  }
  return rows.join('\n')
}

function Cell({ side, oldNo, newNo }: {side?: Side; oldNo?: number; newNo?: number}): React.JSX.Element {
  const tone = !side ? 'blank' : side.sign === '+' ? 'add' : side.sign === '-' ? 'del' : 'same'
  return (
    <div className={'diff-line ' + tone}>
      <span className="line-no">{oldNo ?? ''}</span>
      {newNo !== undefined && <span className="line-no">{newNo || ''}</span>}
      <span className="diff-sign">{side?.sign}</span><span>{side?.text}</span>
    </div>
  )
}

export function FileDiff({ change, file, limit=200, failed=false }: {
  change: Change; file: string; limit?: number; failed?: boolean
}): React.JSX.Element {
  const [side, setSide] = useState(false)
  const [all, setAll] = useState(false)
  const [error, setError] = useState('')
  const [copyState, setCopyState] = useState<'' | 'done' | 'failed'>('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function open(editor: 'default' | 'vscode'): Promise<void> {
    const result = await window.cc.openSource(file, editor)
    setError(result.ok ? '' : result.error || T('无法打开文件'))
  }
  async function copyDiff(): Promise<void> {
    try {
      await window.cc.copyText(diffText(change))
      setCopyState('done')
    } catch {
      setCopyState('failed')
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setCopyState(''), 1600)
  }
  const sourceEditor = /\.(py|js|ps1|cmd|bat|sh|vbs|pl|rb)$/i.test(file) ? 'vscode' : 'default'
  let remaining = all ? Infinity : limit
  let more = 0
  return (
    <div className={'file-change tool-diff' + (failed ? ' diff-failed' : '')}>
      <div className="diff-head">
        <button className="source-path" title={(sourceEditor === 'vscode' ? T('在 VS Code 中打开：{file}', { file }) : T('用默认应用打开：{file}', { file }))}
          disabled={!file} onClick={() => void open(sourceEditor)}>{file || T('未记录路径')}</button>
        {file && <button onClick={() => void open('vscode')} title={T('在 VS Code 中打开当前文件')}>VS Code ↗</button>}
      </div>
      <div className="diff-head">
        <span className="diff-source">{failed ? T('未应用') + ' · ' : ''}{change.source}</span>
        <ChangeCount change={change} />
        {!change.preview && <button type="button" className="diff-copy" onClick={() => void copyDiff()} title={T('复制')}>
          {copyState === 'done' ? T('已复制') : copyState === 'failed' ? T('复制失败') : T('复制')}
        </button>}
        {!change.preview && <div className="diff-switch">
          <button type="button" aria-pressed={!side} onClick={() => setSide(false)}>{T('统一')}</button>
          <button type="button" aria-pressed={side} onClick={() => setSide(true)}>{T('左右对比')}</button>
        </div>}
      </div>
      {error && <div className="bad">{error}</div>}
      <div className="diff">
        {side && <div className="diff-pair diff-labels"><span>{T('修改前')}</span><span>{T('修改后')}</span></div>}
        {change.hunks.map((h,i) => {
          const rows = alignHunk(h, side)
          const shown = rows.slice(0, remaining)
          remaining -= shown.length
          more += rows.length - shown.length
          return shown.length ? <div key={i}>
            {change.hunks.length > 1 && <div className="diff-hunk">@@ −{h.oldStart} +{h.newStart} @@</div>}
            {shown.map(({left,right},k) => side ? (
              <div key={k} className="diff-pair">
                <Cell side={left} oldNo={left?.number} /><Cell side={right} oldNo={right?.number} />
              </div>
            ) : <Cell key={k} side={left || right} oldNo={left?.number} newNo={change.preview ? undefined : right?.number || 0} />)}
          </div> : null
        })}
        {!change.hunks.some(h => h.lines.length) && <div className="diff-hunk">{T('空内容')}</div>}
      </div>
      {(more > 0 || all) && <button type="button" className="diff-more" onClick={() => setAll(!all)}>{all ? T('收起长差异') : T('展开剩余 {n} 行', { n: more })}</button>}
    </div>
  )
}
