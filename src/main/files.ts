/**
 * M2 的本地文件能力：`@` 文件联想与附件读取。
 * 只读操作，范围限定在用户选定的工作目录内（附件读取走系统文件选择框，由用户授权）。
 */
import { readdir, readFile, stat } from 'node:fs/promises'
import path from 'node:path'

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.hg',
  '.svn',
  'dist',
  'out',
  'release',
  'build',
  '.next',
  '.nuxt',
  '.venv',
  'venv',
  '__pycache__',
  '.idea',
  '.vscode',
  '.cache',
  'coverage',
  'target'
])

const MAX_VISITED = 6000
const MAX_DEPTH = 6

export interface SearchHit {
  path: string
  name: string
  isDir: boolean
}

/**
 * 在 cwd 下按子串匹配文件路径（大小写不敏感）。
 * 排序：文件名前缀命中 > 文件名包含 > 路径包含；同分按更短路径优先。
 */
export async function searchFiles(cwd: string, query: string, limit = 60): Promise<string[]> {
  const q = query.trim().toLowerCase()
  const hits: SearchHit[] = []
  let visited = 0

  const walk = async (dir: string, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || visited > MAX_VISITED) return
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (visited > MAX_VISITED) return
      visited++
      const full = path.join(dir, entry.name)
      const rel = path.relative(cwd, full).replace(/\\/g, '/')
      const isDir = entry.isDirectory()
      if (isDir && IGNORED_DIRS.has(entry.name)) continue
      if (entry.isDirectory()) {
        const relLower = rel.toLowerCase()
        if (q && relLower.includes(q)) hits.push({ path: rel + '/', name: entry.name, isDir: true })
        await walk(full, depth + 1)
        continue
      }
      if (!q) continue
      const nameLower = entry.name.toLowerCase()
      const relLower = rel.toLowerCase()
      if (nameLower.includes(q) || relLower.includes(q)) hits.push({ path: rel, name: entry.name, isDir: false })
    }
  }

  await walk(cwd, 0)

  const score = (h: SearchHit): number => {
    const name = h.name.toLowerCase()
    if (name.startsWith(q)) return 0
    if (name.includes(q)) return 1
    return 2
  }

  hits.sort((a, b) => {
    const d = score(a) - score(b)
    if (d !== 0) return d
    if (a.isDir !== b.isDir) return a.isDir ? 1 : -1
    if (a.path.length !== b.path.length) return a.path.length - b.path.length
    return a.path.localeCompare(b.path)
  })

  return hits.slice(0, limit).map((h) => h.path)
}

const MEDIA_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf'
}

export const ATTACHMENT_EXTS = Object.keys(MEDIA_TYPES)

/** 读取单个附件并转 base64；超过 12 MB 直接报错（避免把巨大请求塞进 CLI 的 stdio） */
export async function readAttachment(filePath: string): Promise<{
  name: string
  mediaType: string
  dataBase64: string
  sizeBytes: number
} | { error: string }> {
  const ext = path.extname(filePath).toLowerCase()
  const mediaType = MEDIA_TYPES[ext]
  if (!mediaType) return { error: `不支持的扩展名：${ext || '(无)'}` }
  try {
    const info = await stat(filePath)
    if (!info.isFile()) return { error: '不是文件' }
    if (info.size > 12 * 1024 * 1024) return { error: `文件过大（${(info.size / 1048576).toFixed(1)} MB > 12 MB）` }
    const buf = await readFile(filePath)
    return {
      name: path.basename(filePath),
      mediaType,
      dataBase64: buf.toString('base64'),
      sizeBytes: buf.byteLength
    }
  } catch (err) {
    return { error: (err as Error).message }
  }
}

/** 按附件类型给出 CLI 消息里的内容块 */
export function attachmentBlock(mediaType: string, dataBase64: string): Record<string, unknown> {
  const isPdf = mediaType === 'application/pdf'
  return {
    type: isPdf ? 'document' : 'image',
    source: { type: 'base64', media_type: mediaType, data: dataBase64 }
  }
}
