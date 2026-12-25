// 第二阶段活动摘要离线自测：只用现有 node_modules + 合成数据，不读真实会话 / 凭证。
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

async function load(file) {
  const result = await build({
    entryPoints: ['src/renderer/src/' + file],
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
  return mod.exports
}

const groups = await load('activityGroups.ts')
const reading = await load('Reading.tsx')
const {
  toolCategory,
  segmentActivity,
  segmentSummary,
  summarizeSegments,
  summarizeActivity,
  activeActivity,
  runningActivityLabel,
  resolveRunExpanded
} = groups
const { readingRows, ExecutionRun } = reading

const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))

const thinking1 = { kind: 'assistant', id: 1, thinking: '先看文件', text: '' }
const readA = { kind: 'tool', id: 2, callId: 'r1', name: 'Read', input: { file_path: 'a.ts' }, ok: true, result: 'ok' }
const readB = { kind: 'tool', id: 3, callId: 'r2', name: 'Read', input: { file_path: 'b.ts' }, ok: true, result: 'ok' }
const thinking2 = { kind: 'assistant', id: 4, thinking: '准备修改', text: '' }
const editA = { kind: 'tool', id: 5, callId: 'e1', name: 'Edit', input: { file_path: 'a.ts' }, ok: true, result: 'ok' }
const bash1 = { kind: 'tool', id: 6, callId: 'b1', name: 'Bash', input: { command: 'npm test' }, ok: true, result: 'ok' }
const bash2 = { kind: 'tool', id: 7, callId: 'b2', name: 'PowerShell', input: { script: 'pnpm build' }, ok: true, result: 'ok' }
const web1 = { kind: 'tool', id: 8, callId: 'w1', name: 'WebFetch', input: { url: 'https://example.test/docs' }, ok: true, result: 'ok' }
const task1 = { kind: 'tool', id: 9, callId: 't1', name: 'Task', input: { description: '检查子目录', subagent_type: 'Explore' }, ok: true, result: 'ok' }
const todo1 = { kind: 'tool', id: 10, callId: 'o1', name: 'TodoWrite', input: { todos: [] }, ok: true, result: 'ok' }
const failedRead = { kind: 'tool', id: 11, callId: 'r3', name: 'Read', input: { file_path: 'c.ts' }, ok: false, result: 'missing' }
const pendingBash = { kind: 'tool', id: 12, callId: 'p1', name: 'Bash', input: { command: 'npm test' } }
const reply = { kind: 'assistant', id: 13, thinking: '', text: '这是正文', uuid: 'u-reply' }
const notice = { kind: 'notice', id: 14, level: 'warn', text: '注意' }
const user = { kind: 'user', id: 15, text: '提问', uuid: 'u-user' }
const result = { kind: 'result', id: 16, text: '', isError: false }

const checks = []
function check(name, ok, detail = '') {
  checks.push({ name, ok, detail })
  console.log(`  ${ok ? '✓' : '✗'} ${name}${ok || !detail ? '' : ` — ${detail}`}`)
}

