import { useEffect, useMemo, useRef, useState } from 'react'
import type { ProjectGroup, SessionSearchHit, SessionSummary } from '../../shared/types'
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
  messageUuid?: string
  role?: 'user' | 'assistant'
  timestamp?: string
  score?: number
}

// 主进程索引返回的命中可能带消息级定位信息（由 shared/types.ts 渐进扩展，这里兼容旧字段）
type SearchHit = SessionSearchHit & {
  messageUuid?: string
  role?: 'user' | 'assistant'
  timestamp?: string
  score?: number
}

export function hitTime(hit: Hit): number {
  if (hit.timestamp) {
    const parsed = Date.parse(hit.timestamp)
    if (Number.isFinite(parsed)) return parsed
  }
  return hit.session?.lastModified ?? 0
}

export function compareHits(a: Hit, b: Hit, preferScore: boolean): number {
  if (preferScore) {
    const sa = typeof a.score === 'number' ? a.score : Number.NEGATIVE_INFINITY
    const sb = typeof b.score === 'number' ? b.score : Number.NEGATIVE_INFINITY
    if (sa !== sb) return sb - sa
  }
  const byTime = hitTime(b) - hitTime(a)
  if (byTime) return byTime
  if (preferScore) {
    const byCount = (b.count ?? 0) - (a.count ?? 0)
    if (byCount) return byCount
  }
  return 0
}

export function uniqueHits(list: SearchHit[]): SearchHit[] {
  const seen = new Set<string>()
  return list.filter(hit => {
    const key = `${hit.messageUuid ?? ''}\u0000${hit.role ?? ''}\u0000${hit.snippet ?? ''}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function hitFields(hit: SearchHit): Pick<Hit, 'snippet' | 'count' | 'messageUuid' | 'role' | 'timestamp' | 'score'> {
  return {
    snippet: hit.snippet,
    count: hit.count,
    messageUuid: hit.messageUuid,
    role: hit.role,
    timestamp: hit.timestamp,
    score: hit.score
  }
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
  const [matches, setMatches] = useState<Map<string, SearchHit[]>>(new Map())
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
          const hits = await window.cc.searchSessions(query) as SearchHit[]
          if (stop) return
          const found = new Map<string, SearchHit[]>()
          for (const h of hits) {
            if (!h?.sessionId) continue
            const list = found.get(h.sessionId)
            if (list) list.push(h)
            else found.set(h.sessionId, [h])
          }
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
      const matched = uniqueHits(matches.get(c.session.sessionId) ?? [])
      const preferScore = matched.some(hit => typeof hit.score === 'number')
      const ordered = [...matched].sort((a, b) => compareHits(
        { ...c, ...hitFields(a) },
        { ...c, ...hitFields(b) },
        preferScore
      ))
      if (includes(c.session.title) || includes(c.project)) {
        const best = ordered[0]
        names.push({ ...c, ...(best ? hitFields(best) : {}) })
      } else {
        for (const hit of ordered) body.push({ ...c, ...hitFields(hit) })
      }
    }
    const preferScore = body.some(hit => typeof hit.score === 'number')
    body.sort((a, b) => compareHits(a, b, preferScore))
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
            <button key={`${h.session?.sessionId || h.cwd}:${h.messageUuid ?? ''}:${h.snippet ?? ''}:${i}`} role="option" aria-selected={selected === i}
              data-message-uuid={h.messageUuid} onClick={() => choose(h)} title={h.cwd}>
              <span>{highlight(h.session?.title || h.project, query)}</span>
              <small>{h.session ? h.project : T('项目')}{h.session?.archived && ' · ' + T('已归档')}{h.count ? ' · ' + T('{n} 条消息', { n: h.count }) : ''}</small>
              {h.snippet && (
                <div className="library-snippet">
                  {h.role && <b className={`library-role ${h.role}`}>{T(h.role === 'user' ? '用户' : '助手')}</b>}
                  <span>{highlight(h.snippet, query)}</span>
                </div>
              )}
            </button>
          ))}
          {!hits.length && !status && <p>{T('没有匹配的项目或会话')}</p>}
        </div>
        <div className="library-help">{T('↑ ↓ 选择　 Enter 打开　 Esc 关闭　 ·　仅在本机搜索')}</div>
      </div>
    </dialog>
  )
}
