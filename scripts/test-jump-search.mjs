/**
 * 全局搜索（Library.tsx）排序与命中去重的无 DOM 测试：
 * 用合成 hit 验证「有相关性分数按分数、否则按最新 / 时间戳回退会话修改时间」以及同一消息去重。
 * 不读取真实会话、不触碰 ~/.claude。
 *
 * 用法：node scripts/test-jump-search.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'jump-library.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'Library.tsx')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  jsx: 'automatic',
  logLevel: 'silent'
})

const { compareHits, uniqueHits, hitTime } = await import(pathToFileURL(outFile).href)

const session = (sessionId, lastModified) => ({
  sessionId,
  title: sessionId,
  cwd: `/synthetic/${sessionId}`,
  lastModified
})

const hit = (overrides = {}) => ({
  project: 'synthetic',
  cwd: '/synthetic/project',
  session: session('s-default', 1000),
  snippet: 'needle',
  count: 1,
  ...overrides
})

// 相关性：分数高的在前，即使时间更旧
const highScore = hit({ session: session('s-high', 100), score: 20, timestamp: '2026-01-01T00:00:01.000Z' })
const lowScore = hit({ session: session('s-low', 900), score: 5, timestamp: '2026-01-01T00:00:09.000Z' })
const byRelevance = [lowScore, highScore].sort((a, b) => compareHits(a, b, true))

// 同分时按最新时间；无分数时直接按最新时间
const oldHit = hit({ session: session('s-old', 500), timestamp: '2026-01-01T00:00:01.000Z' })
const newHit = hit({ session: session('s-new', 100), timestamp: '2026-01-01T00:00:08.000Z' })
const sameScore = [
  { ...oldHit, score: 7 },
  { ...newHit, score: 7 }
].sort((a, b) => compareHits(a, b, true))
const byLatest = [oldHit, newHit].sort((a, b) => compareHits(a, b, false))

// 时间戳缺失或非法时回退会话 lastModified
const noTimestamp = hit({ session: session('s-no-ts', 5000) })
const badTimestamp = hit({ session: session('s-bad-ts', 3000), timestamp: 'not-a-date' })
const byFallbackTime = [badTimestamp, noTimestamp].sort((a, b) => compareHits(a, b, false))

// 同一消息重复命中应去重；不同 messageUuid 即使片段相同也保留
const raw = [
  hit({ messageUuid: 'uuid-1', role: 'user', snippet: 'needle in first' }),
  hit({ messageUuid: 'uuid-1', role: 'user', snippet: 'needle in first' }),
  hit({ messageUuid: 'uuid-2', role: 'assistant', snippet: 'needle in first' }),
  hit({ messageUuid: 'uuid-3', role: 'assistant', snippet: 'other needle' })
]
const deduped = uniqueHits(raw)

// 段落/角色字段由调用方直接透传；确保排序比较不改写原对象
const roleHit = raw[0]

const checks = [
  ['相关性：高分在前', byRelevance[0] === highScore && byRelevance[1] === lowScore, byRelevance.map(h => h.score).join(',')],
  ['同分按最新时间', sameScore[0].session.sessionId === 's-new' && sameScore[1].session.sessionId === 's-old', sameScore.map(h => h.session.sessionId).join(',')],
  ['无分数按最新时间', byLatest[0] === newHit && byLatest[1] === oldHit, byLatest.map(h => h.timestamp).join(',')],
  ['时间戳缺失/非法回退 lastModified', byFallbackTime[0] === noTimestamp && byFallbackTime[1] === badTimestamp, byFallbackTime.map(h => hitTime(h)).join(',')],
  ['同一消息去重、不同 messageUuid 保留', deduped.length === 3 && deduped.filter(h => h.messageUuid === 'uuid-1').length === 1, `${deduped.length}`],
  ['去重保留角色与片段', deduped[0].role === 'user' && deduped[0].snippet === 'needle in first', JSON.stringify(deduped[0])],
  ['比较函数不改写原对象', roleHit.role === 'user' && roleHit.score === undefined, JSON.stringify(roleHit)]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST JUMP SEARCH OK' : `TEST JUMP SEARCH FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
