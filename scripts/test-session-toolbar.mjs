/**
 * 会话顶栏快捷操作（SessionToolbar / SessionRow 置顶标记）的无 GUI 测试。
 * 用法：npm run test:toolbar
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
    loader: { '.css': 'empty' }
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
  return mod.exports
}

const { SessionToolbar } = await load('SessionToolbar')
const { SessionRow } = await load('SessionRow')

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

const session = { sessionId: 's1', title: '演示会话', lastModified: Date.now(), cwd: 'C:\\demo' }
const noop = () => {}
const baseProps = {
  session,
  permissionMode: 'default',
  permissionDisabled: false,
  onPermissionMode: noop,
  running: false,
  pinned: false,
  onPin: noop,
  onRename: noop,
  onExport: noop,
  onRecord: noop,
  onFork: noop,
  onArchive: noop,
  onCompact: noop,
  onSettings: noop,
  onDelete: noop
}
const renderToolbar = (over = {}) => renderToStaticMarkup(React.createElement(SessionToolbar, { ...baseProps, ...over }))

const html = renderToolbar()
check('渲染 role=toolbar 的会话顶栏', html.includes('class="session-toolbar"') && html.includes('role="toolbar"') && html.includes('aria-label="会话快捷操作"'), html.slice(0, 120))
check('包含权限模式芯片 + 9 个快捷按钮', (html.match(/<button/g) || []).length === 10, String((html.match(/<button/g) || []).length))
const titles = [
  '导出 HTML',
  '置顶会话',
  '打开会话记录文件',
  '重命名会话',
  '从此处分叉',
  '归档会话',
  '压缩上下文',
  '设置 (Ctrl+,)',
  '删除会话'
]
for (const title of titles) check(`按钮：${title}`, html.includes(`title="${title}"`))
check('默认压缩按钮未禁用且提示压缩上下文', html.includes('title="压缩上下文"') && !html.includes('先停止正在运行的会话再压缩上下文'))
check('未置顶时星标 aria-pressed=false 且不高亮', html.includes('title="置顶会话"') && html.includes('aria-pressed="false"') && !html.includes('is-active'))
check('未归档时不显示已归档徽标', !html.includes('session-toolbar-badge'))
check('默认权限模式芯片显示「默认」', /class="composer-chip composer-permission-chip perm-default[\s\S]*?composer-permission-label">默认</)

const pinnedHtml = renderToolbar({ pinned: true })
check('置顶后按钮高亮并改为取消置顶', pinnedHtml.includes('is-active') && pinnedHtml.includes('aria-pressed="true"') && pinnedHtml.includes('title="取消置顶会话"'))

const archivedHtml = renderToolbar({ session: { ...session, archived: true } })
check('已归档会话显示徽标 + 恢复会话按钮', archivedHtml.includes('session-toolbar-badge') && archivedHtml.includes('title="恢复会话"') && archivedHtml.includes('aria-pressed="true"'))

const runningHtml = renderToolbar({ running: true })
check('运行中禁用删除并提示先停止', /title="先停止正在运行的会话再删除"[^>]*disabled=""/.test(runningHtml) || /disabled=""[^>]*title="先停止正在运行的会话再删除"/.test(runningHtml))
check('运行中删除按钮仍带 danger 样式', runningHtml.includes('session-toolbar-btn danger'))

const compactDisabledHtml = renderToolbar({ compactDisabled: true })
check('压缩禁用时带 disabled 并提示先停止', /title="先停止正在运行的会话再压缩上下文"[^>]*disabled=""/.test(compactDisabledHtml) || /disabled=""[^>]*title="先停止正在运行的会话再压缩上下文"/.test(compactDisabledHtml))
const compactSwitchingHtml = renderToolbar({ compactDisabled: true, compactDisabledReason: '正在切换会话…' })
check('压缩禁用可自定义提示（切换会话时不再提示先停止）', /title="正在切换会话…"[^>]*disabled=""/.test(compactSwitchingHtml) || /disabled=""[^>]*title="正在切换会话…"/.test(compactSwitchingHtml))
check('自定义禁用提示时不残留「先停止…」文案', !compactSwitchingHtml.includes('先停止正在运行的会话再压缩上下文'))

const rowProps = {
  s: { sessionId: 's1', title: '演示会话', lastModified: Date.now() },
  active: true,
  running: false,
  pinned: false,
  onOpen: noop,
  onRename: noop,
  onRecord: noop,
  onFork: noop,
  onExport: noop,
  onArchive: noop,
  onDelete: noop,
  onTogglePin: noop
}
const plainRow = renderToStaticMarkup(React.createElement(SessionRow, rowProps))
check('侧栏会话未置顶时不显示星标', !plainRow.includes('session-pin-star') && !plainRow.includes('已置顶'))
const pinnedRow = renderToStaticMarkup(React.createElement(SessionRow, { ...rowProps, pinned: true }))
check('侧栏会话置顶后显示星标与「已置顶」', pinnedRow.includes('session-pin-star') && pinnedRow.includes('★') && pinnedRow.includes('已置顶'))
const forkRow = renderToStaticMarkup(React.createElement(SessionRow, { ...rowProps, depth: 1, forked: true, forkedFrom: '主会话' }))
check(
  '分叉子会话：带 fork-child 类、缩进变量与 ↳ 标记',
  forkRow.includes('fork-child') &&
    /style="[^"]*--fork-depth:\s*1/.test(forkRow) &&
    forkRow.includes('session-fork-mark') &&
    forkRow.includes('↳'),
  forkRow.slice(0, 260)
)
check('分叉子会话：title 提示含父会话标题', forkRow.includes('分叉自「主会话」'), forkRow.slice(0, 260))
const orphanForkRow = renderToStaticMarkup(React.createElement(SessionRow, { ...rowProps, forked: true }))
check(
  '父不可见的 fork：depth 0 不缩进但保留 ↳ 标记与「分叉会话」提示',
  !orphanForkRow.includes('fork-child') && orphanForkRow.includes('session-fork-mark') && orphanForkRow.includes('分叉会话'),
  orphanForkRow.slice(0, 260)
)
check('普通会话不显示分叉标记', !plainRow.includes('session-fork-mark') && !plainRow.includes('fork-child'))

assert.ok(true)
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SESSION TOOLBAR OK' : `TEST SESSION TOOLBAR FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
