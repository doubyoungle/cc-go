/**
 * 用量明细「悬停展开」状态机的纯函数测试（对齐 PI-Desktop PR #2949 的时长）。
 *
 * 覆盖：一级 100ms / 二级 130ms / 离开 140ms 宽限、点击钉住与解除、Esc、键盘聚焦。
 * 用法：npm run test:hover
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'usageHover.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'usageHover.ts')],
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

const { HOVER_IDLE, reduceHover, hoverDelay } = m

// ---------------- 时长 ----------------
check('一级悬停进入 100ms', hoverDelay('pointer-enter', 1) === 100 && m.HOVER_OPEN_DELAY_MS === 100)
check('二级（模型调用明细）悬停进入 130ms', hoverDelay('pointer-enter', 2) === 130 && m.HOVER_SUBLEVEL_DELAY_MS === 130)
check('离开 / 失焦宽限 140ms', hoverDelay('pointer-leave') === 140 && hoverDelay('blur') === 140 && m.HOVER_LEAVE_GRACE_MS === 140)
check('激活 / 聚焦 / Esc 不等定时器', hoverDelay('activate') === undefined && hoverDelay('focus') === undefined && hoverDelay('escape') === undefined)
check('定时器到点事件本身也不等定时器', hoverDelay('open-timer') === undefined && hoverDelay('close-timer') === undefined)

// ---------------- 状态机：悬停 ----------------
const entered = reduceHover(HOVER_IDLE, 'pointer-enter')
check('指针进入本身不展开（等定时器）', entered === HOVER_IDLE)
const opened = reduceHover(HOVER_IDLE, 'open-timer')
check('open-timer 到点才展开，且未钉住', opened.open === true && opened.pinned === false, JSON.stringify(opened))
const stayed = reduceHover(opened, 'pointer-leave')
check('指针离开不立刻收起（等宽限）', stayed === opened)
check('宽限到点 → 收起', reduceHover(opened, 'close-timer') === HOVER_IDLE)
check('已展开时再收 open-timer：不变', reduceHover(opened, 'open-timer') === opened)

// ---------------- 状态机：点击钉住 ----------------
const pinned = reduceHover(HOVER_IDLE, 'activate')
check('点击（鼠标 / 触屏 / Enter）= 展开并钉住', pinned.open === true && pinned.pinned === true, JSON.stringify(pinned))
check('钉住后宽限到点也不收', reduceHover(pinned, 'close-timer') === pinned)
check('再点一次 = 解除钉住并收起', reduceHover(pinned, 'activate') === HOVER_IDLE)
check('Esc 收起并解除钉住', reduceHover(pinned, 'escape') === HOVER_IDLE)
check('Esc 在未展开时是空操作', reduceHover(HOVER_IDLE, 'escape') === HOVER_IDLE)

// ---------------- 状态机：键盘 ----------------
const focused = reduceHover(HOVER_IDLE, 'focus')
check('键盘聚焦立即展开（不钉住，失焦仍需宽限）', focused.open === true && focused.pinned === false, JSON.stringify(focused))
check('已展开时聚焦：原样返回', reduceHover(pinned, 'focus') === pinned)
check('失焦宽限到点且未钉住 → 收起', reduceHover(focused, 'close-timer') === HOVER_IDLE)
check('失焦宽限到点但已钉住 → 保持展开', reduceHover(reduceHover(pinned, 'blur'), 'close-timer') === pinned)

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST USAGE HOVER OK' : `TEST USAGE HOVER FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
