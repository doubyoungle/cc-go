/**
 * 批量管理（批量归档 / 恢复 / 批量删除）的无 GUI 测试：
 * esbuild 打包 src/main/bulkOps.ts（SDK 用桩替换，每次调用记到 globalThis.__calls），
 * 在临时目录里伪造 HOME（同时设 HOME 与 USERPROFILE），绝不触碰真实 ~/.claude。
 *
 * 用法：node scripts/test-bulk-ops.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'bulk-ops.mjs')
const stubFile = path.join(outDir, 'sdk-stub-bulk.mjs')

fs.writeFileSync(
  stubFile,
  `import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
function rec(fn, args) {
  if (!globalThis.__calls) globalThis.__calls = []
  globalThis.__calls.push({ fn, args })
}
export async function deleteSession(sessionId) {
  rec('deleteSession', [sessionId])
  const root = path.join(os.homedir(), '.claude', 'projects')
  if (!fs.existsSync(root)) return
  for (const name of fs.readdirSync(root)) {
    const base = path.join(root, name)
    for (const f of [path.join(base, sessionId + '.jsonl'), path.join(base, sessionId)]) {
      if (fs.existsSync(f)) fs.rmSync(f, { recursive: true, force: true })
    }
  }
}
export const listSessions = async () => []
export const getSessionMessages = async () => []
export const renameSession = async () => {}
export const forkSession = async () => ({ sessionId: 'forked' })
export async function archiveSession(sessionId, options) {
  rec('archiveSession', [sessionId, options ?? null])
  if (sessionId === 'bad') throw new Error('stub archive failed')
}
export async function unarchiveSession(sessionId, options) {
  rec('unarchiveSession', [sessionId, options ?? null])
  if (sessionId === 'bad') throw new Error('stub unarchive failed')
}
export const listSubagents = async () => []
export const getSubagentMessages = async () => []
`
)

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'bulkOps.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-bulkops-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')
const backupDir = path.join(fakeHome, 'backups')

function seed(dirName, sessionId, cwd) {
  const dir = path.join(projectsRoot, dirName)
  fs.mkdirSync(dir, { recursive: true })
  const jsonl = path.join(dir, `${sessionId}.jsonl`)
  fs.writeFileSync(jsonl, `${JSON.stringify({ type: 'user', cwd, sessionId })}\n`)
  return jsonl
}

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { bulkSetSessionArchived, bulkDelete } = mod

function calls(fn) {
  return (globalThis.__calls ?? []).filter((c) => c.fn === fn)
}
function resetCalls() {
  globalThis.__calls = []
}

/* ---------- 1. 归档 3 个会话 ---------- */
resetCalls()
const a = ['arch-0001', 'arch-0002', 'arch-0003']
const r1 = await bulkSetSessionArchived(a.map((sessionId) => ({ sessionId })), true)
const archiveCalls1 = calls('archiveSession').length

/* ---------- 2. 恢复 2 个会话 ---------- */
resetCalls()
const u = ['unarch-0001', 'unarch-0002']
const r2 = await bulkSetSessionArchived(u.map((sessionId) => ({ sessionId })), false)
const unarchiveCalls2 = calls('unarchiveSession').length

/* ---------- 3. 重复 refs 只执行一次 ---------- */
resetCalls()
const sDup = 'dup-0001'
const r3 = await bulkSetSessionArchived(
  [{ sessionId: sDup }, { sessionId: sDup, dir: '/fake/dir' }],
  true
)
const archiveCalls3 = calls('archiveSession').length

/* ---------- 4. 含失败条目：失败之后仍继续 ---------- */
resetCalls()
const r4 = await bulkSetSessionArchived(
  [{ sessionId: 'ok-0001' }, { sessionId: 'bad' }, { sessionId: 'ok-0002' }],
  true
)
const archiveCalls4 = calls('archiveSession').map((c) => c.args[0])

/* ---------- 5. bulkDelete：两个会话 + 一个项目，带 backupDir ---------- */
const projA = path.join(fakeHome, 'projA')
const projB = path.join(fakeHome, 'projB')
fs.mkdirSync(projA, { recursive: true })
fs.mkdirSync(projB, { recursive: true })
const d1 = 'aaaa1111-0000-4000-8000-000000000001'
const d2 = 'bbbb2222-0000-4000-8000-000000000002'
const jsonl1 = seed('fake-proj-a', d1, projA)
const jsonl2 = seed('fake-proj-a', d2, projA)
const projBJsonl = seed('fake-proj-b', 'proj-b-seed', projB)
const projBDir = path.join(projectsRoot, 'fake-proj-b')

