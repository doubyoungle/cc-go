/**
 * Ctrl+K 正文搜索的持久化增量索引（node:sqlite）。
 *
 * - 索引库放在当前用户目录下（~/.claude/cc-go/search-index.sqlite），
 *   切换 HOME / USERPROFILE 时自然隔离，不会读到别的用户的索引。
 * - 每个会话文件按字节偏移增量读取；只处理完整行，末尾未写完的半行留到下次，
 *   文件被截断 / 替换时校验前缀指纹并重建该文件。
 * - SQLite 不可用时由 search.ts 走原有内存缓存降级路径。
 */
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, rmSync } from 'node:fs'
import { open, readdir, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SessionSearchHit } from '../shared/types'

export interface SearchHit extends SessionSearchHit {
  messageUuid?: string
  role?: 'user' | 'assistant'
  timestamp?: string
  score?: number
}

export interface ParsedSearchMessage {
  messageUuid?: string
  role: 'user' | 'assistant'
  timestamp?: string
  body: string
}

export interface SearchMatch {
  sessionId: string
  message: ParsedSearchMessage
}

interface SqliteStatement {
  run(...params: unknown[]): unknown
  get(...params: unknown[]): Record<string, unknown> | undefined
  all(...params: unknown[]): Record<string, unknown>[]
}

interface SqliteDatabase {
  exec(sql: string): void
  prepare(sql: string): SqliteStatement
  close(): void
}

interface SqliteModule {
  DatabaseSync: new (dbPath: string) => SqliteDatabase
}

interface FileRow {
  path: string
  session_id: string
  size: number
  mtime_ms: number
  ino: string
  offset: number
  head_hash: string
  tail_hash: string
}

interface SyncStatements {
  ensureFile: SqliteStatement
  deleteMessages: SqliteStatement
  deletePending: SqliteStatement
  insertMessage: SqliteStatement
  upsertFile: SqliteStatement
}

const SCHEMA_VERSION = 2
const FTS_MIN_QUERY_CHARS = 3
const PREFIX_SAMPLE = 4096
const BEFORE = 35
const AFTER = 70

/** 当前用户的索引库路径（每次调用时取 homedir，测试/多用户之间互不串库） */
export function searchDbPath(): string {
  return path.join(os.homedir(), '.claude', 'cc-go', 'search-index.sqlite')
}

function loadSqlite(): SqliteModule | null {
  try {
    const getBuiltin = (process as unknown as { getBuiltinModule?: (id: string) => unknown }).getBuiltinModule
    if (typeof getBuiltin !== 'function') return null
    const mod = getBuiltin.call(process, 'node:sqlite') as { DatabaseSync?: unknown } | undefined
    if (!mod || typeof mod.DatabaseSync !== 'function') return null
    return mod as unknown as SqliteModule
  } catch {
    return null
  }
}

/** 当前运行时是否可用 node:sqlite（每次实时探测，便于测试注入无 SQLite 降级） */
export function sqliteSearchAvailable(): boolean {
  return loadSqlite() !== null
}

/** 列出所有会话记录文件 */
export async function listSessionFiles(): Promise<string[]> {
  const root = path.join(os.homedir(), '.claude', 'projects')
  const dirs: Dirent[] = await readdir(root, { withFileTypes: true }).catch(() => [] as Dirent[])
  const files: string[] = []
  for (const d of dirs) {
    if (!d.isDirectory()) continue
    const full = path.join(root, d.name)
    for (const f of await readdir(full).catch(() => [] as string[])) {
      if (f.endsWith('.jsonl')) files.push(path.join(full, f))
    }
  }
  files.sort()
  return files
}

