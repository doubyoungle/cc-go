/**
 * 会话与项目：读取/管理 Claude Code 的会话（全部走官方 SDK 会话 API，不手改 JSONL）。
 * 目录监听基于 `~/.claude/projects`，用于侧栏增量刷新。
 */
import { attachRecordedPatches } from './recordedPatch'
import {
  compactMetaFrom,
  isCompactBoundary,
  isCompactSummaryRecord,
  isLocalCommandStderr,
  isLocalCommandStdout,
  isLocalMetaText,
  parseLocalCommand,
  parseLocalCommandStderr,
  parseLocalCommandStdout
} from '../shared/compact'
import { lastTurnUsageFromTranscript, sessionUsageScopes, type SessionUsageScopes, type TranscriptEntry } from './sessionUsage'
import { createReadStream, watch, type Dirent, type FSWatcher } from 'node:fs'
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import {
  archiveSession,
  deleteSession,
  forkSession,
  getSessionMessages,
  getSubagentMessages,
  listSessions,
  listSubagents,
  renameSession,
  unarchiveSession,
  type SessionMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  ChatItem,
  DeletedSessionBackup,
  ForkResult,
  MutationResult,
  ProjectDeleteResult,
  ProjectGroup,
  SessionListResult,
  SessionDeleteResult,
  SessionRef,
  SessionRestoreResult,
  SessionSummary,
  SessionUsage
} from '../shared/types'

const DEFAULT_LIMIT = 300
const HISTORY_LIMIT = 1000
/** 读转录末尾时的上限：够覆盖最后一回合（更早的内容不影响「上一次用量」） */
const TRANSCRIPT_TAIL_BYTES = 8 * 1024 * 1024

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function baseName(p: string): string {
  const trimmed = p.replace(/[\\/]+$/, '')
  const seg = trimmed.split(/[\\/]/).pop()
  return seg || trimmed
}

function toSummary(s: {
  sessionId: string
  summary?: string
  customTitle?: string
  firstPrompt?: string
  cwd?: string
  gitBranch?: string
  tag?: string
  archived?: boolean
  lastModified: number
  createdAt?: number
  fileSize?: number
}): SessionSummary {
  const title = s.customTitle || s.summary || s.firstPrompt || '(未命名会话)'
  return {
    sessionId: s.sessionId,
    title: title.length > 120 ? title.slice(0, 120) + '…' : title,
    summary: s.summary,
    customTitle: s.customTitle,
    firstPrompt: s.firstPrompt,
    cwd: s.cwd,
    gitBranch: s.gitBranch,
    tag: s.tag,
    archived: s.archived,
    lastModified: s.lastModified,
    createdAt: s.createdAt,
    fileSize: s.fileSize
  }
}

/** 读取 `~/.claude.json` 里的项目列表（终端/其他入口登记过的目录） */
async function readRegisteredProjects(): Promise<string[]> {
  try {
    const raw = await readFile(path.join(os.homedir(), '.claude.json'), 'utf8')
    const j = JSON.parse(raw) as { projects?: Record<string, unknown> }
    return Object.keys(j.projects ?? {})
  } catch {
    return []
  }
}

/** 会话元信息缓存：jsonl 绝对路径 → {mtimeMs, size, cwd, parentSessionId}（SDK 摘要里 cwd 可能缺失，fork 关系只在转录里） */
const sessionMetaCache = new Map<
  string,
  { mtimeMs: number; size: number; cwd: string | null; parentSessionId: string | null }
>()

/** 读文件头多少字节找 cwd / forkedFrom（不整读大 jsonl） */
const HEAD_META_BYTES = 128 * 1024
const SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * 从 jsonl 文件头提取 cwd 与 fork 父会话：
 * - cwd：与 firstLineCwd 同款正则 / JSON 解码；
 * - parentSessionId：SDK forkSession 在复制的每条记录里写的 `forkedFrom.sessionId`。
 */
async function readHeadMeta(file: string): Promise<{ cwd: string | null; parentSessionId: string | null }> {
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(file, 'r')
    const buf = Buffer.alloc(HEAD_META_BYTES)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const text = buf.subarray(0, bytesRead).toString('utf8')
    let cwd: string | null = null
    const cm = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)
    if (cm) {
      try {
        cwd = JSON.parse(`"${cm[1]}"`) as string
      } catch {
        /* 非法转义忽略 */
      }
    }
    const pm = /"forkedFrom"\s*:\s*\{[^{}]*?"sessionId"\s*:\s*"([0-9a-fA-F-]{36})"/.exec(text)
    const parentSessionId = pm && SESSION_UUID_RE.test(pm[1]) ? pm[1] : null
    return { cwd, parentSessionId }
  } catch {
    return { cwd: null, parentSessionId: null }
  } finally {
    await fh?.close().catch(() => undefined)
  }
}

/**
 * 扫描 ~/.claude/projects/<目录>/*.jsonl 的文件头元信息，返回 sessionId → cwd / fork 父会话。
 * SDK 的 listSessions 对一部分会话（较老的 / 别的入口建的）不给 cwd，不补的话
 * 这些会话会被归到「(未知项目)」；fork 关系（forkedFrom）SDK 摘要里也没有，只能读转录头。
 */
async function sessionMetaIndex(): Promise<{ cwd: Map<string, string>; parent: Map<string, string> }> {
  const cwdOut = new Map<string, string>()
  const parentOut = new Map<string, string>()
  const root = path.join(os.homedir(), '.claude', 'projects')
  let dirs: Dirent[]
  try {
    dirs = await readdir(root, { withFileTypes: true })
  } catch {
    return { cwd: cwdOut, parent: parentOut }
  }
  const dirCwd = await dirCwdMap()
  for (const d of dirs) {
    if (!d.isDirectory()) continue
    const full = path.join(root, d.name)
    const files = await readdir(full).catch(() => [] as string[])
    for (const f of files) {
      if (!f.endsWith('.jsonl')) continue
      const file = path.join(full, f)
      const st = await stat(file).catch(() => null)
      if (!st) continue
      const cached = sessionMetaCache.get(file)
      let meta: { mtimeMs: number; size: number; cwd: string | null; parentSessionId: string | null }
      if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
        meta = cached
      } else {
        const head = await readHeadMeta(file)
        // 1) 文件头（便宜）；2) 有些文件开头被截断/填 0，整文件找 "cwd"；3) 目录名对照已登记项目
        const cwd = head.cwd ?? (await scanFileCwd(file)) ?? dirCwd.get(d.name) ?? null
        meta = { mtimeMs: st.mtimeMs, size: st.size, cwd, parentSessionId: head.parentSessionId }
        sessionMetaCache.set(file, meta)
      }
      const id = f.slice(0, -'.jsonl'.length)
      if (meta.cwd) cwdOut.set(id, meta.cwd)
      if (meta.parentSessionId && meta.parentSessionId !== id) parentOut.set(id, meta.parentSessionId)
    }
  }
  return { cwd: cwdOut, parent: parentOut }
}

