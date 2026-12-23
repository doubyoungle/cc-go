/**
 * 提问导航（右侧短线）悬停预览的无 GUI 测试：
 *   1. 定位纯函数：贴左侧、夹在对话面板内、窄窗口收窄、上下边缘夹紧、内容超高限高、滚出视口返回 null；
 *   2. QuestionRail 静态渲染：保留 aria-label、不再用原生 title（由自绘预览替代）、未悬停时不渲染预览卡片。
 * 用法：npm run test:preview
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath, pathToFileURL } from 'node:url'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'questionPreview.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'questionPreview.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
const p = await import(pathToFileURL(outFile).href)

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

const viewport = { width: 1280, height: 800 }
const pane = { left: 300, right: 1280 }
const anchor = { left: 1100, top: 396, bottom: 412 }

// 1. 常规：320 宽、右边缘与短线相距 10、纵向以短线为中心
const base = p.placeQuestionPreview(anchor, pane, viewport, { width: 320, height: 120 })
check(
  '常规定位：宽 320、贴短线左侧 10px、纵向居中',
  base && base.width === 320 && base.left === 770 && base.top === 344 && base.maxHeight === 780,
  JSON.stringify(base)
)

// 2. 窄面板：宽度按短线左侧到面板左内边距收窄，不越过面板左边
const narrowPane = { left: 300, right: 700 }
const narrow = p.placeQuestionPreview({ ...anchor, left: 500 }, narrowPane, { width: 700, height: 800 }, { width: 320, height: 120 })
check(
  '窄面板：宽度收窄到 180 并贴面板左内边距',
  narrow && narrow.width === 180 && narrow.left === 310,
  JSON.stringify(narrow)
)

// 3. 左侧没有空间：返回 null
check('左侧没有空间 → null', p.placeQuestionPreview({ ...anchor, left: 305 }, pane, viewport, { width: 320, height: 120 }) === null)
check('宽度为 0 时 place 返回 null', p.questionPreviewWidth({ left: 305 }, pane, viewport) === 0)
check('面板比留白还窄 → 宽度 0', p.questionPreviewWidth(anchor, { left: 0, right: 15 }, viewport) === 0)

// 4. 靠近视口顶部：向下夹到留白处
const nearTop = p.placeQuestionPreview({ ...anchor, top: 12, bottom: 28 }, pane, viewport, { width: 320, height: 200 })
check('靠近顶部：top 夹到 10px 留白', nearTop && nearTop.top === 10, JSON.stringify(nearTop))

// 5. 靠近视口底部：向上夹，不超出底边
const nearBottom = p.placeQuestionPreview({ ...anchor, top: 760, bottom: 776 }, pane, viewport, { width: 320, height: 200 })
check('靠近底部：top 夹到 800-10-200=590', nearBottom && nearBottom.top === 590, JSON.stringify(nearBottom))

// 6. 内容比视口还高：maxHeight 兜底并贴上方留白
const tall = p.placeQuestionPreview(anchor, pane, { width: 1280, height: 500 }, { width: 320, height: 1000 })
check('内容超高：maxHeight = 480 且不越出底边', tall && tall.maxHeight === 480 && tall.top === 10, JSON.stringify(tall))

// 7. 短线滚出视口：返回 null
check('短线在视口上方 → null', p.placeQuestionPreview({ ...anchor, top: -30, bottom: -14 }, pane, viewport, { width: 320, height: 120 }) === null)
check('短线在视口下方 → null', p.placeQuestionPreview({ ...anchor, top: 800, bottom: 816 }, pane, viewport, { width: 320, height: 120 }) === null)

// 8. 没有对话面板时用整个视口兜底
const noPane = p.placeQuestionPreview(anchor, null, viewport, { width: 320, height: 120 })
check('无面板兜底：仍贴短线左侧 10px', noPane && noPane.left === 770 && noPane.width === 320, JSON.stringify(noPane))

// 9. 组件静态渲染：保留 aria-label、没有原生 title、初始不渲染预览
const result = await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'ThreadSearch.tsx')],
  write: false,
  bundle: true,
  platform: 'node',
  packages: 'external',
  format: 'cjs',
  jsx: 'automatic',
  loader: { '.css': 'empty' }
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { QuestionRail } = mod.exports
const items = [
  { kind: 'user', id: 1, text: '第一条提问：解释一下如何实现悬停预览' },
  { kind: 'assistant', id: 2, text: '好的' },
  { kind: 'user', id: 3, text: '第二条提问：再加上键盘聚焦' }
]
const originalError = console.error
console.error = () => {}
let html = ''
try {
  html = renderToStaticMarkup(React.createElement(QuestionRail, { items }))
} finally {
  console.error = originalError
}
check('渲染两条提问的导航短线', (html.match(/<button/g) || []).length === 2, html)
check('按钮保留可访问的 aria-label', html.includes('aria-label="第 1 条提问 第一条提问') && html.includes('aria-label="第 2 条提问 第二条提问'))
check('不再使用原生 title（改由自绘预览显示）', !/\btitle=/.test(html), html)
check('未悬停时不渲染预览卡片', !html.includes('question-preview'))
check('只有 1 条提问时不渲染导航', renderToStaticMarkup(React.createElement(QuestionRail, { items: items.slice(0, 1) })) === '')

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST QUESTION PREVIEW OK' : `TEST QUESTION PREVIEW FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
