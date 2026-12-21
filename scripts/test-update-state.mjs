/**
 * 自动更新状态机的无 GUI 测试（纯函数，不需要 Electron）。
 *
 * 用法：npm run test:updater
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'updateState.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'updateState.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const { initialState, reduceUpdateState } = await import(pathToFileURL(outFile).href)

// 初始状态
const s0 = initialState('0.1.4')

// checking → available
const s1 = reduceUpdateState(s0, { type: 'checking' })
const s2 = reduceUpdateState(s1, { type: 'available', version: '0.2.0' })

// 进度：含越界值需要被夹到 0–100 并取整
const s3 = reduceUpdateState(s2, { type: 'progress', percent: 42.6 })
const s3low = reduceUpdateState(s2, { type: 'progress', percent: -5 })
const s3high = reduceUpdateState(s2, { type: 'progress', percent: 150 })

// 下载完成
const s4 = reduceUpdateState(s3, { type: 'downloaded', version: '0.2.0' })

// 已是最新
const s5 = reduceUpdateState(s1, { type: 'not-available' })

// 出错
const s6 = reduceUpdateState(s2, { type: 'error', message: 'boom' })
const s6noMsg = reduceUpdateState(s2, { type: 'error' })

// 开发模式
const s7 = reduceUpdateState(s0, { type: 'disabled', message: 'dev' })

// 状态不可变：旧对象未被改写
const s7b = reduceUpdateState(s0, { type: 'checking' })

const checks = [
  ['初始状态：idle + 当前版本', s0.status === 'idle' && s0.currentVersion === '0.1.4' && s0.version === undefined, JSON.stringify(s0)],
  ['checking 清空 message', s1.status === 'checking' && s1.message === undefined, JSON.stringify(s1)],
  ['available 带版本号、percent 归零、记录 checkedAt', s2.status === 'available' && s2.version === '0.2.0' && s2.percent === 0 && typeof s2.checkedAt === 'number', JSON.stringify(s2)],
  ['progress → downloading，percent 取整', s3.status === 'downloading' && s3.percent === 43, JSON.stringify(s3)],
  ['progress percent 下界夹到 0', s3low.percent === 0, JSON.stringify(s3low)],
  ['progress percent 上界夹到 100', s3high.percent === 100, JSON.stringify(s3high)],
  ['downloaded → 版本保留、percent 100', s4.status === 'downloaded' && s4.version === '0.2.0' && s4.percent === 100, JSON.stringify(s4)],
  ['not-available → 记录 checkedAt', s5.status === 'not-available' && typeof s5.checkedAt === 'number', JSON.stringify(s5)],
  ['error 带 message', s6.status === 'error' && s6.message === 'boom', JSON.stringify(s6)],
  ['error 无 message 时给默认文案', s6noMsg.status === 'error' && !!s6noMsg.message, JSON.stringify(s6noMsg)],
  ['disabled（开发模式）带 message', s7.status === 'disabled' && s7.message === 'dev', JSON.stringify(s7)],
  ['状态更新不改写原对象', s0.status === 'idle' && s7b !== s0, JSON.stringify(s0)]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST UPDATE STATE OK' : `TEST UPDATE STATE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
