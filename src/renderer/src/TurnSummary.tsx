import { useMemo, useState } from 'react'
import type { ChatItem, TurnMetrics } from '../../shared/types'
import { FileDiff, fileChange } from './FileDiff'
import { T } from './i18n'
import { CopyMessage } from './Reading'
import './tool-details.css'

type Tool = Extract<ChatItem, { kind: 'tool' }>
type Result = Extract<ChatItem, { kind: 'result' }>
interface FileEntry {
  path: string
  tools: Tool[]
  added: number
  deleted: number
  created: boolean
  unknown: number
}

export function turnTools(items: ChatItem[]): Map<number, Tool[]> {
  const turns = new Map<number, Tool[]>()
  let tools: Tool[] = []
  for (const item of items) {
    if (item.kind === 'user') tools = []
    if (item.kind === 'tool') tools.push(item)
    if (item.kind === 'result') {
      turns.set(item.id, tools)
      tools = []
    }
  }
  return turns
}

function verification(tool: Tool): string | null {
  if (!['Bash', 'PowerShell'].includes(tool.name)) return null
  const command = String((tool.input as {command?: string})?.command ?? '')
  const labels = new Set<string>()
  // Only consider executable command segments. A pipeline's exit status need not be the test's.
  for (const part of command.split(/&&|;|\n/)) {
    const cmd = part.trim().replace(/^(?:\w+=\S+\s+)+/, '')
    const script = cmd.match(/^(?:uv run )?(?:\S*[/\\])?python(?:3|\.exe)?\s+(?:-\w+\s+)*(?:\.?[/\\])?tests?[/\\]([\w.-]+\.py)\b/i)
    if (script) labels.add(script[1])
    else if (/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:typecheck|check:types|tsc)\b|^npx tsc\b/.test(cmd)) labels.add(T('类型检查'))
    else if (/^(?:npm|pnpm|yarn|bun|cargo|go|dotnet)\s+(?:run\s+)?build\b|^cmake --build\b/.test(cmd)) labels.add(T('构建'))
    else if (/^(?:(?:npm|pnpm|yarn|bun|cargo|go|dotnet)\s+(?:run\s+)?test\b|(?:uv run |python(?:3)? -m )?(?:pytest|unittest|vitest)\b)/.test(cmd)) labels.add(T('测试'))
  }
  if (!labels.size) return null
  const tally = tool.result?.match(/PASS\s+(\d+)\s*\/\s*FAIL\s+(\d+)/i)
  const status = tool.ok === false ? T('命令失败') : !tool.ok ? T('无结果') : /[|;&]/.test(command) ? T('命令已返回') : T('命令成功')
  return [...labels].join('、') + ' · ' + status + (tally ? ' · ' + tally[0] : '')
}

export function summarizeTools(tools: Tool[]) {
  const files = new Map<string, FileEntry>()
  const checks: string[] = []
  const failures = tools.filter(t => t.ok === false)
  for (const t of tools) {
    const check = verification(t)
    if (check) checks.push(check)
    if (!t.ok || !['Edit','MultiEdit','Write'].includes(t.name)) continue
    const path = (t.input as {file_path?: string})?.file_path
    if (typeof path !== 'string' || !path) continue
    const key = path.replaceAll('\\','/').toLowerCase()
    const f: FileEntry = files.get(key) ?? { path, tools:[], added:0, deleted:0, created:false, unknown:0 }
    files.set(key, f)
    f.tools.push(t)
    if (!t.patch) { f.unknown++; continue }
    if (t.patch.created) f.created = true
    for (const h of t.patch.hunks) for (const line of h.lines) {
      if (line.startsWith('+')) f.added++
      if (line.startsWith('-')) f.deleted++
    }
  }
  const list = [...files.values()]
  return {
    files:list, checks, failures, missing:tools.filter(t => t.ok === undefined).length,
    added:list.reduce((n,f) => n + f.added,0), deleted:list.reduce((n,f) => n + f.deleted,0),
    unknown:list.reduce((n,f) => n + f.unknown,0)
  }
}

function durationLabel(m: TurnMetrics): string | null {
  if (m.durationMs === undefined) return null
  const s = Math.round(m.durationMs / 1000)
  const min = Math.floor(s / 60)
  const time = min ? T('{m} 分 {s} 秒', { m: min, s: s % 60 }) : T('{s} 秒', { s })
  return m.history ? T('约 {time}', { time }) : time
}

function compactTokens(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1).replace(/\.0$/, '') + 'M'
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return String(n)
}

function usage(m: TurnMetrics): string[] {
  const fields: string[] = []
  const time = durationLabel(m)
  if (time) fields.push(time)
  if (m.inputTokens !== undefined) fields.push(T('输入（含缓存）{n} tokens', { n: m.inputTokens.toLocaleString() }))
  if (m.outputTokens !== undefined) fields.push(T('输出 {n} tokens', { n: m.outputTokens.toLocaleString() }))
  if (m.costUsd !== undefined) fields.push(T('SDK 报告费用 ${cost}', { cost: m.costUsd.toFixed(4) }))
  return fields
}

function Counts({ added, deleted }: {added:number; deleted:number}): React.JSX.Element {
  return <span className="change-count"><span>+{added}</span> <span>−{deleted}</span></span>
}

