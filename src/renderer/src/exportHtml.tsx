/// <reference types="vite/client" />
import { renderToStaticMarkup } from 'react-dom/server'
import type { ChatItem } from '../../shared/types'
import {
  compactDroppedTokens,
  compactDurationSeconds,
  compactTriggerKey,
  formatFullTokenCount
} from '../../shared/compact'
import { Markdown } from './Markdown'
import markdown from './markdown.css?inline'
import style from './offline.css?inline'
import { T } from './i18n'

async function mathStyle(): Promise<string> {
  const css = (await import('katex/dist/katex.min.css?inline')).default
  const fonts = import.meta.glob<string>('../../../node_modules/katex/dist/fonts/*.woff2', { query: '?inline', import: 'default' })
  const files = new Map(await Promise.all(Object.entries(fonts).map(async ([path, load]) =>
    [path.split('/').pop()!, await load()] as const)))
  return css.replace(/src:url\(([^)]+)\)[^}]+/g, (_, url: string) => {
    const first = url.replace(/["']/g, '')
    const file = [...files.keys()].find(f => first.includes(f.replace('.woff2', '')))
    const data = first.startsWith('data:') ? first : file && files.get(file)
    if (!data || !data.startsWith('data:')) throw new Error(T('无法内嵌公式字体'))
    return 'src:url(' + data + ') format("woff2")'
  })
}

/** 导出文件里的交互脚本（文案在导出时按当前界面语言写入，导出结果不依赖 i18n 运行时） */
function offlineScript(): string {
  return `
const root=document.documentElement;
document.querySelector('#theme').onclick=()=>root.dataset.theme=root.dataset.theme==='light'?'dark':'light';
document.querySelector('#print').onclick=()=>window.print();
document.querySelectorAll('.code-copy').forEach(b=>b.onclick=async()=>{
  try {await navigator.clipboard.writeText(b.closest('.code-block').querySelector('pre').textContent);b.textContent=${JSON.stringify(T('已复制'))}}
  catch {b.textContent=${JSON.stringify(T('请手动复制'))}}
  setTimeout(()=>b.textContent=${JSON.stringify(T('复制'))},1600)
});
`
}

/** 压缩边界行的纯文本（与界面 CompactBoundary 同口径：上下文已压缩 · 手动/自动 · X → Y tokens · 释放 Z tokens · N 秒） */
function compactBoundaryText(item: Extract<ChatItem, { kind: 'compact' }>): string {
  const isNum = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n)
  const parts: string[] = [T('上下文已压缩')]
  const triggerKey = compactTriggerKey(item.trigger)
  if (triggerKey) parts.push(T(triggerKey))
  const hasPre = isNum(item.preTokens)
  const hasPost = isNum(item.postTokens)
  if (hasPre && hasPost) {
    parts.push(
      T('{before} → {after} tokens', {
        before: formatFullTokenCount(item.preTokens),
        after: formatFullTokenCount(item.postTokens)
      })
    )
  } else if (hasPre) {
    parts.push(T('压缩前 {n} tokens', { n: formatFullTokenCount(item.preTokens) }))
  }
  const dropped = compactDroppedTokens(item)
  if (dropped !== undefined) parts.push(T('释放 {n} tokens', { n: formatFullTokenCount(dropped) }))
  const secs = compactDurationSeconds(item.durationMs)
  if (secs) parts.push(T('{seconds} 秒', { seconds: secs }))
  return parts.join(' · ')
}

export interface ExportOptions { thoughts: boolean; tools: boolean; mask: boolean }

export async function exportHtml(title: string, items: ChatItem[], opts: ExportOptions): Promise<string> {
  const clean = (s: string) => !opts.mask ? s : s
    .replace(/\b(?:sk|ghp|github_pat|xoxb)[_-][A-Za-z0-9_-]{12,}/g, T('[已隐藏]'))
    .replace(/(\bBearer\s+)[^\s"']+/gi, '$1' + T('[已隐藏]'))
    .replace(/((?:password|passwd|api[_-]?key|auth[_-]?token|cookie|密码|口令)["']?\s*[:=：]\s*)("[^"\n]*"|'[^'\n]*'|[^\s,;]+)/gi, '$1' + T('[已隐藏]'))
  const users = items.filter(i => i.kind === 'user')
  const nonce = crypto.randomUUID().replaceAll('-', '')
  const body = renderToStaticMarkup(
    <body>
      <header><span>CC Go　/　{T('会话记录')}</span><button id="theme">{T('切换主题')}</button><button id="print">{T('打印')}</button></header>
      <main>
        <h1>{clean(title)}</h1>
        <p className="meta">{T('{questions} 条提问 · {answers} 条回复', { questions: users.length, answers: items.filter(i => i.kind === 'assistant' && i.text.trim()).length })}</p>
        <nav><strong>{T('提问目录')}</strong><ol>{users.map(u => <li key={u.id}><a href={'#q'+u.id}>{clean(u.text).slice(0,88)}</a></li>)}</ol></nav>
        {items.map(i => {
          if (i.kind === 'user') return <article key={i.id} id={'q'+i.id} className="question"><b>{T('用户')}</b><div>{clean(i.text)}</div></article>
          if (i.kind === 'assistant' && (i.text.trim() || (opts.thoughts && i.thinking.trim()))) {
            return <article key={i.id} className="answer">
              {opts.thoughts && i.thinking && <details><summary>{T('思考')}</summary><pre>{clean(i.thinking)}</pre></details>}
              {i.text.trim() && <><b>{T('助手')}</b><Markdown text={clean(i.text)} offline /></>}
            </article>
          }
          if (i.kind === 'tool' && opts.tools) return <details key={i.id} className="tool">
            <summary>{clean(i.name)} · {i.ok === false ? T('失败') : i.result === undefined ? T('无结果') : T('完成')}</summary>
            <pre>{clean(JSON.stringify(i.input ?? {}, null, 2))}</pre>
            {i.result && <pre>{clean(i.result)}</pre>}
          </details>
          if (i.kind === 'compact') return <article key={i.id} className="compact">{clean(compactBoundaryText(i))}</article>
          if (i.kind === 'compactSummary') return <details key={i.id} className="compact-summary">
            <summary>{T('压缩摘要')} · {T('{n} 字', { n: Array.from(i.text).length })}</summary>
            <pre>{clean(i.text)}</pre>
          </details>
          return null
        })}
      </main>
      <script nonce={nonce} dangerouslySetInnerHTML={{ __html: offlineScript() }} />
    </body>
  )
  const math = body.includes('class="katex') ? await mathStyle() : ''
  const heading = renderToStaticMarkup(<title>{clean(title)}</title>)
  return '<!doctype html><html lang="zh-CN" data-theme="light"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'">` +
    heading + '<style>' + math + markdown + style + '</style></head>' + body + '</html>'
}
