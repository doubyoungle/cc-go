/**
 * 向上滚轮意图（帧计数）的纯函数测试（对齐 PI-Desktop PR #3139 / #3132）。
 *
 * 覆盖：向上滚轮判据、意图按帧存活、向上位移认领一次、取消点、自然过期不误报。
 * 用法：npm run test:wheel
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'upwardWheelIntent.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'upwardWheelIntent.ts')],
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

const g = (deltaX, deltaY, ctrlKey = false, nested = false) => ({ deltaX, deltaY, ctrlKey, nested })

check(
  '向上滚轮判据：仅 deltaY<0 且无 Ctrl、无横向、非嵌套 → true',
  m.isUpwardWheel(g(0, -100)) === true &&
    m.isUpwardWheel(g(0, 100)) === false &&
    m.isUpwardWheel(g(0, -100, true)) === false &&
    m.isUpwardWheel(g(-80, -10)) === false &&
    m.isUpwardWheel(g(0, -100, false, true)) === false
)

const byFrames = m.createWheelIntent()
m.armWheelIntent(byFrames)
for (let k = 0; k < 7; k++) m.tickWheelIntent(byFrames)
const alive7 = m.hasWheelIntent(byFrames)
m.tickWheelIntent(byFrames)
const dead8 = !m.hasWheelIntent(byFrames)
check('意图按帧存活：arm 后第 7 帧仍有效，第 8 帧过期', alive7 && dead8, `alive7=${alive7} dead8=${dead8}`)

const claimed = m.createWheelIntent()
m.armWheelIntent(claimed)
const claimedOnce = m.claimWheelIntent(claimed, 500, 380) === true
const claimedTwice = m.claimWheelIntent(claimed, 380, 200) === false
const notClaimed = m.createWheelIntent()
m.armWheelIntent(notClaimed)
const down = m.claimWheelIntent(notClaimed, 380, 400) === false
const zero = m.claimWheelIntent(notClaimed, 380, 380) === false
const kept = m.hasWheelIntent(notClaimed) === true
check(
  '向上位移认领一次后清空；向下/零位移不认领',
  claimedOnce && claimedTwice && down && zero && kept,
  `claim=${claimedOnce} again=${claimedTwice} down=${down} zero=${zero} kept=${kept}`
)

let cancelled = true
for (let k = 0; k < 4; k++) {
  const i = m.createWheelIntent()
  m.armWheelIntent(i)
  m.cancelWheelIntent(i)
  if (m.hasWheelIntent(i) || m.claimWheelIntent(i, 500, 100) !== false) cancelled = false
}
check('cancel（jump-to-latest / 切会话 / pointerdown / 向下滚轮）立即清空意图', cancelled)

const expired = m.createWheelIntent()
m.armWheelIntent(expired)
for (let k = 0; k < 8; k++) m.tickWheelIntent(expired)
let claimsAfterExpiry = 0
for (let top = 0; top < 5; top++) if (m.claimWheelIntent(expired, 500, 400)) claimsAfterExpiry++
check(
  '无位移时按帧自然过期，不误报离开跟随',
  !m.hasWheelIntent(expired) && claimsAfterExpiry === 0,
  `has=${m.hasWheelIntent(expired)} claims=${claimsAfterExpiry}`
)

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST UPWARD WHEEL OK' : `TEST UPWARD WHEEL FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
