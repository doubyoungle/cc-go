import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectGroup, SessionSummary } from '../../shared/types'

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

  useEffect(() => {
    let stop = false
    setMatches(new Map())
    if (!catalog.length) return
    if (!query) { setStatus(''); return }
    setStatus('正在搜索正文…')
    async function scan(): Promise<void> {
      const found = new Map<string, {snippet: string; count: number}>()
      let errors = 0
      for (let i = 0; i < catalog.length && !stop; i += 3) {
        await Promise.all(catalog.slice(i, i + 3).map(async ({ session }) => {
          try {
            const result = await window.cc.searchMessages({ sessionId: session.sessionId, dir: session.cwd }, query)
            if (result) found.set(session.sessionId, result)
          } catch { errors++ }
        }))
        if (stop) return
        setMatches(new Map(found))
        setStatus('搜索正文 ' + Math.min(i + 3, catalog.length) + ' / ' + catalog.length)
      }
      if (!stop) setStatus(errors ? errors + ' 个会话无法读取' : '')
    }
    const timer = window.setTimeout(() => void scan(), 260)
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
    <dialog className="library" ref={box} onCancel={onClose} aria-label="搜索会话"
      onClick={e => { if (e.target === e.currentTarget) onClose() }}>
      <div>
        <div className="library-input">
          <input autoFocus value={input} placeholder={recentOnly ? '快速切换最近会话，或输入关键词搜索' : '搜索项目、会话标题及对话正文'}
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
        <div className="library-caption">{query ? hits.length + ' 项结果' : '最近会话'} <span>{status}</span></div>
        <div className="library-list" role="listbox">
          {hits.map((h,i) => (
            <button key={h.session?.sessionId || h.cwd} role="option" aria-selected={selected === i}
              onClick={() => choose(h)} title={h.cwd}>
              <span>{highlight(h.session?.title || h.project, query)}</span>
              <small>{h.session ? h.project : '项目'}{h.session?.archived && ' · 已归档'}{h.count ? ' · ' + h.count + ' 条消息' : ''}</small>
              {h.snippet && <div>{highlight(h.snippet, query)}</div>}
            </button>
          ))}
          {!hits.length && !status && <p>没有匹配的项目或会话</p>}
        </div>
        <div className="library-help">↑ ↓ 选择　 Enter 打开　 Esc 关闭　 ·　仅在本机搜索</div>
      </div>
    </dialog>
  )
}
