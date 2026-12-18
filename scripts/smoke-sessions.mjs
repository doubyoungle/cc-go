#!/usr/bin/env node
/**
 * M1 无 GUI 集成测试：真实跑一遍会话生命周期。
 *
 * 步骤：
 *   1. 在 out/smoke/m1-work 里开一段新会话（一轮对话）
 *   2. listProjectSessions() 里能找到该会话
 *   3. loadSessionItems() 能回放出用户/助手内容
 *   4. resume（续聊）后 session_id 不变，且落盘消息变多
 *   5. rename → 列表标题变化
 *   6. fork → 生成新会话，原会话仍在
 *   7. archive / unarchive → archived 标记变化
 *   8. delete 清理 fork 与原始会话
 *
 * 用法：npm run smoke:sessions
 */
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(repoRoot, 'out', 'smoke')

const { build } = await import('esbuild')
for (const entry of ['agent', 'sessions']) {
  await build({
    entryPoints: [path.join(repoRoot, 'src', 'main', `${entry}.ts`)],
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['@anthropic-ai/claude-agent-sdk'],
    outfile: path.join(outDir, `${entry}.mjs`),
    logLevel: 'warning'
  })
}

const { AgentHost } = await import(pathToFileURL(path.join(outDir, 'agent.mjs')).href)
const sessions = await import(pathToFileURL(path.join(outDir, 'sessions.mjs')).href)

const workdir = path.join(outDir, 'm1-work')
fs.mkdirSync(workdir, { recursive: true })
fs.writeFileSync(path.join(workdir, 'README.txt'), 'cc-desktop M1 smoke\n', 'utf8')

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures.push(name)
}

async function runTurn(prompt, resume) {
  const events = []
  let sessionId = ''
  let result = null
  let text = ''
  const host = new AgentHost({
    cwd: workdir,
    appVersion: '0.1.0-smoke',
    ...(resume ? { resume } : {}),
    onEvent: (ev) => {
      events.push(ev.type)
      if (ev.type === 'init') sessionId = ev.sessionId
      if (ev.type === 'text-delta') text += ev.text
      if (ev.type === 'result') result = ev
      if (ev.type === 'notice' && ev.level === 'error') console.log('    [notice]', ev.text)
    },
    requestPermission: async () => 'allow'
  })
  host.start()
  host.send(prompt)
  await new Promise((resolve) => {
    const started = Date.now()
    const timer = setInterval(() => {
      if (result || Date.now() - started > 120000) {
        clearInterval(timer)
        resolve()
      }
    }, 200)
  })
  await host.dispose()
  await new Promise((r) => setTimeout(r, 400))
  return { sessionId, result, text }
}

const norm = (p) => p.replace(/\\/g, '/').toLowerCase()
const findProject = (list) => list.projects.find((p) => norm(p.cwd) === norm(workdir))
const findSession = (list, id) => findProject(list)?.sessions.find((s) => s.sessionId === id)

console.log('1) 新建会话…')
const first = await runTurn('只回复两个字：可用')
check('新会话有 sessionId', Boolean(first.sessionId), first.sessionId)
check('新会话 result 成功', first.result?.isError === false, first.result?.subtype ?? 'no result')

console.log('2) 列表…')
let list = await sessions.listProjectSessions({ limit: 200 })
let proj = findProject(list)
check('列表里有该工作目录的项目', Boolean(proj), proj ? `${proj.sessions.length} 个会话` : '未找到')
let row = findSession(list, first.sessionId)
check('列表里有新会话', Boolean(row), row?.title)
check('列表按 cwd 归组正确', proj?.name === 'm1-work', proj?.name)

console.log('3) 回放历史…')
let items = await sessions.loadSessionItems({ sessionId: first.sessionId, dir: workdir })
check('回放出消息', items.length > 0, `${items.length} 条`)
check('含用户消息', items.some((i) => i.kind === 'user'))
check('含助手文本', items.some((i) => i.kind === 'assistant' && i.text.length > 0))

console.log('4) 续聊（resume）…')
const beforeCount = items.length
const second = await runTurn('再只回复两个字：继续', first.sessionId)
check('resume 后 sessionId 不变', second.sessionId === first.sessionId, second.sessionId)
check('续聊 result 成功', second.result?.isError === false, second.result?.subtype ?? 'no result')
items = await sessions.loadSessionItems({ sessionId: first.sessionId, dir: workdir })
check('历史消息增多', items.length > beforeCount, `${beforeCount} → ${items.length}`)

console.log('5) 改名…')
const renamed = await sessions.renameSessionTitle({
  sessionId: first.sessionId,
  dir: workdir,
  title: 'M1 改名验证'
})
check('rename 调用成功', renamed.ok, renamed.error ?? '')
list = await sessions.listProjectSessions({ limit: 200 })
row = findSession(list, first.sessionId)
check('列表反映新标题', row?.title === 'M1 改名验证', row?.title)

console.log('6) 分叉…')
const forked = await sessions.forkSessionById({ sessionId: first.sessionId, dir: workdir })
check('fork 返回新 sessionId', forked.ok && Boolean(forked.sessionId), forked.sessionId ?? forked.error ?? '')
check('fork 出的 id 与原 id 不同', forked.sessionId !== first.sessionId)
list = await sessions.listProjectSessions({ limit: 200 })
check('fork 会话出现在列表', Boolean(findSession(list, forked.sessionId)))
check('原会话仍在列表', Boolean(findSession(list, first.sessionId)))

console.log('7) 归档 / 取消归档…')
const archived = await sessions.setSessionArchived({
  sessionId: forked.sessionId,
  dir: workdir,
  archived: true
})
check('archive 成功', archived.ok, archived.error ?? '')
list = await sessions.listProjectSessions({ limit: 200 })
check('列表标记 archived', findSession(list, forked.sessionId)?.archived === true)
const unarchived = await sessions.setSessionArchived({
  sessionId: forked.sessionId,
  dir: workdir,
  archived: false
})
check('unarchive 成功', unarchived.ok, unarchived.error ?? '')

console.log('8) 删除（清理测试会话）…')
const delFork = await sessions.deleteSessionById({ sessionId: forked.sessionId, dir: workdir })
check('删除 fork 会话', delFork.ok, delFork.error ?? '')
const delMain = await sessions.deleteSessionById({ sessionId: first.sessionId, dir: workdir })
check('删除原始会话', delMain.ok, delMain.error ?? '')
list = await sessions.listProjectSessions({ limit: 200 })
check('两条测试会话都不在列表里', !findSession(list, forked.sessionId) && !findSession(list, first.sessionId))

console.log('\n--- 结果 ---')
if (failures.length) {
  console.error('FAILED:', failures.join(' ; '))
  process.exit(1)
}
console.log('SMOKE SESSIONS OK')
process.exit(0)