/** 从一行 JSONL 里取出可搜索的正文与消息元数据 */
export function parseSearchMessageLine(line: string): ParsedSearchMessage | null {
  const trimmed = line.trim()
  if (!trimmed) return null
  // 解析前先做字符串预过滤，省掉巨型工具结果 / 无关行的 JSON.parse。
  if (
    /"type"\s*:\s*"tool_result"/.test(trimmed) &&
    !/"type"\s*:\s*"(?:text|image|document)"/.test(trimmed)
  ) {
    return null
  }
  if (!trimmed.includes('"user"') && !trimmed.includes('"assistant"')) return null

  let j: Record<string, unknown>
  try {
    j = JSON.parse(trimmed) as Record<string, unknown>
  } catch {
    return null
  }
  if (!j || typeof j !== 'object') return null
  if (j.type !== 'user' && j.type !== 'assistant') return null
  const role: 'user' | 'assistant' = j.type
  const message = j.message as { content?: unknown; id?: unknown } | undefined
  const content = message?.content
  const texts: string[] = []
  if (typeof content === 'string') {
    if (content.trim()) texts.push(content)
  } else if (Array.isArray(content)) {
    for (const block of content) {
      const b = block as { type?: string; text?: unknown }
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) texts.push(b.text)
    }
  }
  if (!texts.length) return null

  const uuid =
    typeof j.uuid === 'string' && j.uuid
      ? j.uuid
      : typeof message?.id === 'string' && message.id
        ? message.id
        : undefined
  const timestamp = typeof j.timestamp === 'string' && j.timestamp ? j.timestamp : undefined
  return {
    role,
    body: texts.join('\n'),
    ...(uuid ? { messageUuid: uuid } : {}),
    ...(timestamp ? { timestamp } : {})
  }
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0
  let count = 0
  let from = 0
  for (;;) {
    const at = haystack.indexOf(needle, from)
    if (at < 0) break
    count++
    from = at + needle.length
  }
  return count
}

function scoreMessage(message: ParsedSearchMessage, bodyLower: string, needleLower: string, rawNeedle: string): number {
  const occ = countOccurrences(bodyLower, needleLower)
  if (!occ) return 0
  const exact = rawNeedle === needleLower ? occ : countOccurrences(message.body, rawNeedle)
  // 命中次数为主；大小写完全一致略加分；用户提问略优先（片段更贴近提问）。
  return occ * 10 + exact * 5 + (message.role === 'user' ? 8 : 0)
}

function makeSnippet(body: string, bodyLower: string, needleLower: string): string {
  const at = bodyLower.indexOf(needleLower)
  if (at < 0) return body.slice(0, BEFORE + AFTER)
  return (
    (at > BEFORE ? '…' : '') +
    body.slice(Math.max(0, at - BEFORE), at + needleLower.length + AFTER)
  )
}

/** 把命中消息按会话汇总、按相关性排序，并选出每个会话的最佳命中消息 */
export function aggregateSearchHits(matches: SearchMatch[], query: string): SearchHit[] {
  const rawNeedle = query.trim()
  const needleLower = rawNeedle.toLowerCase()
  if (!needleLower) return []

  interface Aggregate {
    sessionId: string
    count: number
    score: number
    bestScore: number
    bestMessage: ParsedSearchMessage | null
    bestBodyLower: string
  }
  const grouped = new Map<string, Aggregate>()

  for (const { sessionId, message } of matches) {
    const bodyLower = message.body.toLowerCase()
    if (!bodyLower.includes(needleLower)) continue
    const messageScore = scoreMessage(message, bodyLower, needleLower, rawNeedle)
    let agg = grouped.get(sessionId)
    if (!agg) {
      agg = { sessionId, count: 0, score: 0, bestScore: -1, bestMessage: null, bestBodyLower: '' }
      grouped.set(sessionId, agg)
    }
    agg.count++
    agg.score += messageScore
    if (messageScore > agg.bestScore) {
      agg.bestScore = messageScore
      agg.bestMessage = message
      agg.bestBodyLower = bodyLower
    }
  }

  const hits: SearchHit[] = []
  for (const agg of grouped.values()) {
    const best = agg.bestMessage
    if (!best) continue
    const hit: SearchHit = {
      sessionId: agg.sessionId,
      snippet: makeSnippet(best.body, agg.bestBodyLower, needleLower),
      count: agg.count
    }
    if (best.messageUuid) hit.messageUuid = best.messageUuid
    if (best.role) hit.role = best.role
    if (best.timestamp) hit.timestamp = best.timestamp
    hit.score = agg.score
    hits.push(hit)
  }
  hits.sort(
    (a, b) =>
      (b.score ?? 0) - (a.score ?? 0) ||
      b.count - a.count ||
      a.sessionId.localeCompare(b.sessionId)
  )
  return hits
}

type ScanLineHandler = (line: string, lineStart: number, pending: boolean) => void

