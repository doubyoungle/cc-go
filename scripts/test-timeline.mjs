/**
 * 第二阶段时间线（OpenChamber 风格）离线自测：无账号、无网络、无真实会话数据。
 *
 * 覆盖：
 *   1. Reading.tsx 的 readingRows / ExecutionRun 接口保持不变；
 *   2. 上滚停止跟随、折叠 clamp 不误伤、新内容提示、展开锚点校正等纯函数；
 *   3. MessageRow / UserRow 渲染：右侧用户气泡、助手无卡片、历史与流式区分、操作组结构；
 *   4. 流式更新不再给历史行传内联分支回调，行组件按稳定 props / 引用 memo；
 *   5. conversation.css 的 content-visibility、查找命中行兼容、窄屏与主题变量约束。
 *
 * 用法：node scripts/test-timeline.mjs
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC = path.join(ROOT, 'src', 'renderer', 'src')

// 其它代理可能正在并行补 CSS 文件；这里把所有样式导入 stub 成空模块，保证本测试独立可跑。
const cssStub = {
  name: 'test-timeline-css-stub',
  setup(b) {
    b.onResolve({ filter: /\.css$/ }, (args) => ({ path: args.path, namespace: 'timeline-css-stub' }))
    b.onLoad({ filter: /.*/, namespace: 'timeline-css-stub' }, () => ({ contents: '', loader: 'js' }))
    // react-markdown 是 ESM-only，CJS external 下默认导出会被包成命名空间对象；
    // 这里只验证时间线行结构，用最小 Markdown stub 避免引入 Markdown 实现（也不是本代理负责的文件）。
    b.onLoad({ filter: /[\\/]src[\\/]renderer[\\/]src[\\/]Markdown\.tsx$/ }, () => ({
      contents:
        "import { jsx } from 'react/jsx-runtime'; export function Markdown({ text, streaming }) { return jsx('div', { className: streaming ? 'md md-streaming' : 'md', children: text }) }",
      loader: 'js'
    }))
  }
}

async function load(file) {
  const result = await build({
    entryPoints: [path.join(SRC, file)],
    write: false,
    bundle: true,
    platform: 'node',
    // Bundle ESM-only remark plugins used by the minimap; share React with the SSR renderer.
    external: ['react', 'react-dom'],
    format: 'cjs',
    jsx: 'automatic',
    loader: { '.css': 'empty' },
    plugins: [cssStub],
    logLevel: 'silent'
  })
  const mod = { exports: {} }
  const req = createRequire(import.meta.url)
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, req)
  return mod.exports
}

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))

const position = await load('useReadingPosition.ts')
const reading = await load('Reading.tsx')
const app = await load('App.tsx')

// ---- 1. Reading 接口保持不变 ----
{
  const thought = { kind: 'assistant', id: 1, thinking: 'thought', text: '' }
  const toolA = { kind: 'tool', id: 2, callId: 'call-a', name: 'Read', input: {}, ok: true, result: 'ok' }
  const toolB = { kind: 'tool', id: 3, callId: 'call-b', name: 'Read', input: {} }
  const reply = { ...thought, id: 4, text: 'visible' }
  const rows = reading.readingRows([thought, toolA, toolB])
  const run = rows[0]
  const boundaries = [reply, { ...thought, id: 5, open: true }, { kind: 'user', id: 6 }, { kind: 'notice', id: 7, level: 'info', text: 'n' }]
  const split = boundaries.every((boundary) => reading.readingRows([thought, toolA, boundary, toolB]).length === 4)
  check(
    'readingRows / ExecutionRun 接口保留：连续执行段仍折叠为 run，边界不折叠',
    typeof reading.readingRows === 'function' &&
      typeof reading.ExecutionRun === 'function' &&
      rows.length === 1 &&
      run.kind === 'run' &&
      run.tools === 2 &&
      run.thoughts === 1 &&
      JSON.stringify(run.parts) === JSON.stringify([thought, toolA, toolB]) &&
      split,
    `rows=${rows.length} split=${split}`
  )
  const historyHtml = render(reading.ExecutionRun, {
    run,
    live: false,
    children: [React.createElement('span', { key: 'a' }, 'a'), React.createElement('span', { key: 'b' }, 'b')]
  })
  const liveHtml = render(reading.ExecutionRun, {
    run: reading.readingRows([toolA, toolB])[0],
    live: true,
    children: [React.createElement('span', { key: 'a' }, 'a'), React.createElement('span', { key: 'b' }, 'b')]
  })
  check(
    'ExecutionRun 历史 / 实时展开态保持',
    /execution-run/.test(historyHtml) && /aria-expanded="false"/.test(historyHtml) && /aria-expanded="true"/.test(liveHtml),
    historyHtml.slice(0, 120)
  )
}

