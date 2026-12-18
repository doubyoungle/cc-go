import { useMemo, useState } from 'react'
import type { ChatItem, TurnMetrics } from '../../shared/types'
import { FileDiff, fileChange } from './FileDiff'
import { CopyMessage } from './Reading'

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
    else if (/^(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?(?:typecheck|check:types|tsc)\b|^npx tsc\b/.test(cmd)) labels.add('类型检查')
    else if (/^(?:npm|pnpm|yarn|bun|cargo|go|dotnet)\s+(?:run\s+)?build\b|^cmake --build\b/.test(cmd)) labels.add('构建')
    else if (/^(?:(?:npm|pnpm|yarn|bun|cargo|go|dotnet)\s+(?:run\s+)?test\b|(?:uv run |python(?:3)? -m )?(?:pytest|unittest|vitest)\b)/.test(cmd)) labels.add('测试')
  }
  if (!labels.size) return null
  const tally = tool.result?.match(/PASS\s+(\d+)\s*\/\s*FAIL\s+(\d+)/i)
  const status = tool.ok === false ? '命令失败' : !tool.ok ? '无结果' : /[|;&]/.test(command) ? '命令已返回' : '命令成功'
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

function usage(m: TurnMetrics): string[] {
  const fields: string[] = []
  if (m.durationMs !== undefined) {
    const s = Math.round(m.durationMs / 1000)
    fields.push((m.history ? '约 ' : '') + (s >= 60 ? Math.floor(s/60) + ' 分 ' : '') + (s%60) + ' 秒')
  }
  if (m.inputTokens !== undefined) fields.push('输入（含缓存）' + m.inputTokens.toLocaleString() + ' tokens')
  if (m.outputTokens !== undefined) fields.push('输出 ' + m.outputTokens.toLocaleString() + ' tokens')
  if (m.costUsd !== undefined) fields.push('SDK 报告费用 $' + m.costUsd.toFixed(4))
  return fields
}

function Counts({ added, deleted }: {added:number; deleted:number}): React.JSX.Element {
  return <span className="change-count"><span>+{added}</span> <span>−{deleted}</span></span>
}

function FileDetails({file}: {file:FileEntry}): React.JSX.Element {
  const [open,setOpen] = useState(false)
  return <div className="summary-file">
    <button className="summary-path" onClick={() => setOpen(!open)} aria-expanded={open} title={file.path}>
      <span>{open ? '▾' : '▸'}</span><small>{file.created ? '新增' : '修改'}</small>
      <span className="summary-name" dir="rtl"><bdi>{file.path}</bdi></span>
      <small>{file.tools.length} 次</small>
      {file.tools.length === file.unknown ? <small>无补丁</small> : <Counts {...file} />}
    </button>
    {open && file.tools.map((t,i) => {
      const change = fileChange(t.name, t.input as Record<string, unknown>, t.patch)
      return change && <details key={t.callId} open={file.tools.length===1}>
        <summary>第 {i+1} 次 · {t.name}</summary>
        <FileDiff file={file.path} change={change} />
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
  const status = item.metrics?.interrupted ? '已中断' : item.isError ? item.text : '本轮摘要'
  const totals = files.length ? files.length + ' 个文件' : ''
  const hasStats = files.some(f => f.tools.length > f.unknown)
  const toolText = [tools.length + ' 次工具调用', failures.length && failures.length + ' 次失败', missing && missing + ' 次无结果'].filter(Boolean).join(' · ')
  const copy = [status,toolText,metrics.join(' · '),totals && totals + (hasStats ? ' 累计 +' + data.added + ' −' + data.deleted : ''),
    ...files.map(f => (f.created ? '新增 ' : '修改 ') + f.path + (f.unknown === f.tools.length ? ' 无补丁' : ' +' + f.added + ' −' + f.deleted)),
    unknown && unknown + ' 次缺少补丁，未计入行数',...checks,...failures.map(t => t.name + ' 失败')].filter(Boolean).join('\n')
  return <div className="turn-summary">
    <div className="turn-heading">
      <button aria-expanded={open} className="turn-toggle" onClick={() => setOpen(!open)}>
        <span>{open ? '▾' : '▸'}</span>
        <strong className={item.isError ? 'bad' : ''}>{status}</strong>
        {totals && <span>{totals}</span>}
        {hasStats && <Counts {...data} />}
        <span>{tools.length} 次工具调用</span>
        {failures.length > 0 && <span className="bad">{failures.length} 次失败</span>}
        {missing > 0 && <span>{missing} 次无结果</span>}
        {item.metrics?.durationMs !== undefined && <span className="turn-time">{metrics[0]}</span>}
      </button>
      <CopyMessage text={copy} />
    </div>
    {open && <div className="turn-details">
      {files.length > 0 && <>
        <div className="summary-label">文件变更 · 按成功补丁累计，非净差异
          {unknown > 0 && '（' + unknown + ' 次无补丁）'}
          {files.length > 5 && <button onClick={() => setShowAll(!showAll)}>{showAll ? '收起' : '查看全部 ' + files.length + ' 个文件'}</button>}
        </div>
        {files.slice(0,showAll ? undefined : 5).map(f => <FileDetails key={f.path} file={f} />)}
      </>}
      {checks.length > 0 && <details className="turn-checks">
        <summary>测试与构建 · {checks.length} 条命令</summary>
        {checks.map((check,i) => <div key={i}>{check}</div>)}
      </details>}
      {failures.length > 0 && <details className="turn-failures">
        <summary>失败记录 · {failures.map(t=>t.name).join('、')}</summary>
        {failures.map(t => <pre key={t.callId}>{t.result || t.name}</pre>)}
      </details>}
      {!!metrics.length && <div className="turn-usage">{metrics.join(' · ')}</div>}
    </div>}
  </div>
}
