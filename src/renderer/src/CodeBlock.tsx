import { cloneElement, isValidElement, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { T } from './i18n'

// A syntax token can span several lines. Keep the highlighting on each fragment.
// Newlines remain text, line numbers are CSS-only and never enter the clipboard.
function tokensByLine(node: ReactNode): ReactNode[][] {
  const lines: ReactNode[][] = [[]]
  const visit = (part: ReactNode): void => {
    if (Array.isArray(part)) { part.forEach(visit); return }
    if (typeof part === 'string') {
      part.split('\n').forEach((word, i) => {
        if (i) lines.push([])
        if (word) lines[lines.length-1].push(word)
      })
    } else if (isValidElement<{children?: ReactNode}>(part)) {
      tokensByLine(part.props.children).forEach((tokens, i) => {
        if (i) lines.push([])
        const row = lines[lines.length-1]
        if (tokens.length) row.push(cloneElement(part, { key: row.length }, tokens))
      })
    }
  }
  visit(node)
  return lines
}

export function CodeBlock({ children, offline }: { children?: ReactNode; offline?: boolean }): React.JSX.Element {
  const first = Array.isArray(children) ? children[0] : children
  const code = isValidElement<{ className?: string; children?: ReactNode }>(first) ? first : null
  const lang = /language-([\w+#.-]+)/.exec(code?.props.className || '')?.[1] || 'text'
  const lines = useMemo(() => offline ? [] : tokensByLine(code?.props.children ?? children), [children, offline])
  const count = lines.length - (lines.at(-1)?.length === 0 ? 1 : 0)
  const [numbers, setNumbers] = useState(true)
  const [wrap, setWrap] = useState(false)
  const [short, setShort] = useState<boolean>()
  const [fullHeight, setFullHeight] = useState(0)
  const full = fullHeight > 0
  const [feedback, setFeedback] = useState('')
  const dialog = useRef<HTMLDialogElement>(null)
  const pre = useRef<HTMLPreElement>(null)
  const timer = useRef<number | undefined>(undefined)
  const folded = !full && (short ?? count > 40)

  useEffect(() => () => clearTimeout(timer.current), [])
  useEffect(() => {
    const el = pre.current
    const reveal = () => setShort(false)
    el?.addEventListener('reveal-code', reveal)
    return () => el?.removeEventListener('reveal-code', reveal)
  }, [full])
  useEffect(() => {
    if (full) dialog.current?.showModal()
  }, [full])

  async function action(save: boolean): Promise<void> {
    const text = pre.current?.textContent ?? ''
    try {
      if (save) {
        if (!await window.cc.saveCode(lang, text)) return
      } else await window.cc.copyText(text)
      setFeedback(save ? T('已保存') : T('已复制'))
    } catch { setFeedback(save ? T('保存失败') : T('复制失败')) }
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => setFeedback(''), 1600)
  }

  if (offline) return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang}</span>
        <button type="button" className="code-copy">{T('复制')}</button>
      </div>
      <pre>{children}</pre>
    </div>
  )

  const panel = (
    <div className={'code-block enhanced' + (numbers ? ' numbered' : '') + (wrap ? ' wrapped' : '') + (folded ? ' folded' : '')}>
      <div className="code-head">
        <span className="code-lang">{lang}</span>
        <span className="code-size" aria-live="polite">{feedback || T('{n} 行', { n: count })}</span>
        <button aria-pressed={numbers} onClick={() => setNumbers(!numbers)}>{T('行号')}</button>
        <button aria-pressed={wrap} onClick={() => setWrap(!wrap)}>{T('换行')}</button>
        {!full && count > 1 && <button aria-expanded={!folded} onClick={() => setShort(!folded)}>{folded ? T('展开') : T('折叠')}</button>}
        <button className="code-save" onClick={() => void action(true)}>{T('保存')}</button>
        <button className="code-copy" onClick={() => void action(false)}>{T('复制')}</button>
        <button className="code-full" onClick={e => setFullHeight(full ? 0 : e.currentTarget.closest('.code-block')!.getBoundingClientRect().height)}>{full ? T('退出全屏') : T('全屏')}</button>
      </div>
      <pre ref={pre}><code className={code?.props.className}>{lines.slice(0,count).map((line,i) => (
        <span key={i} className="source-line" data-line={i+1}>{line}{i < lines.length - 1 ? '\n' : ''}</span>
      ))}</code></pre>
      {folded && <button className="show-code" onClick={() => setShort(false)}>{T('展开全部 {n} 行', { n: count })}</button>}
    </div>
  )
  return full ? (
    <div style={{ height: fullHeight, marginBottom: 12 }}>
      <dialog ref={dialog} className="code-dialog" onCancel={() => setFullHeight(0)}>{panel}</dialog>
    </div>
  ) : panel
}
