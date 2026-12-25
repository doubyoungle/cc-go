/**
 * 会话同步的纯逻辑（主进程 / 渲染层 / 测试共用）：
 *  - 原生消息去重与增量合并（user / assistant 以原生 uuid 为唯一键，tool 以 callId 为键）
 *  - 忙时 / 切换 / SDK 流占用时的同步决策
 *  - 后台防抖执行器（索引刷新、文件变化合并）
 */
import type { ChatItem, SessionSyncEvent } from './types'

export interface ChatItemKey {
  key: string
  /** true = 同一列表中该 key 的同一块只应出现一次（原生 uuid / tool callId） */
  unique: boolean
  /** 同一原生 uuid 可能对应多个内容块（例如一条 assistant 记录 text/tool/text）：按块区分，不能互相覆盖 */
  variant?: string
}

function itemIdentity(item: ChatItem): { id: string; unique: boolean } {
  const { key, unique, variant } = chatItemSyncKey(item)
  return { id: variant === undefined ? key : `${key}\u0000${variant}`, unique }
}

/** 取条目的同步键：正文消息优先用原生 uuid，工具卡片用 callId */
export function chatItemSyncKey(item: ChatItem): ChatItemKey {
  switch (item.kind) {
    case 'user':
      if (item.uuid) return { key: `u:${item.uuid}`, unique: true }
      return {
        key: `u:${item.text}:${item.before ?? ''}:${item.hasFiles ? 1 : 0}`,
        unique: false
      }
    case 'assistant':
      if (item.uuid) {
        return {
          key: `a:${item.uuid}`,
          unique: true,
          variant: `${item.text}\u0000${item.thinking}`
        }
      }
      return { key: `a:${item.text}:${item.thinking}`, unique: false }
    case 'tool':
      if (item.callId) return { key: `t:${item.callId}`, unique: true }
      return {
        key: `t:${item.name}:${safeJson(item.input)}:${item.result ?? ''}:${item.ok ? 1 : 0}`,
        unique: false
      }
    case 'notice':
      return { key: `n:${item.level}:${item.text}`, unique: false }
    case 'result':
      return { key: `r:${item.text}:${item.isError ? 1 : 0}:${safeJson(item.metrics)}`, unique: false }
    case 'compact':
      return {
        key: `c:${item.trigger ?? ''}:${item.preTokens ?? ''}:${item.postTokens ?? ''}:${item.durationMs ?? ''}`,
        unique: false
      }
    case 'compactSummary':
      return { key: `cs:${item.text}`, unique: false }
  }
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value ?? null)
  } catch {
    return String(value)
  }
}

/** 去掉重复的唯一键条目（重复时后到的覆盖先到的；非唯一键条目原样保留） */
export function dedupeSyncedItems(items: readonly ChatItem[]): ChatItem[] {
  const out: ChatItem[] = []
  const index = new Map<string, number>()
  for (const item of items) {
    const { id, unique } = itemIdentity(item)
    if (!unique) {
      out.push(item)
      continue
    }
    const at = index.get(id)
    if (at === undefined) {
      index.set(id, out.length)
      out.push(item)
    } else {
      out[at] = item
    }
  }
  return out
}

/**
 * 把主进程推送的同步事件合并进当前条目：
 *  - snapshot：完整替换（但仍会按原生 uuid 去重）；
 *  - append：增量并入，同 uuid / callId 的已有条目就地更新，避免重复。
 */
export function mergeSyncedItems(
  prev: readonly ChatItem[],
  incoming: readonly ChatItem[],
  mode: 'append' | 'snapshot'
): ChatItem[] {
  if (mode === 'snapshot') return dedupeSyncedItems(incoming)
  const out = dedupeSyncedItems(prev)
  const index = new Map<string, number>()
  out.forEach((item, i) => {
    const { id, unique } = itemIdentity(item)
    if (unique && !index.has(id)) index.set(id, i)
  })
  for (const item of incoming) {
    const { id, unique } = itemIdentity(item)
    if (!unique) {
      out.push(item)
      continue
    }
    const at = index.get(id)
    if (at !== undefined) {
      out[at] = item
      continue
    }
    index.set(id, out.length)
    out.push(item)
  }
  return out
}

export function sameChatItemList(a: readonly ChatItem[], b: readonly ChatItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue
    if (safeJson(a[i]) !== safeJson(b[i])) return false
  }
  return true
}

/** 把同步事件应用到当前条目；没有可见变化时返回原数组引用（避免无意义重渲染） */
export function applySessionSyncItems(
  prev: readonly ChatItem[],
  event: Pick<SessionSyncEvent, 'mode' | 'items'>
): ChatItem[] {
  const next =
    event.mode === 'snapshot'
      ? dedupeSyncedItems(event.items)
      : mergeSyncedItems(prev, event.items, 'append')
  return sameChatItemList(prev, next) ? (prev as ChatItem[]) : next
}

export type SessionSyncDecision = 'apply' | 'defer' | 'ignore'

function sameOwnPrompt(own: string, incoming: string): boolean {
  if (own === incoming) return true
  if (!incoming) return false
  // dispatch 里本地用户气泡会带附件标签（"正文\n[附件 …]"），JSONL 里可能只有正文
  if (own.startsWith(incoming + '\n')) return true
  if (incoming.startsWith(own + '\n')) return true
  return false
}

