import type { BulkArchiveResult, BulkDeleteResult, BulkItemResult, SessionRef } from '../shared/types'
import { deleteProjectByCwd, deleteSessionById, setSessionArchived } from './sessions'

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

/** 按 sessionId 去重：保留第一次出现，dir 取第一个非空值；空 sessionId 丢弃 */
function dedupeSessionRefs(refs: SessionRef[] | undefined): SessionRef[] {
  const list = Array.isArray(refs) ? refs : []
  const order: string[] = []
  const byId = new Map<string, SessionRef>()
  for (const raw of list) {
    const sessionId = raw && typeof raw.sessionId === 'string' ? raw.sessionId : ''
    if (!sessionId) continue
    const dir = raw && typeof raw.dir === 'string' ? raw.dir : undefined
    const hit = byId.get(sessionId)
    if (hit) {
      if (!hit.dir && dir) hit.dir = dir
      continue
    }
    const ref: SessionRef = dir ? { sessionId, dir } : { sessionId }
    byId.set(sessionId, ref)
    order.push(sessionId)
  }
  return order.map((id) => byId.get(id) as SessionRef)
}

/**
 * 批量归档 / 恢复会话（串行）。每条单独 try/catch，失败只记账不中断。
 * - refs 按 sessionId 去重（保留第一次出现，dir 取第一个非空值）
 * - 空 sessionId 直接忽略（不计入 done / failed）
 * - ok = failed.length === 0；done = 成功条数；全部失败且 done === 0 时 error = failed[0].error
 */
export async function bulkSetSessionArchived(refs: SessionRef[], archived: boolean): Promise<BulkArchiveResult> {
  const failed: BulkItemResult[] = []
  let done = 0
  for (const ref of dedupeSessionRefs(refs)) {
    try {
      const res = await setSessionArchived({ ...ref, archived })
      if (res.ok) done++
      else failed.push({ id: ref.sessionId, ok: false, error: res.error ?? '未知错误' })
    } catch (err) {
      failed.push({ id: ref.sessionId, ok: false, error: errMsg(err) })
    }
  }
  const result: BulkArchiveResult = { ok: failed.length === 0, done, failed }
  if (failed.length > 0 && done === 0) result.error = failed[0].error
  return result
}

/**
 * 批量删除（串行）：先删会话（各自备份），再删项目（各自备份）。
 * - sessions 按 sessionId 去重，逐个 deleteSessionById(ref, opts)
 * - projects 去重（trim 后），空串与 '(未知项目)' 记入 skipped；其余逐个 deleteProjectByCwd(cwd, opts)
 * - 永不抛异常（入参为 undefined 时按空处理）；ok = failed.length === 0；done = 成功会话数 + 成功项目数
 */
export async function bulkDelete(
  payload: { sessions: SessionRef[]; projects: string[] },
  opts?: { backupDir?: string }
): Promise<BulkDeleteResult> {
  const failed: BulkItemResult[] = []
  const skipped: string[] = []
  let done = 0
  try {
    const sessions = dedupeSessionRefs(payload?.sessions)
    for (const ref of sessions) {
      try {
        const res = await deleteSessionById(ref, opts)
        if (res.ok) done++
        else failed.push({ id: ref.sessionId, ok: false, error: res.error ?? '未知错误' })
      } catch (err) {
        failed.push({ id: ref.sessionId, ok: false, error: errMsg(err) })
      }
    }

    const rawProjects = Array.isArray(payload?.projects) ? payload.projects : []
    const seen = new Set<string>()
    for (const raw of rawProjects) {
      const cwd = typeof raw === 'string' ? raw.trim() : ''
      if (!cwd || cwd === '(未知项目)') {
        if (!seen.has(cwd)) {
          seen.add(cwd)
          skipped.push(cwd)
        }
        continue
      }
      if (seen.has(cwd)) continue
      seen.add(cwd)
      try {
        const res = await deleteProjectByCwd(cwd, opts)
        if (res.ok) done++
        else failed.push({ id: cwd, ok: false, error: res.error ?? '未知错误' })
      } catch (err) {
        failed.push({ id: cwd, ok: false, error: errMsg(err) })
      }
    }
  } catch (err) {
    failed.push({ id: '', ok: false, error: errMsg(err) })
  }
  const result: BulkDeleteResult = { ok: failed.length === 0, done, failed, skipped }
  if (failed.length > 0 && done === 0) result.error = failed[0].error
  return result
}
