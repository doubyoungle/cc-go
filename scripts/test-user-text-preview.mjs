/**
 * 用户消息预览限长的纯函数测试（对齐 PI-Desktop PR #3162）。
 *
 * 覆盖：短文本原样返回（含换行 / 首尾空格不 trim）、恰好等于上限、超长截断、
 * surrogate pair 边界不切半、自定义 limit、totalLength 始终等于原文长度。
 * 用法：npm run test:preview-user
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'userTextPreview.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'userTextPreview.ts')],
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

const LIMIT = m.USER_PREVIEW_LIMIT
check('默认上限 1024', LIMIT === 1024, String(LIMIT))

// ---------------- 短文本：原样返回 ----------------
const shortText = '  你好\n世界  '
const short = m.userTextPreview(shortText)
check(
  '短文本原样返回（不 trim、不改换行）',
  short.text === shortText && short.truncated === false && short.totalLength === shortText.length,
  JSON.stringify(short)
)
check('空文本 → 空且不截断', m.userTextPreview('').text === '' && m.userTextPreview('').truncated === false && m.userTextPreview('').totalLength === 0)

// ---------------- 恰好等于上限 ----------------
const exact = 'x'.repeat(LIMIT)
const exactRes = m.userTextPreview(exact)
check(
  '恰好等于 limit → 不截断',
  exactRes.truncated === false && exactRes.text === exact && exactRes.text.length === LIMIT && exactRes.totalLength === LIMIT,
  `len=${exactRes.text.length} truncated=${exactRes.truncated}`
)

// ---------------- 超长 1 个字符 ----------------
const over = 'y'.repeat(LIMIT + 1)
const overRes = m.userTextPreview(over)
check(
  '超长 1 个字符 → 截断到 limit',
  overRes.truncated === true && overRes.text.length === LIMIT && overRes.text === 'y'.repeat(LIMIT) && overRes.totalLength === LIMIT + 1,
  `len=${overRes.text.length} truncated=${overRes.truncated} total=${overRes.totalLength}`
)

// ---------------- surrogate pair 边界 ----------------
const emoji = '😀' // 2 个 UTF-16 单元，高位代理在 limit-1 位置
const pairSrc = 'a'.repeat(LIMIT - 1) + emoji + 'b'.repeat(50)
const pairRes = m.userTextPreview(pairSrc)
check(
  'surrogate pair 边界：少取 1 个、不以半个代理结束',
  pairRes.truncated === true &&
    pairRes.text.length === LIMIT - 1 &&
    pairRes.text === 'a'.repeat(LIMIT - 1) &&
    pairRes.totalLength === pairSrc.length &&
    !(pairRes.text.charCodeAt(pairRes.text.length - 1) >= 0xd800 && pairRes.text.charCodeAt(pairRes.text.length - 1) <= 0xdbff),
  `len=${pairRes.text.length} total=${pairRes.totalLength}`
)

// ---------------- 自定义 limit ----------------
const custom = 'abcdef'
check(
  '自定义 limit 生效（limit=3）',
  m.userTextPreview(custom, 3).text === 'abc' &&
    m.userTextPreview(custom, 3).truncated === true &&
    m.userTextPreview(custom, 3).totalLength === 6,
  JSON.stringify(m.userTextPreview(custom, 3))
)
check(
  '自定义 limit：短于上限时不截断',
  m.userTextPreview('ab', 3).text === 'ab' && m.userTextPreview('ab', 3).truncated === false
)

// ---------------- totalLength 始终等于原文长度 ----------------
const samples = ['', 'a', 'x'.repeat(LIMIT), 'z'.repeat(LIMIT * 2), '前缀\n' + '中'.repeat(5000), pairSrc]
check(
  'totalLength 始终等于原文长度',
  samples.every((s) => m.userTextPreview(s).totalLength === s.length && m.userTextPreview(s).text.length <= LIMIT),
  samples.map((s) => `${m.userTextPreview(s).totalLength}/${s.length}`).join(',')
)

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST USER TEXT PREVIEW OK' : `TEST USER TEXT PREVIEW FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
