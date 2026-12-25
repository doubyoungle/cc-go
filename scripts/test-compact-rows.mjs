/**
 * 上下文压缩行（CompactRows.tsx）的无 GUI 渲染测试。
 * 用法：node scripts/test-compact-rows.mjs
 */
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

async function load(file) {
  const result = await build({
    entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', file + '.tsx')],
    write: false,
    bundle: true,
    platform: 'node',
    packages: 'external',
    format: 'cjs',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    plugins: [
      {
        name: 'stub-css',
        setup(b) {
          // packages:'external' 会把 katex/dist/katex.min.css 留给 node 直接 require，这里统一置空
          b.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: 'empty-css' }))
          b.onLoad({ filter: /.*/, namespace: 'empty-css' }, () => ({ contents: '', loader: 'js' }))
        }
      }
    ]
  })
  const mod = { exports: {} }
  const rawRequire = createRequire(import.meta.url)
  // packages:'external' 下 esbuild 的 __toESM(..., 1) 会把 ESM 包命名空间当成 default；
  // 这些包 Markdown.tsx 只取 default，这里直接解包，其余按原生 require。
  const esmDefaultOnly = new Set(['react-markdown', 'remark-gfm', 'remark-math', 'rehype-katex', 'rehype-highlight'])
  const req = (id) => {
    const m = rawRequire(id)
    if (esmDefaultOnly.has(id) && m && typeof m === 'object' && 'default' in m) return m.default
    return m
  }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, req)
  return mod.exports
}

const { CompactBoundary, CompactSummaryRow } = await load('CompactRows')

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))

// 1. 完整边界行
const manualHtml = render(CompactBoundary, {
  item: { kind: 'compact', id: 1, trigger: 'manual', preTokens: 387736, postTokens: 4818, durationMs: 8711 }
})
check(
  '手动压缩边界行包含全部字段',
  manualHtml.includes('上下文已压缩') &&
    manualHtml.includes('手动') &&
    manualHtml.includes('387,736 → 4,818 tokens') &&
    manualHtml.includes('释放 382,918 tokens') &&
    manualHtml.includes('8.7 秒'),
  manualHtml.slice(0, 300)
)

// 2. 自动压缩
const autoHtml = render(CompactBoundary, {
  item: { kind: 'compact', id: 2, trigger: 'auto', preTokens: 1000, postTokens: 500 }
})
check('自动压缩显示「自动」而非「手动」', autoHtml.includes('自动') && !autoHtml.includes('手动'), autoHtml.slice(0, 300))

// 3. 只有 preTokens
const preOnlyHtml = render(CompactBoundary, {
  item: { kind: 'compact', id: 3, preTokens: 1000 }
})
check(
  '只有 preTokens 时显示压缩前 token 数且无箭头/释放/秒',
  preOnlyHtml.includes('压缩前 1,000 tokens') &&
    !preOnlyHtml.includes('→') &&
    !preOnlyHtml.includes('释放') &&
    !preOnlyHtml.includes('秒'),
  preOnlyHtml.slice(0, 300)
)

const summaryText = 'UNIQUE_SUMMARY_BODY_TOKEN ' + 'a'.repeat(20)

// 4. 摘要默认折叠
const foldedHtml = render(CompactSummaryRow, {
  item: { kind: 'compactSummary', id: 4, text: summaryText }
})
check(
  '摘要默认折叠：结构 / 按钮 / 元信息正确',
  foldedHtml.includes('class="row compact-summary"') &&
    foldedHtml.includes('aria-expanded="false"') &&
    foldedHtml.includes('压缩摘要') &&
    foldedHtml.includes('展开摘要') &&
    foldedHtml.includes(`${summaryText.length} 字`),
  foldedHtml.slice(0, 300)
)
check(
  '摘要默认折叠：正文未挂载',
  !foldedHtml.includes('compact-summary-body') && !foldedHtml.includes('UNIQUE_SUMMARY_BODY_TOKEN'),
  foldedHtml.slice(0, 300)
)

// 5. 摘要展开
const openHtml = render(CompactSummaryRow, {
  item: { kind: 'compactSummary', id: 5, text: summaryText },
  defaultOpen: true
})
check(
  '摘要展开：aria-expanded / 收起按钮 / 正文出现',
  openHtml.includes('aria-expanded="true"') &&
    openHtml.includes('收起摘要') &&
    openHtml.includes('compact-summary-body') &&
    openHtml.includes('UNIQUE_SUMMARY_BODY_TOKEN'),
  openHtml.slice(0, 400)
)

// 6. 很长摘要默认折叠时输出很短（正文未渲染）
const longHtml = render(CompactSummaryRow, {
  item: { kind: 'compactSummary', id: 6, text: 'x'.repeat(5000) }
})
check('5000 字摘要默认折叠输出长度 < 2000', longHtml.length < 2000, String(longHtml.length))

// 7. 摘要字数按码点计数（emoji 不按 UTF-16 单元重复计数）
const emojiText = '😀😀中文' // 码点 4 个，UTF-16 .length 为 6
const emojiHtml = render(CompactSummaryRow, {
  item: { kind: 'compactSummary', id: 7, text: emojiText }
})
check(
  '摘要字数按码点计数：两个 emoji + 两个汉字显示 4 字（不是 6 字）',
  emojiText.length === 6 && emojiHtml.includes('4 字') && !emojiHtml.includes('6 字'),
  emojiHtml.slice(0, 300)
)
const zhText = '四个汉字'
const zhHtml = render(CompactSummaryRow, {
  item: { kind: 'compactSummary', id: 8, text: zhText }
})
check('中文摘要字数与码点一致（四个汉字 → 4 字）', zhHtml.includes('4 字'), zhHtml.slice(0, 300))

assert.ok(true)
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST COMPACT ROWS OK' : `TEST COMPACT ROWS FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