/** 在整份 jsonl 里找第一个 "cwd" 字段（首行被截断/开头有 0 字节时的兜底；结果仍走 mtime 缓存） */
export async function scanFileCwd(file: string): Promise<string | null> {
  try {
    const text = await readFile(file, 'utf8')
    const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(text)
    return m ? (JSON.parse(`"${m[1]}"`) as string) : null
  } catch {
    return null
  }
}

/** ~/.claude/projects 下的目录名 ← 已登记项目的 cwd（目录名编码：非字母数字 → '-'） */
async function dirCwdMap(): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  for (const raw of await readRegisteredProjects()) {
    const cwd = process.platform === 'win32' ? raw.split('/').join('\\') : raw
    out.set(encodeProjectDirName(cwd), cwd)
    out.set(encodeProjectDirName(raw), cwd)
  }
  return out
}

export async function listProjectSessions(opts?: {
  limit?: number
  offset?: number
}): Promise<SessionListResult> {
  const limit = opts?.limit && opts.limit > 0 ? opts.limit : DEFAULT_LIMIT
  const offset = opts?.offset && opts.offset > 0 ? opts.offset : 0

  // includeProgrammatic 必须为 true：否则看不到桌面端自己建的 sdk-cli 会话（见 PLAN §10.1）
  const sessions = await listSessions({
    limit: limit + 1,
    offset,
    includeWorktrees: false,
    includeProgrammatic: true
  })
  const hasMore = sessions.length > limit
  const page = hasMore ? sessions.slice(0, limit) : sessions
  // 补全 SDK 摘要里缺失的 cwd（回查 jsonl 文件头），并读取 fork 父会话；否则 cwd 缺失的会话会掉进「(未知项目)」
  const meta = page.length ? await sessionMetaIndex() : { cwd: new Map<string, string>(), parent: new Map<string, string>() }

  const groups = new Map<string, ProjectGroup>()
  for (const s of page) {
    const cwd = s.cwd || meta.cwd.get(s.sessionId) || '(未知项目)'
    // 分组键统一归一化：大小写 / 正反斜杠 / 末尾斜杠都视为同一个项目
    const key = normCwd(cwd)
    let g = groups.get(key)
    if (!g) {
      g = { cwd, name: baseName(cwd), sessions: [], lastModified: 0 }
      groups.set(key, g)
    }
    const summary = toSummary(s)
    // 摘要里的 cwd 也要补上：渲染层打开会话时用它作 dir 参数
    if (!summary.cwd) summary.cwd = cwd
    const parentSessionId = meta.parent.get(s.sessionId)
    if (parentSessionId) summary.parentSessionId = parentSessionId
    g.sessions.push(summary)
    g.lastModified = Math.max(g.lastModified, summary.lastModified)
  }

  // 第一页附带「已登记但当前无会话」的项目，避免空项目在侧栏消失
  if (offset === 0) {
    for (const raw of await readRegisteredProjects()) {
      const dir = process.platform === 'win32' ? raw.split('/').join('\\') : raw
      const key = normCwd(dir)
      if (!groups.has(key)) {
        groups.set(key, { cwd: dir, name: baseName(dir), sessions: [], lastModified: 0 })
      }
    }
  }

  const projects = [...groups.values()].sort((a, b) => b.lastModified - a.lastModified)
  for (const p of projects) {
    p.sessions.sort((a, b) => b.lastModified - a.lastModified)
  }
  return { projects, total: page.length, limit, offset, hasMore }
}

function blockText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    return content
      .map((c) => {
        if (typeof c === 'string') return c
        if (c && typeof c === 'object') {
          const o = c as Record<string, unknown>
          if (typeof o.text === 'string') return o.text
        }
        return ''
      })
      .filter(Boolean)
      .join('\n')
  }
  return content == null ? '' : String(content)
}

function previewOf(content: unknown): string {
  const text = blockText(content).replace(/\s+/g, ' ').trim()
  return text.length > 400 ? text.slice(0, 400) + '…' : text
}

/**
 * 把 SDK 的会话消息映射成渲染用的 ChatItem[]：
 *  - 用户文本 → user
 *  - 助手 text / thinking → 合并进同一条 assistant（同一 message.id 连续片段合并）
 *  - tool_use → tool 卡片；tool_result 回填到对应 callId
 */
