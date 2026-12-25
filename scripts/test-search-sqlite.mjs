/**
 * Ctrl+K 正文搜索的 SQLite 持久化增量索引自测（无 GUI，合成临时数据）：
 * 覆盖中文 / 代码子串、相关性字段、增量追加、半行、截断替换、删除清理、
 * 用户目录隔离、持久化重载、refreshSearchIndex 与无 SQLite 降级。
 *
 * 用法：node scripts/test-search-sqlite.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'search-sqlite.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'search.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const line = (obj) => `${JSON.stringify(obj)}\n`
const fakeHomeA = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-sqlite-a-'))
const fakeHomeB = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-sqlite-b-'))
const fakeHomeC = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-sqlite-c-'))
const projA = path.join(fakeHomeA, '.claude', 'projects', 'C--fake-proj')
const projB = path.join(fakeHomeB, '.claude', 'projects', 'C--fake-proj')
const projC = path.join(fakeHomeC, '.claude', 'projects', 'C--fake-proj')
for (const p of [projA, projB, projC]) fs.mkdirSync(p, { recursive: true })

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
const setHome = (home) => {
  process.env.HOME = home
  process.env.USERPROFILE = home
}
setHome(fakeHomeA)

// 会话 A：中文 + 代码子串 + 元数据；思考与工具结果不索引
const sA = '11111111-0000-4000-8000-000000000001'
const fileA = path.join(projA, `${sA}.jsonl`)
fs.writeFileSync(
  fileA,
  [
    line({ type: 'user', uuid: 'u-zh', timestamp: '2026-01-01T00:00:01.000Z', message: { content: '你好，搜索 foo(bar) 和 console.log("x")' } }),
    line({
      type: 'assistant',
      uuid: 'a-zh',
      timestamp: '2026-01-01T00:00:02.000Z',
      message: {
        content: [
          { type: 'thinking', thinking: 'foo(bar) 只在思考里' },
          { type: 'text', text: '中文片段：foo(bar) again' }
        ]
      }
    }),
    line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { text: 'foo(bar)' } }] } })
  ].join('')
)

// 会话 R1：同一会话内用户 1 次、助手 3 次 → 最佳命中应为助手；R2 只有用户 1 次
const sR1 = '22222222-0000-4000-8000-000000000001'
const sR2 = '33333333-0000-4000-8000-000000000001'
fs.writeFileSync(
  path.join(projA, `${sR1}.jsonl`),
  [
    line({ type: 'user', uuid: 'r1-u', timestamp: 't-r1-u', message: { content: 'alpha once' } }),
    line({ type: 'assistant', uuid: 'r1-a', timestamp: 't-r1-a', message: { content: [{ type: 'text', text: 'alpha alpha alpha answer' }] } })
  ].join('')
)
fs.writeFileSync(
  path.join(projA, `${sR2}.jsonl`),
  line({ type: 'user', uuid: 'r2-u', timestamp: 't-r2-u', message: { content: 'alpha only here' } })
)

// 会话增量：初始只有第一行
const sI = '44444444-0000-4000-8000-000000000001'
const fileI = path.join(projA, `${sI}.jsonl`)
fs.writeFileSync(
  fileI,
  line({ type: 'user', uuid: 'inc-1', timestamp: 't-inc-1', message: { content: 'first INC token' } })
)

// 会话半行：完整行 + 未写完的半行
const sH = '55555555-0000-4000-8000-000000000001'
const fileH = path.join(projA, `${sH}.jsonl`)
const halfFull = JSON.stringify({
  type: 'user',
  uuid: 'half-uuid',
  timestamp: 't-half',
  message: { content: 'HALFTAIL needle content' }
})
fs.writeFileSync(
  fileH,
  line({ type: 'user', uuid: 'h-1', message: { content: 'before half line' } }) + halfFull.slice(0, -6)
)

// 会话截断替换
const sT = '66666666-0000-4000-8000-000000000001'
const fileT = path.join(projA, `${sT}.jsonl`)
fs.writeFileSync(fileT, line({ type: 'user', uuid: 't-old', message: { content: 'OLDTOKEN old body' } }))

// 会话同长度替换
const sS = '77777777-0000-4000-8000-000000000001'
const fileS = path.join(projA, `${sS}.jsonl`)
const sameLineA = line({ type: 'user', uuid: 's-a', message: { content: 'SAMELEN OLDA' } })
const sameLineB = line({ type: 'user', uuid: 's-b', message: { content: 'SAMELEN NEWB' } })
if (Buffer.byteLength(sameLineA) !== Buffer.byteLength(sameLineB)) throw new Error('same size fixture mismatch')
fs.writeFileSync(fileS, sameLineA)

// 会话无尾换行的完整 JSON：应能命中，补换行后不应重复
const sN = '88888888-0000-4000-8000-000000000001'
const fileN = path.join(projA, `${sN}.jsonl`)
fs.writeFileSync(
  fileN,
  JSON.stringify({ type: 'user', uuid: 'nonl-u', timestamp: 't-nonl', message: { content: 'NONL token' } })
)

// 会话删除清理
const sD = '99999999-0000-4000-8000-000000000001'
const fileD = path.join(projA, `${sD}.jsonl`)
fs.writeFileSync(fileD, line({ type: 'user', message: { content: 'DELETEME token' } }))

const mod = await import(pathToFileURL(outFile).href)
const { searchAllSessions, searchIndexSize, resetSearchIndex, refreshSearchIndex } = mod

const checks = []
const check = (name, ok, extra = '') => checks.push([name, !!ok, extra])

try {
  // 1) 中文 / 代码子串 + 最佳命中字段
  const zhHits = await searchAllSessions('你好')
  const zh = zhHits.find((h) => h.sessionId === sA)
  check(
    '中文子串命中并返回最佳命中字段',
    zh && zh.count === 1 && zh.messageUuid === 'u-zh' && zh.role === 'user' && zh.timestamp === '2026-01-01T00:00:01.000Z' && typeof zh.score === 'number' && zh.score > 0 && zh.snippet.includes('你好'),
    JSON.stringify(zh)
  )

  const codeHits = await searchAllSessions('foo(bar)')
  const code = codeHits.find((h) => h.sessionId === sA)
  check(
    '代码标点子串（foo(bar)）命中用户与助手正文，忽略思考/工具',
    code && code.count === 2 && !!code.snippet.includes('foo(bar)'),
    JSON.stringify(code)
  )

  const zhLongHits = await searchAllSessions('中文片段')
  const zhLong = zhLongHits.find((h) => h.sessionId === sA)
  check(
    '中文 ≥3 字子串命中（FTS 路径精确复核）',
    zhLong && zhLong.count === 1 && zhLong.messageUuid === 'a-zh' && zhLong.role === 'assistant',
    JSON.stringify(zhLong)
  )

  const spacedHits = await searchAllSessions('foo(bar) again')
  const spaced = spacedHits.find((h) => h.sessionId === sA)
  check(
    '含空格的代码子串命中',
    spaced && spaced.count === 1 && spaced.messageUuid === 'a-zh',
    JSON.stringify(spaced)
  )

  const quoteHits = await searchAllSessions(`console.log("x")`)
  const quote = quoteHits.find((h) => h.sessionId === sA)
  check('引号等代码字符按字面量匹配', quote && quote.count === 1 && quote.messageUuid === 'u-zh', JSON.stringify(quote))

  // 2) 相关性：R1 最佳命中为 3 次匹配的助手消息，排序在 R2 之前
  const relHits = await searchAllSessions('alpha')
  const r1 = relHits.find((h) => h.sessionId === sR1)
  const r2 = relHits.find((h) => h.sessionId === sR2)
  check(
    '相关性：同一会话最佳命中为高分消息（助手 3 次 > 用户 1 次）',
    r1 && r2 && r1.count === 2 && r1.messageUuid === 'r1-a' && r1.role === 'assistant' && r1.timestamp === 't-r1-a' && r1.snippet.includes('alpha alpha alpha'),
    JSON.stringify(r1)
  )
  check(
    '相关性：结果按会话 score 降序排列',
    relHits.length >= 2 && relHits.indexOf(r1) < relHits.indexOf(r2) && r1.score > r2.score,
    JSON.stringify(relHits.map((h) => [h.sessionId, h.score]))
  )

  // 3) 增量追加：不手动 refresh，搜索也能看到新行且旧计数不重复
  const incBefore = (await searchAllSessions('INC')).find((h) => h.sessionId === sI)
  fs.appendFileSync(
    fileI,
    line({ type: 'assistant', uuid: 'inc-2', timestamp: 't-inc-2', message: { content: [{ type: 'text', text: 'second INC token' }] } })
  )
  const incAfter = (await searchAllSessions('INC')).find((h) => h.sessionId === sI)
  check(
    '增量追加后搜索自动新鲜（1 → 2 条，不重复旧行）',
    incBefore && incBefore.count === 1 && incAfter && incAfter.count === 2 && incAfter.messageUuid === 'inc-1',
    `${JSON.stringify(incBefore)} → ${JSON.stringify(incAfter)}`
  )

  // 4) 半行：未写完不命中；补完后命中且带元数据
  const halfQuery = 'HALFTAIL'
  const halfBefore = (await searchAllSessions(halfQuery)).find((h) => h.sessionId === sH)
  fs.appendFileSync(fileH, halfFull.slice(-6) + '\n')
  const halfAfter = (await searchAllSessions(halfQuery)).find((h) => h.sessionId === sH)
  check(
    '半行未完成时不命中，补完后命中',
    !halfBefore && halfAfter && halfAfter.count === 1 && halfAfter.messageUuid === 'half-uuid' && halfAfter.role === 'user' && halfAfter.timestamp === 't-half',
    `${JSON.stringify(halfBefore)} → ${JSON.stringify(halfAfter)}`
  )

  const nonl1 = (await searchAllSessions('NONL')).find((h) => h.sessionId === sN)
  fs.appendFileSync(fileN, '\n')
  const nonl2 = (await searchAllSessions('NONL')).find((h) => h.sessionId === sN)
  check(
    '无尾换行完整 JSON 命中，补换行后不重复',
    nonl1 && nonl1.count === 1 && nonl1.messageUuid === 'nonl-u' && nonl2 && nonl2.count === 1,
    `${JSON.stringify(nonl1)} → ${JSON.stringify(nonl2)}`
  )

  // 5) 截断替换：旧内容清理、新内容可搜
  const truncBefore = (await searchAllSessions('OLDTOKEN')).find((h) => h.sessionId === sT)
  fs.writeFileSync(fileT, line({ type: 'assistant', uuid: 't-new', timestamp: 't-new', message: { content: 'NEWTOKEN new body' } }))
  const truncOld = (await searchAllSessions('OLDTOKEN')).find((h) => h.sessionId === sT)
  const truncNew = (await searchAllSessions('NEWTOKEN')).find((h) => h.sessionId === sT)
  check(
    '截断替换清理旧记录并索引新内容',
    truncBefore && truncBefore.count === 1 && !truncOld && truncNew && truncNew.count === 1 && truncNew.messageUuid === 't-new' && truncNew.role === 'assistant',
    `${JSON.stringify(truncBefore)} / ${JSON.stringify(truncOld)} / ${JSON.stringify(truncNew)}`
  )

  const sameBefore = (await searchAllSessions('OLDA')).find((h) => h.sessionId === sS)
  fs.writeFileSync(fileS, sameLineB)
  const sameOld = (await searchAllSessions('OLDA')).find((h) => h.sessionId === sS)
  const sameNew = (await searchAllSessions('NEWB')).find((h) => h.sessionId === sS)
  check(
    '同长度替换（mtime 变化、size 不变）清理旧记录',
    sameBefore && sameBefore.count === 1 && !sameOld && sameNew && sameNew.count === 1 && sameNew.messageUuid === 's-b',
    `${JSON.stringify(sameBefore)} / ${JSON.stringify(sameOld)} / ${JSON.stringify(sameNew)}`
  )

  // 6) 删除清理
  const delBefore = (await searchAllSessions('DELETEME')).find((h) => h.sessionId === sD)
  const sizeBeforeDelete = searchIndexSize()
  fs.rmSync(fileD)
  const delAfter = (await searchAllSessions('DELETEME')).find((h) => h.sessionId === sD)
  const sizeAfterDelete = searchIndexSize()
  check(
    '删除会话文件后命中清理且索引条目减少',
    delBefore && delBefore.count === 1 && !delAfter && sizeAfterDelete === sizeBeforeDelete - 1,
    `${JSON.stringify(delBefore)} / ${JSON.stringify(delAfter)} / ${sizeBeforeDelete} → ${sizeAfterDelete}`
  )

  // 7) 持久化：索引库位于当前用户目录；新模块实例直接读 DB 也能命中
  const dbA = path.join(fakeHomeA, '.claude', 'cc-go', 'search-index.sqlite')
  const persistedMod = await import(pathToFileURL(outFile).href + '?persisted=1')
  const persistedSize = persistedMod.searchIndexSize()
  const persistedHit = (await persistedMod.searchAllSessions('你好')).find((h) => h.sessionId === sA)
  check(
    'SQLite 索引持久化在用户目录，重载模块后仍可用',
    fs.existsSync(dbA) && persistedSize >= 1 && persistedHit && persistedHit.messageUuid === 'u-zh',
    `${dbA} / size=${persistedSize} / ${JSON.stringify(persistedHit)}`
  )

  // 8) 用户目录隔离
  const sB = '11111111-0000-4000-8000-000000000001' // 与 A 同 sessionId
  fs.writeFileSync(
    path.join(projB, `${sB}.jsonl`),
    line({ type: 'user', uuid: 'b-user', message: { content: 'ONLYB nickname' } })
  )
  setHome(fakeHomeB)
  const bA = await searchAllSessions('你好')
  const bB = (await searchAllSessions('ONLYB')).find((h) => h.sessionId === sB)
  const dbB = path.join(fakeHomeB, '.claude', 'cc-go', 'search-index.sqlite')
  check(
    '用户目录隔离：B 用户看不到 A 用户索引，且各自有独立索引库',
    bA.length === 0 && bB && bB.messageUuid === 'b-user' && fs.existsSync(dbB),
    `${JSON.stringify(bA)} / ${JSON.stringify(bB)} / ${fs.existsSync(dbB)}`
  )
  setHome(fakeHomeA)

  // 9) refreshSearchIndex：后台刷新后无需搜索即可在 DB 中看到新内容；并发搜索也能保持新鲜
  fs.appendFileSync(
    fileI,
    line({ type: 'user', uuid: 'inc-3', timestamp: 't-inc-3', message: { content: 'third REFRESHONLY token' } })
  )
  await refreshSearchIndex()
  const { DatabaseSync } = await import('node:sqlite')
  let dbRows = []
  {
    const db = new DatabaseSync(dbA)
    try {
      dbRows = db.prepare('SELECT message_uuid, body FROM messages WHERE body_lower LIKE ?').all('%refreshonly%')
    } finally {
      db.close()
    }
  }
  check(
    'refreshSearchIndex 后台同步写入了新内容',
    dbRows.length === 1 && dbRows[0].message_uuid === 'inc-3',
    JSON.stringify(dbRows)
  )

  fs.appendFileSync(
    fileI,
    line({ type: 'user', uuid: 'inc-4', timestamp: 't-inc-4', message: { content: 'fourth RACESEARCH token' } })
  )
  const refreshPromise = refreshSearchIndex()
  const raceHit = (await searchAllSessions('RACESEARCH')).find((h) => h.sessionId === sI)
  await refreshPromise
  check(
    'refresh 进行中发起搜索仍能拿到最新命中',
    raceHit && raceHit.count === 1 && raceHit.messageUuid === 'inc-4',
    JSON.stringify(raceHit)
  )

  // 10) 无 SQLite 降级：关闭 getBuiltinModule('node:sqlite') 后仍可搜索，且不创建索引库
  setHome(fakeHomeC)
  fs.writeFileSync(
    path.join(projC, `${sA}.jsonl`),
    line({ type: 'user', uuid: 'c-fallback', timestamp: 't-c', message: { content: 'FALLBACK 你好 foo(bar)' } })
  )
  const fallbackMod = await import(pathToFileURL(outFile).href + '?fallback=1')
  const origGetBuiltin = process.getBuiltinModule
  process.getBuiltinModule = function (id) {
    if (id === 'node:sqlite') return undefined
    return origGetBuiltin.call(process, id)
  }
  let fallbackHit
  let fallbackSize = -1
  let fallbackResetSize = -1
  let fallbackDbExists = true
  try {
    fallbackHit = (await fallbackMod.searchAllSessions('FALLBACK 你好')).find((h) => h.sessionId === sA)
    fallbackSize = fallbackMod.searchIndexSize()
    fallbackMod.resetSearchIndex()
    fallbackResetSize = fallbackMod.searchIndexSize()
    fallbackDbExists = fs.existsSync(path.join(fakeHomeC, '.claude', 'cc-go', 'search-index.sqlite'))
  } finally {
    process.getBuiltinModule = origGetBuiltin
  }
  check(
    '无 SQLite 降级仍返回命中/字段且不创建索引库',
    fallbackHit && fallbackHit.count === 1 && fallbackHit.messageUuid === 'c-fallback' && fallbackHit.role === 'user' && fallbackHit.timestamp === 't-c' && fallbackHit.snippet.includes('你好') && typeof fallbackHit.score === 'number' && fallbackSize >= 1 && fallbackResetSize === 0 && fallbackDbExists === false,
    `${JSON.stringify(fallbackHit)} / size=${fallbackSize}→${fallbackResetSize} / db=${fallbackDbExists}`
  )

  // 清理 A / B 的持久化索引
  setHome(fakeHomeA)
  resetSearchIndex()
  setHome(fakeHomeB)
  resetSearchIndex()
} finally {
  process.env.HOME = prevHome
  process.env.USERPROFILE = prevProfile
  fs.rmSync(outFile, { force: true })
  fs.rmSync(fakeHomeA, { recursive: true, force: true })
  fs.rmSync(fakeHomeB, { recursive: true, force: true })
  fs.rmSync(fakeHomeC, { recursive: true, force: true })
}

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SEARCH SQLITE OK' : `TEST SEARCH SQLITE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
