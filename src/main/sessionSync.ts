/**
 * 外部 CLI 会话增量同步：
 *  - 只读监听当前打开会话的 jsonl 转录（不写任何文件）；
 *  - 尽量只读文件追加的字节（增量 tail），文件被截断 / 替换 / 解析失败时做一次全量回退；
 *  - 自动发现会话文件（当前项目目录找不到时扫描 ~/.claude/projects 全部项目目录）；
 *  - 用 generation + token 防止切换会话时的异步竞态，事件里携带原生 uuid 供渲染层去重 / 定位。
 */
import { open, readFile, stat } from 'node:fs/promises'
import type { SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import type { ChatItem, SessionRef, SessionSyncEvent } from '../shared/types'
import { sameChatItemList } from '../shared/sessionSync'
import { findSessionFiles, mapSessionMessages } from './sessions'

export interface TailReadResult {
  status: 'unchanged' | 'appended' | 'reset' | 'missing' | 'error'
  /** 本次读到的完整 JSON 记录（reset 时为全量，appended 时为新增） */
  records: unknown[]
  /** 本次从文件实际读取的字节数 */
  bytesRead: number
  size: number
  /** 解析失败 / 读失败造成的安全回退（区别于首次读取） */
  fallback: boolean
  error?: string
}

function parseJsonLine(line: string): { ok: true; value: unknown } | { ok: false } {
  let text = line.trim()
  if (!text) return { ok: false }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1).trim()
  if (!text) return { ok: false }
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch {
    return { ok: false }
  }
}

/**
 * 解析一段 JSONL 字节：
 *  - 只把以换行结尾的完整行当成记录；
 *  - 末尾无换行的片段若本身已是合法 JSON 也接受，否则留作 partial 等下一次追加；
 *  - strict（增量读取）下遇到损坏的完整行返回 invalid，由调用方触发全量回退。
 */
function parseChunk(
  content: Buffer,
  strict: boolean
): { records: unknown[]; rest: Buffer; invalid: boolean } {
  const records: unknown[] = []
  let invalid = false
  const lastNl = content.lastIndexOf(0x0a)
  const completeEnd = lastNl >= 0 ? lastNl + 1 : 0
  if (completeEnd > 0) {
    const lines = content.subarray(0, completeEnd).toString('utf8').split('\n')
    // 末尾的 '' 来自结尾换行
    for (let i = 0; i < lines.length - 1; i++) {
      const raw = lines[i].trim()
      if (!raw) continue
      const parsed = parseJsonLine(raw)
      if (parsed.ok) records.push(parsed.value)
      else invalid = true
    }
  }
  let rest = content.subarray(completeEnd)
  if (rest.length) {
    const tail = rest.toString('utf8')
    if (tail.trim()) {
      const parsed = parseJsonLine(tail)
      if (parsed.ok) {
        records.push(parsed.value)
        rest = Buffer.alloc(0)
      }
      // 不完整（通常是被并发写入截断的半行）：保留原始字节等待后续追加
    }
  }
  // strict 只关心「完整行」里的损坏；末尾半行不算损坏
  const completeInvalid = invalid
  void strict
  return { records, rest, invalid: completeInvalid }
}

/** 单个会话 jsonl 的增量读取器（记录 offset / 文件身份 / 未完成的半行） */
export class IncrementalTranscriptReader {
  readonly file: string
  private offset = 0
  private partial: Buffer = Buffer.alloc(0)
  private identity = ''
  private lastMtimeMs = -1
  private initialized = false
  private missing = false
  bytesReadTotal = 0
  fullReads = 0
  incrementalReads = 0

  constructor(file: string) {
    this.file = file
  }

  private identityOf(st: { dev: number; ino: number; birthtimeMs: number }): string {
    if (st.dev || st.ino) return `${st.dev}:${st.ino}`
    return `bt:${Math.round(st.birthtimeMs)}`
  }

