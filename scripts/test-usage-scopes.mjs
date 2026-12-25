/**
 * 会话级三档用量统计的测试（对齐 PI-Desktop PR #2949 的「最近请求 / 本轮 / 全会话」）：
 *  - sessionUsage.sessionUsageScopes：从转录行算出三档（同 message.id 去重、子代理排除、synthetic 跳过）；
 *  - turnUsage.scopeFromUsage：实时用量快照折成一档（没观测到的字段不补 0）；
 *  - sessions.loadSessionUsageScopes：真读转录文件（顺序读完整条，不是只看末尾）。
 *
 * 用法：npm run test:scopes
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })

async function bundle(entry, outName, external = []) {
  const outFile = path.join(outDir, outName)
  await build({
    entryPoints: [path.join(ROOT, entry)],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent',
    ...(external.length ? { external } : {})
  })
  return outFile
}

const usageFile = await bundle('src/main/sessionUsage.ts', 'usageScopes.mjs')
const { sessionUsageScopes, lastTurnUsageFromTranscript } = await import(pathToFileURL(usageFile).href)
const turnUsageFile = await bundle('src/renderer/src/turnUsage.ts', 'usageScopesTurn.mjs')
const { scopeFromUsage } = await import(pathToFileURL(turnUsageFile).href)
const sessionsFile = await bundle('src/main/sessions.ts', 'usageScopesSessions.mjs', ['@anthropic-ai/claude-agent-sdk'])
const sessionsMod = await import(pathToFileURL(sessionsFile).href)

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}

// ---------------- 转录样本 ----------------
// 第 1 轮：两条 assistant 响应（m1 拆成两条 content block、m2 一条），中间夹子代理与工具结果
// 第 2 轮：一条 assistant 响应（m3）；最后还有一条 usage 全 0 的本地命令消息
const transcript = [
  { type: 'user', timestamp: '2026-12-21T10:00:00.000Z', message: { role: 'user', content: 'q1' } },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:00:05.000Z',
    isSidechain: false,
    message: { id: 'm1', model: 'deepseek-flash', usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:00:07.000Z',
    isSidechain: false,
    message: { id: 'm1', model: 'deepseek-flash', usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } }
  },
  {
    type: 'user',
    timestamp: '2026-12-21T10:00:08.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:00:11.000Z',
    isSidechain: true,
    message: { id: 'side', model: 'haiku', usage: { input_tokens: 5, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0, output_tokens: 999 } }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:00:12.000Z',
    isSidechain: false,
    message: { id: 'm2', model: 'deepseek-flash', usage: { input_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0, output_tokens: 30 } }
  },
  { type: 'user', timestamp: '2026-12-21T10:01:00.000Z', message: { role: 'user', content: 'q2' } },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:01:04.000Z',
    isSidechain: false,
    message: { id: 'm3', model: 'deepseek-flash', usage: { input_tokens: 30, cache_read_input_tokens: 1500, cache_creation_input_tokens: 0, output_tokens: 70 } }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:01:05.000Z',
    isSidechain: false,
    message: { id: 'synthetic', model: 'deepseek-flash', usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 } }
  }
]

const scopes = sessionUsageScopes(transcript, { 'deepseek-flash': 1000000 })
const req = scopes.lastRequest
const turn = scopes.lastTurn
const all = scopes.session

check('最近请求：只有最后一条响应的用量', !!req && req.inputTokens === 30 && req.cacheReadTokens === 1500 && req.outputTokens === 70 && req.requests === 1, JSON.stringify(req))
check('最近请求：prompt 侧 = 输入 + 缓存读 + 缓存写', !!req && req.promptTokens === 1530 && req.totalTokens === 1600, JSON.stringify(req))
check('最近请求：contextTokens = 该次请求的 prompt 侧', !!req && req.contextTokens === 1530)
check('最近请求：历史没有耗时观测值 → 缺省而不是 0', !!req && req.durationMs === undefined && req.throughput === undefined)

check('本轮：只算最后一轮（m3）', !!turn && turn.inputTokens === 30 && turn.cacheReadTokens === 1500 && turn.outputTokens === 70 && turn.requests === 1, JSON.stringify(turn))
check('本轮：耗时按时间戳跨度算 4s，吞吐 70/4 ≈ 18 tokens/s', !!turn && turn.durationMs === 4000 && turn.throughput === 18, JSON.stringify(turn))

check('全会话：三条响应（m1/m2/m3）累加，m1 的两条 content block 去重', !!all && all.requests === 3 && all.inputTokens === 150 && all.cacheReadTokens === 3400 && all.outputTokens === 150, JSON.stringify(all))
check('全会话：子代理与全 0 的本地命令不计入', !!all && all.cacheReadTokens === 3400 && all.outputTokens === 150)
check('全会话：prompt = 3550，合计 = 3700', !!all && all.promptTokens === 3550 && all.totalTokens === 3700, JSON.stringify(all))
check('全会话：没有耗时观测值', !!all && all.durationMs === undefined && all.throughput === undefined)

const emptyScopes = sessionUsageScopes([], {})
check('空转录：三档都缺省', !emptyScopes.lastRequest && !emptyScopes.lastTurn && !emptyScopes.session, JSON.stringify(emptyScopes))

// ---------------- 压缩边界（compact_boundary）：上下文占用取 post tokens ----------------
// 重开刚 /compact 完的会话时，最后一条 assistant 是压缩前的 → 状态行必须用边界里的 post tokens。
const compactBase = [
  { type: 'user', timestamp: '2026-12-21T10:00:00.000Z', message: { role: 'user', content: 'q1' } },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:00:05.000Z',
    isSidechain: false,
    message: { id: 'm1', model: 'deepseek-flash', usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 } }
  }
]
// (a) jsonl camelCase：compactMetadata.postTokens
const compactCamel = [
  ...compactBase,
  {
    type: 'system',
    subtype: 'compact_boundary',
    timestamp: '2026-12-21T10:01:00.000Z',
    compactMetadata: { trigger: 'manual', preTokens: 1000, postTokens: 420, durationMs: 8711 }
  }
]
const camelTurn = lastTurnUsageFromTranscript(compactCamel)
const camelScopes = sessionUsageScopes(compactCamel)
check(
  '压缩边界（camelCase）：lastTurn.contextTokens 取 postTokens，而不是压缩前的 1000',
  camelTurn.contextTokens === 420,
  JSON.stringify(camelTurn)
)
check(
  '压缩边界（camelCase）：本轮汇总仍保留压缩前最后一轮（输入 / 输出 / 请求数不变）',
  !!camelScopes.lastTurn &&
    camelScopes.lastTurn.inputTokens === 100 &&
    camelScopes.lastTurn.cacheReadTokens === 900 &&
    camelScopes.lastTurn.outputTokens === 50 &&
    camelScopes.lastTurn.requests === 1 &&
    camelScopes.lastTurn.contextTokens === 420,
  JSON.stringify(camelScopes.lastTurn)
)
check(
  '压缩边界（camelCase）：最近请求仍是最后一条真实响应（contextTokens 不被边界改写）',
  !!camelScopes.lastRequest && camelScopes.lastRequest.contextTokens === 1000 && camelScopes.lastRequest.totalTokens === 1050,
  JSON.stringify(camelScopes.lastRequest)
)

// (b) SDK snake_case：compact_metadata.post_tokens
const compactSnake = [
  ...compactBase,
  {
    type: 'system',
    subtype: 'compact_boundary',
    timestamp: '2026-12-21T10:01:00.000Z',
    compact_metadata: { trigger: 'auto', pre_tokens: 1000, post_tokens: 512 }
  }
]
const snakeTurn = lastTurnUsageFromTranscript(compactSnake)
check('压缩边界（snake_case）：兼容 compact_metadata.post_tokens', snakeTurn.contextTokens === 512, JSON.stringify(snakeTurn))

// (c) 边界之后又有新的 assistant：以新响应自己的 prompt 侧（contextTokens）为准
const compactThenReply = [
  ...compactCamel,
  { type: 'user', timestamp: '2026-12-21T10:02:00.000Z', message: { role: 'user', content: 'q2' } },
  {
    type: 'assistant',
    timestamp: '2026-12-21T10:02:04.000Z',
    isSidechain: false,
    message: { id: 'm2', model: 'deepseek-flash', usage: { input_tokens: 30, cache_read_input_tokens: 400, cache_creation_input_tokens: 0, output_tokens: 20 } }
  }
]
const afterScopes = sessionUsageScopes(compactThenReply)
check(
  '压缩边界后新响应：contextTokens 取新 assistant（430），本轮只算新回合',
  !!afterScopes.lastTurn &&
    afterScopes.lastTurn.contextTokens === 430 &&
    afterScopes.lastTurn.inputTokens === 30 &&
    afterScopes.lastTurn.outputTokens === 20 &&
    afterScopes.lastTurn.requests === 1,
  JSON.stringify(afterScopes.lastTurn)
)

// (d) 边界没有有效的 post tokens：不覆盖此前 assistant 的上下文占用
const compactNoPost = [
  ...compactBase,
  { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 1000 } }
]
const noPostTurn = lastTurnUsageFromTranscript(compactNoPost)
check('压缩边界缺 post tokens：保留此前 assistant 的上下文占用', noPostTurn.contextTokens === 1000, JSON.stringify(noPostTurn))

// ---------------- 实时快照折成一档 ----------------
check('快照为空 → undefined', scopeFromUsage({}) === undefined)
const live = scopeFromUsage({
  inputTokens: 100,
  cacheReadTokens: 900,
  cacheWriteTokens: 0,
  outputTokens: 50,
  contextTokens: 1000,
  durationMs: 4000,
  throughput: 18,
  numTurns: 2
})
check('快照：prompt 含缓存、合计 = prompt + 输出', !!live && live.promptTokens === 1000 && live.totalTokens === 1050, JSON.stringify(live))
check('快照：请求次数 / 上下文 / 耗时 / 吞吐都带上', !!live && live.requests === 2 && live.contextTokens === 1000 && live.durationMs === 4000 && live.throughput === 18, JSON.stringify(live))
const partial = scopeFromUsage({ contextTokens: 1234 })
check('快照只有上下文占用时：耗时 / 吞吐缺省，不补 0', !!partial && partial.inputTokens === 0 && partial.requests === 0 && partial.durationMs === undefined && partial.throughput === undefined && partial.contextTokens === 1234, JSON.stringify(partial))

// ---------------- 真读转录文件 ----------------
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-scopes-'))
const projCwd = path.join(fakeHome, 'proj')
const projDir = path.join(fakeHome, '.claude', 'projects', sessionsMod.encodeProjectDirName(projCwd))
fs.mkdirSync(projDir, { recursive: true })
const sessionId = '66666666-6666-4666-8666-666666666666'
const lines = transcript.map((e) => JSON.stringify(e))
// 末尾追加一行被截断的半行：必须被忽略而不是让整次读取失败
fs.writeFileSync(path.join(projDir, `${sessionId}.jsonl`), `${lines.join('\n')}\n{"type":"assistant","message":{"id":"half`, 'utf8')
const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome
const transcriptFile = path.join(projDir, `${sessionId}.jsonl`)
const fileScopes = await sessionsMod.loadSessionUsageScopes({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
const missingScopes = await sessionsMod.loadSessionUsageScopes({ sessionId: '77777777-7777-4777-8777-777777777777' }, {})

check('读文件：三档与纯函数结果一致', !!fileScopes.session && fileScopes.session.totalTokens === 3700 && fileScopes.session.requests === 3, JSON.stringify(fileScopes.session))
check('读文件：最近请求 / 本轮也在', !!fileScopes.lastRequest && fileScopes.lastRequest.totalTokens === 1600 && !!fileScopes.lastTurn && fileScopes.lastTurn.durationMs === 4000, JSON.stringify(fileScopes.lastTurn))
check('读文件：末尾半行被忽略，不影响结果', fileScopes.session.requests === 3)
check('读文件：找不到会话 → 空对象', Object.keys(missingScopes).length === 0, JSON.stringify(missingScopes))

// ---------------- 指纹缓存 ----------------
const againScopes = await sessionsMod.loadSessionUsageScopes({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
check(
  '缓存：同一会话连续两次调用结果一致',
  JSON.stringify(againScopes) === JSON.stringify(fileScopes),
  JSON.stringify(againScopes)
)

// 追加一条新的 assistant 记录（末尾半行前补换行，保持半行仍是无效行）
const extraEntry = {
  type: 'assistant',
  timestamp: '2026-12-21T10:02:00.000Z',
  isSidechain: false,
  message: { id: 'm4', model: 'deepseek-flash', usage: { input_tokens: 10, cache_read_input_tokens: 100, cache_creation_input_tokens: 0, output_tokens: 20 } }
}
fs.appendFileSync(transcriptFile, `\n${JSON.stringify(extraEntry)}\n`, 'utf8')
const appendedScopes = await sessionsMod.loadSessionUsageScopes({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
check(
  '缓存：追加记录后指纹变化会重算（requests / totalTokens 变大）',
  !!appendedScopes.session &&
    appendedScopes.session.requests > fileScopes.session.requests &&
    appendedScopes.session.totalTokens > fileScopes.session.totalTokens,
  JSON.stringify(appendedScopes.session)
)

// 只重写相同内容（强制改 mtime，size 不变）后调用：结果应保持一致
const rewritten = fs.readFileSync(transcriptFile, 'utf8')
fs.writeFileSync(transcriptFile, rewritten, 'utf8')
const bumped = new Date(Date.now() + 5000)
fs.utimesSync(transcriptFile, bumped, bumped)
const rewrittenScopes = await sessionsMod.loadSessionUsageScopes({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
check(
  '缓存：只重写相同内容（mtime 变）后结果仍一致',
  JSON.stringify(rewrittenScopes) === JSON.stringify(appendedScopes),
  JSON.stringify(rewrittenScopes.session)
)

const missingAgain = await sessionsMod.loadSessionUsageScopes({ sessionId: '77777777-7777-4777-8777-777777777777' }, {})
const cachedStill = await sessionsMod.loadSessionUsageScopes({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
check(
  '缓存：找不到的会话返回空对象且不影响已缓存会话',
  Object.keys(missingAgain).length === 0 && JSON.stringify(cachedStill) === JSON.stringify(rewrittenScopes),
  JSON.stringify(missingAgain)
)

// 真读转录：压缩边界行不会被「纯工具结果」预过滤跳过，本轮上下文占用为 post tokens
const compactSessionId = '88888888-8888-4888-8888-888888888888'
fs.writeFileSync(
  path.join(projDir, `${compactSessionId}.jsonl`),
  `${compactCamel.map((e) => JSON.stringify(e)).join('\n')}\n`,
  'utf8'
)
const compactFileScopes = await sessionsMod.loadSessionUsageScopes({ sessionId: compactSessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
check(
  '读文件：compact_boundary 保留，本轮 contextTokens = postTokens（420）',
  !!compactFileScopes.lastTurn && compactFileScopes.lastTurn.contextTokens === 420 && compactFileScopes.lastTurn.outputTokens === 50,
  JSON.stringify(compactFileScopes.lastTurn)
)

process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })

fs.rmSync(usageFile, { force: true })
fs.rmSync(turnUsageFile, { force: true })
fs.rmSync(sessionsFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST USAGE SCOPES OK' : `TEST USAGE SCOPES FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
