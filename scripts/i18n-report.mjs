/**
 * i18n 缺失报告：打印某个文件里还没有英文的界面文案（每行一条），供迁移时自检。
 *
 * 用法：
 *   node scripts/i18n-report.mjs src/renderer/src/App.tsx
 *   node scripts/i18n-report.mjs            # 不带参数 = 扫全部渲染层 .tsx
 *
 * 退出码：0 = 没有缺失；1 = 有缺失。
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'i18n-report')
fs.mkdirSync(outDir, { recursive: true })
// 文件名带 pid，避免并行运行时互相覆盖
const bundled = path.join(outDir, `i18n-report-${process.pid}.mjs`)

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'i18n.en.ts')],
  outfile: bundled,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
const { EN } = await import(pathToFileURL(bundled).href)
fs.rmSync(bundled, { force: true })

const RENDERER_DIR = path.join(ROOT, 'src', 'renderer', 'src')
const args = process.argv.slice(2)
const targets = args.length
  ? args.map((a) => (path.isAbsolute(a) ? a : path.resolve(process.cwd(), a)))
  : fs
      .readdirSync(RENDERER_DIR)
      .filter((f) => f.endsWith('.tsx'))
      .map((f) => path.join(RENDERER_DIR, f))

const CJK = /[\u4e00-\u9fff]/
let total = 0
for (const file of targets) {
  let text = fs.readFileSync(file, 'utf8')
  // 去掉注释，避免把注释里的示例文案算进来
  text = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')
  const re = /(['"])((?:\\.|(?!\1)[^\\])*?)\1/g
  const missing = []
  let m
  while ((m = re.exec(text))) {
    const value = m[2]
    if (!CJK.test(value)) continue
    if (value.length > 160) continue
    if (value in EN) continue
    if (missing.includes(value)) continue
    missing.push(value)
  }
  if (!missing.length) {
    console.log(`OK  ${path.relative(ROOT, file)}`)
    continue
  }
  total += missing.length
  console.log(`\n== ${path.relative(ROOT, file)}  (${missing.length}) ==`)
  for (const v of missing) console.log(`  ${v}`)
}

console.log(total === 0 ? '\n没有缺失' : `\n共 ${total} 条缺失`)
process.exit(total === 0 ? 0 : 1)
