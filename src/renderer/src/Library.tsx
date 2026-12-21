import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectGroup, SessionSummary } from '../../shared/types'
import { T } from './i18n'

const recentKey = 'cc-go.recent'
function recent(): string[] {
  try { return JSON.parse(localStorage.getItem(recentKey) || '[]') } catch { return [] }
}

export function visited(id: string): void {
  if (!id) return
  try {
    localStorage.setItem(recentKey, JSON.stringify([id, ...recent().filter(v => v !== id)].slice(0, 30)))
  } catch { /* recent history is optional */ }
}

interface Hit {
  project: string
  cwd: string
  session?: SessionSummary
  snippet?: string
  count?: number
}

function highlight(value: string, query: string): React.ReactNode {
  if (!query) return value
  const start = value.toLowerCase().indexOf(query.toLowerCase())
  if (start < 0) return value
  return <>{value.slice(0, start)}<mark>{value.slice(start, start + query.length)}</mark>{value.slice(start + query.length)}</>
}

export function Library({ aliases, onClose, onChoose, recentOnly, currentId }: {
  aliases: Map<string, string>
  onClose: () => void
  onChoose: (hit: Hit, query: string) => void
  recentOnly: boolean
  currentId: string
}): React.JSX.Element {
  const [input, setInput] = useState('')
  const query = input.trim()
  const [projects, setProjects] = useState<ProjectGroup[]>([])
  const [matches, setMatches] = useState<Map<string, {snippet: string; count: number}>>(new Map())
  const [status, setStatus] = useState('读取会话…')
  const [selected, setSelected] = useState(0)
  const box = useRef<HTMLDialogElement>(null)
  const [recentIds] = useState(recent)
  useEffect(() => {
    const el = box.current!
    el.showModal()
    let stop = false
    async function load(): Promise<void> {
      const groups = new Map<string, ProjectGroup>()
      let offset = 0
      while (!stop) {
        const page = await window.cc.listSessions({ offset, limit: 300 })
        if (stop) return
        for (const p of page.projects) {
          const key = p.cwd.toLowerCase()
          const old = groups.get(key)
          if (old) old.sessions.push(...p.sessions)
          else groups.set(key, p)
        }
        if (!page.hasMore || !page.total) break
        offset += page.total
      }
      setProjects([...groups.values()])
      setStatus('')
    }
    void load().catch(() => setStatus('读取会话失败'))
    return () => { stop = true; el.close() }
  }, [])

  const catalog = useMemo(() => projects.flatMap(p => p.sessions.map(session => ({
    session, cwd: p.cwd, project: aliases.get(p.cwd.toLowerCase()) || p.name
  }))).sort((a,b) => b.session.lastModified - a.session.lastModified), [projects, aliases])

  // 正文搜索改走主进程索引（一次 IPC 返回所有会话的命中），不再每个会话各调一次
  useEffect(() => {
    let stop = false
    setMatches(new Map())
    if (!catalog.length) return
    if (!query) { setStatus(''); return }
    setStatus('正在搜索正文…')
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const hits = await window.cc.searchSessions(query)
          if (stop) return
          const found = new Map<string, {snippet: string; count: number}>()
          for (const h of hits) found.set(h.sessionId, { snippet: h.snippet, count: h.count })
          setMatches(found)
          setStatus('')
        } catch {
          if (!stop) setStatus('搜索失败')
        }
      })()
    }, 200)
    return () => { stop = true; clearTimeout(timer) }
  }, [catalog, query])

  const hits = useMemo((): Hit[] => {
    if (!query) {
      const byId = new Map(catalog.map(c => [c.session.sessionId, c]))
      const ids = new Set([...recentIds, ...byId.keys()])
      const rows = [...ids].flatMap(id => byId.get(id) ?? []).slice(0, 30)
      return recentOnly && rows.length > 1 ? rows.filter(row => row.session.sessionId !== currentId) : rows
    }
    const includes = (value: string) => value.toLowerCase().includes(query.toLowerCase())
    const dirs = projects.map(p => ({ cwd: p.cwd, project: aliases.get(p.cwd.toLowerCase()) || p.name }))
      .filter(p => includes(p.project) || includes(p.cwd))
    const names: Hit[] = [], body: Hit[] = []
    for (const c of catalog) {
      const match = matches.get(c.session.sessionId)
      if (includes(c.session.title) || includes(c.project)) names.push({ ...c, ...match })
      else if (match) body.push({ ...c, ...match })
    }
    return [...dirs, ...names, ...body]
  }, [catalog, query, matches, projects, aliases, recentIds, recentOnly, currentId])

  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [selected])
  const choose = (hit: Hit) => onChoose(hit, hit.snippet ? query : '')
  return (
    <dialog className="library" ref={box} onCancel={onClose} aria-label={T('搜索会话')}
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div>
        <div className="library-input">
          <input autoFocus value={input} placeholder={T(recentOnly ? '快速切换最近会话，或输入关键词搜索' : '搜索项目、会话标题及对话正文')}
            onChange={e => { setInput(e.target.value); setMatches(new Map()); setSelected(0) }}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || !hits.length) return
              if (e.key === 'Enter' && hits[selected]) choose(hits[selected])
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                setSelected(i => (i + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length)
              }
            }} />
          <button onClick={onClose}>Esc</button>
        </div>
        <div className="library-caption">{query ? T('{n} 项结果', { n: hits.length }) : T('最近会话')} <span>{T(status)}</span></div>
        <div className="library-list" role="listbox">
          {hits.map((h,i) => (
            <button key={h.session?.sessionId || h.cwd} role="option" aria-selected={selected === i}
              onClick={() => choose(h)} title={h.cwd}>
              <span>{highlight(h.session?.title || h.project, query)}</span>
              <small>{h.session ? h.project : T('项目')}{h.session?.archived && ' · ' + T('已归档')}{h.count ? ' · ' + T('{n} 条消息', { n: h.count }) : ''}</small>
              {h.snippet && <div>{highlight(h.snippet, query)}</div>}
            </button>
          ))}
          {!hits.length && !status && <p>{T('没有匹配的项目或会话')}</p>}
        </div>
        <div className="library-help">{T('↑ ↓ 选择　 Enter 打开　 Esc 关闭　 ·　仅在本机搜索')}</div>
      </div>
    </dialog>
  )
}
