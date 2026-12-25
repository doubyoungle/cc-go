/**
 * 批量选择状态 + 批量操作计划（纯逻辑，不依赖 React / DOM / window）。
 *
 * - 选择状态分两组：项目 key（cwd.toLowerCase()）与会话 id，均已去重；
 * - 所有函数都是纯函数：返回新对象，不修改入参。
 */

/** 批量选择状态（项目 key 与 sessionId 两组，均已去重） */
export interface BulkSelection {
  /** 选中的项目 key = cwd.toLowerCase()（与 App 里 archivedSet / projectRows 的 key 规则一致） */
  projects: string[]
  /** 选中的会话 id */
  sessions: string[]
}

/** 空选择（常数对象，不要修改它） */
export const EMPTY_SELECTION: BulkSelection = { projects: [], sessions: [] }

/** cwd → 项目 key（小写） */
export function projectKey(cwd: string): string {
  return cwd.toLowerCase()
}

function toggleItem(list: string[], value: string): string[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value]
}

export function isProjectSelected(sel: BulkSelection, key: string): boolean {
  return sel.projects.includes(key)
}

export function isSessionSelected(sel: BulkSelection, sessionId: string): boolean {
  return sel.sessions.includes(sessionId)
}

/** 切换一个项目的选中态；返回新对象，不修改入参 */
export function toggleProject(sel: BulkSelection, key: string): BulkSelection {
  return { projects: toggleItem(sel.projects, key), sessions: [...sel.sessions] }
}

/** 切换一个会话的选中态；返回新对象，不修改入参 */
export function toggleSession(sel: BulkSelection, sessionId: string): BulkSelection {
  return { projects: [...sel.projects], sessions: toggleItem(sel.sessions, sessionId) }
}

/** 清空选择（返回新的空选择对象） */
export function clearSelection(): BulkSelection {
  return { projects: [], sessions: [] }
}

/** 已选条目总数（项目数 + 会话数） */
export function selectionCount(sel: BulkSelection): number {
  return sel.projects.length + sel.sessions.length
}

/** 批量操作候选：当前侧栏可见的项目与它们当前可见的会话 */
export interface BulkCandidate {
  /** 项目 key = cwd.toLowerCase() */
  key: string
  /** 项目 cwd 原值 */
  cwd: string
  sessions: Array<{ sessionId: string; cwd: string; archived?: boolean }>
}

/** 「全选」：选中所有候选项目与其下所有候选会话 */
export function selectAll(candidates: BulkCandidate[]): BulkSelection {
  const projects: string[] = []
  const sessions: string[] = []
  for (const cand of candidates) {
    if (!projects.includes(cand.key)) projects.push(cand.key)
    for (const s of cand.sessions) {
      if (!sessions.includes(s.sessionId)) sessions.push(s.sessionId)
    }
  }
  return { projects, sessions }
}

/** 「全选 / 取消全选」切换：已全选时清空选择，否则选中全部候选（返回新对象，不修改入参） */
export function toggleSelectAll(candidates: BulkCandidate[], allSelected: boolean): BulkSelection {
  return allSelected ? clearSelection() : selectAll(candidates)
}

/** 会话引用（直接对应主进程 SessionRef 的字段名） */
export interface BulkRef {
  sessionId: string
  dir: string
}

export interface BulkProjectRef {
  key: string
  cwd: string
}

/** 批量归档 / 恢复的计划 */
export interface BulkArchivePlan {
  /** 需要归档（archived: true）的会话 */
  archiveSessions: BulkRef[]
  /** 需要恢复（archived: false）的会话 */
  unarchiveSessions: BulkRef[]
  /** 需要归档的项目 */
  archiveProjects: BulkProjectRef[]
  /** 需要恢复的项目 */
  unarchiveProjects: BulkProjectRef[]
}

/**
 * 把已选项按当前归档状态分到「归档」与「恢复」两组：
 * - 已选会话：在 candidates 里找到对应会话，s.archived 为真 → unarchiveSessions，否则 archiveSessions；
 *   dir 取该会话的 cwd（为空时回退到所属项目的 cwd）；candidates 里找不到的已选项直接忽略
 * - 已选项目：key 在 archivedProjects 里 → unarchiveProjects，否则 archiveProjects（cwd 用候选里的原值）
 * - 两侧都要去重，保持稳定顺序（先按 candidates 里项目出现顺序，项目内按 sessions 顺序）
 */
export function planBulkArchive(
  sel: BulkSelection,
  candidates: BulkCandidate[],
  archivedProjects: Iterable<string>
): BulkArchivePlan {
  const archived = new Set<string>()
  for (const key of archivedProjects) archived.add(key.toLowerCase())
  const selectedProjects = new Set<string>()
  for (const key of sel.projects) selectedProjects.add(key.toLowerCase())
  const selectedSessions = new Set<string>(sel.sessions)

  const plan: BulkArchivePlan = {
    archiveSessions: [],
    unarchiveSessions: [],
    archiveProjects: [],
    unarchiveProjects: []
  }
  const seenProjects = new Set<string>()
  const seenSessions = new Set<string>()

  for (const cand of candidates) {
    const key = cand.key.toLowerCase()
    if (selectedProjects.has(key) && !seenProjects.has(key)) {
      seenProjects.add(key)
      const ref: BulkProjectRef = { key: cand.key, cwd: cand.cwd }
      if (archived.has(key)) plan.unarchiveProjects.push(ref)
      else plan.archiveProjects.push(ref)
    }
    for (const s of cand.sessions) {
      if (!selectedSessions.has(s.sessionId) || seenSessions.has(s.sessionId)) continue
      seenSessions.add(s.sessionId)
      const ref: BulkRef = { sessionId: s.sessionId, dir: s.cwd || cand.cwd }
      if (s.archived) plan.unarchiveSessions.push(ref)
      else plan.archiveSessions.push(ref)
    }
  }
  return plan
}

/** 批量删除的计划 */
export interface BulkDeletePlan {
  sessions: BulkRef[]
  projects: BulkProjectRef[]
}

/**
 * 已选会话 + 已选项目（同样去重、忽略候选里找不到的条目、dir 回退规则同上）。
 * 额外规则：若某个已选会话所属项目（projectKey(session.cwd)）也在已选项目里，则不再把它列进 sessions
 * （删项目会连同它的会话一起删掉，避免重复计数）。
 */
export function planBulkDelete(sel: BulkSelection, candidates: BulkCandidate[]): BulkDeletePlan {
  const selectedProjects = new Set<string>()
  for (const key of sel.projects) selectedProjects.add(key.toLowerCase())
  const selectedSessions = new Set<string>(sel.sessions)

  const plan: BulkDeletePlan = { sessions: [], projects: [] }
  const seenProjects = new Set<string>()
  const seenSessions = new Set<string>()

  for (const cand of candidates) {
    const key = cand.key.toLowerCase()
    if (selectedProjects.has(key) && !seenProjects.has(key)) {
      seenProjects.add(key)
      plan.projects.push({ key: cand.key, cwd: cand.cwd })
    }
    for (const s of cand.sessions) {
      if (!selectedSessions.has(s.sessionId) || seenSessions.has(s.sessionId)) continue
      // 会话所属项目：优先用会话自己的 cwd，为空时回退到所属候选项目的 key
      const sessionProject = projectKey(s.cwd) || key
      if (selectedProjects.has(sessionProject)) continue
      seenSessions.add(s.sessionId)
      plan.sessions.push({ sessionId: s.sessionId, dir: s.cwd || cand.cwd })
    }
  }
  return plan
}