// ---- 2. 阅读位置 / 跟随纯函数 ----
{
  const base = {
    stick: true,
    fresh: false,
    lastTop: 900,
    top: 900,
    scrollHeight: 1500,
    clientHeight: 600,
    settling: false,
    claimedUpward: false
  }
  const smallUp = position.scrollFollowAfterMove({ ...base, top: 890 })
  const bigUp = position.scrollFollowAfterMove({ ...base, top: 700 })
  const clampBottom = position.scrollFollowAfterMove({ ...base, lastTop: 900, top: 800, scrollHeight: 1400 })
  const reachBottom = position.scrollFollowAfterMove({ ...base, stick: false, fresh: true, lastTop: 300, top: 900 })
  const awayUp = position.scrollFollowAfterMove({ ...base, stick: false, fresh: true, lastTop: 500, top: 400 })
  const settling = position.scrollFollowAfterMove({ ...base, settling: true, top: 200 })
  const claimed = position.scrollFollowAfterMove({ ...base, claimedUpward: true, top: 900 })
  check(
    '上滚立即停止跟随（即使仍在 36px 阈值内）；折叠 clamp 到底部不误停',
    smallUp.stick === false &&
      bigUp.stick === false &&
      clampBottom.stick === true &&
      clampBottom.fresh === false &&
      settling.stick === true &&
      settling.fresh === false &&
      claimed.stick === false,
    JSON.stringify({ smallUp, clampBottom, settling, claimed })
  )
  check(
    '回到底部恢复跟随并清除「有新内容」；未贴底时保留提示',
    reachBottom.stick === true &&
      reachBottom.fresh === false &&
      awayUp.stick === false &&
      awayUp.fresh === true,
    JSON.stringify({ reachBottom, awayUp })
  )
  const mark = position.markFreshAfterItems
  check(
    '新内容提示仅在已有内容且未跟随 / 恢复旧书签时点亮',
    mark({ stick: false, restoring: false, hadContent: true }) === true &&
      mark({ stick: true, restoring: false, hadContent: true }) === false &&
      mark({ stick: false, restoring: false, hadContent: false }) === false &&
      mark({ stick: false, restoring: true, bookmarkBottom: false, hadContent: true }) === true &&
      mark({ stick: true, restoring: true, bookmarkBottom: true, hadContent: true }) === false
  )
  const anchor = position.anchorScrollCorrection
  check(
    '展开 / 收起锚点校正量：内容下移补 scrollTop，微抖动忽略',
    anchor(100, 40) === 60 && anchor(40, 100) === -60 && anchor(40, 40.2) === 0
  )
}

