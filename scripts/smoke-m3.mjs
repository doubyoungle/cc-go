#!/usr/bin/env node
/**
 * M3 无 GUI 集成测试：
 *   1. 权限弹窗收到 suggestions 的 destinations
 *   2. 「总是允许 + 指定落盘范围」把规则交给 CLI 落盘（校验对应 settings 文件确实出现 allow 规则）
 *   3. 「拒绝」时不执行该工具（文件不会被创建）
 *   4. 子代理记录 API（listSubagents / getSubagentMessages）对真实历史会话可用
 */
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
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

const workdir = path.join(outDir, 'm3-work')
fs.rmSync(workdir, { recursive: true, force: true })
fs.mkdirSync(path.join(workdir, '.claude'), { recursive: true })

const failures = []
const check = (name, ok, detail = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures.push(name)
}

let sessionId = ''
let denySessionId = ''
const results = []
const prompts = []
let mode = 'allow-always'
let chosenDestination = ''

const host = new AgentHost({
  cwd: workdir,
  appVersion: '0.1.0-smoke',
  permissionMode: 'default',
  onEvent: (ev) => {
    if (ev.type === 'init') sessionId = ev.sessionId
    if (ev.type === 'result') results.push(ev)
    if (ev.type === 'notice' && ev.level === 'error') console.log('    [notice]', ev.text)
  },
  requestPermission: async (prompt) => {
    const suggestions = (prompt.suggestions ?? []).map((s) => {
      const o = s
      return { destination: o.destination, type: o.type, behavior: o.behavior }
    })
    prompts.push({ toolName: prompt.toolName, suggestions })
    if (mode === 'deny') return { decision: 'deny' }
    if (mode === 'allow-always') {
      const dest = suggestions.find((s) => s.destination === 'localSettings')?.destination ||
        suggestions.find((s) => s.destination === 'projectSettings')?.destination ||
        suggestions[0]?.destination
      chosenDestination = dest || ''
      return { decision: 'allow-always', destination: chosenDestination }
    }
    return { decision: 'allow' }
  }
})

const waitFor = (predicate, timeoutMs, label) =>
  new Promise((resolve) => {
    const start = Date.now()
    if (predicate()) return resolve(true)
    const t = setInterval(() => {
      if (predicate()) {
        clearInterval(t)
        resolve(true)
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(t)
        console.log(`    (超时：${label})`)
        resolve(false)
      }
    }, 200)
  })

host.start()

console.log('1) 总是允许（带落盘范围）…')
host.send('在当前目录创建 note.txt，内容为 hello。做完只回复：完成')
await waitFor(() => results.length >= 1, 150000, '写入轮 result')
check('收到 result', results.length >= 1, results[0]?.subtype)
check('权限弹窗被触发', prompts.length > 0, prompts.map((p) => p.toolName).join(','))
const firstPrompt = prompts.find((p) => p.toolName === 'Write') ?? prompts[0]
check('suggestions 含 destination', (firstPrompt?.suggestions?.length ?? 0) > 0, JSON.stringify(firstPrompt?.suggestions ?? []).slice(0, 200))
check('命中 Write 工具', prompts.some((p) => p.toolName === 'Write'), prompts.map((p) => p.toolName).join(','))
check('note.txt 已创建', fs.existsSync(path.join(workdir, 'note.txt')))
console.log('    选择的落盘范围：', chosenDestination)

const settingsFiles = {
  localSettings: path.join(workdir, '.claude', 'settings.local.json'),
  projectSettings: path.join(workdir, '.claude', 'settings.json'),
  userSettings: path.join(os.homedir(), '.claude', 'settings.json'),
  session: '(内存，不落盘)'
}
const fileOfChoice = settingsFiles[chosenDestination]
if (fileOfChoice && fileOfChoice !== '(内存，不落盘)') {
  const exists = fs.existsSync(fileOfChoice)
  let allowText = ''
  if (exists) {
    const raw = fs.readFileSync(fileOfChoice, 'utf8')
    allowText = raw.includes('Write') || raw.includes('note.txt') ? 'yes' : 'no-write-rule'
    console.log('    ' + path.basename(fileOfChoice) + ' 片段:', raw.replace(/\s+/g, ' ').slice(0, 240))
  }
  check(`落盘文件存在（${chosenDestination}）`, exists)
  check('落盘文件里出现 allow 规则', allowText === 'yes', allowText)
} else {
  console.log('    （选择的 destination 不落盘，跳过文件断言）')
}

console.log('2) 拒绝时不执行工具…')
// 上一轮「总是允许」把会话切到了 acceptEdits（SDK 的建议就是 setMode/session），
// 之后 Write 会被自动接受、不再弹框 —— 所以用一个全新的 host 验证「拒绝」路径。
await host.dispose()
await new Promise((r) => setTimeout(r, 500))
const denyResults = []
const denyPrompts = []
const denyHost = new AgentHost({
  cwd: workdir,
  appVersion: '0.1.0-smoke',
  permissionMode: 'default',
  onEvent: (ev) => {
    if (ev.type === 'init') denySessionId = ev.sessionId
    if (ev.type === 'result') denyResults.push(ev)
  },
  requestPermission: async (p) => {
    denyPrompts.push(p.toolName)
    return { decision: 'deny' }
  }
})
denyHost.start()
denyHost.send('在当前目录创建 denied.txt，内容为 nope。做完只回复：完成')
await waitFor(() => denyResults.length >= 1, 150000, '拒绝轮 result')
check('拒绝轮收到 result', denyResults.length >= 1, denyResults[0]?.subtype)
check('拒绝时弹框被触发', denyPrompts.length > 0, denyPrompts.join(','))
check('denied.txt 未被创建', !fs.existsSync(path.join(workdir, 'denied.txt')))
await denyHost.dispose()
await new Promise((r) => setTimeout(r, 400))

console.log('3) 清理测试会话…')
try {
  if (sessionId) {
    const del = await sessions.deleteSessionById({ sessionId, dir: workdir })
    console.log('    deleteSession(1):', del.ok ? 'ok' : del.error)
  }
  if (denySessionId) {
    const del2 = await sessions.deleteSessionById({ sessionId: denySessionId, dir: workdir })
    console.log('    deleteSession(2):', del2.ok ? 'ok' : del2.error)
  }
} catch (err) {
  console.log('    deleteSession 失败:', String(err))
}

console.log('4) 子代理记录 API（真实历史会话）…')
const realSession = 'c395ff87-0f21-4865-bab9-bbb4644e26d3'
const realDir = 'C:\\Users\\Administrator'
try {
  const ids = await sessions.listSubagentIds({ sessionId: realSession, dir: realDir })
  check('listSubagents 返回 agent id', ids.length > 0, `${ids.length} 个：${ids.join(',')}`)
  if (ids.length) {
    const items = await sessions.loadSubagentItems({ sessionId: realSession, dir: realDir, agentId: ids[0] })
    check('getSubagentMessages 映射成条目', items.length > 0, `${items.length} 条`)
    const kinds = items.reduce((m, i) => {
      m[i.kind] = (m[i.kind] ?? 0) + 1
      return m
    }, {})
    console.log('    条目类型:', JSON.stringify(kinds))
  }
} catch (err) {
  check('子代理 API', false, String(err))
}

if (failures.length) {
  console.error('\nFAILED:', failures.join(' ; '))
  process.exit(1)
}
console.log('\nSMOKE M3 OK')
process.exit(0)
