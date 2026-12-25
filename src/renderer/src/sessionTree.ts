/**
 * 会话层级（fork / 分支）的纯逻辑：侧栏树形排序 + 顶部分支导航链接合并。
 * 无 React / DOM 依赖，方便无 GUI 单测。
 *
 * 父会话来源：转录里 forkedFrom 派生的 `SessionSummary.parentSessionId`（主进程填充），
 * 以及早期只有 localStorage 才有的导航记录（例如「编辑首条提问」从空会话起的新分支）。
 */
import type { SessionSummary } from '../../shared/types'

/** 顶部分支导航 / 本地导航记录里的一条父子链接 */
export interface BranchLink {
  parent: SessionSummary
  child: SessionSummary
}

/** 侧栏里的一行（按树形深度优先展开后的顺序） */
export interface SessionTreeRow {
  session: SessionSummary
  /** 嵌套深度：0 = 根，1 = 分叉自根，2 = 孙辈… */
  depth: number
  /** 有父会话记录（转录的 parentSessionId 或本地导航记录）；父不在可见集时也为 true、但 depth 仍为 0 */
  forked: boolean
  /** 父会话标题（可见父标题，或 titleOf 兜底；没有父记录则 undefined） */
  parentTitle?: string
}

export interface SessionTreeOptions {
  /** 本地导航记录派生：childSessionId → parentSessionId */
  storedParents?: ReadonlyMap<string, string>
  /** 强制作为根的会话（如置顶会话：保持排在最前、不嵌套在父下） */
  rootIds?: ReadonlySet<string>
  /** 父会话不在可见集时用来查标题（如项目里被隐藏的归档会话） */
  titleOf?: (sessionId: string) => string | undefined
}

/** 兼容本地导航记录里可能缺字段 / 旧数据的形状 */
export interface StoredLinkLike {
  parent?: { sessionId?: string; title?: string } | null
  child?: { sessionId?: string; title?: string } | null
}

/** 会话的父 id：优先转录 parentSessionId，其次本地导航记录；排除空值与自身 */
export function parentIdOf(
  session: SessionSummary,
  storedParents?: ReadonlyMap<string, string>
): string | undefined {
  const id = session?.sessionId ?? ''
  let parent = typeof session?.parentSessionId === 'string' ? session.parentSessionId : ''
  if (!parent || parent === id) parent = storedParents?.get(id) ?? ''
  if (!parent || parent === id) return undefined
  return parent
}

/**
 * 把会话列表按树形深度优先展开：
 * - 父在传入列表里（且子不在 rootIds）→ 挂到父下；否则作为根（保持输入顺序）
 * - 根按输入顺序输出，子树紧跟父；子顺序也按输入顺序；孙辈 depth+1
 * - 每个会话只输出一次；成环时剩余项按输入顺序作为根（depth 0）
 */
export function buildSessionTree(
  sessions: readonly SessionSummary[],
  opts: SessionTreeOptions = {}
): SessionTreeRow[] {
  const { storedParents, rootIds, titleOf } = opts
  const ordered: SessionSummary[] = []
  const byId = new Map<string, SessionSummary>()
  for (const s of sessions ?? []) {
    if (!s?.sessionId || byId.has(s.sessionId)) continue
    byId.set(s.sessionId, s)
    ordered.push(s)
  }
  const parentOf = new Map<string, string | undefined>()
  for (const s of ordered) parentOf.set(s.sessionId, parentIdOf(s, storedParents))

  const children = new Map<string, SessionSummary[]>()
  const roots: SessionSummary[] = []
  for (const s of ordered) {
    const pid = parentOf.get(s.sessionId)
    // 父在可见集内、自己不是强制根、也不是自引用 → 嵌套；否则作为根
    const nest = !!pid && pid !== s.sessionId && byId.has(pid) && !rootIds?.has(s.sessionId)
    if (nest) {
      const list = children.get(pid!) ?? []
      list.push(s)
      children.set(pid!, list)
    } else {
      roots.push(s)
    }
  }

  const rows: SessionTreeRow[] = []
  const visited = new Set<string>()
  const visit = (s: SessionSummary, depth: number): void => {
    if (visited.has(s.sessionId)) return
    visited.add(s.sessionId)
    const pid = parentOf.get(s.sessionId)
    const visibleParent = pid && pid !== s.sessionId ? byId.get(pid) : undefined
    const parentTitle = pid ? (visibleParent?.title ?? titleOf?.(pid)) : undefined
    const row: SessionTreeRow = { session: s, depth, forked: !!pid }
    if (parentTitle) row.parentTitle = parentTitle
    rows.push(row)
    for (const child of children.get(s.sessionId) ?? []) visit(child, depth + 1)
  }
  for (const root of roots) visit(root, 0)
  // 成环的会话不会出现在 roots 里：按输入顺序作为根补进树里，保证每个会话都出现一次
  for (const s of ordered) if (!visited.has(s.sessionId)) visit(s, 0)
  return rows
}

/** 本地导航记录 → childSessionId → parentSessionId（同一 child 取第一条有效记录） */
export function storedParentMap(links: readonly StoredLinkLike[] = []): Map<string, string> {
  const map = new Map<string, string>()
  for (const l of links ?? []) {
    const parentId = l?.parent?.sessionId
    const childId = l?.child?.sessionId
    if (!parentId || !childId || parentId === childId) continue
    if (!map.has(childId)) map.set(childId, parentId)
  }
  return map
}

/** 本地导航记录里的父会话标题（parentSessionId → title），供父不在可见集时兜底 */
export function storedParentTitles(links: readonly StoredLinkLike[] = []): Map<string, string> {
  const map = new Map<string, string>()
  for (const l of links ?? []) {
    const parentId = l?.parent?.sessionId
    const childId = l?.child?.sessionId
    const title = l?.parent?.title
    if (!parentId || !title || (childId && parentId === childId)) continue
    if (typeof title !== 'string' || !title.trim()) continue
    if (!map.has(parentId)) map.set(parentId, title.trim())
  }
  return map
}

/**
 * 合并顶部分支导航链接：
 * - 从会话列表的 parentSessionId 派生（父也在列表里时）
 * - 再并入本地导航记录（补足只有 localStorage 的「首轮分支」；list 里有实际 summary 时优先用实际的）
 * - 按 (parentId, childId) 去重；过滤自链接 / 空 id / 拿不到两端 summary 的链接
 */
export function mergeBranchLinks(
  sessions: readonly SessionSummary[],
  stored: readonly BranchLink[] = []
): BranchLink[] {
  const byId = new Map<string, SessionSummary>()
  const ordered: SessionSummary[] = []
  for (const s of sessions ?? []) {
    if (!s?.sessionId || byId.has(s.sessionId)) continue
    byId.set(s.sessionId, s)
    ordered.push(s)
  }
  const out: BranchLink[] = []
  const seen = new Set<string>()
  const add = (
    parentId: string | undefined,
    childId: string | undefined,
    parent?: SessionSummary,
    child?: SessionSummary
  ): void => {
    if (!parentId || !childId || parentId === childId) return
    const key = `${parentId}>${childId}`
    if (seen.has(key)) return
    const p = byId.get(parentId) ?? parent
    const c = byId.get(childId) ?? child
    if (!p || !c) return
    seen.add(key)
    out.push({ parent: p, child: c })
  }
  for (const s of ordered) {
    const pid = s.parentSessionId
    if (pid && pid !== s.sessionId && byId.has(pid)) add(pid, s.sessionId)
  }
  for (const l of stored ?? []) add(l?.parent?.sessionId, l?.child?.sessionId, l?.parent, l?.child)
  return out
}
