/**
 * Markdown 渲染（助手消息用）：react-markdown + GFM（表格/任务列表/删除线）+ rehype-highlight 代码高亮。
 * 代码块带语言标签与复制按钮；外链交给主进程用系统浏览器打开。
 */
import { memo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import './markdown.css'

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
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: true, ignoreMissing: true }]]}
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
