/**
 * 活动语义分组（参考 OpenChamber segmentActivity 思路）。
 *
 * 把一段连续的工具调用 / 纯思考按「探索、修改、运行、联网、子代理、其他」归类：
 * - 只合并相邻且同类的工具；不重排、不丢弃任何条目，展开后仍是原始顺序。
 * - 纯思考附着在相邻的活动段里（开头思考归入后面的工具段，段间思考留在前一段），
 *   只有整段都是思考时才单独成段，因此不会把思考吞成正文，也不会打断工具分类。
 * - 正文 / 通知 / 用户消息 / 轮次边界不是活动条目，遇到时单独成段并标记 boundary，
 *   绝不并入活动摘要（真正的拆分在上层 readingRows 完成）。
 * - 所有 key 都从条目自身的 callId / id 推导，追加流式内容时保持不变。
 */
import type { ChatItem } from '../../shared/types'
import { T } from './i18n'

export type ToolItem = Extract<ChatItem, { kind: 'tool' }>
export type AssistantItem = Extract<ChatItem, { kind: 'assistant' }>

export type ActivityCategory = 'explore' | 'edit' | 'run' | 'web' | 'subagent' | 'other'
export type ActivitySegmentKind = ActivityCategory | 'thinking'

export interface ActivitySegment {
  /** 稳定 key：由段首条目的原生 callId / id 推导，不随流式追加或类别变化而变 */
  key: string
  kind: ActivitySegmentKind
  items: ChatItem[]
  /** 在原始 parts 中的起止下标（左闭右开） */
  start: number
  end: number
  tools: ToolItem[]
  thoughts: AssistantItem[]
  /** 去重后的文件路径（探索 / 修改） */
  files: string[]
  /** 去重后的命令（运行） */
  commands: string[]
  failed: number
  pending: number
  /** 当前活动：段内最后一个未返回的工具，否则最后一个工具 */
  active?: ToolItem
  /** 非活动条目（正文 / 通知 / 边界）单独成段时的标记 */
  boundary?: boolean
}

export interface ActiveActivity {
  item?: ChatItem
  tool?: ToolItem
  text: string
}

const SEARCH_TOKENS = new Set([
  'glob', 'grep', 'ls', 'list', 'find', 'search', 'tree', 'view',
  'codesearch', 'lsp', 'diagnostics', 'symbols', 'structure'
])
const RUN_TOKENS = new Set([
  'bash', 'powershell', 'shell', 'terminal', 'exec', 'execute', 'command',
  'cmd', 'run', 'sh', 'zsh', 'bashoutput', 'killshell', 'killbash', 'process', 'repl'
])
const EXPLORE_TOKENS = new Set([
  ...SEARCH_TOKENS,
  'read', 'cat', 'notebookread', 'code', 'file', 'files', 'dir', 'directory'
])

function tokensOf(name: string): string[] {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
}

/** 工具名 → 活动语义类别。大小写、MCP 前缀、驼峰 / 下划线命名都能识别。 */
export function toolCategory(name: string): ActivityCategory {
  const tokens = tokensOf(name)
  const norm = tokens.join('')
  if (!norm) return 'other'
  // TodoWrite / TodoRead 是待办清单，不是文件修改或探索
  if (tokens.includes('todo')) return 'other'
  // 联网优先于「搜索」：WebSearch 不能算探索
  if (
    tokens.includes('web') || tokens.includes('fetch') || tokens.includes('browser') ||
    tokens.includes('http') || tokens.includes('url') || norm.includes('webfetch') || norm.includes('websearch')
  ) return 'web'
  // 子代理优先于任务列表类工具名
  if (
    tokens.includes('task') || tokens.includes('subagent') || tokens.includes('agent') ||
    tokens.includes('delegate') || norm.includes('spawnagent')
  ) return 'subagent'
  if (
    tokens.includes('edit') || tokens.includes('write') || tokens.includes('patch') ||
    tokens.includes('replace') || tokens.includes('notebookedit') ||
    (tokens.includes('file') && (tokens.includes('create') || tokens.includes('delete') || tokens.includes('remove') || tokens.includes('update')))
  ) return 'edit'
  if (tokens.some((t) => RUN_TOKENS.has(t))) return 'run'
  if (tokens.some((t) => EXPLORE_TOKENS.has(t))) return 'explore'
  return 'other'
}

/** 兼容别名：部分调用方按 classifyTool 命名。 */
export const classifyTool = toolCategory

function isSearchTool(name: string): boolean {
  const tokens = tokensOf(name)
  return tokens.some((token) => SEARCH_TOKENS.has(token))
}

/** 与 readingRows 相同口径的「纯思考」：没有正文、已结束、思考非空。 */
export function isPureThinking(item: ChatItem): item is AssistantItem {
  return (
    item.kind === 'assistant' &&
    !item.open &&
    !(item.text || '').trim() &&
    Boolean((item.thinking || '').trim())
  )
}

/** 工具还在执行：既没有结果，也没有成败标记。 */
export function isPendingTool(item: ChatItem): item is ToolItem {
  return item.kind === 'tool' && item.ok === undefined && item.result === undefined
}