/** 把 SDK 会话消息映射成 ChatItem[]（主会话与子代理共用；外部文件同步也复用） */
export function mapSessionMessages(messages: SessionMessage[], summaries = false): ChatItem[] {

  const items: ChatItem[] = []
  let seq = 0
  const nextId = (): number => ++seq
  let lastAssistant: Extract<ChatItem, { kind: 'assistant' }> | null = null
  let lastMessageId = ''
  const toolIndex = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()

  // SDK splits a single model response into blocks carrying the same message ID and usage.
  // input 记「含缓存」的 prompt 侧总量（input + 缓存读 + 缓存写），缓存桶另存，供回复下方的消耗明细用。
  const usage = new Map<string, { input: number; output: number; cacheRead: number; cacheWrite: number; stopReason?: string }>()
  let started = false, start = NaN, end = NaN, stop = ''
  const finishTurn = (): void => {
    if (!summaries || !started || !stop || stop === 'tool_use') return
    const complete = stop === 'end_turn' || stop === 'stop_sequence'
    const totals = [...usage.values()]
    const sum = (pick: (u: { input: number; output: number; cacheRead: number; cacheWrite: number }) => number): number | undefined =>
      totals.length ? totals.reduce((n, u) => n + pick(u), 0) : undefined
    const calls = totals.map((u) => ({
      inputTokens: u.input,
      outputTokens: u.output,
      cacheReadTokens: u.cacheRead,
      cacheWriteTokens: u.cacheWrite,
      stopReason: u.stopReason
    }))
    items.push({
      kind: 'result', id: nextId(), text: complete ? '回合结束' : '回合停止 · ' + stop, isError: !complete,
      metrics: {
        history: true,
        durationMs: end > start ? end - start : undefined,
        inputTokens: sum((u) => u.input),
        outputTokens: sum((u) => u.output),
        cacheReadTokens: sum((u) => u.cacheRead),
        cacheWriteTokens: sum((u) => u.cacheWrite),
        numTurns: totals.length || undefined,
        stopReason: stop || undefined,
        calls: calls.length ? calls : undefined
      }
    })
  }
  function beginTurn(timestamp: number): void {
    finishTurn()
    started = true
    start = timestamp
    stop = ''
    end = NaN
    usage.clear()
  }
  let previous: string | undefined
  for (const m of messages) {
    const before = previous
    previous = m.uuid
    const timestamp = Date.parse((m as SessionMessage & { timestamp?: string }).timestamp ?? '')
    const raw = m.message as Record<string, unknown> | string | undefined
    const content = typeof raw === 'string' ? raw : (raw?.content as unknown)
    const messageId = typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as { id: string }).id
      : ''

    if (m.type === 'system' && isCompactBoundary(m)) {
      const meta = compactMetaFrom(m) ?? {}
      items.push({
        kind: 'compact',
        id: nextId(),
        trigger: meta.trigger,
        preTokens: meta.preTokens,
        postTokens: meta.postTokens,
        durationMs: meta.durationMs
      })
      continue
    }

    if (m.type === 'user') {
      if (isCompactSummaryRecord(m)) {
        let text = ''
        if (typeof content === 'string') text = content
        else if (Array.isArray(content)) {
          text = (content as Array<Record<string, unknown>>)
            .filter((b) => b && typeof b === 'object' && b.type === 'text' && typeof b.text === 'string')
            .map((b) => b.text as string)
            .join('\n\n')
        }
        text = text.trim()
        if (text) items.push({ kind: 'compactSummary', id: nextId(), text })
        continue
      }
      // 顶层 isMeta 的本地注记 / 命令回显不是用户消息：无论 content 是字符串还是数组块都跳过
      if ((m as { isMeta?: unknown }).isMeta === true) continue
      if (typeof content === 'string') {
        if (isLocalMetaText(content)) continue
        const cmd = parseLocalCommand(content)
        if (cmd) {
          items.push({
            kind: 'notice',
            id: nextId(),
            level: 'info',
            text: `已运行本地命令 ${cmd.name}${cmd.args ? ' ' + cmd.args : ''}`
          })
          continue
        }
        // 本地命令输出：空输出也要跳过（不能漏成 user 气泡把 XML 标签显示出来）
        if (isLocalCommandStdout(content)) {
          const out = parseLocalCommandStdout(content)
          if (out) items.push({ kind: 'notice', id: nextId(), level: 'info', text: out })
          continue
        }
        if (isLocalCommandStderr(content)) {
          const err = parseLocalCommandStderr(content)
          if (err) items.push({ kind: 'notice', id: nextId(), level: 'warn', text: err })
          continue
        }
      }
      const blocks = Array.isArray(content) ? (content as Array<Record<string, unknown>>) : null
      if (blocks) {
        const texts: string[] = []
        for (const b of blocks) {
          if (!b || typeof b !== 'object') continue
          if (b.type === 'tool_result') {
            const key = String(b.tool_use_id ?? '')
            const target = toolIndex.get(key)
            if (target) {
              target.result = previewOf(b.content)
              target.ok = !b.is_error
            }
            continue
          }
          if (b.type === 'text' && typeof b.text === 'string') texts.push(b.text)
        }
        const joined = texts.join('\n\n').trim()
        if (joined || blocks.some(b => b?.type === 'image' || b?.type === 'document')) {
          beginTurn(timestamp)
          items.push({ kind: 'user', id: nextId(), uuid: m.uuid, before, hasFiles: blocks.some(b => b?.type === 'image' || b?.type === 'document'), text: joined || '[附件]' })
          lastAssistant = null
          lastMessageId = ''
        }
      } else {
        const text = blockText(content).trim()
        if (text) {
          beginTurn(timestamp)
          items.push({ kind: 'user', id: nextId(), uuid: m.uuid, before, text })
          lastAssistant = null
          lastMessageId = ''
        }
      }
      continue
    }

    if (m.type === 'assistant') {
      if (summaries && raw && typeof raw === 'object') {
        end = timestamp
        stop = typeof raw.stop_reason === 'string' ? raw.stop_reason : ''
        const u = raw.usage as Record<string, number> | undefined
        const cacheRead = typeof u?.cache_read_input_tokens === 'number' ? u.cache_read_input_tokens : 0
        const cacheWrite = typeof u?.cache_creation_input_tokens === 'number' ? u.cache_creation_input_tokens : 0
        const callStop = typeof raw.stop_reason === 'string' && raw.stop_reason ? raw.stop_reason : undefined
        if (messageId && u && typeof u.input_tokens === 'number' && typeof u.output_tokens === 'number') {
          usage.set(messageId, {
            input: u.input_tokens + cacheRead + cacheWrite,
            output: u.output_tokens,
            cacheRead,
            cacheWrite,
            // 同一条响应分成多个 block 时，stop_reason 往往只在最后一条上 → 保留先看到的非空值
            stopReason: callStop ?? usage.get(messageId)?.stopReason
          })
        }
      }
      const blocks = Array.isArray(content) ? (content as Array<Record<string, unknown>>) : []
      let assistant: Extract<ChatItem, { kind: 'assistant' }> | null = null
      const ensureAssistant = (): Extract<ChatItem, { kind: 'assistant' }> => {
        // 同一 message.id 的连续片段合并到一起（实测消息会被拆成多条 entry）
        if (assistant) return assistant
        if (lastAssistant && messageId && messageId === lastMessageId) {
          assistant = lastAssistant
          return assistant
        }
        const created: Extract<ChatItem, { kind: 'assistant' }> = {
          kind: 'assistant',
          id: nextId(),
          text: '',
          thinking: '',
          ...(m.uuid ? { uuid: m.uuid } : {})
        }
        items.push(created)
        assistant = created
        lastAssistant = created
        lastMessageId = messageId
        return created
      }

      for (const b of blocks) {
        if (!b || typeof b !== 'object') continue
        if (b.type === 'text' && typeof b.text === 'string') {
          const a = ensureAssistant()
          a.text += (a.text ? '\n\n' : '') + b.text
        } else if (b.type === 'thinking' && typeof b.thinking === 'string') {
          const a = ensureAssistant()
          a.thinking += b.thinking
        } else if (b.type === 'tool_use') {
          const item: Extract<ChatItem, { kind: 'tool' }> = {
            kind: 'tool',
            id: nextId(),
            callId: String(b.id ?? ''),
            name: String(b.name ?? 'tool'),
            input: b.input
          }
          items.push(item)
          if (item.callId) toolIndex.set(item.callId, item)
          lastAssistant = null
          lastMessageId = ''
        }
      }
      continue
    }
  }

  finishTurn()
  return items
}