// ---- 工具语义分类 ----
const categories = [
  [['Read', 'read', 'Glob', 'Grep', 'LS', 'NotebookRead'], 'explore'],
  [['Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'mcp__fs__write_file'], 'edit'],
  [['Bash', 'PowerShell', 'KillShell'], 'run'],
  [['WebFetch', 'WebSearch', 'fetch'], 'web'],
  [['Task', 'Agent', 'spawn_subagent'], 'subagent'],
  [['TodoWrite', 'UnknownTool'], 'other']
]
const badCategories = []
for (const [names, expected] of categories) {
  for (const name of names) if (toolCategory(name) !== expected) badCategories.push(`${name}=${toolCategory(name)}`)
}
check('工具按探索 / 修改 / 运行 / 联网 / 子代理 / 其他分类', badCategories.length === 0, badCategories.join(', '))
check('TodoWrite 不被误判为文件修改', toolCategory('TodoWrite') === 'other')
check('WebSearch 不被误判为探索', toolCategory('WebSearch') === 'web')
check('PowerShell 归类为运行', toolCategory('PowerShell') === 'run')

// ---- segmentActivity：相邻同类合并、纯思考附着、顺序与 key 稳定 ----
const parts = [thinking1, readA, readB, thinking2, editA, bash1, bash2, web1, task1, todo1]
const segments = segmentActivity(parts)
check(
  '连续活动分段顺序',
  JSON.stringify(segments.map((s) => s.kind)) === JSON.stringify(['explore', 'edit', 'run', 'web', 'subagent', 'other']),
  JSON.stringify(segments.map((s) => s.kind))
)
check(
  '不重排、不丢条目',
  segments.flatMap((s) => s.items).every((item, i) => item === parts[i]) && segments.flatMap((s) => s.items).length === parts.length
)
check(
  '探索段包含 2 个文件与 2 段思考',
  segments[0].tools.length === 2 && segments[0].thoughts.length === 2 && segments[0].files.join(',') === 'a.ts,b.ts',
  JSON.stringify({ tools: segments[0].tools.length, thoughts: segments[0].thoughts.length, files: segments[0].files })
)
check(
  '运行段记录 2 条去重命令',
  segments[2].tools.length === 2 && segments[2].commands.join('|') === 'npm test|pnpm build',
  JSON.stringify(segments[2].commands)
)
check(
  '段摘要中文含文件 / 命令次数',
  segmentSummary(segments[0]) === '探索 2 个文件' &&
    segmentSummary(segments[1]) === '修改 1 个文件' &&
    segmentSummary(segments[2]) === '运行 2 条命令' &&
    segmentSummary(segments[3]) === '联网 1 次' &&
    segmentSummary(segments[4]) === '子代理 1 个' &&
    segmentSummary(segments[5]) === '其他 1 次',
  segments.map(segmentSummary).join(' | ')
)
check(
  '整段活动摘要中文合并',
  summarizeSegments(segments) === '探索 2 个文件 · 修改 1 个文件 · 运行 2 条命令 · 联网 1 次 · 子代理 1 个 · 其他 1 次 · 2 段思考',
  summarizeSegments(segments)
)
check('summarizeActivity 与分段摘要一致', summarizeActivity(parts) === summarizeSegments(segments))
const early = segmentActivity([thinking1, readA])
check('追加流式内容时段 key 保持不变', early[0].key === segments[0].key, `${early[0].key} vs ${segments[0].key}`)
check(
  '每个段 key 唯一且由条目稳定推导',
  new Set(segments.map((s) => s.key)).size === segments.length && segments[0].key === 'assistant:1' && segments[1].key === 'tool:e1',
  segments.map((s) => s.key).join(', ')
)

// 多段同类之间被其他类型隔开时保持原始顺序
const split = segmentActivity([readA, editA, readB])
check(
  '不同类别隔开的同类工具保持原顺序分成三段',
  split.map((s) => s.kind).join(',') === 'explore,edit,explore' &&
    split.flatMap((s) => s.items).every((item, i) => item === [readA, editA, readB][i])
)

// 纯思考单独成段；正文 / 通知 / 边界不被吞并
const onlyThinking = segmentActivity([thinking1, thinking2])
check('纯思考单独成段', onlyThinking.length === 1 && onlyThinking[0].kind === 'thinking' && segmentSummary(onlyThinking[0]) === '2 段思考')
const mixed = segmentActivity([readA, reply, notice, user])
check(
  '正文 / 通知 / 用户边界单独成段不并入活动',
  mixed.map((s) => Boolean(s.boundary)).join(',') === 'false,true,true,true' &&
    mixed.slice(1).every((s) => s.kind === 'other' && segmentSummary(s) === '') &&
    mixed[1].items[0] === reply && mixed[2].items[0] === notice
)
check(
  'segmentActivity 不修改输入数组与条目',
  parts.length === 10 && parts[0] === thinking1 && readA.ok === true
)

// ---- readingRows：不吞正文 / 通知 / 轮次边界，折叠只针对连续工具与纯思考 ----
const rows = readingRows([readA, readB, reply, editA, bash1, notice, user, result])
check(
  'readingRows 只在连续活动处折叠，正文与边界原样保留',
  rows.length === 6 &&
    rows[0].kind === 'run' && rows[0].callId === 'r1' && rows[0].parts.length === 2 &&
    rows[1] === reply &&
    rows[2].kind === 'run' && rows[2].parts.length === 2 &&
    rows[3] === notice && rows[4] === user && rows[5] === result,
  rows.map((r) => (r.kind === 'run' ? `run(${r.parts.length})` : r.kind)).join(',')
)
check(
  '含正文的助手消息带 uuid 且不被吞进活动',
  rows.some((r) => r.kind === 'assistant' && r.text === '这是正文' && r.uuid === 'u-reply')
)

// ---- 当前活动 & 展开策略 ----
const active = activeActivity([readA, pendingBash])
check(
  '执行中定位当前活动工具',
  active.tool?.callId === 'p1' && active.text.includes('npm test') && active.text.includes('正在运行'),
  JSON.stringify({ callId: active.tool?.callId, text: active.text })
)
check('执行中文案带执行中前缀', runningActivityLabel(active.text) === '执行中：正在运行 npm test', runningActivityLabel(active.text))
check('当前活动回退到已完成工具 / 思考', activeActivity([readA]).tool?.callId === 'r1' && activeActivity([thinking1]).text === '思考中…')
check(
  '展开策略：运行中自动展开、完成后精简、用户手动展开优先',
  resolveRunExpanded(undefined, true) === true &&
    resolveRunExpanded(undefined, false) === false &&
    resolveRunExpanded(true, false) === true &&
    resolveRunExpanded(false, true) === false
)

// ---- ExecutionRun SSR：默认折叠按需挂载、摘要按钮属性、失败显眼、当前活动 ----
const historyItems = [readA, readB, editA, bash1, failedRead]
const historyRun = readingRows(historyItems)[0]
const childMarkers = (run) => run.parts.map((p) => React.createElement('div', { key: p.id, 'data-test-child': p.callId }, `CHILD_${p.callId}`))
const historyHtml = render(ExecutionRun, { run: historyRun, live: false, children: childMarkers(historyRun) })
check('摘要按钮带 data-activity-summary 属性', /data-activity-summary/.test(historyHtml))
check('完成态默认折叠（aria-expanded=false）', /aria-expanded="false"/.test(historyHtml))
check(
  '完成态摘要中文含次数文件 / 命令',
  historyHtml.includes('探索 2 个文件') &&
    historyHtml.includes('修改 1 个文件') &&
    historyHtml.includes('运行 1 条命令') &&
    historyHtml.includes('1 次失败'),
  ''
)
check('失败显眼：带 has-error 类与失败徽标', historyHtml.includes('has-error') && historyHtml.includes('run-error') && historyHtml.includes('1 次失败'))
check('完成态默认不挂载子条目（按需挂载）', !historyHtml.includes('CHILD_') && !historyHtml.includes('data-test-child'))

const runningRun = readingRows([readA, pendingBash])[0]
const runningHtml = render(ExecutionRun, { run: runningRun, live: true, children: childMarkers(runningRun) })
check('执行中默认展开（aria-expanded=true）', /aria-expanded="true"/.test(runningHtml))
check(
  '执行中显示当前活动（当前工具 / 命令）',
  runningHtml.includes('执行中：正在运行 npm test') &&
    runningHtml.includes('data-active-call-id="p1"') &&
    runningHtml.includes('data-active-tool="Bash"'),
  ''
)
check('展开时按原始顺序挂载子条目', runningHtml.includes('CHILD_r1') && runningHtml.includes('CHILD_p1') && runningHtml.indexOf('CHILD_r1') < runningHtml.indexOf('CHILD_p1'))
check('展开后按语义分段（探索段在运行段前）', runningHtml.includes('data-activity-kind="explore"') && runningHtml.includes('data-activity-kind="run"') && runningHtml.indexOf('data-activity-kind="explore"') < runningHtml.indexOf('data-activity-kind="run"'))
check('稳定 key 输出到段节点', runningHtml.includes('data-activity-key="tool:r1"') && runningHtml.includes('data-activity-key="tool:p1"'))

const staleRun = readingRows([readA, pendingBash])[0]
const staleHtml = render(ExecutionRun, { run: staleRun, live: false })
check('非运行态未返回调用仍提示「有调用未返回」', staleHtml.includes('有调用未返回') && /aria-expanded="false"/.test(staleHtml))

// ---- 每个断言都通过才退出 0 ----
const failedChecks = checks.filter((c) => !c.ok)
console.log('--- 结果 ---')
if (failedChecks.length) {
  console.log(`TEST ACTIVITY FAILED (${failedChecks.length}/${checks.length})`)
  process.exit(1)
}
console.log(`TEST ACTIVITY OK (${checks.length}/${checks.length})`)