  private async readFull(fallback: boolean): Promise<TailReadResult> {
    let buf: Buffer
    try {
      buf = await readFile(this.file)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        this.missing = true
        return { status: 'missing', records: [], bytesRead: 0, size: 0, fallback }
      }
      return {
        status: 'error',
        records: [],
        bytesRead: 0,
        size: this.offset,
        fallback,
        error: err instanceof Error ? err.message : String(err)
      }
    }
    this.bytesReadTotal += buf.length
    this.fullReads++
    const parsed = parseChunk(buf, false)
    this.offset = buf.length
    this.partial = parsed.rest
    this.initialized = true
    this.missing = false
    try {
      const st = await stat(this.file)
      this.identity = this.identityOf(st)
      this.lastMtimeMs = st.mtimeMs
    } catch {
      /* 文件刚被删：下次读按 missing 处理 */
    }
    return { status: 'reset', records: parsed.records, bytesRead: buf.length, size: buf.length, fallback }
  }

  async read(): Promise<TailReadResult> {
    let st: Awaited<ReturnType<typeof stat>>
    try {
      st = await stat(this.file)
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'ENOENT') {
        this.missing = true
        return { status: 'missing', records: [], bytesRead: 0, size: 0, fallback: false }
      }
      return {
        status: 'error',
        records: [],
        bytesRead: 0,
        size: this.offset,
        fallback: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
    if (!st.isFile()) {
      this.missing = true
      return { status: 'missing', records: [], bytesRead: 0, size: 0, fallback: false }
    }
    const ident = this.identityOf(st)
    const identityChanged = !!this.identity && ident !== this.identity
    const shrunk = st.size < this.offset
    const sameSizeAfterTouch =
      this.initialized && st.size === this.offset && Math.abs(st.mtimeMs - this.lastMtimeMs) > 2
    const mtimeWentBack = this.initialized && this.lastMtimeMs >= 0 && st.mtimeMs < this.lastMtimeMs - 2
    if (!this.initialized || this.missing || shrunk || identityChanged || sameSizeAfterTouch || mtimeWentBack) {
      return this.readFull(this.initialized || this.missing)
    }
    if (st.size === this.offset) {
      return { status: 'unchanged', records: [], bytesRead: 0, size: st.size, fallback: false }
    }

    const length = st.size - this.offset
    let chunk: Buffer
    try {
      const fh = await open(this.file, 'r')
      try {
        const buf = Buffer.alloc(length)
        let filled = 0
        while (filled < length) {
          const { bytesRead } = await fh.read(buf, filled, length - filled, this.offset + filled)
          if (bytesRead <= 0) break
          filled += bytesRead
        }
        if (filled < length) {
          // 读取过程中文件被截断：安全回退全量读取
          return this.readFull(true)
        }
        chunk = buf.subarray(0, filled)
      } finally {
        await fh.close().catch(() => undefined)
      }
    } catch {
      return this.readFull(true)
    }

    const combined = this.partial.length ? Buffer.concat([this.partial, chunk]) : chunk
    const parsed = parseChunk(combined, true)
    if (parsed.invalid) {
      // 追加部分出现损坏的完整行（例如文件被外部重写）：丢弃增量状态，全量重读
      return this.readFull(true)
    }
    this.bytesReadTotal += chunk.length
    this.incrementalReads++
    this.offset += chunk.length
    this.partial = parsed.rest
    this.lastMtimeMs = st.mtimeMs
    return {
      status: 'appended',
      records: parsed.records,
      bytesRead: chunk.length,
      size: this.offset,
      fallback: false
    }
  }

  stats(): { bytesRead: number; fullReads: number; incrementalReads: number; offset: number } {
    return {
      bytesRead: this.bytesReadTotal,
      fullReads: this.fullReads,
      incrementalReads: this.incrementalReads,
      offset: this.offset
    }
  }
}

export interface SessionSyncServiceOptions {
  onEvent: (event: SessionSyncEvent) => void
  /** 测试可注入；默认用 sessions.findSessionFiles 自动发现（含跨项目目录兜底扫描） */
  locate?: (sessionId: string, dir?: string) => Promise<string | undefined>
  /** 测试可注入；默认 mapSessionMessages(records, true) */
  mapRecords?: (records: SessionMessage[]) => ChatItem[]
  /** 文件变化后的防抖毫秒数 */
  debounceMs?: number
  onError?: (err: unknown) => void
}