/** 条目的稳定 key（原生 callId 优先，其次条目 id）。 */
export function activityItemKey(item: ChatItem): string {
  if (item.kind === 'tool') return `tool:${item.callId || `id:${item.id}`}`
  if (item.kind === 'assistant') return `assistant:${item.id}`
  return `${item.kind}:${item.id}`
}

function inputRecord(tool: ToolItem): Record<string, unknown> {
  const raw = tool.input
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw as Record<string, unknown>
  return {}
}

function stringField(input: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = input[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function fileOf(tool: ToolItem): string {
  const input = inputRecord(tool)
  const category = toolCategory(tool.name)
  const keys = category === 'edit'
    ? ['file_path', 'notebook_path', 'filePath', 'path', 'target_file', 'file']
    : ['file_path', 'notebook_path', 'filePath', 'target_file', 'file']
  if (category === 'explore' && !isSearchTool(tool.name)) keys.push('path')
  return stringField(input, keys)
}

function commandOf(tool: ToolItem): string {
  if (toolCategory(tool.name) !== 'run') return ''
  return stringField(inputRecord(tool), ['command', 'script', 'cmd', 'code'])
}

function targetOf(tool: ToolItem, category: ActivityCategory = toolCategory(tool.name)): string {
  const input = inputRecord(tool)
  switch (category) {
    case 'explore':
      if (isSearchTool(tool.name)) return stringField(input, ['pattern', 'query', 'glob', 'path', 'file_path'])
      return fileOf(tool) || stringField(input, ['pattern', 'query', 'path'])
    case 'edit':
      return fileOf(tool)
    case 'run':
      return commandOf(tool)
    case 'web':
      return stringField(input, ['url', 'query', 'q', 'search', 'prompt'])
    case 'subagent':
      return stringField(input, ['description', 'subagent_type', 'prompt'])
    default:
      return stringField(input, ['description', 'file_path', 'path', 'command', 'query', 'url'])
  }
}

function clip(value: string, max = 120): string {
  const flat = value.replace(/\s+/g, ' ').trim()
  if (flat.length <= max) return flat
  return `${flat.slice(0, Math.max(0, max - 1))}…`
}

function firstLine(value: string, max = 120): string {
  const line = value.split(/\r?\n/).map((part) => part.trim()).find(Boolean) || ''
  return clip(line, max)
}

function unique(values: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const value of values) {
    if (!value || seen.has(value)) continue
    seen.add(value)
    out.push(value)
  }
  return out
}

interface DraftSegment {
  kind: ActivitySegmentKind
  items: { item: ChatItem; index: number }[]
  boundary?: boolean
}

function makeSegment(draft: DraftSegment): ActivitySegment {
  const tools = draft.items
    .map(({ item }) => item)
    .filter((item): item is ToolItem => item.kind === 'tool')
  const thoughts = draft.items
    .map(({ item }) => item)
    .filter((item): item is AssistantItem => isPureThinking(item))
  const files = unique(tools.map(fileOf).filter(Boolean))
  const commands = unique(tools.map(commandOf).filter(Boolean))
  const failed = tools.filter((tool) => tool.ok === false).length
  const pendingList = tools.filter(isPendingTool)
  const active = [...pendingList].reverse()[0] || tools[tools.length - 1]
  const first = draft.items[0]
  const last = draft.items[draft.items.length - 1]
  return {
    key: activityItemKey(first.item),
    kind: draft.kind,
    items: draft.items.map(({ item }) => item),
    start: first.index,
    end: last.index + 1,
    tools,
    thoughts,
    files,
    commands,
    failed,
    pending: pendingList.length,
    ...(active ? { active } : {}),
    ...(draft.boundary ? { boundary: true } : {})
  }
}

/**
 * 将连续工具 / 纯思考切成语义活动段。输入顺序与条目引用保持不变。
 * 非活动条目不会被吞并：单独成段并标记 boundary。
 */
export function segmentActivity(parts: readonly ChatItem[]): ActivitySegment[] {
  const segments: ActivitySegment[] = []
  let current: DraftSegment | null = null

  const flush = (): void => {
    if (!current || !current.items.length) {
      current = null
      return
    }
    segments.push(makeSegment(current))
    current = null
  }

  parts.forEach((item, index) => {
    if (isPureThinking(item)) {
      if (!current) current = { kind: 'thinking', items: [] }
      current.items.push({ item, index })
      return
    }
    if (item.kind === 'tool') {
      const category = toolCategory(item.name)
      if (current && (current.kind === category || current.kind === 'thinking')) {
        // 开头的纯思考并入随后的工具段，避免思考单独割裂语义
        if (current.kind === 'thinking') current.kind = category
        current.items.push({ item, index })
      } else {
        flush()
        current = { kind: category, items: [{ item, index }] }
      }
      return
    }
    // 正文 / 通知 / 轮次边界：绝不并入活动段
    flush()
    segments.push(makeSegment({ kind: 'other', items: [{ item, index }], boundary: true }))
  })
  flush()
  return segments
}

/** 单段活动摘要（中文，含次数 / 文件 / 命令等）。 */
export function segmentSummary(segment: ActivitySegment): string {
  if (segment.boundary) return ''
  switch (segment.kind) {
    case 'thinking':
      return T('{n} 段思考', { n: segment.thoughts.length })
    case 'explore': {
      const pieces: string[] = []
      if (segment.files.length) pieces.push(T('探索 {n} 个文件', { n: segment.files.length }))
      const searches = segment.tools.filter((tool) => isSearchTool(tool.name)).length
      if (searches) pieces.push(T('搜索 {n} 次', { n: searches }))
      if (!pieces.length) pieces.push(T('探索 {n} 次', { n: segment.tools.length }))
      return pieces.join(' · ')
    }
    case 'edit':
      return segment.files.length
        ? T('修改 {n} 个文件', { n: segment.files.length })
        : T('修改 {n} 次', { n: segment.tools.length })
    case 'run':
      return T('运行 {n} 条命令', { n: segment.commands.length || segment.tools.length })
    case 'web':
      return T('联网 {n} 次', { n: segment.tools.length })
    case 'subagent':
      return T('子代理 {n} 个', { n: segment.tools.length })
    default:
      return T('其他 {n} 次', { n: segment.tools.length })
  }
}

/** 多段活动摘要：按出现顺序拼接语义段，并补上附着在工具段里的思考段数。 */
export function summarizeSegments(segments: readonly ActivitySegment[]): string {
  const pieces = segments
    .filter((segment) => !segment.boundary)
    .map(segmentSummary)
    .filter(Boolean)
  const attachedThoughts = segments.reduce(
    (sum, segment) => sum + (!segment.boundary && segment.kind !== 'thinking' ? segment.thoughts.length : 0),
    0
  )
  if (attachedThoughts > 0) pieces.push(T('{n} 段思考', { n: attachedThoughts }))
  return pieces.join(' · ')
}

/** 直接从 parts 生成整段活动摘要。 */
export function summarizeActivity(parts: readonly ChatItem[]): string {
  return summarizeSegments(segmentActivity(parts))
}

/** 兼容别名。 */
export const activitySummary = summarizeActivity

/** 当前正在进行的活动：优先最后一个未返回的工具，否则最后一个工具，再否则思考。 */
export function activeActivity(parts: readonly ChatItem[]): ActiveActivity {
  let tool: ToolItem | undefined
  for (let i = parts.length - 1; i >= 0; i--) {
    const item = parts[i]
    if (isPendingTool(item)) {
      tool = item
      break
    }
  }
  if (!tool) {
    for (let i = parts.length - 1; i >= 0; i--) {
      const item = parts[i]
      if (item.kind === 'tool') {
        tool = item
        break
      }
    }
  }
  if (tool) return { item: tool, tool, text: describeToolActivity(tool) }
  for (let i = parts.length - 1; i >= 0; i--) {
    const item = parts[i]
    if (item.kind === 'assistant' && (item.thinking || '').trim()) {
      return { item, text: T('思考中…') }
    }
  }
  return { text: '' }
}

/** 当前活动的纯文本描述（无活动时返回空串）。 */
export function currentActivity(parts: readonly ChatItem[]): string {
  return activeActivity(parts).text
}

/** 给当前活动文本加上「执行中」前缀；空文本回退「执行中…」。 */
export function runningActivityLabel(text: string): string {
  return text ? T('执行中：{activity}', { activity: text }) : T('执行中…')
}

/** 执行中摘要里显示的「执行中：当前活动」文案。 */
export function currentActivityLabel(parts: readonly ChatItem[]): string {
  return runningActivityLabel(currentActivity(parts))
}

/** 单个工具当前活动的自然语言描述。 */
export function describeToolActivity(tool: ToolItem): string {
  const category = toolCategory(tool.name)
  const rawTarget = targetOf(tool, category)
  const target = category === 'run'
    ? firstLine(rawTarget)
    : clip(rawTarget)
  switch (category) {
    case 'explore':
      if (!target) return T('正在执行 {name}', { name: tool.name })
      return isSearchTool(tool.name)
        ? T('正在搜索 {target}', { target })
        : T('正在读取 {target}', { target })
    case 'edit':
      return T('正在修改 {target}', { target: target || tool.name })
    case 'run':
      return T('正在运行 {target}', { target: target || tool.name })
    case 'web':
      return T('正在联网 {target}', { target: target || tool.name })
    case 'subagent':
      return T('正在运行子代理 {target}', { target: target || tool.name })
    default:
      return target && target !== tool.name
        ? T('正在执行 {name}：{target}', { name: tool.name, target })
        : T('正在执行 {name}', { name: tool.name })
  }
}

/** 执行中 / 用户手动选择的展开态：用户选择优先，否则运行中自动展开、完成后默认精简。 */
export function resolveRunExpanded(chosen: boolean | undefined, running: boolean): boolean {
  return chosen ?? running
}
