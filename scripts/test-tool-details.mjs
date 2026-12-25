/**
 * 第二阶段工具过程 / 轮次摘要 / 差异 / Markdown 的无 GUI 自检（合成数据，无真实会话）。
 * 用法：node scripts/test-tool-details.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src', 'renderer', 'src')
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-tool-details-'))
const entry = path.join(tmpDir, 'entry.tsx')
const outfile = path.join(tmpDir, 'bundle.cjs')

fs.writeFileSync(
  entry,
  `import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ToolCard, ToolPreview } from ${JSON.stringify(path.join(SRC, 'ToolCard.tsx'))}
import { TurnSummary, summarizeTools, turnTools } from ${JSON.stringify(path.join(SRC, 'TurnSummary.tsx'))}
import { FileDiff, ChangeCount, alignHunk, fileChange } from ${JSON.stringify(path.join(SRC, 'FileDiff.tsx'))}
import { Markdown } from ${JSON.stringify(path.join(SRC, 'Markdown.tsx'))}
export { React, renderToStaticMarkup, ToolCard, ToolPreview, TurnSummary, summarizeTools, turnTools, FileDiff, ChangeCount, alignHunk, fileChange, Markdown }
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
  loader: { '.woff2': 'empty', '.woff': 'empty', '.ttf': 'empty' },
  plugins: [
    {
      name: 'stub-css',
      setup(b) {
        b.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: 'empty-css' }))
        b.onLoad({ filter: /.*/, namespace: 'empty-css' }, () => ({ contents: '', loader: 'js' }))
      }
    }
  ]
})

const mod = await import(pathToFileURL(outfile).href)
const {
  React,
  renderToStaticMarkup,
  ToolCard,
  ToolPreview,
  TurnSummary,
  summarizeTools,
  turnTools,
  FileDiff,
  ChangeCount,
  alignHunk,
  fileChange,
  Markdown
} = mod.default ?? mod

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
const render = (Component, props) => {
  const orig = console.error
  console.error = (...args) => {
    if (!String(args[0]).includes('useLayoutEffect')) orig(...args)
  }
  try {
    return renderToStaticMarkup(React.createElement(Component, props))
  } finally {
    console.error = orig
  }
}
const count = (html, re) => (html.match(re) || []).length

// ---- ToolCard：默认单行摘要，点击才展开 ----
const bash = { kind: 'tool', id: 1, callId: 'bash-1', name: 'Bash', ok: true, result: 'ok', input: { command: 'npm test -- --run' } }
const bashHtml = render(ToolCard, { item: bash })
check(
  'ToolCard 完成态默认折叠：单行含目标、状态与可展开语义',
  bashHtml.includes('class="tool-card') &&
    bashHtml.includes('aria-expanded="false"') &&
    bashHtml.includes('npm test -- --run') &&
    bashHtml.includes('tool-status done') &&
    bashHtml.includes('完成') &&
    !bashHtml.includes('tool-body'),
  bashHtml.slice(0, 500)
)

const runningHtml = render(ToolCard, {
  item: { kind: 'tool', id: 2, callId: 'run-1', name: 'Read', input: { file_path: 'src/a.ts', offset: 10 } }
})
check(
  'ToolCard 运行态：状态 running、目标含文件与偏移',
  runningHtml.includes('tool-status running') &&
    runningHtml.includes('运行中…') &&
    runningHtml.includes('src/a.ts @10') &&
    !runningHtml.includes('tool-body'),
  runningHtml.slice(0, 400)
)

const failedEdit = {
  kind: 'tool',
  id: 3,
  callId: 'edit-fail',
  name: 'Edit',
  ok: false,
  result: 'old_string not found',
  input: { file_path: 'C:\\work\\a.ts', old_string: 'old', new_string: 'new' },
  patch: { hunks: [{ oldStart: 1, newStart: 1, lines: ['-old', '+new'] }] }
}
const failedHtml = render(ToolCard, { item: failedEdit })
check(
  'ToolCard 失败态：failed 样式突出、状态失败、默认折叠',
  failedHtml.includes('tool-card failed') &&
    failedHtml.includes('tool-status failed') &&
    failedHtml.includes('失败') &&
    !failedHtml.includes('change-count') &&
    !failedHtml.includes('tool-body'),
  failedHtml.slice(0, 500)
)

const multi = {
  kind: 'tool',
  id: 4,
  callId: 'multi-1',
  name: 'MultiEdit',
  ok: true,
  result: 'ok',
  input: {
    file_path: 'src/x.ts',
    edits: [
      { old_string: 'a\nb\nc', new_string: 'a\nd\ne\nc' },
      { old_string: 'x', new_string: '' }
    ]
  }
}
const multiHtml = render(ToolCard, { item: multi })
check(
  'ToolCard 成功编辑：头部显示 +/- 统计',
  multiHtml.includes('tool-head') &&
    multiHtml.includes('change-count') &&
    multiHtml.includes('+2') &&
    multiHtml.includes('−2') &&
    multiHtml.includes('完成'),
  multiHtml.slice(0, 500)
)

