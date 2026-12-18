#!/usr/bin/env node
/**
 * M2 无 GUI 集成测试：长驻会话多轮、消息排队、运行时切换（权限模式 / effort / 模型）、附件。
 *
 * 断言：
 *   1. 一次 init 之后连发多轮，sessionId 不变（长驻多轮）
 *   2. 连续两条消息在上一轮未结束时发出 → 两条都收到 result（排队）
 *   3. setPermissionMode / setEffort / setModel 各触发对应事件
 *   4. 带 PNG 附件发送不崩溃（模型是否接受图片为软断言）
 *   5. init 里带 slash_commands 与 terminal_slash_commands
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

const workdir = path.join(outDir, 'm2-work')
fs.mkdirSync(workdir, { recursive: true })
fs.writeFileSync(path.join(workdir, 'demo.txt'), 'cc-desktop M2 smoke\n', 'utf8')

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures.push(name)
}
const soft = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  !'} ${name}${detail ? ' — ' + detail : ''}${ok ? '' : '（软断言，继续）'}`)
}

const settings = JSON.parse(fs.readFileSync(path.join(process.env.USERPROFILE, '.claude', 'settings.json'), 'utf8'))
const targetModel = settings.model

let initCount = 0
let firstInit = null
let sessionId = ''
const results = []
const modeEvents = []
const effortEvents = []
const modelEvents = []
const notices = []
let resolveWaiters = []
const initSessions = new Set()

const host = new AgentHost({
  cwd: workdir,
  appVersion: '0.1.0-smoke',
  permissionMode: 'default',
  onEvent: (ev) => {
    if (ev.type === 'init') {
      initCount++
      initSessions.add(ev.sessionId)
      if (!firstInit) firstInit = ev
      sessionId = ev.sessionId
    }
    if (ev.type === 'result') results.push(ev)
    if (ev.type === 'mode-changed') modeEvents.push(ev.permissionMode)
    if (ev.type === 'effort-changed') effortEvents.push(ev.effort)
    if (ev.type === 'model-changed') modelEvents.push(ev.model)
    if (ev.type === 'notice') notices.push(`${ev.level}:${ev.text}`)
    void 0
  },
  requestPermission: async () => 'allow'
})

const waitFor = (predicate, timeoutMs, label) =>
  new Promise((resolve) => {
    const start = Date.now()
    if (predicate()) return resolve(true)
    const timer = setInterval(() => {
      if (predicate()) {
        clearInterval(timer)
        resolve(true)
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer)
        console.log(`    (超时：${label})`)
        resolve(false)
      }
    }, 200)
  })

host.start()
host.send('只回复：一')
await waitFor(() => results.length >= 1, 90000, '第一轮 result')
check('第一轮有 result', results.length >= 1, results[0]?.subtype)
check('init 里带会话元信息', Boolean(firstInit?.sessionId), `initCount=${initCount}`)
check('init 带 slash_commands', (firstInit?.slashCommands?.length ?? 0) > 0, `${firstInit?.slashCommands?.length} 个`)
check('init 带 terminal_slash_commands', Array.isArray(firstInit?.terminalSlashCommands), `${firstInit?.terminalSlashCommands?.length ?? 0} 个`)

// 第 2 轮：同一个 host（不重启）
host.send('只回复：二')
await waitFor(() => results.length >= 2, 90000, '第二轮 result')
check('第二轮有 result（同一进程续聊）', results.length >= 2, results[1]?.subtype)
check('sessionId 全程不变', initSessions.size === 1 && Boolean(sessionId), `${[...initSessions].join(',')}（${initCount} 次 init）`)

// 排队：一轮还没结束时连发两条
const before = results.length
host.send('只回复：Q1')
host.send('只回复：Q2')
const queued = await waitFor(() => results.length >= before + 2, 120000, '排队两条 result')
check('连续两条消息都收到 result（排队）', queued, `${before} → ${results.length}`)

// 运行时切换
try {
  await host.setPermissionMode('acceptEdits')
  check('setPermissionMode 发出 mode-changed', modeEvents.includes('acceptEdits'), modeEvents.join(','))
  await host.setPermissionMode('default')
} catch (err) {
  check('setPermissionMode', false, String(err))
}

try {
  await host.setEffort('low')
  check('setEffort 发出 effort-changed', effortEvents.includes('low'), effortEvents.join(','))
} catch (err) {
  check('setEffort', false, String(err))
}

try {
  await host.setModel(targetModel)
  check('setModel 发出 model-changed', modelEvents.length > 0, modelEvents.join(','))
} catch (err) {
  check('setModel', false, String(err))
}

// 附件（1x1 透明 PNG）
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
const beforeAttach = results.length
host.send({
  text: '只回复：图',
  attachments: [{ name: 'dot.png', mediaType: 'image/png', dataBase64: png, sizeBytes: Buffer.from(png, 'base64').byteLength }]
})
const got = await waitFor(() => results.length > beforeAttach, 120000, '附件消息 result')
soft('带 PNG 附件发送收到 result', got, got ? `isError=${results[results.length - 1]?.isError}` : '无 result')

await host.dispose()
await new Promise((r) => setTimeout(r, 600))

console.log('\n--- 清理测试会话 ---')
try {
  const del = await sessions.deleteSessionById({ sessionId, dir: workdir })
  console.log('  deleteSession:', del.ok ? 'ok' : del.error)
} catch (err) {
  console.log('  deleteSession 失败:', String(err))
}

console.log(`\n结果汇总：init=${initCount} results=${results.length} mode=[${modeEvents.join(',')}] effort=[${effortEvents.join(',')}] model=[${modelEvents.join(',')}]`)
if (notices.length) console.log('notices:', notices.slice(0, 5).join(' | '))

if (failures.length) {
  console.error('\nFAILED:', failures.join(' ; '))
  process.exit(1)
}
console.log('\nSMOKE M2 OK')
process.exit(0)