export async function loadSessionItems(ref: SessionRef, withPatches = true): Promise<ChatItem[]> {
  // Load every page so older messages remain searchable and exports are complete.
  async function fetchPages(dir: string | undefined): Promise<SessionMessage[]> {
    const messages: SessionMessage[] = []
    for (;;) {
      const page = await getSessionMessages(ref.sessionId, {
        ...(dir ? { dir } : {}),
        offset: messages.length, limit: HISTORY_LIMIT,
        // 不传时 SDK 默认过滤 system 消息（compact_boundary 等），见 sdk.d.ts
        includeSystemMessages: true
      })
      messages.push(...page)
      if (page.length < HISTORY_LIMIT) break
    }
    return messages
  }
  let messages = await fetchPages(ref.dir)
  // summary.cwd 可能指向不存在的项目目录（jsonl 首行损坏时 sessionCwdIndex 会取到记录里的 cwd
  // 而不是目录对应的 cwd），SDK 找不到目录会返回空且不报错 → 兜底再不带 dir 取一次（SDK 会扫全部项目目录）。
  if (messages.length === 0 && ref.dir) messages = await fetchPages(undefined)
  // SDK 的 getSessionMessages 即使传了 includeSystemMessages，返回的 system 消息也会被归一化掉
  // subtype / compactMetadata（sdk.mjs 的 lE 映射只保留 type/uuid/session_id/message/timestamp），
  // 这里只读回原始 jsonl 的 compact_boundary 行补回字段（其余 system 子类型照旧被忽略）。
  if (messages.some((m) => m.type === 'system')) {
    try {
      const found = await findSessionFiles(ref.sessionId, ref.dir)
      if (found.jsonl) {
        const boundaries = new Map<string, Record<string, unknown>>()
        const rl = createInterface({ input: createReadStream(found.jsonl), crlfDelay: Infinity })
        try {
          for await (const line of rl) {
            if (!line.includes('compact_boundary')) continue
            try {
              const rec = JSON.parse(line) as Record<string, unknown>
              if (rec.type === 'system' && rec.subtype === 'compact_boundary' && typeof rec.uuid === 'string') {
                boundaries.set(rec.uuid, rec)
              }
            } catch {
              /* 截断/损坏行跳过 */
            }
          }
        } finally {
          rl.close()
        }
        if (boundaries.size) {
          messages = messages.map((m) => {
            const rec = m.type === 'system' ? boundaries.get(m.uuid) : undefined
            if (!rec) return m
            return {
              ...m,
              subtype: rec.subtype,
              ...(rec.compactMetadata !== undefined ? { compactMetadata: rec.compactMetadata } : {}),
              ...(rec.compact_metadata !== undefined ? { compact_metadata: rec.compact_metadata } : {})
            } as SessionMessage
          })
        }
      }
    } catch {
      /* 读取失败时退回 SDK 给出的原始消息（不阻塞打开会话） */
    }
  }
  const items = mapSessionMessages(messages, withPatches)
  if (withPatches) {
    const ids = new Set(messages.filter(m => m.type === 'user').map(m => m.uuid))
    // Missing local transcripts must not prevent SDK history from opening.
    await attachRecordedPatches(ref.sessionId, items, ids).catch(() => undefined)
  }
  return items
}

/** 只读文件末尾最多 maxBytes 字节（转录较大时跳过开头，最前面那半行解析失败会被忽略） */
async function readTranscriptTail(file: string, maxBytes: number): Promise<string> {
  const fh = await open(file, 'r')
  try {
    const info = await fh.stat()
    const length = Math.min(info.size, maxBytes)
    if (length <= 0) return ''
    const buf = Buffer.alloc(length)
    await fh.read(buf, 0, length, info.size - length)
    return buf.toString('utf8')
  } finally {
    await fh.close()
  }
}

/**
 * 读历史会话「上一次回合」的用量状态（状态行在重开 CC Go / 打开历史会话时恢复用）：
 * 直接解析转录 jsonl 的末尾（只读、不改任何文件）；modelWindows 由调用方从应用设置（模型 → 窗口缓存）传入。
 */
export async function loadSessionUsage(
  ref: SessionRef,
  modelWindows: Record<string, number> = {}
): Promise<SessionUsage> {
  try {
    const found = await findSessionFiles(ref.sessionId, ref.dir)
    if (!found.jsonl) return {}
    const text = await readTranscriptTail(found.jsonl, TRANSCRIPT_TAIL_BYTES)
    const entries: TranscriptEntry[] = []
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        entries.push(JSON.parse(line) as TranscriptEntry)
      } catch {
        /* 末尾截断的第一行不完整，跳过 */
      }
    }
    return lastTurnUsageFromTranscript(entries, modelWindows)
  } catch {
    return {}
  }
}

/** 三档用量统计的进程内缓存：jsonl 绝对路径 → {mtimeMs, size, scopes} */
const sessionUsageScopesCache = new Map<
  string,
  { mtimeMs: number; size: number; scopes: SessionUsageScopes }
>()

/**
 * 会话级三档用量统计（「最近请求 / 本轮 / 全会话」，对齐 PI-Desktop PR #2949）。
 *
 * 与 loadSessionUsage（只读转录末尾、只要「上一次回合」）不同，这里**顺序读完整条转录**：
 * 全会话累计必须看到所有回合。只跳过「纯工具结果」行（含 "tool_result" 且不含 text/image/document 块）；
 * 带正文的 user 行必须保留（那是回合边界）。末尾截断的半行解析失败直接忽略。只读，不改任何文件。
 *
 * 缓存：以转录绝对路径为 key、文件指纹（mtimeMs + size）校验，未变则直接返回上次结果。
 * 注：modelWindows 只影响 lastTurnUsageFromTranscript 的 contextWindow / model 字段，
 * 而 sessionUsageScopes 只把用量数值折进 UsageScope（不拷 contextWindow / model），
 * 因此 modelWindows 不影响本函数返回值，缓存 key 无需包含它。
 */
