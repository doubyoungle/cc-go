/**
 * 外部 CLI 会话增量同步测试（无 GUI，临时 HOME / 合成 jsonl，不触碰真实 ~/.claude）：
 *  - 首次同步 / 追加增量读取（只读新增字节）
 *  - 半行写入等待完整后再解析
 *  - tool_result 回填已存在条目 → 全量替换
 *  - 文件截断重写 → 安全回退全量重读
 *  - 自动发现尚未落盘 / 位于其它项目目录的会话文件
 *  - 切换会话竞态（token / generation）
 *  - 原生 uuid 映射到 user / assistant ChatItem
 *
 * 用法：node scripts/test-sync-incremental.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'session-sync.mjs')
const stubFile = path.join(outDir, 'sdk-stub-session-sync.mjs')

fs.writeFileSync(
  stubFile,
  `export const getSessionMessages = async () => []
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
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessionSync.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-sync-inc-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')
const projDirA = path.join(projectsRoot, 'C--fake-project-a')
const projDirB = path.join(projectsRoot, 'C--fake-project-b')
fs.mkdirSync(projDirA, { recursive: true })
fs.mkdirSync(projDirB, { recursive: true })

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const { SessionSyncService, IncrementalTranscriptReader } = await import(pathToFileURL(outFile).href)

const line = (obj) => JSON.stringify(obj) + '\n'
const S = 'aaaaaaaa-1111-4111-8111-111111111111'
const fileS = path.join(projDirA, `${S}.jsonl`)

const userRec = (uuid, text, ts = '2026-12-26T10:00:00.000Z') => ({
  type: 'user',
  uuid,
  timestamp: ts,
  message: { role: 'user', content: text }
})
const assistantRec = (uuid, text, msgId, ts = '2026-12-26T10:00:01.000Z') => ({
  type: 'assistant',
  uuid,
  timestamp: ts,
  message: { id: msgId, role: 'assistant', content: [{ type: 'text', text }] }
})

const waitFor = async (check, timeoutMs = 1200) => {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (check()) return true
    await new Promise((r) => setTimeout(r, 10))
  }
  return check()
}

const checks = []
const check = (name, ok, extra) => checks.push([name, !!ok, extra])

// 增量读取器单测：只读追加字节
{
  const f = path.join(projDirA, 'reader-test.jsonl')
  fs.writeFileSync(f, line(userRec('ru1', 'first')))
  const reader = new IncrementalTranscriptReader(f)
  const r1 = await reader.read()
  fs.appendFileSync(f, line(userRec('ru2', 'second')))
  const r2 = await reader.read()
  const r3 = await reader.read()
  const st = reader.stats()
  check('reader 首次全量读取', r1.status === 'reset' && r1.records.length === 1 && r1.bytesRead === fs.statSync(f).size - line(userRec('ru2', 'second')).length, JSON.stringify(r1))
  check('reader 增量只读追加字节', r2.status === 'appended' && r2.records.length === 1 && r2.bytesRead === line(userRec('ru2', 'second')).length, JSON.stringify({ r2, st }))
  check('reader 无变化不重读', r3.status === 'unchanged' && r3.bytesRead === 0 && st.fullReads === 1 && st.incrementalReads === 1, JSON.stringify(st))
  fs.rmSync(f)
}

// 主服务流程
const events = []
const errors = []
const svc = new SessionSyncService({
  onEvent: (e) => events.push(e),
  onError: (e) => errors.push(String(e)),
  debounceMs: 20
})

const initialContent =
  line(userRec('u1', 'hello')) + line(assistantRec('a1', 'hi there', 'm1'))
fs.writeFileSync(fileS, initialContent)

await svc.setActive({ sessionId: S, dir: 'C:/fake-project-a', token: 1 })
const st1 = svc.debugState()
check('首次读取只建基线：不推送 snapshot（不覆盖已加载历史 / 不引入旁支）', events.length === 0, JSON.stringify(events))
check('基线保留完整原生记录与条目', st1.records === 2 && st1.items === 2, JSON.stringify(st1))
check('首次同步全量读取一次', st1.fullReads === 1 && st1.incrementalReads === 0 && st1.bytesRead === Buffer.byteLength(initialContent), JSON.stringify(st1))

// 追加：只读新字节，事件是 append 且只带新增条目（打开期间不漏追加）
const append2 = line(userRec('u2', 'external question')) + line(assistantRec('a2', 'external answer', 'm2'))
fs.appendFileSync(fileS, append2)
svc.notifyFileChange()
svc.notifyFileChange()
svc.notifyFileChange()
await waitFor(() => events.length >= 1)
const ev2 = events[0]
const st2 = svc.debugState()
check('文件变化防抖后只推送一次 append', events.length === 1 && ev2.mode === 'append' && ev2.incremental === true, JSON.stringify(events))
check('append 只包含新增条目且带原生 uuid', ev2?.items?.length === 2 && ev2.items[0].uuid === 'u2' && ev2.items[1].uuid === 'a2', JSON.stringify(ev2?.items))
check('增量读取只增加追加的字节数', st2.fullReads === 1 && st2.incrementalReads === 1 && st2.bytesRead === Buffer.byteLength(initialContent) + Buffer.byteLength(append2), JSON.stringify(st2))

// 半行写入：先写一半，不应产生事件；补全后只产生一条
const u3Line = line(userRec('u3', 'torn write message'))
const half = u3Line.slice(0, Math.floor(u3Line.length / 2))
fs.appendFileSync(fileS, half)
svc.notifyFileChange()
await new Promise((r) => setTimeout(r, 80))
const countAfterHalf = events.length
fs.appendFileSync(fileS, u3Line.slice(Math.floor(u3Line.length / 2)))
svc.notifyFileChange()
await waitFor(() => events.length >= 2)
const ev3 = events[1]
check('半行写入期间不推送半截消息', countAfterHalf === 1, JSON.stringify(events.slice(1)))
check('半行补全后按完整记录追加一次', events.length === 2 && ev3.mode === 'append' && ev3.items.length === 1 && ev3.items[0].uuid === 'u3', JSON.stringify(events.slice(1)))

// tool_use + tool_result：回填已有工具卡片 → snapshot 更新
const toolUse = line({
  type: 'assistant',
  uuid: 'a4',
  timestamp: '2026-12-26T10:00:04.000Z',
  message: { id: 'm4', role: 'assistant', content: [{ type: 'tool_use', id: 'call-1', name: 'Read', input: { file_path: 'x' } }] }
})
fs.appendFileSync(fileS, toolUse)
svc.notifyFileChange()
await waitFor(() => events.length >= 3)
const ev4 = events[2]
fs.appendFileSync(
  fileS,
  line({
    type: 'user',
    uuid: 'u4r',
    timestamp: '2026-12-26T10:00:05.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'tool ok' }] }
  })
)
svc.notifyFileChange()
await waitFor(() => events.length >= 4)
const ev5 = events[3]
const toolItem = ev5?.items?.find((i) => i.kind === 'tool' && i.callId === 'call-1')
check('tool_use 作为新增条目追加', ev4?.mode === 'append' && ev4.items.some((i) => i.kind === 'tool' && i.callId === 'call-1'), JSON.stringify(ev4?.items))
check('tool_result 回填触发 snapshot 并带结果', ev5?.mode === 'snapshot' && toolItem?.ok === true && toolItem?.result === 'tool ok', JSON.stringify(toolItem))

// 截断重写：安全回退全量重读
fs.writeFileSync(fileS, line(userRec('u9', 'rewritten short file')))
svc.notifyFileChange()
await waitFor(() => events.length >= 5)
const ev6 = events[4]
check('文件截断后安全回退 snapshot + fallback', ev6?.mode === 'snapshot' && ev6.fallback === true && ev6.incremental === false && ev6.items.length === 1 && ev6.items[0].uuid === 'u9', JSON.stringify(ev6))

// 追加损坏的完整行 → 回退全量读取（跳过坏行，保留好行）
fs.appendFileSync(fileS, '{broken json\n' + line(userRec('u10', 'after broken')))
svc.notifyFileChange()
await waitFor(() => events.length >= 6)
const ev7 = events[5]
check('追加损坏行后回退全量重读并恢复', ev7?.mode === 'snapshot' && ev7.fallback === true && ev7.items.some((i) => i.uuid === 'u10'), JSON.stringify({ mode: ev7?.mode, fallback: ev7?.fallback, uuids: ev7?.items?.map((i) => i.uuid) }))

// 同一会话重复 setActive 且文件无变化：不重复推送
const beforeRepeat = events.length
await svc.setActive({ sessionId: S, dir: 'C:/fake-project-a', token: 1 })
check('文件无变化时重复挂监听不重复推送', events.length === beforeRepeat, `${beforeRepeat} -> ${events.length}`)

// 空文件已存在：首次基线为空，随后追加仍能推送
{
  const S0 = 'eeeeeeee-5555-4555-8555-555555555555'
  const fileS0 = path.join(projDirA, `${S0}.jsonl`)
  fs.writeFileSync(fileS0, '')
  const emptyEvents = []
  const emptySvc = new SessionSyncService({ onEvent: (e) => emptyEvents.push(e), debounceMs: 10 })
  await emptySvc.setActive({ sessionId: S0, dir: 'C:/fake-project-a', token: 9 })
  check('空文件首次仅建基线', emptyEvents.length === 0, JSON.stringify(emptyEvents))
  fs.appendFileSync(fileS0, line(userRec('e1', 'first after empty')))
  emptySvc.notifyFileChange()
  await waitFor(() => emptyEvents.length >= 1)
  check('空文件基线后的追加照常推送', emptyEvents.length === 1 && emptyEvents[0].mode === 'append' && emptyEvents[0].items[0]?.uuid === 'e1', JSON.stringify(emptyEvents))
  emptySvc.dispose()
}

// 自动发现：新会话文件尚未落盘，且位于另一个项目目录（打开期间新建 → snapshot）
const S2 = 'bbbbbbbb-2222-4222-8222-222222222222'
const fileS2 = path.join(projDirB, `${S2}.jsonl`)
await svc.setActive({ sessionId: S2, dir: 'C:/nope-wrong-dir', token: 2 })
await new Promise((r) => setTimeout(r, 40))
const beforeCreate = events.length
fs.writeFileSync(fileS2, line(userRec('v1', 'auto discovered')))
svc.notifyFileChange()
await waitFor(() => events.length > beforeCreate)
const evDisc = events.at(-1)
check('自动发现尚未落盘且位于其它项目目录的会话', evDisc?.sessionId === S2 && evDisc.token === 2 && evDisc.mode === 'snapshot' && evDisc.items[0]?.uuid === 'v1', JSON.stringify(evDisc))

// 切换竞态：只保留新会话的事件，旧会话 / 旧 token 不会推送
const raceEvents = []
const race = new SessionSyncService({ onEvent: (e) => raceEvents.push(e), debounceMs: 20 })
const S3 = 'cccccccc-3333-4333-8333-333333333333'
const S4 = 'dddddddd-4444-4444-8444-444444444444'
const fileS3 = path.join(projDirA, `${S3}.jsonl`)
const fileS4 = path.join(projDirA, `${S4}.jsonl`)
fs.writeFileSync(fileS3, line(userRec('w1', 'old session')))
fs.writeFileSync(fileS4, line(userRec('w2', 'new session')))
const pOld = race.setActive({ sessionId: S3, dir: 'C:/fake-project-a', token: 11 })
const pNew = race.setActive({ sessionId: S4, dir: 'C:/fake-project-a', token: 12 })
await Promise.all([pOld, pNew])
check('切换后首次读取都只建基线，不推送旧会话', raceEvents.length === 0, JSON.stringify(raceEvents))
fs.appendFileSync(fileS3, line(userRec('w-old-append', 'old session append')))
fs.appendFileSync(fileS4, line(userRec('w3', 'new session append')))
race.notifyFileChange()
await waitFor(() => raceEvents.length >= 1)
await new Promise((r) => setTimeout(r, 40))
check(
  '切换竞态：只推送新会话事件（旧 token / 旧会话被丢弃）',
  raceEvents.length === 1 && raceEvents[0].sessionId === S4 && raceEvents[0].token === 12 && raceEvents[0].items.length === 1 && raceEvents[0].items[0]?.uuid === 'w3',
  JSON.stringify(raceEvents.map((e) => ({ sid: e.sessionId, token: e.token, items: e.items.map((i) => i.uuid) })))
)

// dispose 后停止推送
race.dispose()
fs.appendFileSync(fileS4, line(userRec('w4', 'after dispose')))
race.notifyFileChange()
await new Promise((r) => setTimeout(r, 60))
check('dispose 后不再推送', raceEvents.length === 1, `${raceEvents.length}`)

svc.dispose()
check('全程无异常上报', errors.length === 0, errors.join(' | '))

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
console.log(failed === 0 ? 'TEST SYNC INCREMENTAL OK' : `TEST SYNC INCREMENTAL FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