const r5 = await bulkDelete(
  {
    sessions: [
      { sessionId: d1, dir: projA },
      { sessionId: d2, dir: projA }
    ],
    projects: [projB]
  },
  { backupDir }
)
const delSessionsBackups = fs.existsSync(path.join(backupDir, 'deleted-sessions'))
  ? fs.readdirSync(path.join(backupDir, 'deleted-sessions'))
  : []
const delProjectsBackups = fs.existsSync(path.join(backupDir, 'deleted-projects'))
  ? fs.readdirSync(path.join(backupDir, 'deleted-projects'))
  : []

/* ---------- 6. bulkDelete 含 '(未知项目)' → skipped，不抛异常 ---------- */
const projC = path.join(fakeHome, 'projC')
fs.mkdirSync(projC, { recursive: true })
const jsonlC = seed('fake-proj-c', 'proj-c-seed', projC)
const projCDir = path.join(projectsRoot, 'fake-proj-c')
let r6
let threw6 = null
try {
  r6 = await bulkDelete(
    { sessions: [{ sessionId: 'sk-0001', dir: projC }], projects: ['(未知项目)', projC] },
    { backupDir }
  )
} catch (err) {
  threw6 = err
}

/* ---------- 7. 空入参 / undefined ---------- */
resetCalls()
const r7a = await bulkDelete(undefined, undefined)
const r7b = await bulkDelete({ sessions: [], projects: [] }, { backupDir })
const r7c = await bulkSetSessionArchived([], true)
const r7d = await bulkSetSessionArchived(undefined, false)

const checks = [
  [
    '归档 3 个会话：done=3 / failed=0 / ok / archiveSession 调用 3 次',
    r1.done === 3 && r1.failed.length === 0 && r1.ok === true && archiveCalls1 === 3,
    `${JSON.stringify(r1)} calls=${archiveCalls1}`
  ],
  [
    '恢复 2 个会话：done=2 / unarchiveSession 调用 2 次',
    r2.done === 2 && r2.ok === true && unarchiveCalls2 === 2,
    `${JSON.stringify(r2)} calls=${unarchiveCalls2}`
  ],
  [
    '重复 refs：只执行 1 次且 done=1',
    r3.done === 1 && r3.ok === true && archiveCalls3 === 1,
    `${JSON.stringify(r3)} calls=${archiveCalls3}`
  ],
  [
    '含失败条目：done=2 / failed=1 / id=bad / error 非空 / ok=false',
    r4.done === 2 &&
      r4.failed.length === 1 &&
      r4.failed[0].id === 'bad' &&
      !!r4.failed[0].error &&
      r4.ok === false,
    JSON.stringify(r4)
  ],
  [
    '失败条目之后的条目仍被执行',
    archiveCalls4.length === 3 &&
      archiveCalls4[1] === 'bad' &&
      archiveCalls4[2] === 'ok-0002',
    JSON.stringify(archiveCalls4)
  ],
  [
    'bulkDelete：jsonl 被删 / done=3 / failed=0 / ok=true',
    !fs.existsSync(jsonl1) &&
      !fs.existsSync(jsonl2) &&
      !fs.existsSync(projBJsonl) &&
      !fs.existsSync(projBDir) &&
      r5.done === 3 &&
      r5.failed.length === 0 &&
      r5.ok === true,
    JSON.stringify(r5)
  ],
  [
    'bulkDelete：备份目录里出现会话与项目备份',
    delSessionsBackups.length >= 2 && delProjectsBackups.length >= 1,
    `sessions=${delSessionsBackups.length} projects=${delProjectsBackups.length}`
  ],
  [
    "bulkDelete：'(未知项目)' 进 skipped 且不抛异常",
    threw6 === null && Array.isArray(r6.skipped) && r6.skipped.includes('(未知项目)'),
    threw6 ? String(threw6) : JSON.stringify(r6)
  ],
  [
    "bulkDelete：'(未知项目)' 之外的条目照常删除",
    threw6 === null &&
      !fs.existsSync(jsonlC) &&
      !fs.existsSync(projCDir) &&
      r6.done === 2 &&
      r6.failed.length === 0 &&
      r6.ok === true,
    threw6 ? String(threw6) : JSON.stringify(r6)
  ],
  [
    '空入参 / undefined：ok=true / done=0 / failed=0',
    r7a.ok === true &&
      r7a.done === 0 &&
      r7a.failed.length === 0 &&
      r7b.ok === true &&
      r7b.done === 0 &&
      r7b.failed.length === 0 &&
      r7c.ok === true &&
      r7c.done === 0 &&
      r7c.failed.length === 0 &&
      r7d.ok === true &&
      r7d.done === 0 &&
      r7d.failed.length === 0,
    [r7a, r7b, r7c, r7d].map((r) => JSON.stringify(r)).join(' ')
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
console.log(failed === 0 ? 'TEST BULK OPS OK' : `TEST BULK OPS FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
