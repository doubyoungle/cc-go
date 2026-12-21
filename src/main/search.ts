/**
 * Ctrl+K 正文搜索的主进程索引。
 *
 * 旧做法是渲染层对每个会话各调一次 `sessions:search`，每次还把整份历史全量加载一遍，
 * 会话上百个时每敲一个字就是一轮全盘重读。这里改成：
 *   1. 主进程直接扫 `~/.claude/projects/<项目>/<sessionId>.jsonl`；
 *   2. 每个文件只抽出「可搜索的正文」（用户 / 助手的 text 块，不含思考、工具入参、工具结果）；
 *   3. 抽好的正文按 (mtimeMs, size) 缓存，文件没变就直接复用；
 *   4. 一次 IPC 返回所有会话的命中（sessionId + 首处片段 + 命中消息数）。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import type { Dirent } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { SessionSearchHit } from '../shared/types'

interface CacheEntry {
  mtimeMs: number
  size: number
  texts: string[]
}

const cache = new Map<string, CacheEntry>()

/** 片段窗口：命中点前后各取多少字符 */
const BEFORE = 35
const AFTER = 70
/** 并发读取的文件数 */
const CONCURRENCY = 4

/** 从一行 JSONL 里取出可搜索的正文 */
function textsFromLine(line: string): string[] {
  let j: Record<string, unknown>
  try {
    j = JSON.parse(line) as Record<string, unknown>
  } catch {
    return []
  }
  if (!j || (j.type !== 'user' && j.type !== 'assistant')) return []
  const message = j.message as { content?: unknown } | undefined
  const content = message?.content
  const out: string[] = []
  if (typeof content === 'string') {
    if (content.trim()) out.push(content)
  } else if (Array.isArray(content)) {
    for (const block of content) {
      const b = block as { type?: string; text?: unknown }
      if (b?.type === 'text' && typeof b.text === 'string' && b.text.trim()) out.push(b.text)
    }
  }
  return out
}

/** 取一个文件的正文（带 (mtime, size) 缓存；文件没了就从缓存里删掉） */
async function textsForFile(file: string): Promise<string[]> {
  const st = await stat(file).catch(() => null)
  if (!st) {
    cache.delete(file)
    return []
  }
  const hit = cache.get(file)
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit.texts
  const raw = await readFile(file, 'utf8').catch(() => '')
  const texts: string[] = []
  for (const line of raw.split('\n')) {
    if (line.trim()) texts.push(...textsFromLine(line))
  }
  cache.set(file, { mtimeMs: st.mtimeMs, size: st.size, texts })
  return texts
}

/** 列出所有会话记录文件 */
async function sessionFiles(): Promise<string[]> {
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
  return files
}

/** 搜索所有会话正文，返回命中的会话（sessionId / 片段 / 命中消息数） */
export async function searchAllSessions(query: string): Promise<SessionSearchHit[]> {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const files = await sessionFiles()
  const alive = new Set(files)
  for (const key of [...cache.keys()]) if (!alive.has(key)) cache.delete(key)

  const hits: SessionSearchHit[] = []
  for (let i = 0; i < files.length; i += CONCURRENCY) {
    const batch = await Promise.all(
      files.slice(i, i + CONCURRENCY).map(async (file): Promise<SessionSearchHit | null> => {
        const texts = await textsForFile(file)
        let count = 0
        let snippet = ''
        for (const text of texts) {
          const at = text.toLowerCase().indexOf(needle)
          if (at < 0) continue
          count++
          if (!snippet) {
            snippet =
              (at > BEFORE ? '…' : '') +
              text.slice(Math.max(0, at - BEFORE), at + needle.length + AFTER)
          }
        }
        if (!count) return null
        return { sessionId: path.basename(file, '.jsonl'), snippet, count }
      })
    )
    for (const h of batch) if (h) hits.push(h)
  }
  return hits
}

/** 测试用：当前索引里缓存了多少个会话文件 */
export function searchIndexSize(): number {
  return cache.size
}

/** 测试用：清空索引 */
export function resetSearchIndex(): void {
  cache.clear()
}
