/**
 * 回复下方「本轮用量 / Token 消耗明细」纯函数的无 GUI 测试。
 * 用法：npm run test:turnusage
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'turnUsage.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'turnUsage.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
const u = await import(pathToFileURL(outFile).href)

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

// 拆解：inputTokens 是「含缓存」的 prompt 总量 → 未命中 = 总量 − 缓存读 − 缓存写
const b = u.turnUsageBreakdown({ inputTokens: 41081, outputTokens: 1200, cacheReadTokens: 38000, cacheWriteTokens: 81 })
check('拆解：含缓存的输入拆成 未命中 / 缓存读 / 缓存写', b.inputTokens === 3000 && b.cacheReadTokens === 38000 && b.cacheWriteTokens === 81 && b.promptTokens === 41081, JSON.stringify(b))
check('拆解：合计 = 输入 + 输出', b.totalTokens === 42281, String(b.totalTokens))
const noCache = u.turnUsageBreakdown({ inputTokens: 500, outputTokens: 100 })
check('无缓存数据：未命中 = 全部输入、其余为 0', noCache.inputTokens === 500 && noCache.cacheReadTokens === 0 && noCache.cacheWriteTokens === 0 && noCache.totalTokens === 600, JSON.stringify(noCache))
const clamped = u.turnUsageBreakdown({ inputTokens: 100, cacheReadTokens: 80, cacheWriteTokens: 80 })
check('缓存桶超过总量时不出现负数', clamped.inputTokens === 0, JSON.stringify(clamped))

check('命中率：缓存读 ÷ 输入（含缓存）', u.calculateCacheRate(b) === 92.5, String(u.calculateCacheRate(b)))
check('命中率：没有缓存计数 → undefined', u.calculateCacheRate(noCache) === undefined)
check('命中率：prompt 为 0 → undefined', u.calculateCacheRate({ promptTokens: 0, cacheReadTokens: 10, cacheWriteTokens: 0 }) === undefined)

check('速度：1200 tokens / 24s = 50 tokens/s', u.calculateTokenRate(1200, 24000) === 50)
check('速度：缺耗时或输出为 0 → undefined', u.calculateTokenRate(1200, undefined) === undefined && u.calculateTokenRate(0, 1000) === undefined)
check('速度：极慢也给 1，不显示 0', u.calculateTokenRate(1, 100000) === 1)

check('紧凑数：< 1000 原样', u.formatCompactTokenCount(0) === '0' && u.formatCompactTokenCount(12) === '12' && u.formatCompactTokenCount(999) === '999')
check('紧凑数：1.5K / 1M（去掉 .0）', u.formatCompactTokenCount(1500) === '1.5K' && u.formatCompactTokenCount(1000000) === '1M', `${u.formatCompactTokenCount(1500)} ${u.formatCompactTokenCount(1000000)}`)
check('紧凑数：999,999 进位到 1M 而不是 1000K', u.formatCompactTokenCount(999999) === '1M', u.formatCompactTokenCount(999999))
check('紧凑数：1.05M 保留两位', u.formatCompactTokenCount(1050000) === '1.05M', u.formatCompactTokenCount(1050000))

const calls = [
  { durationMs: 2000, firstTokenMs: 400, inputTokens: 1000, outputTokens: 100, stopReason: 'tool_use' },
  { durationMs: 6000, firstTokenMs: 1200, inputTokens: 2000, outputTokens: 300, stopReason: 'end_turn' },
  { durationMs: 2000, outputTokens: 0, stopReason: 'end_turn' }
]
const s = u.summarizeModelCalls(calls)
check('调用汇总：次数 / 是否全部计时', s.count === 3 && s.complete === true, JSON.stringify(s))
check('调用汇总：累计耗时 = 10000ms', s.durationMs === 10000, String(s.durationMs))
check('调用汇总：平均速率 = 400 tokens / 10s = 40', s.average === 40, String(s.average))
check('调用汇总：最快 / 最慢（只统计有输出的调用）', s.fastest === 50 && s.slowest === 50, `${s.fastest}/${s.slowest}`)
check('调用汇总：首字延迟 平均 800ms / 400–1200ms / 2 次', s.latency.count === 2 && s.latency.average === 800 && s.latency.earliest === 400 && s.latency.latest === 1200, JSON.stringify(s.latency))
check('调用汇总：结束原因计数', JSON.stringify(s.reasons) === JSON.stringify([['tool_use', 1], ['end_turn', 2]]), JSON.stringify(s.reasons))
const history = u.summarizeModelCalls([{ inputTokens: 100, outputTokens: 20, stopReason: 'end_turn' }])
check('历史调用：无耗时 → complete=false / 速率缺省', history.complete === false && history.durationMs === undefined && history.average === undefined && history.reasons[0][0] === 'end_turn', JSON.stringify(history))
check('没有调用记录 → undefined', u.summarizeModelCalls([]) === undefined && u.summarizeModelCalls(undefined) === undefined)

const sec = u.formatSeconds(12400)
check('秒数：12.4 秒；整秒不带 .0', sec.kind === 'seconds' && sec.value === '12.4' && u.formatSeconds(2000).value === '2', JSON.stringify(sec))
const min = u.formatSeconds(125000)
check('秒数：≥ 60s 拆成分 + 秒', min.kind === 'minutes' && min.m === 2 && min.s === 5, JSON.stringify(min))

// ---- 浮层定位（对齐 PI-Desktop placeTurnUsage）：夹在对话面板内 + 上方优先 + 可用高度限高 ----
const VP = { width: 1184, height: 824 }
const CHAT = { left: 268, right: 1184, top: 46, bottom: 824 }
const mid = u.placeTurnUsagePopover({ left: 400, top: 500, bottom: 522 }, CHAT, VP)
check('定位：优先放上方（bottom 锚定），maxHeight = 上方可用高度', !!mid && mid.bottom === 824 - 500 + 8 && mid.top === undefined && mid.maxHeight === 500 - 8 - 16 && mid.left === 400, JSON.stringify(mid))
const nearTop = u.placeTurnUsagePopover({ left: 375, top: 241, bottom: 263 }, CHAT, VP)
check('定位：靠顶部仍放上方，高度夹进可用空间（不再顶出窗口）', !!nearTop && nearTop.bottom === 824 - 241 + 8 && nearTop.maxHeight === 241 - 8 - 16 && nearTop.maxHeight > 0, JSON.stringify(nearTop))
const low = u.placeTurnUsagePopover({ left: 300, top: 100, bottom: 122 }, CHAT, VP)
check('定位：上方不足 152 且下方更宽裕 → 放下方', !!low && low.top === 130 && low.bottom === undefined && low.maxHeight === 824 - 16 - 130, JSON.stringify(low))
const bottomReply = u.placeTurnUsagePopover({ left: 300, top: 700, bottom: 722 }, CHAT, VP)
check('定位：靠底部的回复放上方', !!bottomReply && bottomReply.bottom === 824 - 700 + 8 && bottomReply.maxHeight === 700 - 8 - 16, JSON.stringify(bottomReply))
const rightEdge = u.placeTurnUsagePopover({ left: 1100, top: 500, bottom: 522 }, CHAT, VP)
check('定位：贴近面板右边时右缘贴住面板（不越到面板外）', !!rightEdge && rightEdge.left === 1184 - 16 - 328 && rightEdge.maxWidth === 1184 - 16 - (268 + 16), JSON.stringify(rightEdge))
const leftEdge = u.placeTurnUsagePopover({ left: 200, top: 500, bottom: 522 }, CHAT, VP)
check('定位：胶囊在面板左侧时夹到面板左界 + 留白（不压到侧栏）', !!leftEdge && leftEdge.left === 268 + 16, JSON.stringify(leftEdge))
const narrowP = u.placeTurnUsagePopover({ left: 420, top: 500, bottom: 522 }, { left: 268, right: 500, top: 46, bottom: 824 }, VP)
check('定位：窄面板时 maxWidth 收到面板宽度并夹住左边', !!narrowP && narrowP.maxWidth === 200 && narrowP.left === 284, JSON.stringify(narrowP))
check('定位：胶囊滚出视口 → null', u.placeTurnUsagePopover({ left: 400, top: -30, bottom: -8 }, CHAT, VP) === null && u.placeTurnUsagePopover({ left: 400, top: 850, bottom: 872 }, CHAT, VP) === null)
check('定位：面板没有可用宽度 → null', u.placeTurnUsagePopover({ left: 400, top: 500, bottom: 522 }, { left: 280, right: 300, top: 46, bottom: 824 }, VP) === null)
check('定位：上下都没有空间 → null', u.placeTurnUsagePopover({ left: 400, top: 20, bottom: 30 }, CHAT, { width: 1184, height: 40 }) === null)
const noPane = u.placeTurnUsagePopover({ left: 400, top: 500, bottom: 522 }, null, VP)
check('定位：没有面板时以视口为界', !!noPane && noPane.left === 400 && noPane.maxWidth === 1184 - 32 && noPane.bottom === 824 - 500 + 8, JSON.stringify(noPane))

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST TURN USAGE OK' : `TEST TURN USAGE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)