/** 从指定字节偏移按完整行读取文件；末尾未换行的半行以 pending=true 回调 */
async function scanFileFrom(file: string, startOffset: number, onLine: ScanLineHandler): Promise<{ offset: number }> {
  const stream = createReadStream(file, { start: startOffset })
  let leftover: Buffer = Buffer.alloc(0)
  let consumed = startOffset
  try {
    for await (const chunk of stream) {
      const bytes = chunk as Buffer
      const buf = leftover.length ? Buffer.concat([leftover, bytes]) : bytes
      let pos = 0
      let nl = buf.indexOf(10, pos)
      while (nl !== -1) {
        const raw = buf.subarray(pos, nl)
        const lineStart = consumed
        consumed += nl - pos + 1
        const line =
          raw.length > 0 && raw[raw.length - 1] === 13
            ? raw.subarray(0, raw.length - 1).toString('utf8')
            : raw.toString('utf8')
        onLine(line, lineStart, false)
        pos = nl + 1
        nl = buf.indexOf(10, pos)
      }
      leftover = pos < buf.length ? Buffer.from(buf.subarray(pos)) : Buffer.alloc(0)
    }
  } catch (err) {
    stream.destroy()
    throw err
  }
  if (leftover.length > 0) {
    const line =
      leftover[leftover.length - 1] === 13
        ? leftover.subarray(0, leftover.length - 1).toString('utf8')
        : leftover.toString('utf8')
    onLine(line, consumed, true)
  }
  return { offset: consumed }
}

/** 无 SQLite 降级路径用：一次性读取文件的全部可搜索消息 */
export async function readMessagesFromFile(file: string): Promise<ParsedSearchMessage[]> {
  const messages: ParsedSearchMessage[] = []
  await scanFileFrom(file, 0, (line) => {
    const message = parseSearchMessageLine(line)
    if (message) messages.push(message)
  })
  return messages
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex')
}

type OpenedFile = Awaited<ReturnType<typeof open>>

async function readExact(fh: OpenedFile, position: number, length: number): Promise<Buffer | null> {
  const buf = Buffer.alloc(length)
  let done = 0
  while (done < length) {
    const { bytesRead } = await fh.read(buf, done, length - done, position + done)
    if (!bytesRead) return null
    done += bytesRead
  }
  return buf
}

async function hashPrefix(file: string, offset: number): Promise<{ head: string; tail: string } | null> {
  if (offset <= 0) return { head: '', tail: '' }
  const length = Math.min(offset, PREFIX_SAMPLE)
  let fh: OpenedFile
  try {
    fh = await open(file, 'r')
  } catch {
    return null
  }
  try {
    const head = await readExact(fh, 0, length)
    const tail = await readExact(fh, offset - length, length)
    if (!head || !tail) return null
    return { head: sha256(head), tail: sha256(tail) }
  } catch {
    return null
  } finally {
    await fh.close().catch(() => {})
  }
}

function schemaObjectExists(db: SqliteDatabase, type: string, name: string): boolean {
  try {
    const row = db
      .prepare('SELECT 1 AS found FROM sqlite_master WHERE type = ? AND name = ?')
      .get(type, name)
    return !!row
  } catch {
    return false
  }
}

function dropFtsTriggers(db: SqliteDatabase): void {
  try {
    db.exec(`
      DROP TRIGGER IF EXISTS messages_fts_ai;
      DROP TRIGGER IF EXISTS messages_fts_ad;
      DROP TRIGGER IF EXISTS messages_fts_au;
    `)
  } catch {
    // ignore cleanup error
  }
}

/**
 * 可选 FTS5 trigram 倒排索引：环境不支持 fts5 / trigram 时返回 false，
 * 查询自动退回 messages 表的 instr 全表扫描。
 * 首次创建 / 版本迁移只 rebuild 一次；之后依赖触发器增量维护。
 */
