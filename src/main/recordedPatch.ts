import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import os from 'node:os'
import path from 'node:path'
import type { ChatItem, FilePatch, PatchHunk } from '../shared/types'

function validHunk(h: PatchHunk): boolean {
  return !!h && Number.isSafeInteger(h.oldStart) && Number.isSafeInteger(h.newStart)
    && Array.isArray(h.lines) && h.lines.every(l => typeof l === 'string')
}

// Keep only the recorded patch. Never send originalFile (the entire pre-edit file) to the UI.
export function recordedPatch(value: unknown): FilePatch | undefined {
  if (!value || typeof value !== 'object') return
  const result = value as Record<string, unknown>
  const hunks = result.structuredPatch
  if (Array.isArray(hunks) && hunks.length && hunks.every(validHunk)) {
    return { hunks: hunks.map(({ oldStart, newStart, lines }) => ({ oldStart, newStart, lines })) }
  }
  if (result.type === 'create' && typeof result.content === 'string') {
    const lines = result.content ? result.content.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n') : []
    return { created: true, hunks: [{ oldStart: 0, newStart: 1, lines: lines.map(l => '+' + l) }] }
  }
}

// The SDK transcript omits toolUseResult. Join only successful edits in the selected branch.
export async function attachRecordedPatches(id: string, items: ChatItem[], resultIds: Set<string>): Promise<void> {
  const targets = new Map<string, Extract<ChatItem, { kind: 'tool' }>>()
  for (const item of items) {
    if (item.kind === 'tool' && item.ok && ['Edit', 'Write', 'MultiEdit'].includes(item.name)) targets.set(item.callId, item)
  }
  if (!targets.size || !/^[a-f0-9-]{36}$/i.test(id)) return
  const root = path.join(os.homedir(), '.claude', 'projects')
  for (const dir of await readdir(root, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const stream = createReadStream(path.join(root, dir.name, id + '.jsonl'), { encoding: 'utf8' })
    try {
      for await (const line of createInterface({ input: stream, crlfDelay: Infinity })) {
        if (!line.includes('"toolUseResult"')) continue
        let row
        try { row = JSON.parse(line) } catch { continue }
        if (!resultIds.has(row?.uuid) || !Array.isArray(row.message?.content)) continue
        const results = row.message.content.filter((b: { type?: string }) => b?.type === 'tool_result')
        if (results.length !== 1) continue
        const target = targets.get(results[0].tool_use_id)
        if (target) target.patch = recordedPatch(row.toolUseResult)
      }
      return
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    } finally {
      stream.destroy()
    }
  }
}
