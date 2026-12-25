/**
 * Ctrl+K 正文搜索索引的无 GUI 测试：在临时目录里伪造 HOME，
 * 构造 ~/.claude/projects 下的 jsonl，验证 searchAllSessions 的命中、过滤与缓存行为。
 * 不触碰真实 ~/.claude。
 *
 * 用法：npm run test:search
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'search.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'search.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')
const projDir = path.join(projectsRoot, 'C--fake-proj')
fs.mkdirSync(projDir, { recursive: true })

const line = (obj) => `${JSON.stringify(obj)}\n`

// 会话 A：正文里有 NEEDLE（用户 1 条 + 助手 1 条）；思考、工具入参、工具结果里也有，但不应计入
const sA = 'aaaa1111-0000-4000-8000-000000000001'
const fileA = path.join(projDir, `${sA}.jsonl`)
const contentA = [
  line({ type: 'user', message: { content: 'hello there NEEDLE here' } }),
  line({
    type: 'assistant',
    message: {
      content: [
        { type: 'thinking', thinking: 'NEEDLE inside thinking' },
        { type: 'text', text: 'answer mentions needle twice: needle' }
      ]
    }
  }),
  line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'NEEDLE in tool result' }] } }),
  line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file: 'NEEDLE' } }] } })
].join('')
fs.writeFileSync(fileA, contentA)

// 会话 B：NEEDLE 只出现在思考块里 → 不应命中
const sB = 'bbbb2222-0000-4000-8000-000000000001'
const fileB = path.join(projDir, `${sB}.jsonl`)
fs.writeFileSync(
  fileB,
  line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'only NEEDLE here' }] } })
)

// 会话 C：完全不包含
const sC = 'cccc3333-0000-4000-8000-000000000001'
const fileC = path.join(projDir, `${sC}.jsonl`)
fs.writeFileSync(fileC, line({ type: 'user', message: { content: 'nothing relevant' } }))

// 会话 D：唯一一行是纯 tool_result（内容含搜索词）→ 预过滤应跳过，不命中
const sD = 'dddd4444-0000-4000-8000-000000000001'
const fileD = path.join(projDir, `${sD}.jsonl`)
fs.writeFileSync(
  fileD,
  line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'PREFILTER inside tool result' }] } })
)

// 会话 E：同一行除 tool_result 外还含 text 块 → 预过滤不能跳过，仍能命中
const sE = 'eeee5555-0000-4000-8000-000000000001'
const fileE = path.join(projDir, `${sE}.jsonl`)
fs.writeFileSync(
  fileE,
  line({
    type: 'user',
    message: {
      content: [
        { type: 'tool_result', content: 'plain tool payload' },
        { type: 'text', text: 'BOUNDARY in text block' }
      ]
    }
  })
)

// 非 jsonl 文件：不应被当成会话
fs.writeFileSync(path.join(projDir, 'notes.txt'), 'NEEDLE in a text file\n')

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { searchAllSessions, searchIndexSize, resetSearchIndex } = mod

const hits1 = await searchAllSessions('NEEDLE')
const hitA = hits1.find((h) => h.sessionId === sA)
const hitB = hits1.find((h) => h.sessionId === sB)
const hitByNote = hits1.find((h) => h.sessionId === 'notes')
const sizeAfterFirst = searchIndexSize()

// 忽略大小写
const hitsLower = await searchAllSessions('NeEdLe')
const hitALower = hitsLower.find((h) => h.sessionId === sA)

// 缓存命中：再查一次，索引大小不变、结果一致
const hits2 = await searchAllSessions('NEEDLE')
const sizeAfterSecond = searchIndexSize()
const sameResult = JSON.stringify(hits1) === JSON.stringify(hits2)

// 文件被追加内容后应重新解析（mtime/size 变化）
fs.appendFileSync(fileA, line({ type: 'assistant', message: { content: [{ type: 'text', text: 'a third NEEDLE' }] } }))
const hits3 = await searchAllSessions('NEEDLE')
const hitA3 = hits3.find((h) => h.sessionId === sA)

// 文件删除后应从索引里清掉
fs.rmSync(fileC)
const hits4 = await searchAllSessions('nothing relevant')
fs.rmSync(fileA)
fs.rmSync(fileB)
const hits5 = await searchAllSessions('NEEDLE')

// 空查询
const hitsEmpty = await searchAllSessions('   ')

// 预过滤边界：纯 tool_result 行不命中；带 text 块的同一行仍命中
const hitsToolOnly = await searchAllSessions('PREFILTER')
const hitE = (await searchAllSessions('BOUNDARY')).find((h) => h.sessionId === sE)

// 重置索引
resetSearchIndex()

const checks = [
  ['命中会话 A，返回片段与命中条数（2 条：用户 + 助手正文）', !!hitA && hitA.count === 2 && hitA.snippet.includes('NEEDLE'), JSON.stringify(hitA)],
  ['只出现在思考块里的会话不命中', !hitB, JSON.stringify(hitB)],
  ['非 jsonl 文件不当作会话', !hitByNote, JSON.stringify(hitByNote)],
  ['片段带上下文（命中前有 hello there）', !!hitA && hitA.snippet.includes('hello there'), hitA?.snippet ?? ''],
  ['不区分大小写', !!hitALower && hitALower.count === 2, JSON.stringify(hitALower)],
  ['缓存生效：两次查询结果一致且索引条目数不变', sameResult && sizeAfterFirst === sizeAfterSecond && sizeAfterFirst >= 3, `${sizeAfterFirst} → ${sizeAfterSecond}`],
  ['文件变化后重新解析（命中数 2 → 3）', !!hitA3 && hitA3.count === 3, JSON.stringify(hitA3)],
  ['文件删除后不再命中', hits4.length === 0, JSON.stringify(hits4)],
  ['会话全部删除后命中为空', hits5.length === 0, JSON.stringify(hits5)],
  ['空查询返回空数组', Array.isArray(hitsEmpty) && hitsEmpty.length === 0, JSON.stringify(hitsEmpty)],
  ['resetSearchIndex 清空缓存', searchIndexSize() === 0, `${searchIndexSize()}`],
  ['纯 tool_result 行即使含搜索词也不命中', hitsToolOnly.length === 0, JSON.stringify(hitsToolOnly)],
  ['tool_result 行附带 text 块时仍能命中', !!hitE && hitE.count === 1, JSON.stringify(hitE)]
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
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SEARCH INDEX OK' : `TEST SEARCH INDEX FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