export async function loadSessionUsageScopes(
  ref: SessionRef,
  modelWindows: Record<string, number> = {}
): Promise<SessionUsageScopes> {
  try {
    const found = await findSessionFiles(ref.sessionId, ref.dir)
    if (!found.jsonl) {
      // 找不到转录：清掉该会话可能残留的缓存（按文件名后缀匹配）
      const suffix = `${ref.sessionId}.jsonl`
      for (const k of sessionUsageScopesCache.keys()) {
        if (path.basename(k) === suffix) sessionUsageScopesCache.delete(k)
      }
      return {}
    }
    const cacheKey = path.resolve(found.jsonl)
    let info: Awaited<ReturnType<typeof stat>>
    try {
      info = await stat(found.jsonl)
    } catch {
      // stat 失败：该 key 的旧缓存已不可信，清掉后按读取失败返回 {}
      sessionUsageScopesCache.delete(cacheKey)
      return {}
    }
    const cached = sessionUsageScopesCache.get(cacheKey)
    if (cached && cached.mtimeMs === info.mtimeMs && cached.size === info.size) {
      return cached.scopes
    }
    const entries: TranscriptEntry[] = []
    const rl = createInterface({ input: createReadStream(found.jsonl), crlfDelay: Infinity })
    try {
      for await (const line of rl) {
        const trimmed = line.trim()
        if (!trimmed) continue
        // 只跳过「纯工具结果」行（转录里体积最大的那批）：它们既不计入用量，也不构成回合边界。
        // 带正文 / 图片 / 文档块的 user 行必须保留 —— 那是回合边界，缺了「本轮」会把两轮并成一轮。
        if (
          trimmed.includes('"tool_result"') &&
          !trimmed.includes('"type":"text"') &&
          !trimmed.includes('"type":"image"') &&
          !trimmed.includes('"type":"document"')
        ) {
          continue
        }
        try {
          entries.push(JSON.parse(trimmed) as TranscriptEntry)
        } catch {
          /* 末尾截断的不完整行，跳过 */
        }
      }
    } finally {
      rl.close()
    }
    const scopes = sessionUsageScopes(entries, modelWindows)
    sessionUsageScopesCache.set(cacheKey, { mtimeMs: info.mtimeMs, size: info.size, scopes })
    return scopes
  } catch {
    return {}
  }
}

/** M3：列出会话里的子代理 id */
export async function listSubagentIds(ref: SessionRef): Promise<string[]> {
  try {
    return await listSubagents(ref.sessionId, ref.dir ? { dir: ref.dir } : undefined)
  } catch {
    return []
  }
}

/** M3：读取某个子代理的对话（历史会话按需加载） */
export async function loadSubagentItems(ref: SessionRef & { agentId: string }): Promise<ChatItem[]> {
  const messages = await getSubagentMessages(ref.sessionId, ref.agentId, {
    ...(ref.dir ? { dir: ref.dir } : {}),
    limit: HISTORY_LIMIT
  })
  return mapSessionMessages(messages)
}