function ensureFtsSchema(db: SqliteDatabase, previousVersion: number): boolean {
  const hadTable = schemaObjectExists(db, 'table', 'messages_fts')
  const hadTriggers =
    schemaObjectExists(db, 'trigger', 'messages_fts_ai') &&
    schemaObjectExists(db, 'trigger', 'messages_fts_ad') &&
    schemaObjectExists(db, 'trigger', 'messages_fts_au')

  if (hadTable && hadTriggers && previousVersion >= SCHEMA_VERSION) {
    try {
      // 探测 FTS 模块是否仍可用，避免已有表在无 fts5 环境下被查询/触发器误用。
      db.prepare('SELECT rowid FROM messages_fts LIMIT 0')
      return true
    } catch {
      dropFtsTriggers(db)
      return false
    }
  }

  try {
    db.exec('BEGIN IMMEDIATE')
    let committed = false
    try {
      db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
          body_lower,
          content='messages',
          content_rowid='id',
          tokenize='trigram'
        );
        CREATE TRIGGER IF NOT EXISTS messages_fts_ai AFTER INSERT ON messages BEGIN
          INSERT INTO messages_fts(rowid, body_lower) VALUES (new.id, new.body_lower);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_fts_ad AFTER DELETE ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, body_lower) VALUES ('delete', old.id, old.body_lower);
        END;
        CREATE TRIGGER IF NOT EXISTS messages_fts_au AFTER UPDATE OF body_lower ON messages BEGIN
          INSERT INTO messages_fts(messages_fts, rowid, body_lower) VALUES ('delete', old.id, old.body_lower);
          INSERT INTO messages_fts(rowid, body_lower) VALUES (new.id, new.body_lower);
        END;
      `)
      if (!hadTable || !hadTriggers || previousVersion < SCHEMA_VERSION) {
        // 首次创建、旧库升级到 v2、或触发器缺失时重建一次倒排索引。
        db.exec(`INSERT INTO messages_fts(messages_fts) VALUES('rebuild')`)
      }
      db.exec('COMMIT')
      committed = true
    } catch (err) {
      if (!committed) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // ignore rollback error
        }
      }
      throw err
    }
    return true
  } catch {
    // 无 fts5 / trigram 支持：清掉触发器，保留纯 instr 回退路径。
    dropFtsTriggers(db)
    return false
  }
}

function ensureSchema(db: SqliteDatabase): { ftsAvailable: boolean } {
  let version = 0
  try {
    const row = db.prepare('PRAGMA user_version').get()
    version = Number(row?.user_version ?? 0)
  } catch {
    version = 0
  }
  if (version > SCHEMA_VERSION) {
    // 比当前程序更新的索引库：清理后重来，避免误读未知结构。
    dropFtsTriggers(db)
    for (const sql of [
      'DROP TABLE IF EXISTS messages_fts',
      'DROP TABLE IF EXISTS messages',
      'DROP TABLE IF EXISTS files'
    ]) {
      try {
        db.exec(sql)
      } catch {
        // ignore cleanup error
      }
    }
    version = 0
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      path TEXT PRIMARY KEY,
      session_id TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      mtime_ms REAL NOT NULL DEFAULT 0,
      ino TEXT NOT NULL DEFAULT '',
      offset INTEGER NOT NULL DEFAULT 0,
      head_hash TEXT NOT NULL DEFAULT '',
      tail_hash TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      file_path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
      session_id TEXT NOT NULL,
      line_start INTEGER NOT NULL,
      message_uuid TEXT,
      role TEXT NOT NULL,
      timestamp TEXT,
      body TEXT NOT NULL,
      body_lower TEXT NOT NULL,
      pending INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_search_messages_file ON messages(file_path);
    CREATE INDEX IF NOT EXISTS idx_search_messages_session ON messages(session_id);
  `)
  const ftsAvailable = ensureFtsSchema(db, version)
  if (version !== SCHEMA_VERSION) db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
  return { ftsAvailable }
}

function openSearchDb(): { db: SqliteDatabase; ftsAvailable: boolean } | null {
  const sqlite = loadSqlite()
  if (!sqlite) return null
  const dbPath = searchDbPath()
  mkdirSync(path.dirname(dbPath), { recursive: true })
  const db = new sqlite.DatabaseSync(dbPath)
  try {
    db.exec('PRAGMA busy_timeout = 5000')
    db.exec('PRAGMA foreign_keys = ON')
    const { ftsAvailable } = ensureSchema(db)
    return { db, ftsAvailable }
  } catch (err) {
    try {
      db.close()
    } catch {
      // ignore close error
    }
    throw err
  }
}

