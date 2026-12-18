/**
 * Markdown 渲染（助手消息用）：react-markdown + GFM（表格/任务列表/删除线）+ rehype-highlight 代码高亮
 * + remark-math / rehype-katex 数学公式（行内 $...$、块级 $$...$$ 与 ```math）。
 * 代码块带语言标签与复制按钮；外链交给主进程用系统浏览器打开。
 */
import { memo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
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

function CodeBlock({ children }: { children?: ReactNode }): React.JSX.Element {
  const preRef = useRef<HTMLPreElement | null>(null)
  const [copied, setCopied] = useState(false)
  const first = Array.isArray(children) ? children[0] : children
  const className =
    (first as { props?: { className?: string } } | undefined)?.props?.className ?? ''
  const lang = /language-([\w+#.-]+)/.exec(className)?.[1] ?? ''

  const copy = async (): Promise<void> => {
    const text = preRef.current?.innerText ?? ''
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      /* 剪贴板不可用时忽略 */
    }
  }

  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang || 'text'}</span>
        <button type="button" className="code-copy" onClick={() => void copy()} title="复制代码">
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <pre ref={preRef}>{children}</pre>
    </div>
  )
}

export const Markdown = memo(function Markdown({ text }: { text: string }): React.JSX.Element {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath, remarkMathGuard]}
        rehypePlugins={[
          [rehypeKatex, { strict: 'ignore' as const }],
          [rehypeHighlight, { detect: true, ignoreMissing: true }]
        ]}
        components={{
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
          a: ({ href, children, title }) => (
            <a
              href={href}
              title={title ?? href}
              rel="noreferrer noopener"
              onClick={(e) => {
                e.preventDefault()
                if (href) void window.cc.openExternal(href)
              }}
            >
              {children}
            </a>
          ),
          table: ({ children }) => (
            <div className="md-table-wrap">
              <table>{children}</table>
            </div>
          )
        }}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
})
