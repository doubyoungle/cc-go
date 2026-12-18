/** M3：工具卡片的按工具渲染（Edit/Write diff、Bash/PowerShell 命令、Task 子代理嵌套） */
import { memo, useState } from 'react'
import type { ChatItem } from '../../shared/types'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

interface DiffLine {
  type: 'same' | 'add' | 'del'
  text: string
}

function splitLines(text: string): string[] {
  return text.replace(/\r\n/g, '\n').split('\n')
}

/** 行级 LCS diff；规模过大时退化为「全删 + 全增」避免卡顿 */
function diffLines(before: string, after: string): DiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)
  const out: DiffLine[] = []
  if (a.length * b.length > 250000) {
    for (const line of a) out.push({ type: 'del', text: line })
    for (const line of b) out.push({ type: 'add', text: line })
    return out
  }
  const n = a.length
  const m = b.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ type: 'same', text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      out.push({ type: 'del', text: a[i] })
      i++
    } else {
      out.push({ type: 'add', text: b[j] })
      j++
    }
  }
  while (i < n) out.push({ type: 'del', text: a[i++] })
  while (j < m) out.push({ type: 'add', text: b[j++] })
  return out
}

function DiffView({ before, after, maxLines = 200 }: { before: string; after: string; maxLines?: number }): React.JSX.Element {
  const lines = diffLines(before, after)
  const shown = lines.slice(0, maxLines)
  return (
    <div className="diff">
      {shown.map((l, idx) => (
        <div key={idx} className={`diff-line ${l.type}`}>
          <span className="diff-sign">{l.type === 'add' ? '+' : l.type === 'del' ? '-' : ' '}</span>
          <span>{l.text}</span>
        </div>
      ))}
      {lines.length > shown.length && <div className="diff-more">…还有 {lines.length - shown.length} 行</div>}
    </div>
  )
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v, null, 2)
}

interface ToolShape {
  file?: string
  command?: string
  pattern?: string
  path?: string
  description?: string
  summary: string
}

function shapeOf(name: string, input: Record<string, unknown>): ToolShape {
  const file = str(input.file_path || input.notebook_path || input.path)
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { file, summary: file || '(未指定文件)' }
    case 'Bash':
    case 'PowerShell':
      return { command: str(input.command) || str(input.script), summary: (str(input.command) || str(input.script)).split('\n')[0].slice(0, 120) }
    case 'Read':
      return { file, summary: `${file}${input.offset ? ` @${String(input.offset)}` : ''}` }
    case 'Glob':
      return { pattern: str(input.pattern), path: str(input.path), summary: `${str(input.pattern)}${input.path ? ` in ${String(input.path)}` : ''}` }
    case 'Grep':
      return { pattern: str(input.pattern), path: str(input.path), summary: `/${str(input.pattern)}/${input.path ? ` in ${String(input.path)}` : ''}` }
    case 'Task':
      return { description: str(input.description), summary: `${str(input.subagent_type) || 'agent'} · ${str(input.description).slice(0, 80)}` }
    case 'WebFetch':
      return { summary: str(input.url).slice(0, 120) }
    case 'WebSearch':
      return { summary: str(input.query).slice(0, 120) }
    case 'TodoWrite': {
      const todos = Array.isArray(input.todos) ? input.todos : []
      return { summary: `${todos.length} 条待办` }
    }
    default:
      return { summary: Object.keys(input).slice(0, 4).join(', ') }
  }
}