/**
 * 在事件条目中找「真正外部的新用户轮次」的起始下标。
 * - 当前列表里已有同 uuid 的用户消息 → 旧历史，不算新轮次；
 * - 当前列表里无 uuid 的本地用户气泡（SDK 实时发送的轮次）→ 匹配到同一 prompt 视为自身写盘；
 * - 其余带新 uuid 的用户消息才是外部新轮次。
 * 返回 -1 表示没有外部新用户轮次（例如全是 SDK 自己的流式写盘 / tool_result 追加）。
 */
export function findExternalUserTurnIndex(
  prev: readonly ChatItem[],
  incoming: readonly ChatItem[]
): number {
  const knownUuids = new Set<string>()
  const ownPrompts = new Map<string, number>()
  for (const item of prev) {
    if (item.kind !== 'user') continue
    if (item.uuid) knownUuids.add(item.uuid)
    else {
      const text = item.text.trim()
      ownPrompts.set(text, (ownPrompts.get(text) ?? 0) + 1)
    }
  }
  for (let i = 0; i < incoming.length; i++) {
    const item = incoming[i]
    if (item.kind !== 'user') continue
    if (item.uuid && knownUuids.has(item.uuid)) continue
    const text = item.text.trim()
    let matchedOwn = false
    for (const [own, count] of ownPrompts) {
      if (count <= 0) continue
      if (sameOwnPrompt(own, text)) {
        ownPrompts.set(own, count - 1)
        matchedOwn = true
        break
      }
    }
    if (matchedOwn) continue
    return i
  }
  return -1
}

export interface SessionSyncFlags {
  busy: boolean
  switching: boolean
  /** SDK 长驻进程仍在维护当前会话（startedRef） */
  sdkActive: boolean
  /** 本事件是否含真正外部的新用户轮次（由 findExternalUserTurnIndex 计算） */
  hasExternalUserTurn?: boolean
}

/**
 * 同步事件的处理决策：
 *  - 会话 / 监听令牌不匹配：ignore（防切换竞态，迟到事件不得覆盖新会话）
 *  - SDK 长驻且本事件只是自身写盘（没有外部新用户轮次）：ignore，绝不用自身写盘覆盖实时轮次
 *  - 正在切换会话或本地队列忙：defer，等空闲后再合并（并按 key 去重）
 *  - SDK 长驻但出现外部新用户轮次（空闲）：apply，随后由调用方重置 startedRef 让下次发送用新上下文
 *  - 其余：apply
 */
export function decideSessionSync(
  event: Pick<SessionSyncEvent, 'sessionId' | 'token'>,
  view: { sessionId: string; token?: number },
  flags: SessionSyncFlags
): SessionSyncDecision {
  if (!view.sessionId || event.sessionId !== view.sessionId) return 'ignore'
  if (event.token !== undefined && event.token !== view.token) return 'ignore'
  if (flags.sdkActive && !flags.hasExternalUserTurn) return 'ignore'
  if (flags.busy || flags.switching) return 'defer'
  return 'apply'
}

/**
 * 合并忙时暂存的同步事件：
 *  - snapshot 覆盖之前的事件（snapshot 即完整文件状态）；
 *  - 连续 append 合并为一条（同 uuid / callId 去重，不重复堆积）；
 *  - 不同会话 / token 的事件不混在一起。
 */
export function coalesceSessionSyncEvents(
  events: readonly SessionSyncEvent[]
): SessionSyncEvent[] {
  const out: SessionSyncEvent[] = []
  for (const event of events) {
    if (!event) continue
    if (event.mode === 'snapshot') {
      out.length = 0
      out.push(event)
      continue
    }
    const last = out[out.length - 1]
    if (
      last &&
      last.mode === 'append' &&
      last.sessionId === event.sessionId &&
      last.token === event.token
    ) {
      out[out.length - 1] = {
        ...event,
        items: mergeSyncedItems(last.items, event.items, 'append'),
        incremental: last.incremental && event.incremental,
        fallback: last.fallback === true || event.fallback === true,
        fileSize: event.fileSize ?? last.fileSize
      }
    } else {
      out.push(event)
    }
  }
  return out
}

export interface DebouncedRunner {
  /** 触发一次（重置防抖计时）；delayOverride 用于启动时尽快执行 */
  trigger: (delayOverride?: number) => void
  /** 立即执行尚未触发的任务（测试 / 退出前用） */
  flush: () => Promise<void>
  cancel: () => void
  readonly pending: boolean
}

/** 后台防抖执行器：多次触发只执行最后一次，异常不向外抛（后台任务） */
export function createDebouncedRunner(
  fn: () => void | Promise<void>,
  delayMs = 600
): DebouncedRunner {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false
  let running: Promise<void> | null = null

  const run = async (): Promise<void> => {
    pending = false
    try {
      await fn()
    } catch {
      /* 后台任务失败不打断调用方，下次触发会重试 */
    }
  }

  return {
    get pending() {
      return pending
    },
    trigger(delayOverride?: number) {
      pending = true
      if (timer) clearTimeout(timer)
      const wait = Math.max(0, delayOverride ?? delayMs)
      timer = setTimeout(() => {
        timer = null
        const job = run()
        const wrapped = job.finally(() => {
          if (running === wrapped) running = null
        })
        running = wrapped
        void running
      }, wait)
      const t = timer as unknown as { unref?: () => void }
      t.unref?.()
    },
    async flush() {
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      if (pending) {
        const job = run()
        const wrapped = job.finally(() => {
          if (running === wrapped) running = null
        })
        running = wrapped
        await running
      }
      if (running) await running
    },
    cancel() {
      if (timer) clearTimeout(timer)
      timer = null
      pending = false
    }
  }
}
