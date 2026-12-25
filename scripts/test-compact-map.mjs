/**
 * mapSessionMessages（loadSessionItems）对压缩相关历史行的映射测试：
 * compact_boundary 系统行 → compact，isCompactSummary user 行 → compactSummary，
 * 本地命令 caveat/回显/stdout → 跳过或 notice（不污染 user 项）。
 * SDK 的 getSessionMessages 用桩替换；HOME 指向临时目录，不触碰真实 ~/.claude。
 *
 * 用法：node scripts/test-compact-map.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions-compact-map.mjs')
const stubFile = path.join(outDir, 'sdk-stub-compact-map.mjs')

fs.writeFileSync(
  stubFile,
  `// 状态挂在 globalThis 上：桩模块被 bundle 进产物，测试脚本在外部读写它
globalThis.__compactMap ??= { messages: [], calls: [] }

export async function getSessionMessages(sessionId, opts) {
  const st = globalThis.__compactMap
  st.calls.push({
    dir: opts?.dir,
    offset: opts?.offset,
    limit: opts?.limit,
    includeSystemMessages: opts?.includeSystemMessages
  })
  return st.messages ?? []
}
export const listSessions = async () => []
export const deleteSession = async () => {}
export const renameSession = async () => {}
export const forkSession = async () => ({ sessionId: 'forked' })
export const archiveSession = async () => {}
export const unarchiveSession = async () => {}
export const listSubagents = async () => []
export const getSubagentMessages = async () => []
`
)

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-compact-map-'))
const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { loadSessionItems } = mod

const st = globalThis.__compactMap
const reset = (messages) => {
  st.messages = messages
  st.calls = []
}

const messages = [
  { type: 'user', uuid: 'u1', timestamp: '2026-12-25T04:56:30.000Z', message: { role: 'user', content: '先看看这个' } },
  { type: 'assistant', uuid: 'a1', timestamp: '2026-12-25T04:56:31.000Z', message: { id: 'm1', content: [{ type: 'text', text: '好的' }], usage: { input_tokens: 10, output_tokens: 5 } } },
  {
    type: 'system',
    subtype: 'compact_boundary',
    uuid: 'cb1',
    timestamp: '2026-12-25T04:56:39.251Z',
    content: 'Conversation compacted',
    compactMetadata: {
      trigger: 'manual',
      preTokens: 387736,
      postTokens: 4818,
      cumulativeDroppedTokens: 382918,
      durationMs: 8711
    }
  },
  {
    type: 'user',
    uuid: 'cs1',
    timestamp: '2026-12-25T04:56:39.300Z',
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    message: {
      role: 'user',
      content: 'This session is being continued from a previous conversation…\n\nSummary:\n1. Primary Request'
    }
  },
  {
    type: 'user',
    uuid: 'lm1',
    timestamp: '2026-12-25T04:56:39.400Z',
    isMeta: true,
    message: {
      role: 'user',
      content:
        '<local-command-caveat>The command below was run directly in Claude Code, not sent to you as a request, and its output goes straight to the user.</local-command-caveat>'
    }
  },
  {
    type: 'user',
    uuid: 'lc1',
    timestamp: '2026-12-25T04:56:39.500Z',
    message: {
      role: 'user',
      content:
        '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'
    }
  },
  {
    type: 'user',
    uuid: 'lo1',
    timestamp: '2026-12-25T04:56:39.600Z',
    message: {
      role: 'user',
      content:
        '<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m</local-command-stdout>'
    }
  },
  { type: 'user', uuid: 'u2', timestamp: '2026-12-25T04:56:45.000Z', message: { role: 'user', content: '继续' } }
]

reset(messages)
const items = await loadSessionItems({ sessionId: 'x' }, false)
const calls1 = [...st.calls]

const kinds = items.map((i) => i.kind)
const compactItem = items.find((i) => i.kind === 'compact')
const summaryItem = items.find((i) => i.kind === 'compactSummary')
const notices = items.filter((i) => i.kind === 'notice')
const userItems = items.filter((i) => i.kind === 'user')
const lastUser = userItems[userItems.length - 1]

const checks = [
  [
    'kind 序列严格等于 [user, assistant, compact, compactSummary, notice, notice, user]（caveat 被跳过）',
    JSON.stringify(kinds) === JSON.stringify(['user', 'assistant', 'compact', 'compactSummary', 'notice', 'notice', 'user'])
  ],
  [
    'compact 项字段：manual / 387736 / 4818 / 8711',
    !!compactItem &&
      compactItem.trigger === 'manual' &&
      compactItem.preTokens === 387736 &&
      compactItem.postTokens === 4818 &&
      compactItem.durationMs === 8711
  ],
  [
    'compactSummary 项包含摘要正文与 Summary 条目',
    !!summaryItem &&
      summaryItem.text.includes('This session is being continued') &&
      summaryItem.text.includes('1. Primary Request')
  ],
  [
    '两条 notice：已运行本地命令 /compact 与剥 ANSI 后的 stdout',
    notices.length === 2 &&
      notices.some((n) => n.text.includes('已运行本地命令 /compact')) &&
      notices.some((n) => n.text === 'Compacted (ctrl+o to see full summary)')
  ],
  [
    '最后一条 user 为「继续」，且没有 user 项混入本地命令/caveat 标签',
    !!lastUser &&
      lastUser.text === '继续' &&
      userItems.every(
        (u) =>
          !u.text.includes('local-command-caveat') &&
          !u.text.includes('command-name') &&
          !u.text.trimStart().startsWith('<')
      )
  ],
  [
    '所有 getSessionMessages 调用都带 includeSystemMessages === true',
    calls1.length >= 1 && calls1.every((o) => o && o.includeSystemMessages === true)
  ]
]

// 场景 6：isCompactSummary 行 content 为数组块 → text 用 \n\n 连接
reset([
  {
    type: 'user',
    uuid: 'cs2',
    timestamp: '2026-12-25T04:57:00.000Z',
    isCompactSummary: true,
    isVisibleInTranscriptOnly: true,
    message: {
      role: 'user',
      content: [
        { type: 'text', text: '段落A' },
        { type: 'text', text: '段落B' }
      ]
    }
  }
])
const itemsArray = await loadSessionItems({ sessionId: 'x' }, false)
const summaryArray = itemsArray.find((i) => i.kind === 'compactSummary')
checks.push([
  'compactSummary 数组块 content → text 等于「段落A\\n\\n段落B」',
  itemsArray.length === 1 && !!summaryArray && summaryArray.text === '段落A\n\n段落B'
])

// 场景 7：本地命令输出边界：空 stdout / 空 stderr 跳过；非空 stderr → notice(warn)；isMeta 数组块也跳过
reset([
  { type: 'user', uuid: 'u3', timestamp: '2026-12-25T04:58:00.000Z', message: { role: 'user', content: '正常提问' } },
  {
    type: 'user',
    uuid: 'es1',
    timestamp: '2026-12-25T04:58:01.000Z',
    message: { role: 'user', content: '<local-command-stdout>   </local-command-stdout>' }
  },
  {
    type: 'user',
    uuid: 'ee1',
    timestamp: '2026-12-25T04:58:02.000Z',
    message: { role: 'user', content: '<local-command-stderr>\u001b[31mwarn boom\u001b[39m</local-command-stderr>' }
  },
  {
    type: 'user',
    uuid: 'ee2',
    timestamp: '2026-12-25T04:58:03.000Z',
    message: { role: 'user', content: '<local-command-stderr></local-command-stderr>' }
  },
  {
    type: 'user',
    uuid: 'em1',
    timestamp: '2026-12-25T04:58:04.000Z',
    isMeta: true,
    message: { role: 'user', content: [{ type: 'text', text: 'meta 数组内容不应显示' }] }
  },
  { type: 'user', uuid: 'u4', timestamp: '2026-12-25T04:58:05.000Z', message: { role: 'user', content: '真实提问2' } }
])
const itemsEdge = await loadSessionItems({ sessionId: 'x' }, false)
const kindsEdge = itemsEdge.map((i) => i.kind)
const noticesEdge = itemsEdge.filter((i) => i.kind === 'notice')
const usersEdge = itemsEdge.filter((i) => i.kind === 'user')
checks.push([
  '空 stdout / 空 stderr / isMeta 数组内容被跳过；非空 stderr → notice(warn) 且去 ANSI；user 只剩两条正常提问',
  JSON.stringify(kindsEdge) === JSON.stringify(['user', 'notice', 'user']) &&
    noticesEdge.length === 1 &&
    noticesEdge[0].level === 'warn' &&
    noticesEdge[0].text === 'warn boom' &&
    usersEdge.length === 2 &&
    usersEdge[0].text === '正常提问' &&
    usersEdge[1].text === '真实提问2' &&
    usersEdge.every((u) => !u.text.includes('local-command-') && !u.text.includes('meta 数组内容'))
])

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}`)
  if (!ok) failed++
}

process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })
fs.rmSync(outFile, { force: true })
fs.rmSync(stubFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST COMPACT MAP OK' : `TEST COMPACT MAP FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
