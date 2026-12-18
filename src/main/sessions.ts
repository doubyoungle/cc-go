/**
 * 会话与项目：读取/管理 Claude Code 的会话（全部走官方 SDK 会话 API，不手改 JSONL）。
 * 目录监听基于 `~/.claude/projects`，用于侧栏增量刷新。
 */
import { watch, type Dirent, type FSWatcher } from 'node:fs'
import { cp, mkdir, open, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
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
  ForkResult,
  MutationResult,
  ProjectDeleteResult,
  ProjectGroup,
  SessionListResult,
  SessionRef,
  SessionSummary
} from '../shared/types'

const DEFAULT_LIMIT = 300
const HISTORY_LIMIT = 1000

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

  const groups = new Map<string, ProjectGroup>()
  for (const s of page) {
    const cwd = s.cwd || '(未知项目)'
    const key = process.platform === 'win32' ? cwd.toLowerCase() : cwd
    let g = groups.get(key)
    if (!g) {
      g = { cwd, name: baseName(cwd), sessions: [], lastModified: 0 }
      groups.set(key, g)
    }
    const summary = toSummary(s)
    g.sessions.push(summary)
    g.lastModified = Math.max(g.lastModified, summary.lastModified)
  }

  // 第一页附带「已登记但当前无会话」的项目，避免空项目在侧栏消失
  if (offset === 0) {
    for (const dir of await readRegisteredProjects()) {
      const key = process.platform === 'win32' ? dir.toLowerCase() : dir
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
/** 把 SDK 会话消息映射成 ChatItem[]（主会话与子代理共用） */
function mapSessionMessages(messages: SessionMessage[]): ChatItem[] {

  const items: ChatItem[] = []
  let seq = 0
  const nextId = (): number => ++seq
  let lastAssistant: Extract<ChatItem, { kind: 'assistant' }> | null = null
  let lastMessageId = ''
  const toolIndex = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()

  for (const m of messages) {
    const raw = m.message as Record<string, unknown> | string | undefined
    const content = typeof raw === 'string' ? raw : (raw?.content as unknown)
    const messageId = typeof raw === 'object' && raw !== null && typeof (raw as { id?: unknown }).id === 'string'
      ? (raw as { id: string }).id
      : ''

    if (m.type === 'user') {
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
        if (joined) {
          items.push({ kind: 'user', id: nextId(), text: joined })
          lastAssistant = null
          lastMessageId = ''
        }
      } else {
        const text = blockText(content).trim()
        if (text) {
          items.push({ kind: 'user', id: nextId(), text })
          lastAssistant = null
          lastMessageId = ''
        }
      }
      continue
    }

    if (m.type === 'assistant') {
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
          thinking: ''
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

  return items
}

export async function loadSessionItems(ref: SessionRef): Promise<ChatItem[]> {
  const messages = await getSessionMessages(ref.sessionId, {
    ...(ref.dir ? { dir: ref.dir } : {}),
    limit: HISTORY_LIMIT
  })
  return mapSessionMessages(messages)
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

export async function forkSessionById(ref: SessionRef & { title?: string }): Promise<ForkResult> {
  try {
    const res = await forkSession(ref.sessionId, {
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

export async function deleteSessionById(ref: SessionRef): Promise<MutationResult> {
  try {
    await deleteSession(ref.sessionId, ref.dir ? { dir: ref.dir } : undefined)
    return { ok: true }
  } catch (err) {
    return { ok: false, error: errMsg(err) }
  }
}

/* --------------------------- 删除项目（M5.3） --------------------------- */

/** 归一化 cwd 用于比较（Windows 下大小写与分隔符不敏感） */
function normCwd(p: string): string {
  const s = p.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? s.toLowerCase() : s
}

/** Claude Code 把 cwd 编码成 ~/.claude/projects 下的目录名：字母数字保留，其余替换为 '-' */
function encodeProjectDirName(cwd: string): string {
  return cwd.replace(/[^A-Za-z0-9]/g, '-')
}

/** 读取 .jsonl 首块里的 cwd 字段（不整文件读，避免大文件拖慢） */
async function firstLineCwd(file: string): Promise<string | null> {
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
    for (const j of jsonls.slice(0, 5)) {
      const c = await firstLineCwd(path.join(full, j))
      if (c && normCwd(c) === target) {
        found.push(full)
        break
      }
    }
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
  const tmp = `${file}.cc-desktop.tmp`
  await writeFile(tmp, JSON.stringify(j, null, 2), 'utf8')
  await rename(tmp, file)
  return { removed: true, backup }
}

/** 删除项目时：会话记录（~/.claude/projects/<项目>）的备份放在 <backupDir>/deleted-projects/ 下 */
export const DELETED_PROJECTS_BACKUP_SUBDIR = 'deleted-projects'
/** 会话备份保留策略：最多留最近 10 份，且最久 30 天 */
export const PROJECT_BACKUP_KEEP = 10
export const PROJECT_BACKUP_MAX_AGE_DAYS = 30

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

/** 清理过期的会话备份：只留最近 PROJECT_BACKUP_KEEP 份、且不超过 PROJECT_BACKUP_MAX_AGE_DAYS 天 */
async function pruneProjectBackups(backupDir: string): Promise<void> {
  try {
    const destRoot = path.join(backupDir, DELETED_PROJECTS_BACKUP_SUBDIR)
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
    const maxAge = PROJECT_BACKUP_MAX_AGE_DAYS * 24 * 60 * 60 * 1000
    for (let i = 0; i < items.length; i++) {
      if (i >= PROJECT_BACKUP_KEEP || now - items[i].mtime > maxAge) {
        await rm(items[i].full, { recursive: true, force: true }).catch(() => {})
      }
    }
  } catch {
    /* 清理失败不影响删除结果 */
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
    if (opts?.backupDir && backupPaths.length) await pruneProjectBackups(opts.backupDir)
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