const task = {
  kind: 'tool',
  id: 5,
  callId: 'task-1',
  name: 'Task',
  ok: true,
  result: 'done',
  input: { subagent_type: 'Explore', description: 'locate renderer tests', prompt: 'Find tests' },
  children: [{ kind: 'assistant', id: 6, text: 'found', thinking: '' }],
  subagentLoaded: true
}
const taskHtml = render(ToolCard, { item: task })
check(
  'ToolCard 子代理：折叠时不渲染子线程，保留目标摘要',
  taskHtml.includes('Explore · locate renderer tests') && !taskHtml.includes('subagent-thread') && !taskHtml.includes('tool-body'),
  taskHtml.slice(0, 500)
)

const previewTask = render(ToolPreview, { name: 'Task', input: task.input })
const previewBash = render(ToolPreview, { name: 'Bash', input: { command: 'echo hi' } })
const previewEdit = render(ToolPreview, { name: 'Edit', input: { file_path: 'a.ts', old_string: 'a', new_string: 'b' } })
check(
  'ToolPreview 保留权限弹窗所需的命令 / 差异 / 子代理预览',
  previewBash.includes('class="cmd"') &&
    previewBash.includes('echo hi') &&
    previewEdit.includes('file-change tool-diff') &&
    previewEdit.includes('a.ts') &&
    previewTask.includes('Explore · locate renderer tests') &&
    previewTask.includes('Find tests'),
  `${previewBash.slice(0, 120)} | ${previewEdit.slice(0, 120)} | ${previewTask.slice(0, 120)}`
)

// ---- FileDiff：不依赖 DOM 的纯函数与长差异折叠 ----
const editChange = fileChange('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' })
const countHtml = render(ChangeCount, { change: editChange })
check('ChangeCount 输出 +1 −1', countHtml.includes('+1') && countHtml.includes('−1'), countHtml)

const writeChange = fileChange('Write', { file_path: 'b.ts', content: 'one\ntwo' })
const writeHtml = render(FileDiff, { change: writeChange, file: 'b.ts' })
check(
  'Write 无原文预览：标注来源、不带切换 / 复制差异',
  writeHtml.includes('写入预览 · 无原文') &&
    writeHtml.includes('diff-line') &&
    writeHtml.includes('one') &&
    !writeHtml.includes('diff-switch') &&
    !writeHtml.includes('diff-copy'),
  writeHtml.slice(0, 400)
)