export async function renameSessionTitle(ref: SessionRef & { title: string }): Promise<MutationResult> {
  try {
    const title = ref.title.trim()
    if (!title) return { ok: false, error: '标题不能为空' }
    await renameSession(ref.sessionId, title, ref.dir ? { dir: ref.dir } : undefined)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}

export async function forkSessionById(ref: SessionRef & { title?: string; upToMessageId?: string }): Promise<ForkResult> {
  try {
    const res = await forkSession(ref.sessionId, {
      upToMessageId: ref.upToMessageId,
      ...(ref.dir ? { dir: ref.dir } : {}),
      ...(ref.title ? { title: ref.title } : {})
    })
    return { ok: true, sessionId: res.sessionId }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}

export async function setSessionArchived(ref: SessionRef & { archived: boolean }): Promise<MutationResult> {
  try {
    const options = ref.dir ? { dir: ref.dir } : undefined
    if (ref.archived) await archiveSession(ref.sessionId, options)
    else await unarchiveSession(ref.sessionId, options)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}

/**
 * 删除单个会话。传入 backupDir 时，删除前先把该会话的磁盘记录（.jsonl + 同名子目录）复制到
 * <backupDir>/deleted-sessions/；复制失败会返回错误、不执行删除。
 */
export async function deleteSessionById(
  ref: SessionRef,
  opts?: { backupDir?: string }
): Promise<SessionDeleteResult> {
  try {
    let backupPath: string | undefined
    if (opts?.backupDir) backupPath = (await backupSessionFiles(ref, opts.backupDir))?.dir
    await deleteSession(ref.sessionId, ref.dir ? { dir: ref.dir } : undefined)
    if (opts?.backupDir && backupPath) {
      await pruneBackups(
        opts.backupDir,
        DELETED_SESSIONS_BACKUP_SUBDIR,
        SESSION_BACKUP_KEEP,
        SESSION_BACKUP_MAX_AGE_DAYS
      )
    }
    return backupPath ? { ok: true, backupPath } : { ok: true }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}

/* --------------------------- 删除项目（M5.3） --------------------------- */

/** 归一化 cwd 用于比较（Windows 下大小写与分隔符不敏感） */
export function normCwd(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? s.toLowerCase() : s
}

/** Claude Code 把 cwd 编码成 ~/.claude/projects 下的目录名：字母数字保留，其余替换为 '-' */
export function encodeProjectDirName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-')
}

/** 读取 .jsonl 首块里的 cwd 字段（不整文件读，避免大文件拖慢） */
export async function firstLineCwd(file: string): Promise<string | null> {
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(file, 'r')
    const buf = Buffer.alloc(16 * 1024)
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0)
    const m = /"cwd"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(buf.subarray(0, bytesRead).toString('utf8'))
    return m ? (JSON.parse(`"${m[1]}"`) as string) : null
  } catch {
    return null
  } finally {
    await fh?.close().catch(() => undefined)
  }
}

/** 找出 ~/.claude/projects 下属于该 cwd 的目录（按 jsonl 里的 cwd 校验，避免编码冲突误删） */
async function findProjectDirs(cwd: string): Promise<string[]> {
  const root = path.join(os.homedir(), '.claude', 'projects')
  const target = normCwd(cwd)
  const encoded = encodeProjectDirName(cwd)
  let entries: Dirent[]
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch {
    return []
  }
  const found: string[] = []
  for (const e of entries) {
    if (!e.isDirectory()) continue
    const full = path.join(root, e.name)
    const jsonls = (await readdir(full).catch(() => [] as string[])).filter((f) => f.endsWith('.jsonl'))
    if (!jsonls.length) {
      if (e.name === encoded) found.push(full)
      continue
    }
    // 扫描该目录全部 jsonl（不能只看前几个：前几个首行读不出 cwd 时会漏掉整个目录）
    let matched = false
    let anyReadable = false
    for (const j of jsonls) {
      const c = await firstLineCwd(path.join(full, j))
      if (!c) continue
      anyReadable = true
      if (normCwd(c) === target) {
        matched = true
        break
      }
    }
    // 只要读到过可读 cwd 且都不等于目标就不认领（防止编码目录名冲突误删）；
    // 全部读不出 cwd（首行损坏等）时，仅按编码目录名等于目标认领
    if (matched || (!anyReadable && e.name === encoded)) found.push(full)
  }
  return found
}

/** 从 ~/.claude.json 的 projects 里移除该项目（写前备份，原子替换） */
async function removeRegisteredProject(
  cwd: string,
  backupDir?: string
): Promise<{ removed: boolean; backup?: string }> {
  const file = path.join(os.homedir(), '.claude.json')
  const raw = await readFile(file, 'utf8').catch(() => '')
  if (!raw) return { removed: false }
  let j: Record<string, unknown>
  try {
    j = JSON.parse(raw) as Record<string, unknown>
  } catch {
    throw new Error('~/.claude.json 解析失败，未做任何修改')
  }
  const projects = j.projects
  if (!projects || typeof projects !== 'object' || Array.isArray(projects)) return { removed: false }
  const map = projects as Record<string, unknown>
  const target = normCwd(cwd)
  const keys = Object.keys(map).filter((k) => normCwd(k) === target)
  if (!keys.length) return { removed: false }
  let backup: string | undefined
  if (backupDir) {
    try {
      await mkdir(backupDir, { recursive: true })
      backup = path.join(backupDir, `claude-json-${Date.now()}.bak.json`)
      await writeFile(backup, raw, 'utf8')
    } catch {
      backup = undefined
    }
  }
  for (const k of keys) delete map[k]
  const tmp = `${file}.cc-go.tmp`
  await writeFile(tmp, JSON.stringify(j, null, 2), 'utf8')
  await rename(tmp, file)
  return { removed: true, backup }
}

/** 删除项目时：会话记录（~/.claude/projects/<项目>）的备份放在 <backupDir>/deleted-projects/ 下 */
export const DELETED_PROJECTS_BACKUP_SUBDIR = 'deleted-projects'
/** 会话备份保留策略：最多留最近 10 份，且最久 30 天 */
export const PROJECT_BACKUP_KEEP = 10
export const PROJECT_BACKUP_MAX_AGE_DAYS = 30

/** 删除单个会话时：会话记录的备份放在 <backupDir>/deleted-sessions/ 下 */
export const DELETED_SESSIONS_BACKUP_SUBDIR = 'deleted-sessions'
/** 单会话备份保留策略：最多留最近 20 份，且最久 30 天 */
export const SESSION_BACKUP_KEEP = 20
export const SESSION_BACKUP_MAX_AGE_DAYS = 30

function backupStamp(d: Date): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * 把 ~/.claude/projects/<项目> 目录整体复制到 <backupDir>/deleted-projects/。
 * 任何一步失败都直接抛错 —— 调用方据此放弃删除（宁可不删，也不丢对话）。
 */
async function backupProjectDirs(dirs: string[], backupDir: string, stamp: string): Promise<string[]> {
  const destRoot = path.join(backupDir, DELETED_PROJECTS_BACKUP_SUBDIR)
  await mkdir(destRoot, { recursive: true })
  const out: string[] = []
  for (const d of dirs) {
    const dest = path.join(destRoot, `${path.basename(d)}-${stamp}`)
    await cp(d, dest, { recursive: true, force: true })
    out.push(dest)
  }
  return out
}

/** 清理过期的备份目录：只留最近 keep 份、且不超过 maxAgeDays 天 */
async function pruneBackups(
  backupDir: string,
  subdir: string,
  keep: number,
  maxAgeDays: number
): Promise<void> {
  try {
    const destRoot = path.join(backupDir, subdir)
    const ents = await readdir(destRoot, { withFileTypes: true })
    const items: Array<{ full: string; name: string; mtime: number }> = []
    for (const e of ents) {
      if (!e.isDirectory()) continue
      const full = path.join(destRoot, e.name)
      const st = await stat(full).catch(() => null)
      items.push({ full, name: e.name, mtime: st?.mtimeMs ?? 0 })
    }
    // 新的在前：先按 mtime 倒序（同一秒内再按名字倒序）
    items.sort((a, b) => b.mtime - a.mtime || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
    const now = Date.now()
    const maxAge = maxAgeDays * 24 * 60 * 60 * 1000
    for (let i = 0; i < items.length; i++) {
      if (i >= keep || now - items[i].mtime > maxAge) {
        await rm(items[i].full, { recursive: true, force: true }).catch(() => {})
      }
    }
  } catch {
    /* 清理失败不影响删除结果 */
  }
}

/**
 * 在 ~/.claude/projects 下定位某个会话的磁盘记录：
 *   <项目目录>/<sessionId>.jsonl（对话正文）+ <项目目录>/<sessionId>/（工具产物、子代理）
 * 先看 ref.dir 编码出的目录，找不到再扫其余项目目录；只认 projects 之内的路径。
 */
export async function findSessionFiles(
  sessionId: string,
  dir?: string
): Promise<{ jsonl?: string; subdir?: string; projectDir?: string }> {
  if (!sessionId) return {}
  const root = path.resolve(os.homedir(), '.claude', 'projects')
  const names: string[] = []
  if (dir) names.push(encodeProjectDirName(dir))
  for (const e of await readdir(root, { withFileTypes: true }).catch(() => [] as Dirent[])) {
    if (e.isDirectory() && !names.includes(e.name)) names.push(e.name)
  }
  for (const name of names) {
    const base = path.resolve(root, name)
    if (!base.startsWith(root + path.sep)) continue
    const jsonl = path.join(base, `${sessionId}.jsonl`)
    const subdir = path.join(base, sessionId)
    const hasJsonl = await stat(jsonl).then((s) => s.isFile()).catch(() => false)
    const hasSubdir = await stat(subdir).then((s) => s.isDirectory()).catch(() => false)
    if (hasJsonl || hasSubdir) {
      return {
        jsonl: hasJsonl ? jsonl : undefined,
        subdir: hasSubdir ? subdir : undefined,
        projectDir: base
      }
    }
  }
  return {}
}

/**
 * 删除单个会话前，把它的磁盘记录复制到 <backupDir>/deleted-sessions/<项目目录名>-<sessionId 前 8 位>-<时间戳>/。
 * 任何一步失败都抛错 —— 调用方据此放弃删除（宁可不删，也不丢对话）。
 * 磁盘上找不到记录时返回 null（没有可备份的东西）。
 */
async function backupSessionFiles(
  ref: SessionRef,
  backupDir: string
): Promise<{ dir: string; files: number } | null> {
  const found = await findSessionFiles(ref.sessionId, ref.dir)
  if (!found.jsonl && !found.subdir) return null
  const destRoot = path.join(backupDir, DELETED_SESSIONS_BACKUP_SUBDIR)
  await mkdir(destRoot, { recursive: true })
  const label = `${path.basename(found.projectDir ?? 'project')}-${ref.sessionId.slice(0, 8)}-${backupStamp(new Date())}`
  const dest = path.join(destRoot, label)
  await mkdir(dest, { recursive: true })
  if (found.jsonl) await cp(found.jsonl, path.join(dest, path.basename(found.jsonl)), { force: true })
  if (found.subdir) await cp(found.subdir, path.join(dest, ref.sessionId), { recursive: true, force: true })
  return { dir: dest, files: (found.jsonl ? 1 : 0) + (found.subdir ? 1 : 0) }
}

/* ----------------- 已删除会话的备份：列表 + 恢复（GUI 恢复入口） ----------------- */

/** 备份目录名：<项目目录名>-<sessionId 前 8 位>-<YYYYMMDD-HHMMSS> */
const SESSION_BACKUP_NAME_RE = /^(.*)-([0-9a-fA-F]{8})-(\d{8}-\d{6})$/

/** 从备份目录名解析出项目目录名与备份时间；名字不合规则返回 null */
export function parseSessionBackupName(
  name: string
): { projectDir: string; sessionPrefix: string; deletedAt: number } | null {
  const m = SESSION_BACKUP_NAME_RE.exec(name)
  if (!m) return null
  const stamp = m[3]
  const d = new Date(
    Number(stamp.slice(0, 4)),
    Number(stamp.slice(4, 6)) - 1,
    Number(stamp.slice(6, 8)),
    Number(stamp.slice(9, 11)),
    Number(stamp.slice(11, 13)),
    Number(stamp.slice(13, 15))
  )
  const ms = d.getTime()
  return { projectDir: m[1], sessionPrefix: m[2], deletedAt: Number.isFinite(ms) ? ms : 0 }
}

/** 解析 JSON 字符串字面量内容（标题里的引号/反斜杠是转义过的） */
function decodeJsonStringBody(raw: string): string {
  try {
    return JSON.parse(`"${raw}"`) as string
  } catch {
    return raw
  }
}

/**
 * 从会话转录里取标题：custom-title（重命名过）优先，其次 ai-title。
 * 只读头尾各 256KB，避免大文件整读拖慢设置页。
 */
async function readTranscriptTitle(file: string): Promise<string> {
  if (!file) return ''
  let fh: Awaited<ReturnType<typeof open>> | null = null
  try {
    fh = await open(file, 'r')
    const size = (await fh.stat()).size
    const WIN = 256 * 1024
    const chunks: Buffer[] = []
    if (size <= WIN * 2) {
      const buf = Buffer.alloc(size)
      await fh.read(buf, 0, size, 0)
      chunks.push(buf)
    } else {
      const head = Buffer.alloc(WIN)
      const tail = Buffer.alloc(WIN)
      await fh.read(head, 0, WIN, 0)
      await fh.read(tail, 0, WIN, size - WIN)
      chunks.push(head, tail)
    }
    const text = Buffer.concat(chunks).toString('utf8')
    const pick = (re: RegExp): string => {
      const all = [...text.matchAll(re)]
      return all.length ? decodeJsonStringBody(all[all.length - 1][1]) : ''
    }
    const custom = pick(/"customTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g)
    if (custom) return custom.trim()
    const ai = pick(/"aiTitle"\s*:\s*"((?:[^"\\]|\\.)*)"/g)
    if (ai) return ai.trim()
    const summary = pick(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)"/g)
    return summary.trim()
  } catch {
    return ''
  } finally {
    await fh?.close().catch(() => undefined)
  }
}

/** 备份里 jsonl 的会话 ID（文件名去掉 .jsonl）；没有 jsonl 时退回同名子目录名 */
function backupSessionId(ents: Dirent[]): { sessionId: string; jsonl?: string; subdir?: string } {
  const jsonl = ents.find((e) => e.isFile() && e.name.endsWith('.jsonl'))?.name
  const id = jsonl ? jsonl.slice(0, -'.jsonl'.length) : ''
  const subdir = ents.find((e) => e.isDirectory() && (id ? e.name === id : true))?.name
  return { sessionId: id || (subdir ?? ''), jsonl, subdir }
}

/**
 * 列出 <backupDir>/deleted-sessions 下可恢复的备份（新的在前）。
 * 目录不存在 / 备份里认不出会话时返回空数组，不抛错。
 */
export async function listDeletedSessionBackups(backupDir: string): Promise<DeletedSessionBackup[]> {
  const root = path.join(backupDir, DELETED_SESSIONS_BACKUP_SUBDIR)
  const projectsRoot = path.resolve(os.homedir(), '.claude', 'projects')
  const ents = await readdir(root, { withFileTypes: true }).catch(() => [] as Dirent[])
  const out: DeletedSessionBackup[] = []
  for (const e of ents) {
    if (!e.isDirectory()) continue
    const dir = path.join(root, e.name)
    const files = await readdir(dir, { withFileTypes: true }).catch(() => [] as Dirent[])
    const { sessionId, jsonl } = backupSessionId(files)
    if (!sessionId) continue
    const jsonlPath = jsonl ? path.join(dir, jsonl) : ''
    const parsed = parseSessionBackupName(e.name)
    let projectDir = parsed?.projectDir ?? ''
    if (!projectDir && jsonlPath) {
      const cwd = await firstLineCwd(jsonlPath)
      if (cwd) projectDir = encodeProjectDirName(cwd)
    }
    const st = jsonlPath ? await stat(jsonlPath).catch(() => null) : null
    const title = jsonlPath ? (await readTranscriptTitle(jsonlPath)).slice(0, 200) : ''
    const dirStat = await stat(dir).catch(() => null)
    const restored =
      !!projectDir &&
      (await stat(path.join(projectsRoot, projectDir, `${sessionId}.jsonl`))
        .then((s) => s.isFile())
        .catch(() => false))
    out.push({
      name: e.name,
      sessionId,
      projectDir,
      deletedAt: parsed?.deletedAt || dirStat?.mtimeMs || 0,
      title,
      bytes: st?.size ?? 0,
      restored
    })
  }
  out.sort((a, b) => b.deletedAt - a.deletedAt || (a.name < b.name ? 1 : a.name > b.name ? -1 : 0))
  return out
}

/**
 * 把一份「已删除会话」的备份恢复回 ~/.claude/projects/<项目>/：
 * 复制 <sessionId>.jsonl 与同名子目录（工具产物 / 子代理）。
 * 只允许写 ~/.claude/projects 之内的路径；目标已有同名 jsonl 时报错、不覆盖。
 */
export async function restoreDeletedSessionBackup(
  backupDir: string,
  name: string
): Promise<SessionRestoreResult> {
  try {
    if (!name || name !== path.basename(name)) throw new Error('备份名称不合法')
    const root = path.resolve(backupDir, DELETED_SESSIONS_BACKUP_SUBDIR)
    const src = path.resolve(root, name)
    if (!src.startsWith(root + path.sep)) throw new Error('拒绝访问 deleted-sessions 之外的路径')
    const st = await stat(src).catch(() => null)
    if (!st?.isDirectory()) throw new Error('备份已不存在（可能已被清理策略删除）')
    const files = await readdir(src, { withFileTypes: true })
    const { sessionId, jsonl, subdir } = backupSessionId(files)
    if (!sessionId || (!jsonl && !subdir)) throw new Error('备份里没有可恢复的会话记录')
    const parsed = parseSessionBackupName(name)
    let projectDir = parsed?.projectDir ?? ''
    if (!projectDir && jsonl) {
      const cwd = await firstLineCwd(path.join(src, jsonl))
      if (cwd) projectDir = encodeProjectDirName(cwd)
    }
    if (!projectDir) throw new Error('无法确定该会话原本的项目目录，未做恢复')
    const projectsRoot = path.resolve(os.homedir(), '.claude', 'projects')
    const targetDir = path.resolve(projectsRoot, projectDir)
    if (!targetDir.startsWith(projectsRoot + path.sep)) {
      throw new Error('目标目录不在 ~/.claude/projects 之内，未做恢复')
    }
    const targetJsonl = path.join(targetDir, `${sessionId}.jsonl`)
    if (jsonl) {
      const exists = await stat(targetJsonl)
        .then((s) => s.isFile())
        .catch(() => false)
      if (exists) throw new Error('该会话已经在会话列表里，无需重复恢复')
    }
    await mkdir(targetDir, { recursive: true })
    if (jsonl) await cp(path.join(src, jsonl), targetJsonl, { force: false })
    if (subdir) {
      await cp(path.join(src, subdir), path.join(targetDir, sessionId), { recursive: true, force: true })
    }
    return { ok: true, sessionId, projectDir, path: targetJsonl }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}
/**
 * 删除整个项目：
 *  1. 删除 ~/.claude/projects/<项目> 下的会话记录目录（含子目录、项目记忆）；
 *  2. 从 ~/.claude.json 的 projects 里移除该项目；
 *  3. **不**删除项目在磁盘上的源码目录。
 * 目录归属按 jsonl 里的 cwd 校验，且只允许删除 ~/.claude/projects 之内的路径。
 * 传入 backupDir 时，删除前先把会话记录目录整体复制到 <backupDir>/deleted-projects/；
 * 复制失败会直接返回错误、不执行删除。
 */
export async function deleteProjectByCwd(
  cwd: string,
  opts?: { backupDir?: string }
): Promise<ProjectDeleteResult> {
  try {
    if (!cwd || cwd === '(未知项目)') return { ok: false, error: '该项目没有对应的本地目录，无法删除' }
    const root = path.resolve(os.homedir(), '.claude', 'projects')
    const dirs = await findProjectDirs(cwd)
    for (const d of dirs) {
      const abs = path.resolve(d)
      if (!abs.startsWith(root + path.sep)) {
        throw new Error(`拒绝删除 ~/.claude/projects 之外的目录：${abs}`)
      }
    }
    // 先备份会话记录目录（backupDir 存在时）；备份失败会抛错 → 直接进 catch，不删任何东西
    const backupPaths: string[] = []
    if (opts?.backupDir && dirs.length) {
      backupPaths.push(...(await backupProjectDirs(dirs, opts.backupDir, backupStamp(new Date()))))
    }
    let removedSessions = 0
    for (const d of dirs) {
      const names = await readdir(d).catch(() => [] as string[])
      removedSessions += names.filter((f) => f.endsWith('.jsonl')).length
      await rm(d, { recursive: true, force: true })
    }
    const reg = await removeRegisteredProject(cwd, opts?.backupDir)
    if (opts?.backupDir && backupPaths.length) {
      await pruneBackups(
        opts.backupDir,
        DELETED_PROJECTS_BACKUP_SUBDIR,
        PROJECT_BACKUP_KEEP,
        PROJECT_BACKUP_MAX_AGE_DAYS
      )
    }
    return {
      ok: true,
      removedSessions,
      removedDirs: dirs.length,
      registryRemoved: reg.removed,
      backupPath: reg.backup,
      backupPaths
    }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}
/** 监听 ~/.claude/projects 的变化（终端里新建/改名/删除会话时侧栏自动刷新） */
export function watchProjects(
  projectsDir: string,
  onChange: () => void
): { dispose: () => void } {
  let watcher: FSWatcher | null = null
  let timer: NodeJS.Timeout | null = null
  let disposed = false

  const fire = (): void => {
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      if (!disposed) onChange()
    }, 400)
  }

  try {
    watcher = watch(projectsDir, { recursive: true }, () => fire())
    watcher.on('error', () => {
      /* 目录被删/权限问题：静默降级，不打断 UI */
    })
  } catch {
    watcher = null
  }

  // 兜底轮询：某些文件系统/网络盘不支持 recursive watch
  const poll = setInterval(fire, 15000)

  return {
    dispose: () => {
      disposed = true
      if (timer) clearTimeout(timer)
      clearInterval(poll)
      try {
        watcher?.close()
      } catch {
        /* 忽略 */
      }
    }
  }
}