function FileDetails({file}: {file:FileEntry}): React.JSX.Element {
  const [open,setOpen] = useState(false)
  return <div className="summary-file">
    <button className="summary-path" onClick={() => setOpen(!open)} aria-expanded={open} title={file.path}>
      <span>{open ? '▾' : '▸'}</span><small>{file.created ? T('新增') : T('修改')}</small>
      <span className="summary-name" dir="rtl"><bdi>{file.path}</bdi></span>
      <small>{T('{n} 次', { n: file.tools.length })}</small>
      {file.tools.length === file.unknown ? <small>{T('无补丁')}</small> : <Counts {...file} />}
    </button>
    {open && file.tools.map((t,i) => {
      const change = fileChange(t.name, t.input as Record<string, unknown>, t.patch)
      return change && <details key={t.callId} open={file.tools.length===1}>
        <summary>{T('第 {n} 次 · {tool}', { n: i+1, tool: t.name })}</summary>
        <FileDiff file={file.path} change={change} limit={160} />
      </details>
    })}
  </div>
}

export function TurnSummary({ item, tools }: { item:Result; tools:Tool[] }): React.JSX.Element {
  const [open,setOpen] = useState(false)
  const [showAll,setShowAll] = useState(false)
  const data = useMemo(() => summarizeTools(tools),[tools])
  const {files,failures,checks,unknown,missing} = data
  const metrics = usage(item.metrics ?? {})
  const m = item.metrics
  const duration = durationLabel(item.metrics ?? {})
  const status = item.metrics?.interrupted ? T('已中断') : item.isError ? item.text : T('本轮摘要')
  const totals = files.length ? T('{n} 个文件', { n: files.length }) : ''
  const hasStats = files.some(f => f.tools.length > f.unknown)
  const toolText = [T('{n} 次工具调用', { n: tools.length }), failures.length && T('{n} 次失败', { n: failures.length }), missing && T('{n} 次无结果', { n: missing })].filter(Boolean).join(' · ')
  const copy = [status,toolText,metrics.join(' · '),totals && totals + (hasStats ? ' ' + T('累计 +{added} −{deleted}', { added: data.added, deleted: data.deleted }) : ''),
    ...files.map(f => (f.created ? T('新增 {path}', { path: f.path }) : T('修改 {path}', { path: f.path })) + (f.unknown === f.tools.length ? ' ' + T('无补丁') : ' +' + f.added + ' −' + f.deleted)),
    unknown && T('{n} 次缺少补丁，未计入行数', { n: unknown }),...checks,...failures.map(t => T('{name} 失败', { name: t.name }))].filter(Boolean).join('\n')
  return <div className="turn-summary">
    <div className="turn-heading">
      <button type="button" aria-expanded={open} className="turn-toggle" onClick={() => setOpen(!open)}>
        <span className="turn-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <strong className={item.isError ? 'bad' : ''}>{status}</strong>
        {totals && <span className="turn-chip">{totals}</span>}
        {hasStats && <Counts {...data} />}
        {tools.length > 0 && <span className="turn-chip">{T('{n} 次工具调用', { n: tools.length })}</span>}
        {failures.length > 0 && <span className="turn-chip bad">{T('{n} 次失败', { n: failures.length })}</span>}
        {missing > 0 && <span className="turn-chip">{T('{n} 次无结果', { n: missing })}</span>}
        {duration && <span className="turn-time" title={T('本轮耗时')}>{duration}</span>}
        {m?.inputTokens !== undefined && <span className="turn-usage-chip" title={T('输入（含缓存）{n} tokens', { n: m.inputTokens.toLocaleString() })}>{T('输入')} <b>{compactTokens(m.inputTokens)}</b></span>}
        {m?.outputTokens !== undefined && <span className="turn-usage-chip" title={T('输出 {n} tokens', { n: m.outputTokens.toLocaleString() })}>{T('输出')} <b>{compactTokens(m.outputTokens)}</b></span>}
        {m?.costUsd !== undefined && <span className="turn-usage-chip" title={T('SDK 报告费用 ${cost}', { cost: m.costUsd.toFixed(4) })}>{T('费用')} <b>${m.costUsd.toFixed(4)}</b></span>}
      </button>
      <CopyMessage text={copy} />
    </div>
    {open && <div className="turn-details">
      {files.length > 0 && <>
        <div className="summary-label">{T('文件变更 · 按成功补丁累计，非净差异')}
          {unknown > 0 && T('（{n} 次无补丁）', { n: unknown })}
          {files.length > 5 && <button type="button" onClick={() => setShowAll(!showAll)}>{showAll ? T('收起') : T('查看全部 {n} 个文件', { n: files.length })}</button>}
        </div>
        {files.slice(0,showAll ? undefined : 5).map(f => <FileDetails key={f.path} file={f} />)}
      </>}
      {checks.length > 0 && <details className="turn-checks">
        <summary>{T('测试与构建 · {n} 条命令', { n: checks.length })}</summary>
        {checks.map((check,i) => <div key={i}>{check}</div>)}
      </details>}
      {failures.length > 0 && <details className="turn-failures">
        <summary>{T('失败记录 · {tools}', { tools: failures.map(t=>t.name).join('、') })}</summary>
        {failures.map(t => <pre key={t.callId}>{t.result || t.name}</pre>)}
      </details>}
      {!!metrics.length && <div className="turn-usage">{metrics.join(' · ')}</div>}
    </div>}
  </div>
}
