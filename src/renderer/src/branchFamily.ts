import type { SessionListResult, SessionSummary } from '../../shared/types'
import { parentIdOf, storedParentMap, storedParentTitles, type BranchLink } from './sessionTree'

export interface BranchRow {
  id: string
  session?: SessionSummary
  title?: string
  depth: number
  parent?: string
  cycle: boolean
}

/** Follow ancestors, then walk the connected component without recursive calls.
 * Missing parents connect siblings but are never treated as resumable sessions. */
export function branchFamily(current: string, sessions: SessionSummary[], stored: BranchLink[]): BranchRow[] {
  const byId = new Map(sessions.map(s => [s.sessionId, s]))
  const parents = storedParentMap(stored)
  const titles = storedParentTitles(stored)
  const children = new Map<string, string[]>()
  const ids = new Set([current, ...byId.keys()])
  for (const session of sessions) {
    const parent = parentIdOf(session, parents)
    if (parent) parents.set(session.sessionId, parent)
  }
  for (const id of ids) {
    const parent = parents.get(id)
    if (!parent) continue
    if (!children.has(parent)) children.set(parent, [])
    children.get(parent)!.push(id)
    ids.add(parent)
  }
  let root = current
  const ancestors = new Set<string>()
  while (parents.has(root) && !ancestors.has(root)) {
    ancestors.add(root)
    root = parents.get(root)!
  }
  const seen = new Set<string>()
  const stack = [{ id: root, depth: 0 }]
  const rows: BranchRow[] = []
  while (stack.length) {
    const { id, depth } = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    const session = byId.get(id)
    rows.push({ id, depth, session, title: session?.title || titles.get(id),
      parent: depth ? parents.get(id) : undefined, cycle: depth === 0 && ancestors.has(id) })
    const kids = children.get(id) ?? []
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ id: kids[i], depth: depth + 1 })
  }
  return rows
}

/** Session list total is page-local. Read until hasMore=false, guarding repeated pages. */
export async function loadBranches(
  read: (options: { offset: number; limit: number }) => Promise<SessionListResult>,
  signal: AbortSignal
): Promise<SessionSummary[]> {
  const sessions = new Map<string, SessionSummary>()
  let offset = 0
  for (;;) {
    signal.throwIfAborted()
    const page = await read({ offset, limit: 300 })
    signal.throwIfAborted()
    const before = sessions.size
    const all = page.projects.flatMap(p => p.sessions)
    for (const s of all) if (s.sessionId && !sessions.has(s.sessionId)) sessions.set(s.sessionId, s)
    if (!page.hasMore) return [...sessions.values()]
    if (sessions.size === before) throw Error('Repeated session page')
    offset += all.length
  }
}