async function syncSqliteFile(
  db: SqliteDatabase,
  file: string,
  st: { size: number; mtimeMs: number; ino: number },
  existing: FileRow | undefined,
  statements: SyncStatements
): Promise<void> {
  const sessionId = path.basename(file, '.jsonl')
  const ino = String(st.ino ?? '')
  const sameFingerprint =
    !!existing &&
    existing.size === st.size &&
    existing.mtime_ms === st.mtimeMs &&
    (!existing.ino || !ino || existing.ino === ino)
  if (sameFingerprint) return

  let reset = !existing
  let oldOffset = existing ? existing.offset : 0

  if (existing && oldOffset > 0) {
    const inoChanged = !!existing.ino && !!ino && existing.ino !== ino
    if (st.size < oldOffset || inoChanged || st.size <= oldOffset) {
      reset = true
    } else {
      const prefix = await hashPrefix(file, oldOffset)
      if (!prefix || prefix.head !== existing.head_hash || prefix.tail !== existing.tail_hash) {
        reset = true
      }
    }
  }
  if (reset) oldOffset = 0

  db.exec('BEGIN IMMEDIATE')
  let committed = false
  try {
    statements.ensureFile.run(file, sessionId)
    if (reset) statements.deleteMessages.run(file)
    else statements.deletePending.run(file)
    const { offset: newOffset } = await scanFileFrom(file, oldOffset, (line, lineStart, pending) => {
      const message = parseSearchMessageLine(line)
      if (!message) return
      statements.insertMessage.run(
        file,
        sessionId,
        lineStart,
        message.messageUuid ?? null,
        message.role,
        message.timestamp ?? null,
        message.body,
        message.body.toLowerCase(),
        pending ? 1 : 0
      )
    })
    const after = await stat(file)
    if (
      after.size !== st.size ||
      after.mtimeMs !== st.mtimeMs ||
      String(after.ino ?? '') !== ino
    ) {
      throw new Error('search index: file changed while reading')
    }
    const fingerprints = await hashPrefix(file, newOffset)
    if (!fingerprints) throw new Error('search index: unable to fingerprint file')
    statements.upsertFile.run(
      file,
      sessionId,
      st.size,
      st.mtimeMs,
      ino,
      newOffset,
      fingerprints.head,
      fingerprints.tail
    )
    db.exec('COMMIT')
    committed = true
  } catch (err) {
    if (!committed) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore rollback error
      }
    }
    throw err
  }
}