const longLines = Array.from({ length: 250 }, (_, i) => '+' + 'line ' + i)
const longChange = { hunks: [{ oldStart: 1, newStart: 1, lines: longLines }], source: '测试' }
const longHtml = render(FileDiff, { change: longChange, file: 'long.txt' })
check(
  '长差异默认截断 200 行并提供展开按钮',
  count(longHtml, /class="diff-line /g) === 200 &&
    longHtml.includes('展开剩余 50 行') &&
    longHtml.includes('diff-copy') &&
    longHtml.includes('diff-switch'),
  `lines=${count(longHtml, /class="diff-line /g)}`
)

const failedDiffHtml = render(FileDiff, { change: editChange, file: 'a.ts', failed: true })
check(
  '失败差异：突出未应用',
  failedDiffHtml.includes('diff-failed') && failedDiffHtml.includes('未应用'),
  failedDiffHtml.slice(0, 240)
)

const aligned = alignHunk({ oldStart: 1, newStart: 1, lines: ['-a', '+b', ' c'] }, true)
check(
  'alignHunk 左右对比配对删除与新增',
  aligned.length === 2 &&
    aligned[0].left?.text === 'a' &&
    aligned[0].right?.text === 'b' &&
    aligned[1].left?.text === 'c' &&
    aligned[1].right?.text === 'c',
  JSON.stringify(aligned)
)

// ---- TurnSummary：紧凑摘要 + 可展开差异 ----
const tools = [
  {
    kind: 'tool',
    id: 10,
    callId: 'e1',
    name: 'Edit',
    ok: true,
    input: { file_path: 'src/a.ts' },
    patch: { hunks: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b', '+c'] }] }
  },
  { kind: 'tool', id: 11, callId: 'b1', name: 'Bash', ok: false, result: 'FAIL', input: { command: 'npm test' } },
  { kind: 'tool', id: 12, callId: 'b2', name: 'Bash', ok: true, result: 'PASS 1 / FAIL 0', input: { command: 'python tests/test_x.py' } }
]
const summaryData = summarizeTools(tools)
check(
  'summarizeTools 统计文件行数、校验与失败',
  summaryData.files.length === 1 &&
    summaryData.added === 2 &&
    summaryData.deleted === 1 &&
    summaryData.failures.length === 1 &&
    summaryData.checks.some((s) => s.includes('test_x.py') && s.includes('PASS 1 / FAIL 0')),
  JSON.stringify(summaryData)
)

const grouped = turnTools([
  { kind: 'user', id: 20, text: 'hi' },
  tools[0],
  tools[1],
  { kind: 'result', id: 21, text: '', isError: false }
])
check('turnTools 按用户消息与结果切分轮次', grouped.size === 1 && grouped.get(21)?.length === 2, String(grouped.size))

const summaryHtml = render(TurnSummary, {
  item: {
    kind: 'result',
    id: 21,
    text: '',
    isError: false,
    metrics: { durationMs: 2500, inputTokens: 12345, outputTokens: 678, costUsd: 0.0123 }
  },
  tools
})
check(
  'TurnSummary 紧凑头部：文件 +/-、耗时、用量、失败与折叠语义',
  summaryHtml.includes('本轮摘要') &&
    summaryHtml.includes('1 个文件') &&
    summaryHtml.includes('+2') &&
    summaryHtml.includes('−1') &&
    summaryHtml.includes('3 次工具调用') &&
    summaryHtml.includes('1 次失败') &&
    summaryHtml.includes('3 秒') &&
    summaryHtml.includes('12.3k') &&
    summaryHtml.includes('678') &&
    summaryHtml.includes('$0.0123') &&
    summaryHtml.includes('aria-expanded="false"') &&
    !summaryHtml.includes('turn-details'),
  summaryHtml.slice(0, 700)
)

const interruptedHtml = render(TurnSummary, {
  item: { kind: 'result', id: 22, text: '', isError: false, metrics: { interrupted: true } },
  tools: []
})
check('TurnSummary 中断状态保留', interruptedHtml.includes('已中断'), interruptedHtml.slice(0, 200))

// ---- Markdown：流式标记、安全渲染、长代码折叠复制 ----
const mdHtml = render(Markdown, { text: '# 标题\n\n正文 **加粗** 与 `inline`。\n\n```js\nconst x = 1\n```' })
check(
  'Markdown 正常渲染标题 / 正文 / 代码块头部与复制',
  mdHtml.includes('class="md"') &&
    mdHtml.includes('<h1>标题</h1>') &&
    mdHtml.includes('<strong>加粗</strong>') &&
    mdHtml.includes('code-block') &&
    mdHtml.includes('code-copy') &&
    mdHtml.includes('js') &&
    !mdHtml.includes('data-streaming') &&
    !mdHtml.includes('md-streaming'),
  mdHtml.slice(0, 400)
)

const streamingHtml = render(Markdown, { text: '流式输出中', streaming: true })
check(
  'Markdown 流式态：md-streaming / data-streaming / aria-busy',
  streamingHtml.includes('class="md md-streaming"') &&
    streamingHtml.includes('data-streaming="true"') &&
    streamingHtml.includes('aria-busy="true"'),
  streamingHtml.slice(0, 240)
)

const longCode = Array.from({ length: 55 }, (_, i) => `const item${i} = ${i}`).join('\n')
const longMdHtml = render(Markdown, { text: '```ts\n' + longCode + '\n```' })
check(
  'Markdown 长代码块：默认折叠、可展开、可复制 / 保存 / 全屏',
  longMdHtml.includes('enhanced') &&
    longMdHtml.includes('folded') &&
    longMdHtml.includes('展开全部 55 行') &&
    longMdHtml.includes('code-copy') &&
    longMdHtml.includes('code-save') &&
    longMdHtml.includes('code-full') &&
    longMdHtml.includes('item54'),
  longMdHtml.slice(0, 400)
)

const dangerous = '[x](javascript:alert(1))\n\n<img src=x onerror=alert(2)>\n\n<script>alert(3)</script>'
const safeHtml = render(Markdown, { text: dangerous })
check(
  'Markdown 安全渲染：不透传脚本 / onerror / javascript: 链接',
  !safeHtml.includes('<script') &&
    !safeHtml.includes('<img') &&
    !safeHtml.includes('href="javascript:') &&
    safeHtml.includes('class="md"'),
  safeHtml.slice(0, 400)
)

const searchHtml = render(Markdown, { text: 'SEARCH_TOKEN_42 in paragraph' })
check('Markdown 正文文本保持可查找（无隐藏/改写）', searchHtml.includes('SEARCH_TOKEN_42'), searchHtml.slice(0, 200))

const offlineHtml = render(Markdown, { text: '![替代文字](https://example.com/a.png)\n\n```js\nconst y = 2\n```', offline: true })
check(
  'Markdown offline 导出：图片降级为替代文字、代码块保留复制',
  offlineHtml.includes('替代文字') &&
    !offlineHtml.includes('<img') &&
    offlineHtml.includes('code-copy') &&
    !offlineHtml.includes('code-full'),
  offlineHtml.slice(0, 300)
)

fs.rmSync(tmpDir, { recursive: true, force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST TOOL DETAILS OK' : `TEST TOOL DETAILS FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
