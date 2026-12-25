/** M3：工具卡片的按工具渲染（Edit/Write diff、Bash/PowerShell 命令、Task 子代理嵌套） */
import { ChangeCount, FileDiff, fileChange } from './FileDiff'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'
import './tool-details.css'

type ToolItem = Extract<ChatItem, { kind: 'tool' }>

function str(v: unknown): string {
  return typeof v === 'string' ? v : v === undefined || v === null ? '' : JSON.stringify(v, null, 2)
}

/** 把多行命令 / 文本压成单行摘要（省略号截断） */
function oneLine(text: string, max = 160): string {
  const line = text.split(/\r?\n/).find((part) => part.trim())?.trim() ?? ''
  return line.length > max ? line.slice(0, max) + '…' : line
}

interface ToolShape {
  summary: string
  title?: string
}

function shapeOf(name: string, input: Record<string, unknown>): ToolShape {
  const file = str(input.file_path || input.notebook_path || input.path)
  switch (name) {
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return { summary: file || T('(未指定文件)'), title: file || T('(未指定文件)') }
    case 'Bash':
    case 'PowerShell': {
      const command = str(input.command) || str(input.script)
      return { summary: oneLine(command), title: command }
    }
    case 'Read': {
      const range = `${input.offset ? ` @${String(input.offset)}` : ''}${input.limit ? ` +${String(input.limit)}` : ''}`
      const summary = `${file}${range}`
      return { summary, title: summary }
    }
    case 'Glob': {
      const pattern = str(input.pattern)
      const path = str(input.path)
      const summary = `${pattern}${path ? ` in ${path}` : ''}`
      return { summary, title: summary }
    }
    case 'Grep': {
      const pattern = str(input.pattern)
      const path = str(input.path)
      const summary = `/${pattern}/${path ? ` in ${path}` : ''}`
      return { summary, title: summary }
    }
    case 'Task': {
      const description = str(input.description) || oneLine(str(input.prompt), 100)
      const summary = `${str(input.subagent_type) || 'agent'} · ${description}`
      return { summary, title: summary }
    }
    case 'WebFetch': {
      const url = str(input.url)
      return { summary: oneLine(url, 160), title: url }
    }
    case 'WebSearch': {
      const query = str(input.query)
      return { summary: oneLine(query, 160), title: query }
    }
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
      return <pre className="mono tool-json">{JSON.stringify(input, null, 2)}</pre>
  }
}

function CopyResult({ text }: { text: string }): React.JSX.Element {
  const [state, setState] = useState<'' | 'done' | 'failed'>('')
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  async function copy(): Promise<void> {
    try {
      await window.cc.copyText(text)
      setState('done')
    } catch {
      setState('failed')
    }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setState(''), 1600)
  }
  return (
    <button
      type="button"
      className="tool-copy"
      title={T('复制')}
      onClick={() => void copy()}
    >
      {state === 'done' ? T('已复制') : state === 'failed' ? T('复制失败') : T('复制')}
    </button>
  )
}

/** 主区里的工具卡片：默认单行摘要（目标 + 状态），点击按需展开参数 / 结果 / 差异 */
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
  const [open, setOpen] = useState(false)
  const isTask = item.name === 'Task'
  const children = item.children ?? []
  const failed = item.ok === false
  const done = item.ok !== undefined || item.result !== undefined
  const statusClass = failed ? 'failed' : done ? 'done' : 'running'
  const statusText = failed ? T('失败') : done ? T('完成') : T('运行中…')

  return (
    <div className="row tool" data-call-id={item.callId}>
      <div className={failed ? 'tool-card failed' : 'tool-card'}>
        <button
          type="button"
          className="tool-head"
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          title={T('展开/收起')}
        >
          <span className="tool-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
          <code className="tool-name" title={item.name}>{item.name}</code>
          <span className="tool-summary" title={shape.title || shape.summary}>
            {shape.summary}
          </span>
          {change && !failed && <ChangeCount change={change} />}
          <span className={`tool-status ${statusClass}`}>{statusText}</span>
        </button>

        {open && (
          <div className="tool-body">
            {change ? (
              <FileDiff change={change} file={str(input.file_path)} failed={failed} />
            ) : (
              <section className="tool-section">
                <div className="tool-section-label">{T('输入')}</div>
                <ToolPreview name={item.name} input={input} />
              </section>
            )}
            {item.result !== undefined && (
              <section className={`tool-result ${failed ? 'failed' : ''}`}>
                <div className="tool-result-head">
                  <span className="tool-result-label">{T('结果')}</span>
                  {item.result.length > 0 && <CopyResult text={item.result} />}
                </div>
                <div className="pre result">{item.result}</div>
              </section>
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
                  <button type="button" className="subagent-load" onClick={() => onLoadSubagents(item.callId)}>
                    {T('加载子代理对话')}
                  </button>
                )}
                {item.subagentLoaded && children.length === 0 && (
                  <div className="session-empty">{T('该子代理没有可显示的记录')}</div>
                )}
              </div>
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
            <code>{item.name}</code> {shapeOf(item.name, (item.input ?? {}) as Record<string, unknown>).summary}
            {item.ok === false ? ' ' + T('· 失败') : ''}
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