/** 工具调用的主体预览（权限弹窗与卡片共用） */
export function ToolPreview({
  name,
  input,
  maxLines = 200
}: {
  name: string
  input: Record<string, unknown>
  maxLines?: number
}): React.JSX.Element {
  switch (name) {
    case 'Edit': {
      const before = str(input.old_string)
      const after = str(input.new_string)
      return (
        <>
          <div className="tool-file">{str(input.file_path)}</div>
          <DiffView before={before} after={after} maxLines={maxLines} />
          {input.replace_all === true && <div className="hint">replace_all = true</div>}
        </>
      )
    }
    case 'MultiEdit': {
      const edits = Array.isArray(input.edits) ? (input.edits as Array<Record<string, unknown>>) : []
      return (
        <>
          <div className="tool-file">{str(input.file_path)}</div>
          {edits.slice(0, 20).map((e, i) => (
            <DiffView key={i} before={str(e.old_string)} after={str(e.new_string)} maxLines={maxLines} />
          ))}
        </>
      )
    }
    case 'Write': {
      const content = str(input.content)
      const lines = splitLines(content)
      return (
        <>
          <div className="tool-file">{str(input.file_path)}</div>
          <div className="diff">
            {lines.slice(0, maxLines).map((l, i) => (
              <div key={i} className="diff-line add">
                <span className="diff-sign">+</span>
                <span>{l}</span>
              </div>
            ))}
            {lines.length > maxLines && <div className="diff-more">…共 {lines.length} 行</div>}
          </div>
        </>
      )
    }
    case 'Bash':
    case 'PowerShell':
      return (
        <div className="cmd">
          <span className="cmd-prompt">$</span>
          <span>{str(input.command) || str(input.script)}</span>
        </div>
      )
    case 'Task':
      return (
        <>
          <div className="tool-file">
            {str(input.subagent_type) || 'agent'} · {str(input.description)}
          </div>
          <div className="pre">{str(input.prompt).slice(0, 1200)}</div>
        </>
      )
    default:
      return <pre className="mono">{JSON.stringify(input, null, 2)}</pre>
  }
}

/** 主区里的工具卡片 */
export const ToolCard = memo(function ToolCard({
  item,
  onLoadSubagents
}: {
  item: ToolItem
  onLoadSubagents?: (callId: string) => void
}): React.JSX.Element {
  const input = (item.input ?? {}) as Record<string, unknown>
  const shape = shapeOf(item.name, input)
  const [open, setOpen] = useState(item.ok === undefined && item.result === undefined)
  const isTask = item.name === 'Task'
  const children = item.children ?? []

  return (
    <div className="row tool">
      <div className={`tool-card ${item.ok === false ? 'failed' : ''}`}>
          <button className="tool-head" onClick={() => setOpen((v) => !v)} title="展开/收起">
            <span className="tool-caret">{open ? '▾' : '▸'}</span>
            <code className="tool-name">{item.name}</code>
            <span className="tool-summary">{shape.summary}</span>
            <span
              className={`tool-status ${item.ok === false ? 'failed' : item.result !== undefined ? 'done' : 'running'}`}
            >
              {item.ok === false ? '失败' : item.result !== undefined ? '完成' : '运行中…'}
            </span>
          </button>

          {open && (
            <div className="tool-body">
              <ToolPreview name={item.name} input={input} />
              {item.result !== undefined && (
                <div className="tool-result">
                  <div className="tool-result-label">结果</div>
                  <div className="pre result">{item.result}</div>
                </div>
              )}
            </div>
          )}

          {isTask && (
            <div className="subagent">
              {children.length > 0 && (
                <div className="subagent-thread">
                  {children.map((c) => (
                    <SubagentChild key={c.id} item={c} />
                  ))}
                </div>
              )}
              {children.length === 0 && !item.subagentLoaded && onLoadSubagents && (
                <button className="subagent-load" onClick={() => onLoadSubagents(item.callId)}>
                  加载子代理对话
                </button>
              )}
              {item.subagentLoaded && children.length === 0 && (
                <div className="session-empty">该子代理没有可显示的记录</div>
              )}
            </div>
          )}
      </div>
    </div>
  )
})

function SubagentChild({ item }: { item: ChatItem }): React.JSX.Element {
  switch (item.kind) {
    case 'user':
      return (
        <div className="sub-item user">
          <span className="sub-tag">问</span>
          <span className="sub-text">{item.text.slice(0, 600)}</span>
        </div>
      )
    case 'assistant':
      return (
        <div className="sub-item assistant">
          <span className="sub-tag">答</span>
          <span className="sub-text">{item.text.slice(0, 800) || (item.thinking ? `（思考 ${item.thinking.length} 字）` : '')}</span>
        </div>
      )
    case 'tool':
      return (
        <div className="sub-item tool">
          <span className="sub-tag">具</span>
          <span className="sub-text">
            <code>{item.name}</code> {item.ok === false ? '· 失败' : ''}
          </span>
        </div>
      )
    case 'notice':
      return (
        <div className="sub-item notice">
          <span className="sub-tag">示</span>
          <span className="sub-text">{item.text}</span>
        </div>
      )
    default:
      return <div className="sub-item" />
  }
}
