/**
 * 运行中实时指标（TTFT / TPS）的无 GUI 测试：纯函数，不需要 Electron。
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
const outFile = path.join(outDir, 'composerMetrics.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'composerMetrics.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const mod = await import(pathToFileURL(outFile).href)
const {
  composerRuntimeMetrics,
  estimateTokensFromChars,
  nextMetricsRefresh,
  COMPOSER_METRICS_REFRESH_MS,
  CHARS_PER_TOKEN
} = mod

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
  ['节流：首次刷新直接通过，1s 内不重复，超过 1s 再刷新', nextMetricsRefresh(1000, undefined) === 1000 && nextMetricsRefresh(1500, 1000) === undefined && nextMetricsRefresh(1000 + COMPOSER_METRICS_REFRESH_MS, 1000) === 2000]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST COMPOSER METRICS OK' : `TEST COMPOSER METRICS FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
