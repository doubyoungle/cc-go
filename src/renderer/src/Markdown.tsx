/**
 * Markdown 渲染（助手消息用）：react-markdown + GFM（表格/任务列表/删除线）+ rehype-highlight 代码高亮
 * + remark-math / rehype-katex 数学公式（行内 $...$、块级 $$...$$ 与 ```math）。
 * 代码块带语言标签与复制按钮；外链交给主进程用系统浏览器打开。
 * 不启用 raw HTML（安全渲染）；流式更新用 useDeferredValue 合并高频重渲染，保持正文可读与可查找。
 */
import { memo, useDeferredValue, useEffect, useRef, useState } from 'react'
import type { Components, Options } from 'react-markdown'
import { CodeBlock } from './CodeBlock'
import { T } from './i18n'
import type { Root } from 'mdast'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import rehypeHighlight from 'rehype-highlight'
import 'katex/dist/katex.min.css'
import './markdown.css'

/**
 * remark-math 把任何 `$...$` 都当行内公式，正文里的金额（`$5 和 $10`）会被吃掉。
 * 这里把「以数字开头且含空白或中日韩字符」的行内公式还原成原文。
 */
function restoreCurrency(value: string): boolean {
  return /^\s*[-+]?\d/.test(value) && /[\s\u2e80-\u9fff]/.test(value)
}

function walkMath(node: Root): void {
  const children = node.children as Array<{ type: string; value?: string; children?: never[] }>
  if (!children) return
  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    if (child.type === 'inlineMath') {
      const value = child.value ?? ''
      if (restoreCurrency(value)) {
        children[i] = { type: 'text', value: `$${value}$` } as (typeof children)[number]
        continue
      }
    }
    if (child.children) walkMath(child as unknown as Root)
  }
}

function remarkMathGuard(): (tree: Root) => void {
  return (tree) => {
    walkMath(tree)
  }
}

const REMARK_PLUGINS: Options['remarkPlugins'] = [remarkGfm, remarkMath, remarkMathGuard]
const REHYPE_PLUGINS: Options['rehypePlugins'] = [
  [rehypeKatex, { strict: 'ignore' as const }],
  [rehypeHighlight, { detect: true, ignoreMissing: true }]
]

const UNSAFE_URL = /^\s*(?:javascript|data|vbscript):/i

const linkComponent: NonNullable<Components['a']> = ({ href, children, title }) => (
  <a
    href={href}
    title={title ?? href}
    rel="noreferrer noopener"
    onClick={(e) => {
      e.preventDefault()
      if (href && !UNSAFE_URL.test(href)) void window.cc.openExternal(href)
    }}
  >
    {children}
  </a>
)

const tableComponent: NonNullable<Components['table']> = ({ children }) => (
  <div className="md-table-wrap">
    <table>{children}</table>
  </div>
)

const preComponent: NonNullable<Components['pre']> = ({ children }) => <CodeBlock>{children}</CodeBlock>
const offlinePreComponent: NonNullable<Components['pre']> = ({ children }) => <CodeBlock offline>{children}</CodeBlock>
const offlineImgComponent: NonNullable<Components['img']> = ({ alt }) => <span>{alt || T('图片')}</span>

const LIVE_COMPONENTS: Components = {
  pre: preComponent,
  a: linkComponent,
  table: tableComponent
}

const OFFLINE_COMPONENTS: Components = {
  ...LIVE_COMPONENTS,
  pre: offlinePreComponent,
  img: offlineImgComponent
}

export const Markdown = memo(function Markdown({
  text,
  offline,
  streaming
}: {
  text: string
  offline?: boolean
  /** 流式输出中：标记 aria-busy 并延迟合并高频文本更新（不影响最终渲染） */
  streaming?: boolean
}): React.JSX.Element {
  // 流式 token 到达很快：让 React 合并中间态，避免每个 delta 都阻塞主线程做整段 Markdown 解析。
  const deferred = useDeferredValue(text)
  // 调用方没传 streaming 时，根据文本连续变化自动识别流式窗口（最后一次变化后约 350ms 结束）。
  const [autoStreaming, setAutoStreaming] = useState(false)
  const previousText = useRef(text)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (previousText.current === text) return
    previousText.current = text
    setAutoStreaming(true)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setAutoStreaming(false), 350)
  }, [text])
  useEffect(() => () => clearTimeout(timer.current), [])
  const activeStreaming = streaming ?? autoStreaming
  const value = offline ? text : deferred
  return (
    <div
      className={activeStreaming ? 'md md-streaming' : 'md'}
      aria-busy={activeStreaming || undefined}
      data-streaming={activeStreaming ? 'true' : undefined}
    >
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        rehypePlugins={REHYPE_PLUGINS}
        components={offline ? OFFLINE_COMPONENTS : LIVE_COMPONENTS}
      >
        {value}
      </ReactMarkdown>
    </div>
  )
})
