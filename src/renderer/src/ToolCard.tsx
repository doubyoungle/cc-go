/** M3：工具卡片的按工具渲染（Edit/Write diff、Bash/PowerShell 命令、Task 子代理嵌套） */
import { ChangeCount, FileDiff, fileChange } from './FileDiff'
import { memo, useMemo, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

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
      return { file, summary: file || T('(未指定文件)') }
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
      return { summary: T('{n} 条待办', { n: todos.length }) }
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
  const change = fileChange(name, input)
  if (change) return <FileDiff change={change} file={str(input.file_path)} limit={maxLines} />
  switch (name) {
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
  const change = useMemo(() => fileChange(item.name, input, item.patch), [item.name, input, item.patch])
  const [open, setOpen] = useState(item.ok === undefined && item.result === undefined)
  const isTask = item.name === 'Task'
  const children = item.children ?? []

  return (
    <div className="row tool" data-call-id={item.callId}>
      <div className={`tool-card ${item.ok === false ? 'failed' : ''}`}>
          <button className="tool-head" aria-expanded={open} onClick={() => setOpen((v) => !v)} title={T('展开/收起')}>
            <span className="tool-caret">{open ? '▾' : '▸'}</span>
            <code className="tool-name">{item.name}</code>
            <span className="tool-summary" title={shape.file}>{shape.summary}</span>
            {change && item.ok && <ChangeCount change={change} />}
            <span
              className={`tool-status ${item.ok === false ? 'failed' : item.result !== undefined ? 'done' : 'running'}`}
            >
              {item.ok === false ? T('失败') : item.result !== undefined ? T('完成') : T('运行中…')}
            </span>
          </button>

          {open && (
            <div className="tool-body">
              {change ? <FileDiff change={change} file={shape.file || ''} failed={item.ok === false} /> :
                <ToolPreview name={item.name} input={input} />}
              {item.result !== undefined && (
                <div className="tool-result">
                  <div className="tool-result-label">{T('结果')}</div>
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
                  {T('加载子代理对话')}
                </button>
              )}
              {item.subagentLoaded && children.length === 0 && (
                <div className="session-empty">{T('该子代理没有可显示的记录')}</div>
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
          <span className="sub-tag">{T('问')}</span>
          <span className="sub-text">{item.text.slice(0, 600)}</span>
        </div>
      )
    case 'assistant':
      return (
        <div className="sub-item assistant">
          <span className="sub-tag">{T('答')}</span>
          <span className="sub-text">{item.text.slice(0, 800) || (item.thinking ? T('（思考 {n} 字）', { n: item.thinking.length }) : '')}</span>
        </div>
      )
    case 'tool':
      if (['Edit', 'MultiEdit', 'Write'].includes(item.name)) return <ToolCard item={item} />
      return (
        <div className="sub-item tool">
          <span className="sub-tag">{T('具')}</span>
          <span className="sub-text">
            <code>{item.name}</code> {item.ok === false ? T('· 失败') : ''}
          </span>
        </div>
      )
    case 'notice':
      return (
        <div className="sub-item notice">
          <span className="sub-tag">{T('示')}</span>
          <span className="sub-text">{item.text}</span>
        </div>
      )
    default:
      return <div className="sub-item" />
  }
}
