/**
 * 用量 / 实时指标的无 GUI 测试（纯函数，不需要 Electron）：
 * - composerMetrics：TTFT / TPS 估算 + 流式片段速度（修复「长任务里显示 1 tokens/s」）
 * - usageState：assistant / result 两条 usage 事件合并（修复「任务结束上下文占比 400%」）
 * - usageStats：从 result.modelUsage 挑主模型窗口、把累计 total_cost_usd 折成本轮花费
 *
 * 用法：npm run test:metrics
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })

async function bundle(entry, outName) {
  const outFile = path.join(outDir, outName)
  await build({
    entryPoints: [path.join(ROOT, entry)],
    outfile: outFile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'silent'
  })
  return outFile
}

const outFile = await bundle('src/renderer/src/composerMetrics.ts', 'composerMetrics.mjs')
const mod = await import(pathToFileURL(outFile).href)
const {
  composerRuntimeMetrics,
  estimateTokensFromChars,
  nextMetricsRefresh,
  growStreamSegment,
  endStreamSegment,
  streamingTps,
  runtimeHintParts,
  sameRuntimeHint,
  COMPOSER_METRICS_REFRESH_MS,
  CHARS_PER_TOKEN
} = mod

const usageFile = await bundle('src/renderer/src/usageState.ts', 'usageState.mjs')
const { mergeUsage, resetTurnUsage, clearContextUsage } = await import(pathToFileURL(usageFile).href)

const statsFile = await bundle('src/main/usageStats.ts', 'usageStats.mjs')
const { pickContextWindow, turnCost, collectContextWindows } = await import(pathToFileURL(statsFile).href)

const sessionUsageFile = await bundle('src/main/sessionUsage.ts', 'sessionUsage.mjs')
const { lastTurnUsageFromTranscript } = await import(pathToFileURL(sessionUsageFile).href)

// ---------------- composerRuntimeMetrics（TTFT）----------------
// 1. 不在运行中 → undefined
const idle = composerRuntimeMetrics({ busy: false, startedAt: 1000, firstTokenAt: 1500, streamedChars: 100 })
// 2. 没有开始时间 → undefined
const noStart = composerRuntimeMetrics({ busy: true, startedAt: null, firstTokenAt: null, streamedChars: 0 })
// 3. 还没收到首个流式输出 → 只有 estimated，没有 ttft/tps
const waiting = composerRuntimeMetrics({ busy: true, startedAt: 1000, firstTokenAt: null, streamedChars: 0, now: 5000 })
// 4. 估算：8 个 token 量级的字符
const estimated = composerRuntimeMetrics({
  busy: true,
  startedAt: 1000,
  firstTokenAt: 1500,
  streamedChars: 800,
  now: 2000
})
// 5. 有 CLI 报告的 output tokens：优先用它，estimated=false
const reported = composerRuntimeMetrics({
  busy: true,
  startedAt: 1000,
  firstTokenAt: 1500,
  streamedChars: 800,
  reportedOutputTokens: 300,
  now: 2000
})
// 6. 流式时长太短（<250ms）→ 不报 TPS
const tooShort = composerRuntimeMetrics({
  busy: true,
  startedAt: 1000,
  firstTokenAt: 1500,
  streamedChars: 800,
  now: 1600
})
// 7. 没有输出字符也没有报告 → 有 ttft 但没有 tps
const empty = composerRuntimeMetrics({ busy: true, startedAt: 1000, firstTokenAt: 1500, streamedChars: 0, now: 9000 })
// 8. firstTokenAt 早于 startedAt（异常数据）→ 当作还没收到输出
const odd = composerRuntimeMetrics({ busy: true, startedAt: 5000, firstTokenAt: 4000, streamedChars: 80, now: 6000 })

// ---------------- 流式片段速度（streamingTps）----------------
// 一段响应：t=1000 出第一个 delta（200 字符），t=1500 又流出 200 字符（共 400 字符 = 100 tokens）
// → 本段流式时长 500ms → 200 tokens/s
let seg = growStreamSegment(null, 200, 1000)
seg = growStreamSegment(seg, 200, 1500)
const segLive = streamingTps(seg, 1500)
const segLiveLater = streamingTps(seg, 2500) // 还在流式：分母跟到 now → 100 / 1.5s = 67
seg = growStreamSegment(seg, 400, 3500) // 又流出 400 字符：共 800 → 200 tokens / 2.5s = 80
const segGrown = streamingTps(seg, 3500)
const segEnded = endStreamSegment(seg)
const segFrozen = streamingTps(segEnded, 99999) // 结束：冻结在 updatedAt，不随时间衰减
const segTooShort = streamingTps(growStreamSegment(null, 40, 1100), 1100) // 100ms < 250ms → undefined
const segRestart = growStreamSegment(segEnded, 20, 5000) // 结束后的新输出 → 另起一段
// 回归：长任务（整轮 300s、本段 4s 内 800 字符）→ 200 tokens / 4s = 50 tokens/s（不是 1）
const longTurn = streamingTps({ startedAt: 1000, updatedAt: 5000, chars: 800, ended: true }, 301000)

// ---------------- 运行中占位符（runtimeHintParts / sameRuntimeHint）----------------
// 注：runtimeHintParts 不读时钟，metrics 必传（这里显式用同输入 + 固定 now 算出）
// 未运行：running=false，不给 TTFT / TPS（UI 不显示这条提示）
const hintIdleInput = { busy: false, startedAt: 1000, firstTokenAt: 1500, streamedChars: 100, now: 2000 }
const hintIdle = runtimeHintParts(hintIdleInput, composerRuntimeMetrics(hintIdleInput))
// 运行中还没首个输出：无「正在测量…」过渡态，直接 0.0 / 无 TPS
const hintWaitingInput = { busy: true, startedAt: 1000, firstTokenAt: null, streamedChars: 0, now: 5000 }
const hintWaiting = runtimeHintParts(hintWaitingInput, composerRuntimeMetrics(hintWaitingInput))
// 有 TTFT 无 TPS（没有输出字符，测不出速度）
const hintNoTpsInput = { busy: true, startedAt: 1000, firstTokenAt: 2200, streamedChars: 0, now: 9000 }
const hintNoTps = runtimeHintParts(hintNoTpsInput, composerRuntimeMetrics(hintNoTpsInput))
// 有 TTFT + TPS（估算）：ttft 500ms → '0.5'，tps 400 → '400'
const hintFullInput = { busy: true, startedAt: 1000, firstTokenAt: 1500, streamedChars: 800, now: 2000 }
const hintFullMetrics = composerRuntimeMetrics(hintFullInput)
const hintFull = runtimeHintParts(hintFullInput, hintFullMetrics)
// 有 CLI 报告 tokens：estimated=false 透传
const hintReportedInput = {
  busy: true,
  startedAt: 1000,
  firstTokenAt: 1500,
  streamedChars: 800,
  reportedOutputTokens: 300,
  now: 2000
}
const hintReported = runtimeHintParts(hintReportedInput, composerRuntimeMetrics(hintReportedInput))
// 同一输入重复调用 → 完全一致（metrics 同值）；只有字段变了才 false
const hintFullAgainInput = { busy: true, startedAt: 1000, firstTokenAt: 1500, streamedChars: 800, now: 2000 }
const hintFullAgain = runtimeHintParts(hintFullAgainInput, { ...hintFullMetrics })

// ---------------- usage 事件合并（usageState）----------------
// 实测数据：assistant 单次请求 13450 context；result 整轮累加 input 13817 + cache_read 27264 = 41081
const assistantUsage = {
  type: 'usage',
  source: 'assistant',
  inputTokens: 13450,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  contextTokens: 13450
}
const resultUsage = {
  type: 'usage',
  source: 'result',
  inputTokens: 13817,
  outputTokens: 373,
  cacheReadTokens: 27264,
  cacheWriteTokens: 0,
  contextWindow: 1000000,
  durationMs: 7018,
  costUsd: 0.0078,
  numTurns: 3
}
const afterAssistant = mergeUsage({}, assistantUsage)
const afterResult = mergeUsage(afterAssistant, resultUsage)
const pctAfterAssistant = Math.round((afterAssistant.contextTokens / 1000000) * 1000) / 10
const legacyResult = mergeUsage(afterAssistant, { ...resultUsage, contextTokens: 41081 }) // 即使 result 带了上下文也不认
const reset = resetTurnUsage(afterResult)
const afterClear = clearContextUsage(afterResult)

// ---------------- 主模型窗口 / 本轮费用（usageStats）----------------
// 实测：modelUsage 里同时有辅助模型（deepseek-flash）和主模型（deepseek-flash[1m]），窗口可能不同
const modelUsage = {
  aux: { contextWindow: 200000, inputTokens: 825, outputTokens: 100, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
  main: { contextWindow: 1000000, inputTokens: 13817, outputTokens: 373, cacheReadInputTokens: 27264, cacheCreationInputTokens: 0 }
}
const winExact = pickContextWindow(modelUsage, 'main')
const winByName = pickContextWindow({ ...modelUsage, aux: { contextWindow: 200000, inputTokens: 90000 } }, 'renamed-main')
const winNone = pickContextWindow({ aux: { contextWindow: 0 } }, 'main')
const winUndefined = pickContextWindow(undefined, 'main')
// total_cost_usd 是整条 query 的累计值（实测两轮：0.080595 → 0.088395）
const cost1 = turnCost(0.080595, 0)
const cost2 = turnCost(0.088395, cost1.next)
const costReset = turnCost(0.01, cost2.next)
const costMissing = turnCost(undefined, 0.5)

// ---------------- 历史会话用量恢复（sessionUsage：从转录推导）----------------
// 形状对齐真实转录：user 提问 → assistant 按 content block 拆成多条（同 message.id 同 usage）→
// user(tool_result) → assistant 第二回合 → 子代理（isSidechain）→ 本地命令（usage 全 0）
const transcript = [
  { type: 'user', timestamp: '2026-12-21T09:57:00.000Z', message: { role: 'user', content: 'q1' } },
  {
    type: 'assistant',
    timestamp: '2026-12-21T09:57:05.000Z',
    isSidechain: false,
    message: {
      id: 'm1',
      model: 'deepseek-flash',
      usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 }
    }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T09:57:07.000Z',
    isSidechain: false,
    message: {
      id: 'm1',
      model: 'deepseek-flash',
      usage: { input_tokens: 100, cache_read_input_tokens: 900, cache_creation_input_tokens: 0, output_tokens: 50 }
    }
  },
  {
    type: 'user',
    timestamp: '2026-12-21T09:57:08.000Z',
    message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: 'ok' }] }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T09:57:11.000Z',
    isSidechain: true,
    message: {
      id: 'side',
      model: 'haiku',
      usage: { input_tokens: 5, cache_read_input_tokens: 5000, cache_creation_input_tokens: 0, output_tokens: 999 }
    }
  },
  {
    type: 'assistant',
    timestamp: '2026-12-21T09:57:12.000Z',
    isSidechain: false,
    message: {
      id: 'm2',
      model: 'deepseek-flash',
      usage: { input_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0, output_tokens: 30 }
    }
  },
  { type: 'ai-title', timestamp: '2026-12-21T09:57:13.000Z' },
  {
    type: 'assistant',
    timestamp: '2026-12-21T09:57:14.000Z',
    isSidechain: false,
    message: {
      id: 'synthetic',
      model: 'deepseek-flash',
      usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 }
    }
  }
]
const restored = lastTurnUsageFromTranscript(transcript, { 'deepseek-flash': 1000000, haiku: 200000 })
// 最后一条提问还没有答复 → 回退到上一回合的汇总
const unanswered = lastTurnUsageFromTranscript(
  [
    ...transcript.slice(0, 5),
    { type: 'user', timestamp: '2026-12-21T09:58:00.000Z', message: { role: 'user', content: 'q2（还没答复）' } }
  ],
  { 'deepseek-flash': 1000000 }
)
const emptyTranscript = lastTurnUsageFromTranscript([], {})
// collectContextWindows：每个模型各记自己的窗口，无效值跳过
const collected = collectContextWindows({
  'deepseek-flash[1m]': { contextWindow: 1000000 },
  'deepseek-flash': { contextWindow: 1000000 },
  broken: { contextWindow: 0 },
  missing: {}
})
const collectedEmpty = collectContextWindows(undefined)

// ---------------- 历史会话用量：真读转录文件（sessions.loadSessionUsage）----------------
const os = await import('node:os')
const sessionsFile = path.join(outDir, 'sessionsUsage.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: sessionsFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  external: ['@anthropic-ai/claude-agent-sdk']
})
const sessionsMod = await import(pathToFileURL(sessionsFile).href)
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-usage-'))
const projCwd = path.join(fakeHome, 'proj')
const projDir = path.join(fakeHome, '.claude', 'projects', sessionsMod.encodeProjectDirName(projCwd))
fs.mkdirSync(projDir, { recursive: true })
const sessionId = '44444444-4444-4444-8444-444444444444'
fs.writeFileSync(path.join(projDir, `${sessionId}.jsonl`), transcript.map((e) => JSON.stringify(e)).join('\n') + '\n', 'utf8')
const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome
const fileUsage = await sessionsMod.loadSessionUsage({ sessionId, dir: projCwd }, { 'deepseek-flash': 1000000 })
const fileUsageNoWindow = await sessionsMod.loadSessionUsage({ sessionId, dir: projCwd }, {})
const fileUsageMissing = await sessionsMod.loadSessionUsage({ sessionId: '55555555-5555-4555-8555-555555555555' }, { 'deepseek-flash': 1000000 })
process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })
const checks = [
  ['估算：每 4 个字符 1 token', CHARS_PER_TOKEN === 4 && estimateTokensFromChars(0) === 0 && estimateTokensFromChars(1) === 1 && estimateTokensFromChars(4) === 1 && estimateTokensFromChars(5) === 2 && estimateTokensFromChars(800) === 200],
  ['busy=false → undefined', idle === undefined],
  ['startedAt=null → undefined', noStart === undefined],
  ['还没收到首个输出：只有 estimated，无 ttft/tps', !!waiting && waiting.estimated === true && waiting.ttftMs === undefined && waiting.tps === undefined, JSON.stringify(waiting)],
  ['TTFT = 首个输出时间 - 发出时间', estimated?.ttftMs === 500, JSON.stringify(estimated)],
  ['估算 TPS = 200 tokens / 0.5s = 400，estimated=true', estimated?.tps === 400 && estimated?.estimated === true, JSON.stringify(estimated)],
  ['有 CLI 报告 tokens：tps = 300 / 0.5s = 600，estimated=false', reported?.tps === 600 && reported?.estimated === false, JSON.stringify(reported)],
  ['流式时长太短（100ms）不报 TPS', tooShort?.ttftMs === 500 && tooShort?.tps === undefined, JSON.stringify(tooShort)],
  ['没有输出字符也没有报告：有 ttft 无 tps', empty?.ttftMs === 500 && empty?.tps === undefined, JSON.stringify(empty)],
  ['firstTokenAt 早于 startedAt：当作还没收到输出', odd?.ttftMs === undefined && odd?.tps === undefined && odd?.estimated === true, JSON.stringify(odd)],
  ['节流：首次刷新直接通过，1s 内不重复，超过 1s 再刷新', nextMetricsRefresh(1000, undefined) === 1000 && nextMetricsRefresh(1500, 1000) === undefined && nextMetricsRefresh(1000 + COMPOSER_METRICS_REFRESH_MS, 1000) === 2000],

  ['运行中占位：未运行 → running=false / ttftSeconds=0.0 / tpsText=null', hintIdle.running === false && hintIdle.ttftSeconds === '0.0' && hintIdle.tpsText === null, JSON.stringify(hintIdle)],
  ['运行中占位：还没首个输出 → running=true / ttftSeconds=0.0 / tpsText=null（无过渡态）', hintWaiting.running === true && hintWaiting.ttftSeconds === '0.0' && hintWaiting.tpsText === null, JSON.stringify(hintWaiting)],
  ['运行中占位：有 TTFT 无 TPS → ttftSeconds 保留 1 位小数（1.2），tpsText=null', hintNoTps.running === true && hintNoTps.ttftSeconds === '1.2' && hintNoTps.tpsText === null, JSON.stringify(hintNoTps)],
  ['运行中占位：有 TTFT + TPS → tpsText 为整数字符串，取整规则与 streamingTps 一致（400）', hintFull.ttftSeconds === '0.5' && hintFull.tpsText === '400' && hintFull.tpsText === String(Math.max(1, Math.round(estimated.tps))), JSON.stringify(hintFull)],
  ['运行中占位：estimated 透传（估算 true / 有报告 tokens false）', hintFull.estimated === true && hintReported.estimated === false && hintReported.tpsText === '600', `${JSON.stringify(hintFull)} ${JSON.stringify(hintReported)}`],
  ['运行中占位：同一输入重复调用结果相同，sameRuntimeHint 判等正确（不同则 false）', sameRuntimeHint(hintFull, hintFullAgain) && sameRuntimeHint(hintFull, { ...hintFull }) && !sameRuntimeHint(hintFull, hintReported) && !sameRuntimeHint(hintIdle, hintWaiting) && !sameRuntimeHint(hintFull, { ...hintFull, ttftSeconds: '0.6' }) && !sameRuntimeHint(hintFull, { ...hintFull, tpsText: null }) && !sameRuntimeHint(hintFull, { ...hintFull, estimated: false }) && !sameRuntimeHint(hintFull, { ...hintFull, running: false }), `${JSON.stringify(hintFull)} ${JSON.stringify(hintFullAgain)}`],

  ['流式片段：null → undefined', streamingTps(null, 1000) === undefined && streamingTps(undefined, 1000) === undefined],
  ['流式片段：400 字符 / 0.5s = 200 tokens/s', segLive === 200, JSON.stringify(segLive)],
  ['流式片段：还在流式时分母跟到 now（100 tokens / 1.5s = 67）', segLiveLater === 67, JSON.stringify(segLiveLater)],
  ['流式片段：继续累加（200 tokens / 2.5s = 80）', segGrown === 80 && seg.chars === 800 && seg.startedAt === 1000, JSON.stringify(seg)],
  ['流式片段：响应结束（ended）后冻结，不随时间衰减', segEnded?.ended === true && segFrozen === 80, `${JSON.stringify(segEnded)} ${segFrozen}`],
  ['流式片段：时长不足 250ms 不报速度', segTooShort === undefined, JSON.stringify(segTooShort)],
  ['流式片段：结束后再输出 → 另起一段', segRestart.startedAt === 5000 && segRestart.chars === 20 && !segRestart.ended, JSON.stringify(segRestart)],
  ['回归：整轮 300s 的长任务，4s 流式 800 字符 → 50 tokens/s（不是 1）', longTurn === 50, JSON.stringify(longTurn)],

  ['assistant 事件：contextTokens = 当前上下文占用 13450，output_tokens=0 不刷成 0', afterAssistant.contextTokens === 13450 && afterAssistant.outputTokens === undefined, JSON.stringify(afterAssistant)],
  ['result 事件不覆盖上下文占用（不把整轮累加 41081 当上下文）', afterResult.contextTokens === 13450, JSON.stringify(afterResult)],
  ['上下文占比 = 13450 / 1000000 → 1.3%（不是 410%）', pctAfterAssistant === 1.3, `${pctAfterAssistant}`],
  ['result 事件：整轮吞吐 = 373 tokens / 7.018s = 53 tokens/s', afterResult.throughput === 53, JSON.stringify(afterResult.throughput)],
  ['result 事件：窗口 / 耗时 / 费用 / 轮次 都收下', afterResult.contextWindow === 1000000 && afterResult.durationMs === 7018 && afterResult.costUsd === 0.0078 && afterResult.numTurns === 3, JSON.stringify(afterResult)],
  ['即使 result 事件带了 contextTokens 也不当上下文（只认 assistant）', legacyResult.contextTokens === 13450, JSON.stringify(legacyResult)],
  ['新一轮：清掉耗时 / 费用 / 吞吐，保留上下文占用与窗口', reset.contextTokens === 13450 && reset.contextWindow === 1000000 && reset.throughput === undefined && reset.costUsd === undefined && reset.outputTokens === undefined && reset.durationMs === undefined && reset.numTurns === undefined, JSON.stringify(reset)],
  ['/clear：清掉上下文占用，只留窗口', afterClear.contextTokens === undefined && afterClear.contextWindow === 1000000, JSON.stringify(afterClear)],

  ['主模型窗口：按主模型 id 精确匹配 → 1000000（不是辅助模型的 200000）', winExact === 1000000, JSON.stringify(winExact)],
  ['主模型窗口：名字对不上时取 token 用量最大的条目 → 200000', winByName === 200000, JSON.stringify(winByName)],
  ['主模型窗口：没有有效窗口 → undefined', winNone === undefined && winUndefined === undefined, `${winNone} ${winUndefined}`],
  ['本轮费用：第一条 result 就是全额（0.080595）', Math.abs((cost1.cost ?? -1) - 0.080595) < 1e-9 && cost1.next === 0.080595, JSON.stringify(cost1)],
  ['本轮费用：第二条 result 取差值（0.088395 - 0.080595 = 0.0078）', Math.abs((cost2.cost ?? -1) - 0.0078) < 1e-9 && cost2.next === 0.088395, JSON.stringify(cost2)],
  ['本轮费用：累计值回落（/clear 重置）→ 直接当本轮值', Math.abs((costReset.cost ?? -1) - 0.01) < 1e-9, JSON.stringify(costReset)],
  ['本轮费用：没有 total_cost_usd → undefined，baseline 不变', costMissing.cost === undefined && costMissing.next === 0.5, JSON.stringify(costMissing)],

  ['历史会话恢复：上下文占用取最后一条 assistant 的 prompt 侧（20 + 1000 = 1020）', restored.contextTokens === 1020, JSON.stringify(restored)],
  ['历史会话恢复：窗口按转录里的模型 id 查缓存 → 1000000', restored.contextWindow === 1000000 && restored.model === 'deepseek-flash', JSON.stringify(restored)],
  ['历史会话恢复：整轮 input/output/缓存去重累加（120 / 80 / 1900）', restored.inputTokens === 120 && restored.outputTokens === 80 && restored.cacheReadTokens === 1900 && restored.cacheWriteTokens === 0, JSON.stringify(restored)],
  ['历史会话恢复：轮次 = 去重后的 assistant 条数（2），耗时 = 首条提问 → 最后一条 assistant（12s）', restored.numTurns === 2 && restored.durationMs === 12000, JSON.stringify(restored)],
  ['历史会话恢复：速度 = 80 tokens / 12s ≈ 7 tokens/s', restored.throughput === 7, JSON.stringify(restored.throughput)],
  ['历史会话恢复：子代理（isSidechain）与 synthetic（usage 全 0）不计入', restored.outputTokens !== 1079 && restored.cacheReadTokens !== 6900 && restored.numTurns === 2, JSON.stringify(restored)],
  ['历史会话恢复：最后一条提问还没答复 → 回退到上一回合（1000 上下文 / 50 输出 / 7s）', unanswered.contextTokens === 1000 && unanswered.outputTokens === 50 && unanswered.inputTokens === 100 && unanswered.cacheReadTokens === 900 && unanswered.numTurns === 1 && unanswered.durationMs === 7000 && unanswered.throughput === 7, JSON.stringify(unanswered)],
  ['历史会话恢复：没有转录内容 → 空对象（状态行不显示）', Object.keys(emptyTranscript).length === 0, JSON.stringify(emptyTranscript)],
  ['窗口缓存：每个模型各记自己的窗口，0 / 缺失跳过', Object.keys(collected).length === 2 && collected['deepseek-flash'] === 1000000 && collected['deepseek-flash[1m]'] === 1000000 && Object.keys(collectedEmpty).length === 0, JSON.stringify(collected)],

  ['读转录文件：按 sessionId + dir 找到 jsonl，恢复出上次用量（含窗口）', fileUsage.contextTokens === 1020 && fileUsage.contextWindow === 1000000 && fileUsage.outputTokens === 80 && fileUsage.throughput === 7, JSON.stringify(fileUsage)],
  ['读转录文件：窗口缓存里没有该模型 → 只有 token 数，没有 contextWindow', fileUsageNoWindow.contextTokens === 1020 && fileUsageNoWindow.contextWindow === undefined, JSON.stringify(fileUsageNoWindow)],
  ['读转录文件：会话不存在 / 没有转录 → 空对象', Object.keys(fileUsageMissing).length === 0, JSON.stringify(fileUsageMissing)]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
fs.rmSync(usageFile, { force: true })
fs.rmSync(statsFile, { force: true })
fs.rmSync(sessionUsageFile, { force: true })
fs.rmSync(sessionsFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? `TEST COMPOSER METRICS OK (${checks.length})` : `TEST COMPOSER METRICS FAILED (${failed}/${checks.length})`)
process.exit(failed === 0 ? 0 : 1)
