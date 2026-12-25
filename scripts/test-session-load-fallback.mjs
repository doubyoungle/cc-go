/**
 * loadSessionItems 的 dir 兜底无 GUI 测试：SDK 的 getSessionMessages 用桩替换，
 * 记录每次调用收到的 opts（尤其 dir / offset），验证「带 dir 取到 0 条 → 再不带 dir 重取一次」。
 * 不依赖真实 SDK，也不触碰真实 ~/.claude（HOME 指向临时目录）。
 *
 * 用法：npm run test:loadfallback
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions-loadfallback.mjs')
const stubFile = path.join(outDir, 'sdk-stub-loadfallback.mjs')

fs.writeFileSync(
  stubFile,
  `// 状态挂在 globalThis 上：桩模块被 bundle 进产物，测试脚本在外部读写它
globalThis.__loadFallback ??= { calls: [], mode: 'dir-mismatch', messages: null }

export async function getSessionMessages(sessionId, opts) {
  const st = globalThis.__loadFallback
  st.calls.push({ sessionId, dir: opts?.dir, offset: opts?.offset, limit: opts?.limit })
  const defaultMsg = [{ type: 'user', uuid: 'u1', message: { role: 'user', content: 'hello' }, timestamp: '2026-01-01T00:00:00.000Z' }]
  const msgs = st.messages ?? defaultMsg
  if (st.mode === 'dir-mismatch') return opts && opts.dir ? [] : msgs
  return msgs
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

// 只编译 sessions.ts；SDK 换成桩，避免测试依赖真实 SDK 的会话查找逻辑
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

// HOME 指向空临时目录：既不碰真实 ~/.claude，也保证 attachRecordedPatches 读不到目录时走 .catch 分支
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-loadfallback-'))
const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { loadSessionItems } = mod

const st = globalThis.__loadFallback
const reset = (mode, messages = null) => {
  st.calls = []
  st.mode = mode
  st.messages = messages
}

// 场景 A：dir 找不到项目目录（SDK 返回 []）→ 兜底不带 dir 重取一次
reset('dir-mismatch')
const itemsA = await loadSessionItems({ sessionId: 'x', dir: 'D:/does-not-exist' }, false)
const callsA = [...st.calls]

// 场景 B：dir 正常 → 只调用 1 次，不引入额外开销
reset('dir-ok')
const itemsB = await loadSessionItems({ sessionId: 'x', dir: 'D:/ok' }, false)
const callsB = [...st.calls]

// 场景 C：没有 dir → 只调用 1 次且 dir 为 undefined
reset('dir-ok')
const itemsC = await loadSessionItems({ sessionId: 'x' }, false)
const callsC = [...st.calls]

// 场景 D：withPatches 路径（含可挂补丁的 Edit 工具项 + 36 位 sessionId）不抛错
reset('dir-mismatch', [
  { type: 'user', uuid: 'u1', message: { role: 'user', content: 'edit it' }, timestamp: '2026-01-01T00:00:00.000Z' },
  { type: 'assistant', uuid: 'a1', message: { id: 'm1', content: [{ type: 'tool_use', id: 'c1', name: 'Edit', input: { file_path: 'a.ts' } }] }, timestamp: '2026-01-01T00:00:01.000Z' },
  { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', tool_use_id: 'c1', content: 'ok' }] }, timestamp: '2026-01-01T00:00:02.000Z' }
])
let itemsD = []
let errD = null
try {
  itemsD = await loadSessionItems({ sessionId: 'aaaa1111-0000-4000-8000-000000000001', dir: 'D:/does-not-exist' }, true)
} catch (err) {
  errD = err
}
const callsD = [...st.calls]

const checks = [
  [
    '场景 A：带 dir 取到 0 条时兜底重取，返回非空',
    itemsA.length >= 1,
    JSON.stringify(itemsA)
  ],
  [
    '场景 A：stub 被调用 ≥2 次且其中一次 dir 为 undefined',
    callsA.length >= 2 && callsA.some((c) => c.dir === 'D:/does-not-exist') && callsA.some((c) => c.dir === undefined),
    JSON.stringify(callsA)
  ],
  [
    '场景 B：dir 正常时只调用 1 次且 dir=D:/ok',
    callsB.length === 1 && callsB[0].dir === 'D:/ok' && itemsB.length >= 1,
    JSON.stringify(callsB)
  ],
  [
    '场景 C：不传 dir 时只调用 1 次且 dir 为 undefined',
    callsC.length === 1 && callsC[0].dir === undefined && itemsC.length >= 1,
    JSON.stringify(callsC)
  ],
  [
    '场景 D：withPatches 路径跑通不抛错（patches 读不到文件被吞掉）',
    errD === null && itemsD.some((i) => i.kind === 'tool' && i.ok === true) && callsD.some((c) => c.dir === undefined),
    errD ? String(errD) : JSON.stringify(itemsD.map((i) => i.kind))
  ]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })
fs.rmSync(outFile, { force: true })
fs.rmSync(stubFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SESSION LOAD FALLBACK OK' : `TEST SESSION LOAD FALLBACK FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
