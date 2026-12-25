/**
 * 会话分组回归（M5.7 后修）：伪造 HOME，验证
 *  ① 同一项目在 ~/.claude.json 用正斜杠登记、会话里是反斜杠 → 只出现一个分组（不再出现空的重复项目）
 *  ② 会话 jsonl 开头被填 0（SDK 摘要里 cwd 缺失）时，仍按文件里的 cwd 归到正确项目，而不是「(未知项目)」
 * 不触碰真实 ~/.claude。用法：npm run test:sync
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  external: ['@anthropic-ai/claude-agent-sdk']
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-sync-'))
const projCwd = path.join(fakeHome, 'Documents', 'Demo Project')
fs.mkdirSync(projCwd, { recursive: true })
const dirName = projCwd.replace(/[^A-Za-z0-9]/g, '-')
const projDir = path.join(fakeHome, '.claude', 'projects', dirName)
fs.mkdirSync(projDir, { recursive: true })

const S1 = '11111111-1111-4111-8111-111111111111'
const S2 = '22222222-2222-4222-8222-222222222222'
const line = (extra) => JSON.stringify({ type: 'user', cwd: projCwd, sessionId: S1, ...extra }) + '\n'

// S1：正常文件，首行带 cwd
fs.writeFileSync(
  path.join(projDir, `${S1}.jsonl`),
  line({ message: { role: 'user', content: 'hello one' }, uuid: 'u1', timestamp: '2026-12-01T10:00:00.000Z' }),
  'utf8'
)
// S2 还会有 <S2>/custom-title.json 侧车（真实里正是侧车让 SDK 列出会话但 cwd=undefined）
fs.mkdirSync(path.join(projDir, S2), { recursive: true })
fs.writeFileSync(path.join(projDir, S2, 'custom-title.json'), JSON.stringify({ customTitle: 'hello two' }), 'utf8')
// S3：首行是 summary（没有 cwd），后面才有 cwd（另一种 cwd 缺失情形）
const S3 = '33333333-3333-4333-8333-333333333333'
fs.writeFileSync(
  path.join(projDir, `${S3}.jsonl`),
  JSON.stringify({ type: 'summary', summary: 'brief', leafUuid: 'l' }) + '\n' +
    JSON.stringify({ type: 'user', cwd: projCwd, sessionId: S3, message: { role: 'user', content: 'hello three' }, uuid: 'u3', timestamp: '2026-12-03T10:00:00.000Z' }) + '\n',
  'utf8'
)
// S2：开头 64KB 填 0（模拟真实里被截断/填 0 的 jsonl），后面仍有 cwd 字段
const zeroPad = Buffer.alloc(64 * 1024, 0)
const body = Buffer.from(
  JSON.stringify({ type: 'user', cwd: projCwd, sessionId: S2, message: { role: 'user', content: 'hello two' }, uuid: 'u2', timestamp: '2026-12-02T10:00:00.000Z' }) + '\n',
  'utf8'
)
fs.writeFileSync(path.join(projDir, `${S2}.jsonl`), Buffer.concat([zeroPad, body]))

// S4：fork 自 S1 的会话（文件头记录带 forkedFrom.sessionId）
const S4 = '44444444-4444-4444-8444-444444444444'
fs.writeFileSync(
  path.join(projDir, `${S4}.jsonl`),
  JSON.stringify({
    type: 'user',
    cwd: projCwd,
    sessionId: S4,
    message: { role: 'user', content: 'hello four (fork)' },
    uuid: 'u4',
    timestamp: '2026-12-04T10:00:00.000Z',
    forkedFrom: { sessionId: S1, messageUuid: 'u1' }
  }) + '\n',
  'utf8'
)

// ~/.claude.json：用正斜杠登记同一个项目（Claude Desktop 的写法），另带一个真正没有会话的项目
const regKey = projCwd.split('\\').join('/')
fs.writeFileSync(
  path.join(fakeHome, '.claude.json'),
  JSON.stringify({ projects: { [regKey]: { hasTrustDialogAccepted: true }, 'C:/fake/empty-proj': {} } }, null, 2),
  'utf8'
)

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const list = await mod.listProjectSessions({ limit: 300 })
const listAgain = await mod.listProjectSessions({ limit: 300 })

const demo = list.projects.filter((p) => p.name === 'Demo Project')
const unknown = list.projects.filter((p) => p.cwd === '(未知项目)')
const demoAgain = listAgain.projects.filter((p) => p.name === 'Demo Project')
const byId = new Map((demo[0]?.sessions ?? []).map((s) => [s.sessionId, s]))

const checks = [
  ['Demo Project 只出现 1 个分组（正/反斜杠登记合并）', demo.length === 1, `分组数=${demo.length}: ${demo.map((d) => d.cwd).join(' | ')}`],
  ['分组下 4 个会话都在（含开头被填 0、SDK 不给 cwd 的，以及 fork 的）', !!demo[0] && demo[0].sessions.length === 4, `会话=${(demo[0]?.sessions ?? []).map((s) => s.sessionId).join(',')}`],
  ['没有「(未知项目)」分组', unknown.length === 0, `未知分组=${unknown.length}`],
  ['空登记项目仍在（不会被合并掉）', list.projects.some((p) => p.name === 'empty-proj' && p.sessions.length === 0), JSON.stringify(list.projects.map((p) => p.name))],
  ['分组 cwd 用反斜杠显示（Windows）', !!demo[0] && demo[0].cwd === projCwd, JSON.stringify(demo[0]?.cwd)],
  ['会话摘要也带上 cwd（打开会话时作 dir）', !!demo[0] && demo[0].sessions.every((s) => s.cwd === projCwd), JSON.stringify((demo[0]?.sessions ?? []).map((s) => s.cwd))],
  ['fork 会话带 parentSessionId（S4 → S1）', byId.get(S4)?.parentSessionId === S1, JSON.stringify(byId.get(S4))],
  ['普通会话不带 parentSessionId', !!byId.get(S1) && byId.get(S1).parentSessionId === undefined && byId.get(S3)?.parentSessionId === undefined, JSON.stringify([byId.get(S1), byId.get(S3)])],
  ['重复调用结果一致（缓存命中）', !!demoAgain[0] && demoAgain[0].sessions.length === 4 && demoAgain[0].sessions.find((s) => s.sessionId === S4)?.parentSessionId === S1, JSON.stringify(demoAgain[0]?.sessions?.map((s) => [s.sessionId, s.parentSessionId]))]
]

process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })
fs.rmSync(outFile, { force: true })

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SESSION SYNC OK' : `TEST SESSION SYNC FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