/**
 * 监听「当前打开会话」的转录文件并推送增量同步事件。
 * - setActive(ref) 立即检查一次（空会话文件尚未落盘也能在后续文件变化时自动发现）；
 * - notifyFileChange() 由项目的目录监听防抖调用；
 * - 所有异步检查带 generation 校验，切换会话后旧检查不会推送事件。
 */
export class SessionSyncService {
  private active: { sessionId: string; dir?: string; token?: number } | null = null
  private file: string | undefined
  private reader: IncrementalTranscriptReader | null = null
  private records: unknown[] = []
  private items: ChatItem[] = []
  /** 首次读取已完成（仅建立基线，除非激活时文件尚不存在、打开期间新建） */
  private hadSync = false
  /** 激活时文件还不存在：首次出现的内容属于「打开期间新增」，需要 snapshot 推送 */
  private awaitingNewFile = false
  private generation = 0
  private checking: Promise<void> | null = null
  private checkAgain = false
  private debounceTimer: ReturnType<typeof setTimeout> | null = null
  private readonly onEvent: (event: SessionSyncEvent) => void
  private readonly locate: (sessionId: string, dir?: string) => Promise<string | undefined>
  private readonly mapRecords: (records: SessionMessage[]) => ChatItem[]
  private readonly debounceMs: number
  private readonly onError?: (err: unknown) => void

  constructor(opts: SessionSyncServiceOptions) {
    this.onEvent = opts.onEvent
    this.debounceMs = opts.debounceMs ?? 120
    this.onError = opts.onError
    this.locate =
      opts.locate ??
      (async (sessionId, dir) => {
        const found = await findSessionFiles(sessionId, dir)
        return found.jsonl
      })
    this.mapRecords = opts.mapRecords ?? ((records) => mapSessionMessages(records, true))
  }

  /** 切换当前监听会话；ref=null 停止监听。返回本次立即检查完成的 Promise */
  async setActive(ref: (SessionRef & { token?: number }) | null): Promise<void> {
    this.generation++
    this.clearDebounce()
    if (!ref || !ref.sessionId) {
      this.active = null
      this.resetState()
      return
    }
    const same =
      this.active &&
      this.active.sessionId === ref.sessionId &&
      (this.active.dir ?? '') === (ref.dir ?? '')
    this.active = { sessionId: ref.sessionId, dir: ref.dir, token: ref.token }
    if (!same) this.resetState()
    await this.scheduleCheck()
  }