/** 增量同步 SQLite 索引：新增、追加、截断替换、删除清理都在这里完成 */
export async function refreshSqliteSearchIndex(): Promise<void> {
  const opened = openSearchDb()
  if (!opened) throw new Error('node:sqlite unavailable')
  const { db } = opened
  try {
    const statements: SyncStatements = {
      ensureFile: db.prepare('INSERT OR IGNORE INTO files(path, session_id) VALUES (?, ?)'),
      deleteMessages: db.prepare('DELETE FROM messages WHERE file_path = ?'),
      deletePending: db.prepare('DELETE FROM messages WHERE file_path = ? AND pending = 1'),
      insertMessage: db.prepare(
        `INSERT INTO messages(
          file_path, session_id, line_start, message_uuid, role, timestamp, body, body_lower, pending
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ),
      upsertFile: db.prepare(
        `INSERT INTO files(path, session_id, size, mtime_ms, ino, offset, head_hash, tail_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET
           session_id = excluded.session_id,
           size = excluded.size,
           mtime_ms = excluded.mtime_ms,
           ino = excluded.ino,
           offset = excluded.offset,
           head_hash = excluded.head_hash,
           tail_hash = excluded.tail_hash`
      )
    }

    const rows = db
      .prepare('SELECT path, session_id, size, mtime_ms, ino, offset, head_hash, tail_hash FROM files')
      .all() as unknown as FileRow[]
    const existingByPath = new Map<string, FileRow>()
    for (const row of rows) {
      if (row && typeof row.path === 'string') existingByPath.set(row.path, row)
    }

    const files = await listSessionFiles()
    const alive = new Set<string>()
    for (const file of files) {
      const st = await stat(file).catch(() => null)
      if (!st || !st.isFile()) continue
      alive.add(file)
      try {
        await syncSqliteFile(db, file, st, existingByPath.get(file), statements)
      } catch {
        // 单文件读取中断/并发变化：保留旧记录，下次刷新重试。
      }
    }

    db.exec('BEGIN IMMEDIATE')
    try {
      const deleteMessages = db.prepare('DELETE FROM messages WHERE file_path = ?')
      const deleteFile = db.prepare('DELETE FROM files WHERE path = ?')
      for (const p of existingByPath.keys()) {
        if (alive.has(p)) continue
        deleteMessages.run(p)
        deleteFile.run(p)
      }
      db.exec('COMMIT')
    } catch (err) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // ignore rollback error
      }
      throw err
    }
  } finally {
    try {
      db.close()
    } catch {
      // ignore close error
    }
  }
}

/** FTS5 MATCH 查询串按字面量包裹为短语，双引号转义为两个双引号 */
function escapeFtsMatchPhrase(needle: string): string {
  return `"${needle.replace(/"/g, '""')}"`
}

function querySearchRows(
  db: SqliteDatabase,
  needleLower: string,
  ftsAvailable: boolean
): Record<string, unknown>[] {
  if (
    ftsAvailable &&
    Array.from(needleLower).length >= FTS_MIN_QUERY_CHARS &&
    !needleLower.includes('\0')
  ) {
    try {
      // 先用 trigram 倒排拿候选，再用 instr 做精确子串复核，避免任何索引误差。
      return db
        .prepare(
          `SELECT m.session_id, m.message_uuid, m.role, m.timestamp, m.body
           FROM messages_fts
           JOIN messages AS m ON m.id = messages_fts.rowid
           WHERE messages_fts MATCH ?
             AND instr(m.body_lower, ?) > 0
           ORDER BY m.session_id, m.file_path, m.line_start, m.id`
        )
        .all(escapeFtsMatchPhrase(needleLower), needleLower) as unknown as Record<string, unknown>[]
    } catch {
      // FTS 查询异常时退回全表 instr 扫描。
    }
  }
  return db
    .prepare(
      `SELECT session_id, message_uuid, role, timestamp, body
       FROM messages
       WHERE instr(body_lower, ?) > 0
       ORDER BY session_id, file_path, line_start, id`
    )
    .all(needleLower) as unknown as Record<string, unknown>[]
}

/** 在 SQLite 索引中做子串搜索（中文 / 代码标点都按字面量匹配） */
export function querySqliteSearchIndex(query: string): SearchHit[] {
  const rawNeedle = query.trim()
  if (!rawNeedle) return []
  const opened = openSearchDb()
  if (!opened) throw new Error('node:sqlite unavailable')
  const { db, ftsAvailable } = opened
  try {
    const rows = querySearchRows(db, rawNeedle.toLowerCase(), ftsAvailable)
    const matches: SearchMatch[] = []
    for (const row of rows) {
      const sessionId = row.session_id
      const body = row.body
      if (typeof sessionId !== 'string' || typeof body !== 'string') continue
      const role = row.role === 'user' || row.role === 'assistant' ? row.role : 'assistant'
      const message: ParsedSearchMessage = { role, body }
      if (typeof row.message_uuid === 'string' && row.message_uuid) message.messageUuid = row.message_uuid
      if (typeof row.timestamp === 'string' && row.timestamp) message.timestamp = row.timestamp
      matches.push({ sessionId, message })
    }
    return aggregateSearchHits(matches, rawNeedle)
  } finally {
    try {
      db.close()
    } catch {
      // ignore close error
    }
  }
}

/** 测试/诊断用：当前索引里的会话文件数 */
export function sqliteSearchIndexSize(): number {
  const sqlite = loadSqlite()
  if (!sqlite) return 0
  const dbPath = searchDbPath()
  if (!existsSync(dbPath)) return 0
  let db: SqliteDatabase | null = null
  try {
    db = new sqlite.DatabaseSync(dbPath)
    db.exec('PRAGMA busy_timeout = 5000')
    const row = db.prepare('SELECT COUNT(*) AS n FROM files').get()
    return Number(row?.n ?? 0)
  } catch {
    return 0
  } finally {
    try {
      db?.close()
    } catch {
      // ignore close error
    }
  }
}

/** 删除当前用户的持久化索引库（resetSearchIndex 使用） */
export function resetSqliteSearchIndex(): void {
  const dbPath = searchDbPath()
  const remove = () => {
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      try {
        rmSync(dbPath + suffix, { force: true })
      } catch {
        // ignore
      }
    }
  }
  remove()
  if (!existsSync(dbPath)) return
  const sqlite = loadSqlite()
  if (!sqlite) return
  let db: SqliteDatabase | null = null
  try {
    db = new sqlite.DatabaseSync(dbPath)
    db.exec('DELETE FROM messages; DELETE FROM files;')
  } catch {
    // ignore
  } finally {
    try {
      db?.close()
    } catch {
      // ignore
    }
  }
  remove()
}
