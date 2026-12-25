/**
 * Ctrl+K 正文搜索的主进程入口。
 *
 * 优先使用 node:sqlite 持久化增量索引（见 src/main/searchIndex.ts）：
 *   - 主进程扫 `~/.claude/projects/<项目>/<sessionId>.jsonl`；
 *   - 只索引用户 / 助手的 text 正文，不含思考、工具入参、工具结果；
 *   - 按「文件 + 字节偏移 + mtime/size/前缀指纹」增量更新，删除 / 截断会清理旧记录；
 *   - 索引库按当前用户目录隔离；搜索前会补齐最新变更，返回会话汇总与最佳命中消息字段。
 * 运行时没有 node:sqlite 时，退回旧的内存 (mtime, size) 缓存实现。
 */
import { stat } from 'node:fs/promises'
import path from 'node:path'
import type { SessionSearchHit } from '../shared/types'
import {
  aggregateSearchHits,
  listSessionFiles,
  querySqliteSearchIndex,
  readMessagesFromFile,
  refreshSqliteSearchIndex,
  resetSqliteSearchIndex,
  sqliteSearchAvailable,
  sqliteSearchIndexSize,
  type ParsedSearchMessage,
  type SearchHit,
  type SearchMatch
} from './searchIndex'

export type { SearchHit }

interface CacheEntry {
  mtimeMs: number
  size: number
  messages: ParsedSearchMessage[]
}

const cache = new Map<string, CacheEntry>()

/** 降级路径并发读取的文件数 */
const CONCURRENCY = 2

let refreshInFlight: Promise<void> | null = null
let refreshAgain = false
let lastRefreshBackend: 'sqlite' | 'legacy' = 'legacy'

/** 无 SQLite 降级路径：用 (mtime, size) 缓存扫描所有会话正文 */
async function refreshLegacyIndex(): Promise<void> {
  const files = await listSessionFiles()
  const alive = new Set(files)
  for (const key of [...cache.keys()]) if (!alive.has(key)) cache.delete(key)

  for (let i = 0; i < files.length; i += CONCURRENCY) {
    await Promise.all(
      files.slice(i, i + CONCURRENCY).map(async (file) => {
        const st = await stat(file).catch(() => null)
        if (!st || !st.isFile()) {
          cache.delete(file)
          return
        }
        const hit = cache.get(file)
        if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return
        try {
          const messages = await readMessagesFromFile(file)
          cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, messages })
        } catch {
          // 读取中断：不把半截正文写进缓存，下次刷新重读。
          cache.delete(file)
        }
      })
    )
  }
}

function searchLegacy(query: string): SearchHit[] {
  const needleLower = query.toLowerCase()
  const matches: SearchMatch[] = []
  const entries = [...cache.entries()].sort(([a], [b]) => a.localeCompare(b))
  for (const [file, entry] of entries) {
    const sessionId = path.basename(file, '.jsonl')
    for (const message of entry.messages) {
      if (message.body.toLowerCase().includes(needleLower)) matches.push({ sessionId, message })
    }
  }
  return aggregateSearchHits(matches, query)
}

async function refreshOnce(): Promise<void> {
  if (sqliteSearchAvailable()) {
    try {
      await refreshSqliteSearchIndex()
      lastRefreshBackend = 'sqlite'
      return
    } catch {
      // SQLite 打开 / 写入失败时降级到内存索引。
    }
  }
  lastRefreshBackend = 'legacy'
  await refreshLegacyIndex()
}

/**
 * 后台 / 启动同步索引用：增量扫描并返回一个合并后的刷新 Promise。
 * 刷新进行中再次调用会复用同一个 Promise，并在本轮结束后补跑一次以拿到最新变更。
 */
export function refreshSearchIndex(): Promise<void> {
  if (refreshInFlight) {
    refreshAgain = true
    return refreshInFlight
  }
  const p = (async () => {
    try {
      do {
        refreshAgain = false
        await refreshOnce()
      } while (refreshAgain)
    } finally {
      refreshInFlight = null
    }
  })()
  refreshInFlight = p
  return p
}

/** 搜索所有会话正文，返回命中的会话（sessionId / 片段 / 命中消息数 / 最佳命中的消息字段） */
export async function searchAllSessions(query: string): Promise<SessionSearchHit[]> {
  const trimmed = query.trim()
  if (!trimmed) return []

  const sqliteAvailable = sqliteSearchAvailable()
  // 搜索前保证新鲜：与后台刷新合并，增量补齐；避免调用方自己先手动 refresh。
  await refreshSearchIndex()

  if (sqliteAvailable && lastRefreshBackend === 'sqlite') {
    try {
      return querySqliteSearchIndex(trimmed)
    } catch {
      // 查询失败时退回内存索引；此时 refresh 可能走的是 SQLite，补刷一次内存缓存。
      await refreshLegacyIndex()
      return searchLegacy(trimmed)
    }
  }
  return searchLegacy(trimmed)
}

/** 测试用：当前索引里缓存 / 持久化了多少个会话文件 */
export function searchIndexSize(): number {
  if (sqliteSearchAvailable()) {
    try {
      return sqliteSearchIndexSize()
    } catch {
      // 探测失败按降级路径返回
    }
  }
  return cache.size
}

/** 测试用：清空索引（同时删除当前用户的持久化索引库） */
export function resetSearchIndex(): void {
  cache.clear()
  try {
    resetSqliteSearchIndex()
  } catch {
    // ignore reset error
  }
}
