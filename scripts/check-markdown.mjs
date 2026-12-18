/**
 * Markdown 渲染自检（无 GUI）：用 esbuild 打包 Markdown.tsx，再用 react-dom/server 渲染一段 GFM 样例，
 * 断言标题 / 段落 / 强调 / 行内代码 / 链接 / 列表 / 任务列表 / 引用 / 表格 / 代码块高亮 / 分隔线都产出真实 HTML。
 * 用法：npm run check:md
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src', 'renderer', 'src')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-md-'))
const entry = path.join(tmpDir, 'entry.tsx')
const outfile = path.join(tmpDir, 'bundle.cjs')

fs.writeFileSync(
  entry,
  `import { renderToStaticMarkup } from 'react-dom/server'
import { Markdown } from ${JSON.stringify(path.join(SRC, 'Markdown.tsx'))}
export const render = (text: string): string => renderToStaticMarkup(<Markdown text={text} />)
`
)

await build({
  entryPoints: [entry],
  outfile,
  bundle: true,
  format: 'cjs',
  platform: 'node',
  jsx: 'automatic',
  logLevel: 'silent',
  nodePaths: [path.join(ROOT, 'node_modules')],
  define: { 'process.env.NODE_ENV': '"production"' },
  absWorkingDir: ROOT,
  loader: { '.woff2': 'empty', '.woff': 'empty', '.ttf': 'empty' }
})

const mod = await import(pathToFileURL(outfile).href)
const render = mod.render ?? mod.default?.render

const sample = [
  '# 一级标题',
  '',
  '普通段落，含 **加粗**、*斜体*、~~删除线~~、`inline code`，以及 [链接](https://example.com/docs)。',
  '',
  '## 二级标题',
  '',
  '- 项 A',
  '- 项 B',
  '  - 子项 B1',
  '',
  '1. 第一',
  '2. 第二',
  '',
  '- [x] 已完成任务',
  '- [ ] 未完成任务',
  '',
  '> 引用一行',
  '',
  '| 列1 | 列2 |',
  '|---|---|',
  '| a | b |',
  '',
  '```js',
  '// 注释',
  'const x = 1',
  'function hello(name) { return `hi ${name}` }',
  '```',
  '',
  '',
  '行内公式 $E = mc^2$，以及金额 $5 和 $10 不应被当成公式。',
  '',
  '$$',
  '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
  '$$',
  '',
  '错误公式 $\\frac{1}{$ 应回退为错误提示。',
  '',
  '---',
  '',
  '![图](https://example.com/a.png)'
].join('\n')

const html = render(sample)
const raw = render('纯文本，没有 markdown 语法。')

const checks = [
  ['标题 <h1>/<h2>', /<h1[^>]*>一级标题<\/h1>/.test(html) && /<h2[^>]*>二级标题<\/h2>/.test(html)],
  ['段落与强调', /<p>.*<strong>加粗<\/strong>.*<em>斜体<\/em>.*<del>删除线<\/del>/s.test(html)],
  ['行内代码', /<code>inline code<\/code>/.test(html)],
  ['外链 <a href>', /<a href="https:\/\/example\.com\/docs"[^>]*>链接<\/a>/.test(html)],
  ['无序列表与嵌套', /<ul>.*<li>项 A<\/li>.*<ul>.*<li>子项 B1<\/li>/s.test(html)],
  ['有序列表', /<ol>.*<li>第一<\/li>.*<li>第二<\/li>/s.test(html)],
  ['任务列表 checkbox', /type="checkbox"[^>]*checked/.test(html) && /type="checkbox"/.test(html)],
  ['引用 <blockquote>', /<blockquote>.*引用一行/s.test(html)],
  ['表格 <table>/<th>/<td>', /<table>.*<th>列1<\/th>.*<td>a<\/td>/s.test(html)],
  ['代码块头部语言标签', /<span class="code-lang">js<\/span>/.test(html)],
  ['代码块复制按钮', /class="code-copy"[^>]*>复制<\/button>/.test(html)],
  [
    '代码高亮 token（hljs-*）',
    /class="[^"]*hljs[^"]*"/.test(html) && /class="[^"]*hljs-(keyword|comment|title|string|number)[^"]*"/.test(html)
  ],
  ['分隔线 <hr>', /<hr\/?>/.test(html)],
  ['图片 <img>', /<img src="https:\/\/example\.com\/a\.png"/.test(html)],
  ['源码围栏未泄漏（无 ``` 残留）', !html.includes('```')],
  ['行内公式 KaTeX（class="katex"）', /class="katex"/.test(html) && html.includes('>E = mc^2</annotation>')],
  ['块级公式 .katex-display + 公式源码保留', /class="katex-display"/.test(html) && /\\int_0\^1 x\^2/.test(html)],
  ['公式错误兜底 .katex-error（不抛异常）', /class="katex-error"/.test(html)],
  [
    '金额 $5 和 $10 未被误判为公式',
    html.includes('$5 和 $10') && !/annotation[^>]*>\s*5 和/.test(html)
  ],
  ['纯文本也走 <p>', /^<div class="md"><p>纯文本，没有 markdown 语法。<\/p><\/div>$/.test(raw)]
]

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}`)
  if (!ok) failed++
}
console.log('--- 结果 ---')
console.log(html.length > 0 ? `HTML ${html.length} 字符` : 'HTML 为空')
console.log(failed === 0 ? 'CHECK MARKDOWN OK' : `CHECK MARKDOWN FAILED (${failed})`)

fs.rmSync(tmpDir, { recursive: true, force: true })
process.exit(failed === 0 ? 0 : 1)
