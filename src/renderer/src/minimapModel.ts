import type { RootContent } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { ChatItem } from '../../shared/types'

export interface MinimapEntry {
  level: 0 | 1 | 2 | 3
  text: string
  /** Zero-based offset among this reply's h1, h2 and h3 elements. */
  index: number
}
export interface MinimapAssistant {
  id: number
  readonly outline: MinimapEntry[]
}
export interface MinimapTurn {
  number: number
  userId: number
  text: string
  tools: number
  assistants: MinimapAssistant[]
}

const parser = unified().use(remarkParse).use(remarkGfm).use(remarkMath).freeze()

function label(node: RootContent): string {
  if ('children' in node) return node.children.map(label).join('')
  if ('alt' in node) return node.alt ?? ''
  if (node.type === 'break') return ' '
  return 'value' in node && node.type !== 'html' ? node.value : ''
}

function outline(text: string): MinimapEntry[] {
  const headings: MinimapEntry[] = []
  let first = ''
  let index = 0
  function visit(node: RootContent, top: boolean): void {
    if (node.type === 'footnoteDefinition') return
    if (node.type === 'heading' && (node.depth === 1 || node.depth === 2 || node.depth === 3)) {
      // Nested headings count towards the rendered offset, but aren't navigation entries.
      const title = top && label(node).trim()
      if (title) headings.push({ level: node.depth, text: title, index })
      index++
    } else if (node.type === 'paragraph') {
      if (top && !first) first = label(node).trim()
    } else if ('children' in node) {
      for (const child of node.children) visit(child, false)
    }
  }
  for (const node of parser.parse(text).children) visit(node, true)
  if (!headings.length && first) headings.push({level: 0, text: first, index: 0})
  return headings
}

// Chat items are immutable. Reuse history while tokens arrive and release it on session change.
const replies = new WeakMap<ChatItem, MinimapAssistant>()
function reply(item: Extract<ChatItem, {kind: 'assistant'}>): MinimapAssistant {
  const saved = replies.get(item)
  if (saved) return saved
  let entries: MinimapEntry[] | undefined
  const result = {
    id: item.id,
    // A streaming reply is still clickable; derive its outline only once the text settles.
    get outline() { return entries ??= item.open ? [] : outline(item.text) }
  }
  replies.set(item, result)
  return result
}

export function buildMinimapTurns(items: readonly ChatItem[]): MinimapTurn[] {
  const turns: MinimapTurn[] = []
  let turn: MinimapTurn | undefined
  for (const item of items) {
    if (item.kind === 'user') {
      turn = { number: turns.length + 1, userId: item.id, text: item.text.trim(), tools: 0, assistants: [] }
      turns.push(turn)
    } else if (turn && item.kind === 'tool') {
      turn.tools++
    } else if (turn && item.kind === 'assistant' && item.text.trim()) {
      turn.assistants.push(reply(item))
    }
  }
  return turns
}
