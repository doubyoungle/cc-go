/**
 * i18n 的无 GUI 测试：
 *   1. 运行时行为：T() 在 zh-CN / en-US 下的翻译、占位符替换、未翻译文案回退；
 *   2. 覆盖率：已迁移文件里的中文文案（引号字面量）必须都能在 i18n.en.ts 里找到英文。
 *
 * 用法：npm run test:i18n
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'i18n.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'i18n.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const { T, setLocale, getLocale } = await import(pathToFileURL(outFile).href)

// EN 字典单独再取一次（bundle 不会自动导出被依赖内部模块的命名导出）
const enFile = path.join(outDir, 'i18n-en.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'i18n.en.ts')],
  outfile: enFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
const { EN: dict } = await import(pathToFileURL(enFile).href)

// ---- 1. 运行时行为 ----
setLocale('zh-CN')
const zhText = T('设置')
const zhPh = T('发现新版本 {version}', { version: '1.0.0' })
const zhLocale = getLocale()
setLocale('en-US')
const enText = T('设置')
const enPh = T('发现新版本 {version}', { version: '1.2.3' })
const enLocale = getLocale()
setLocale('en-US')
const fallback = T('这是一条没有英文翻译的文案')
setLocale('zh-CN')
const backToZh = T('设置')

// ---- 2. 覆盖率：渲染层所有 .tsx 里的中文引号字面量都要有英文 ----
const RENDERER_DIR = path.join(ROOT, 'src', 'renderer', 'src')
const MIGRATED = fs
  .readdirSync(RENDERER_DIR)
  .filter((f) => f.endsWith('.tsx'))
  .map((f) => path.join('src', 'renderer', 'src', f))
const CJK = /[\u4e00-\u9fff]/
const missing = []
let scanned = 0
for (const rel of MIGRATED) {
  const file = path.join(ROOT, rel)
  let text = fs.readFileSync(file, 'utf8')
  // 先去掉注释再扫描（注释里的示例文案不算界面文案）
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  // 单/双引号字符串字面量
  const re = /(['"])((?:\\.|(?!\1)[^\\])*?)\1/g
  let m
  while ((m = re.exec(text))) {
    const value = m[2]
    if (!CJK.test(value)) continue
    // 跳过明显的整段注释文本（含换行或超过 80 字的多半不是界面文案）
    if (value.length > 120) continue
    scanned++
    if (!(value in dict)) missing.push(`${rel}: ${value}`)
  }
}

const emptyValues = Object.entries(dict).filter(([, v]) => typeof v !== 'string' || !v.trim())
const checks = [
  ['zh-CN：T(中文) 原样返回', zhText === '设置', zhText],
  ['zh-CN：占位符也被替换', zhPh === '发现新版本 1.0.0', zhPh],
  ['getLocale() 跟随 setLocale', zhLocale === 'zh-CN' && enLocale === 'en-US', `${zhLocale}/${enLocale}`],
  ['en-US：T(中文) 返回英文', enText === 'Settings', enText],
  ['en-US：占位符被替换', enPh === 'New version 1.2.3 is available', enPh],
  ['en-US：没有英文时回退中文原文', fallback === '这是一条没有英文翻译的文案', fallback],
  ['切回 zh-CN 恢复正常', backToZh === '设置', backToZh],
  ['EN 字典值都非空', emptyValues.length === 0, JSON.stringify(emptyValues.slice(0, 3))],
  [`已迁移文件的中文文案都有英文（扫了 ${scanned} 条）`, missing.length === 0, missing.slice(0, 12).join(' | ')],
  ['EN 字典条目数 ≥ 80', Object.keys(dict).length >= 80, `${Object.keys(dict).length}`]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
fs.rmSync(enFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST I18N OK' : `TEST I18N FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