// ---- 3. 时间线行渲染（合成数据） ----
{
  const user = { kind: 'user', id: 101, text: 'synthetic question', uuid: 'synthetic-user' }
  const historyAssistant = { kind: 'assistant', id: 102, text: 'synthetic reply', thinking: '', uuid: 'synthetic-reply' }
  const streamingAssistant = { kind: 'assistant', id: 103, text: 'partial reply', thinking: '', open: true }
  const noop = () => undefined

  const userHtml = render(app.MessageRow, { item: user, showThinking: true })
  const userBranchHtml = render(app.MessageRow, {
    item: user,
    showThinking: true,
    branchPrompt: user,
    branchRetry: false,
    onBranch: noop
  })
  const historyHtml = render(app.MessageRow, {
    item: historyAssistant,
    showThinking: true,
    branchPrompt: user,
    branchRetry: true,
    onBranch: noop
  })
  const streamingHtml = render(app.MessageRow, {
    item: streamingAssistant,
    showThinking: true,
    branchPrompt: user,
    branchRetry: true,
    onBranch: noop
  })

  check(
    '用户行：右侧气泡结构、操作组内有编辑与复制',
    /row user is-history/.test(userHtml) &&
      /user-actions/.test(userHtml) &&
      /class="user-stack"/.test(userHtml) &&
      /class="bubble"/.test(userHtml) &&
      /message-copy/.test(userHtml) &&
      /编辑/.test(userBranchHtml) &&
      /branch-action/.test(userBranchHtml)
  )
  check(
    '助手历史行：无大卡片、带操作组与复制/重新生成、无流式状态',
    /row assistant is-history/.test(historyHtml) &&
      /data-timeline-state="history"/.test(historyHtml) &&
      /assistant-actions/.test(historyHtml) &&
      /重新生成/.test(historyHtml) &&
      /message-copy/.test(historyHtml) &&
      !/streaming-status/.test(historyHtml) &&
      !/class="[^"]*\bcard\b/.test(historyHtml),
    historyHtml.slice(0, 160)
  )
  check(
    '助手流式行：标记 streaming、显示生成中状态、完成前不挂操作',
    /row assistant is-streaming/.test(streamingHtml) &&
      /data-timeline-state="streaming"/.test(streamingHtml) &&
      /streaming-status/.test(streamingHtml) &&
      /生成中…/.test(streamingHtml) &&
      /md-streaming/.test(streamingHtml) &&
      !/assistant-actions/.test(streamingHtml) &&
      !/message-copy/.test(streamingHtml) &&
      !/branch-action/.test(streamingHtml),
    streamingHtml.slice(0, 160)
  )
  check('MessageRow 是 React.memo 组件', app.MessageRow?.$$typeof === Symbol.for('react.memo'))
}

// ---- 4. 流式更新历史行不重渲染的静态约束 ----
{
  const appSrc = fs.readFileSync(path.join(SRC, 'App.tsx'), 'utf8')
  const css = fs.readFileSync(path.join(SRC, 'conversation.css'), 'utf8')
  check(
    'App 导入独立 conversation.css；历史行不再传内联 branch 回调',
    /import '\.\/conversation\.css'/.test(appSrc) &&
      /const openBranchEdit = useCallback/.test(appSrc) &&
      /onBranch=\{openBranchEdit\}/.test(appSrc) &&
      /branchRetry=\{it\.kind === 'assistant'\}/.test(appSrc) &&
      !/branch=\{\(\)\s*=>/.test(appSrc) &&
      !/branch=\{\(\)=/.test(appSrc)
  )
  check(
    '执行组 / 轮次摘要 / 问题导航使用稳定引用与 memo 包装',
    /const TimelineRun = memo\(/.test(appSrc) &&
      /sameItemRefs\(prev\.run\.parts, next\.run\.parts\)/.test(appSrc) &&
      /const TimelineSummary = memo\(TurnSummary/.test(appSrc) &&
      /const TimelineQuestionRail = memo\(QuestionRail\)/.test(appSrc) &&
      /questionItemsRef/.test(appSrc)
  )
  check(
    '阅读位置只随新内容点亮 fresh，底部提示有数据属性与 T() 文案',
    /reading\.fresh/.test(appSrc) && /data-fresh=\{reading\.fresh \|\| undefined\}/.test(appSrc) && /T\('有新内容'\)/.test(appSrc)
  )
  check(
    'conversation.css：content-visibility + 查找命中行可见 + 窄屏 + 无裸色值',
    /content-visibility:\s*auto/.test(css) &&
      /contain-intrinsic-size:\s*auto/.test(css) &&
      /:has\(\[data-find-target\]\)/.test(css) &&
      /@media \(max-width: 480px\)/.test(css) &&
      /@media \(prefers-reduced-motion: reduce\)/.test(css) &&
      !/#[0-9a-fA-F]{3,8}\b/.test(css) &&
      /var\(--ds-text-primary\)/.test(css)
  )
}

console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST TIMELINE OK' : `TEST TIMELINE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
