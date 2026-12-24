/**
 * 思考尾部实时摘录的纯函数测试（对齐 PI-Desktop PR #2773 的 use-thinking-excerpt）。
 *
 * 覆盖：24 字符块对齐、100ms 合并节流、结束补最后一个不完整块并静止、尾部窗口。
 * 用法：npm run test:thinking
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'thinkingExcerpt.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'thinkingExcerpt.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
const m = await import(pathToFileURL(outFile).href)

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}

const BLOCK = m.THINKING_EXCERPT_BLOCK
const WINDOW = m.THINKING_EXCERPT_WINDOW
const INTERVAL = m.THINKING_EXCERPT_INTERVAL_MS

// ---------------- 常量与块对齐 ----------------
check('块大小 24 / 窗口 48 / 节流 100ms', BLOCK === 24 && WINDOW === 48 && INTERVAL === 100, `${BLOCK}/${WINDOW}/${INTERVAL}`)
check('块对齐：不足一块 → 0', m.alignedExcerptLength(0) === 0 && m.alignedExcerptLength(23) === 0)
check('块对齐：向下取整到 24 的倍数', m.alignedExcerptLength(24) === 24 && m.alignedExcerptLength(47) === 24 && m.alignedExcerptLength(72) === 72)
check('块对齐：非法输入 → 0', m.alignedExcerptLength(NaN) === 0 && m.alignedExcerptLength(-5) === 0)

// ---------------- 尾部摘录窗口 ----------------
const text = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'
check('摘录：取已提交前缀的最后 48 个字符', m.thinkingExcerpt(text, 50) === text.slice(2, 50), m.thinkingExcerpt(text, 50))
check('摘录：不足窗口时给全部', m.thinkingExcerpt('abc', 3) === 'abc' && m.thinkingExcerpt('abc') === 'abc')
check('摘录：已提交长度 0 → 空', m.thinkingExcerpt(text, 0) === '')
check('摘录：空文本 → 空', m.thinkingExcerpt('') === '')

// ---------------- 攒块 + 节流 + 结束补尾块 ----------------
check('攒不满一块不提交', m.nextThinkingExcerpt(null, 10, 1000, false) === null)
check('空文本不提交', m.nextThinkingExcerpt(null, 0, 1000, false) === null && m.nextThinkingExcerpt(null, 0, 1000, true) === null)

const first = m.nextThinkingExcerpt(null, 24, 1000, false)
check('满一块立即提交', !!first && first.length === 24 && first.at === 1000, JSON.stringify(first))

check('100ms 内被节流挡住：不提交', m.nextThinkingExcerpt({ length: 24, at: 1000 }, 48, 1040, false) === null)

const merged = m.nextThinkingExcerpt({ length: 24, at: 1000 }, 72, 1100, false)
check('100ms 后把攒下的多块合并成一次提交', !!merged && merged.length === 72 && merged.at === 1100, JSON.stringify(merged))

const second = m.nextThinkingExcerpt({ length: 72, at: 1100 }, 96, 1105, false)
check('100ms 刚过一点：新的一块仍要等满间隔', second === null, JSON.stringify(second))
const third = m.nextThinkingExcerpt({ length: 72, at: 1100 }, 96, 1200, false)
check('等满 100ms 后提交新块', !!third && third.length === 96 && third.at === 1200, JSON.stringify(third))

check('总长没变 → 不再提交', m.nextThinkingExcerpt({ length: 96, at: 1200 }, 96, 9999, false) === null)

const settledEarly = m.nextThinkingExcerpt({ length: 96, at: 1200 }, 106, 1210, true)
check('结束：补最后的不完整块，且不等节流', !!settledEarly && settledEarly.length === 106 && settledEarly.at === 1210, JSON.stringify(settledEarly))
check('结束：已提交全部 → 静止不再提交', m.nextThinkingExcerpt({ length: 106, at: 1210 }, 106, 99999, true) === null)

// ---------------- 延迟（渲染层用来补定时器） ----------------
check('延迟：还在攒块 → 不需要定时器', m.thinkingExcerptDelay(null, 10, 1000, false) === undefined)
check('延迟：被节流挡住 → 返回剩余间隔', m.thinkingExcerptDelay({ length: 24, at: 1000 }, 48, 1040, false) === 60, String(m.thinkingExcerptDelay({ length: 24, at: 1000 }, 48, 1040, false)))
check('延迟：结束且还有尾巴 → 立即提交', m.thinkingExcerptDelay({ length: 24, at: 1000 }, 30, 1040, true) === 0)
check('延迟：已提交全部 → 不需要定时器', m.thinkingExcerptDelay({ length: 30, at: 1040 }, 30, 1040, false) === undefined)

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST THINKING EXCERPT OK' : `TEST THINKING EXCERPT FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