  /** 项目目录出现文件变化：防抖后检查当前会话文件是否有追加（或新文件出现） */
  notifyFileChange(): void {
    if (!this.active) return
    this.clearDebounce()
    const gen = this.generation
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      if (gen === this.generation && this.active) void this.scheduleCheck()
    }, this.debounceMs)
    ;(this.debounceTimer as unknown as { unref?: () => void }).unref?.()
  }

  dispose(): void {
    this.clearDebounce()
    this.generation++
    this.active = null
    this.resetState()
  }

  /** 测试 / 诊断用：查看当前读取器统计 */
  debugState(): {
    file?: string
    records: number
    items: number
    bytesRead: number
    fullReads: number
    incrementalReads: number
  } {
    const stats = this.reader?.stats()
    return {
      file: this.file,
      records: this.records.length,
      items: this.items.length,
      bytesRead: stats?.bytesRead ?? 0,
      fullReads: stats?.fullReads ?? 0,
      incrementalReads: stats?.incrementalReads ?? 0
    }
  }

  private clearDebounce(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer)
    this.debounceTimer = null
  }

  private resetState(): void {
    this.file = undefined
    this.reader = null
    this.records = []
    this.items = []
    this.hadSync = false
    this.awaitingNewFile = false
  }

  private scheduleCheck(): Promise<void> {
    if (this.checking) {
      this.checkAgain = true
      return this.checking
    }
    const p = (async () => {
      do {
        this.checkAgain = false
        try {
          await this.runCheck()
        } catch (err) {
          this.onError?.(err)
        }
      } while (this.checkAgain)
    })().finally(() => {
      if (this.checking === p) this.checking = null
    })
    this.checking = p
    return p
  }

  private emit(event: SessionSyncEvent): void {
    try {
      this.onEvent(event)
    } catch (err) {
      this.onError?.(err)
    }
  }

  private async runCheck(): Promise<void> {
    const active = this.active
    if (!active) return
    const gen = this.generation

    if (!this.file) {
      let located: string | undefined
      try {
        located = await this.locate(active.sessionId, active.dir)
      } catch (err) {
        this.onError?.(err)
        return
      }
      if (gen !== this.generation || !this.active) return
      if (!located) {
        // 会话文件尚未落盘：等它出现时把内容当作打开期间新增推送，不要静默吞掉
        if (!this.hadSync) this.awaitingNewFile = true
        return
      }
      this.file = located
      this.reader = new IncrementalTranscriptReader(located)
      this.records = []
      this.items = []
      this.hadSync = false
    }

    const reader = this.reader
    if (!reader) return
    let result: TailReadResult
    try {
      result = await reader.read()
    } catch (err) {
      this.onError?.(err)
      return
    }
    if (gen !== this.generation || !this.active) return
    if (result.status === 'missing') {
      // 文件被删除 / 移动：清掉路径，后续文件变化时重新自动发现；重新出现的内容按打开期间新增推送
      this.file = undefined
      this.reader = null
      this.awaitingNewFile = true
      return
    }
    if (result.status === 'error') {
      this.onError?.(result.error ?? '读取会话转录失败')
      return
    }
    if (result.status === 'unchanged') return

    if (result.status === 'reset') this.records = result.records
    else this.records.push(...result.records)

    let nextItems: ChatItem[]
    try {
      nextItems = this.mapRecords(this.records as SessionMessage[])
    } catch (err) {
      this.onError?.(err)
      return
    }

    if (!this.hadSync) {
      const first = nextItems
      this.items = first
      this.hadSync = true
      const appearedWhileOpen = this.awaitingNewFile
      this.awaitingNewFile = false
      // 原始 JSONL 首次读取只建基线：历史已由 SDK / loadMessages 加载，不能再来一份 snapshot
      // 覆盖（或把文件里的旁支带进当前视图）。后续追加仍按基线做增量 diff，打开期间不漏追加。
      if (!appearedWhileOpen || !first.length) return
      this.emit({
        sessionId: active.sessionId,
        token: active.token,
        mode: 'snapshot',
        items: first,
        incremental: false,
        fallback: false,
        fileSize: result.size
      })
      return
    }

    if (result.status === 'reset') {
      if (sameChatItemList(this.items, nextItems)) {
        this.items = nextItems
        return
      }
      this.items = nextItems
      this.emit({
        sessionId: active.sessionId,
        token: active.token,
        mode: 'snapshot',
        items: nextItems,
        incremental: false,
        fallback: true,
        fileSize: result.size
      })
      return
    }

    const prefixOk =
      nextItems.length >= this.items.length &&
      sameChatItemList(this.items, nextItems.slice(0, this.items.length))
    if (prefixOk) {
      const appended = nextItems.slice(this.items.length)
      this.items = nextItems
      if (!appended.length) return
      this.emit({
        sessionId: active.sessionId,
        token: active.token,
        mode: 'append',
        items: appended,
        incremental: true,
        fileSize: result.size
      })
      return
    }

    // 追加的内容修改了已存在的条目（如 tool_result 回填 / 同一 assistant 消息合并）→ 全量替换保证一致
    if (sameChatItemList(this.items, nextItems)) {
      this.items = nextItems
      return
    }
    this.items = nextItems
    this.emit({
      sessionId: active.sessionId,
      token: active.token,
      mode: 'snapshot',
      items: nextItems,
      incremental: true,
      fileSize: result.size
    })
  }
}
