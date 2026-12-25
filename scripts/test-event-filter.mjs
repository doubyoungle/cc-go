/**
 * 未知 / 已知静默事件分类 + 诊断留痕的无 GUI 测试：
 *  - 已知但不呈现的 SDK 事件（tool_progress / tool_use_summary / auth_status / rate_limit_event…）静默忽略；
 *  - CLI 新发的 system:permission_check_status 归入已知 system 子类型；
 *  - 真正陌生的事件只发 ignored-event（诊断中心可读），不再在聊天区弹「已忽略未知事件类型」notice。
 *
 * 用法：node scripts/test-event-filter.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })

const agentOut = path.join(outDir, 'agent-event-filter.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'agent.ts')],
  outfile: agentOut,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  external: ['@anthropic-ai/claude-agent-sdk']
})

const electronStub = path.join(outDir, 'electron-stub-event-filter.mjs')
fs.writeFileSync(
  electronStub,
  `export const app = { getVersion: () => '0.0.0-test', getPath: () => process.cwd() }\n`,
  'utf8'
)
const diagOut = path.join(outDir, 'diagnostics-event-filter.mjs')
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'diagnostics.ts')],
  outfile: diagOut,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { electron: electronStub }
})

const agentMod = await import(pathToFileURL(agentOut).href)
const diagMod = await import(pathToFileURL(diagOut).href)
const { AgentHost, isSilentMessageType, isKnownSystemSubtype } = agentMod
const { recordEvent, buildDiagnostics, clearDiagnostics } = diagMod

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}

// ---------------- 1. 顶层已知静默类型 ----------------
const silentTypes = [
  'tool_progress',
  'tool_use_summary',
  'auth_status',
  'rate_limit_event',
  'active_goal',
  'keep_alive',
  'control_request',
  'control_response',
  'control_cancel_request'
]
check(
  '已知顶层静默类型全部识别（tool_progress / tool_use_summary / auth_status / rate_limit_event / active_goal / keep_alive / control_*）',
  silentTypes.every((t) => isSilentMessageType(t) === true),
  JSON.stringify(silentTypes.map((t) => [t, isSilentMessageType(t)]))
)
check(
  '会呈现或真正陌生的事件不算静默类型',
  ['brand_new_event', 'assistant', 'user', 'result', 'system', 'stream_event', 'prompt_suggestion'].every(
    (t) => isSilentMessageType(t) === false
  )
)

// ---------------- 2. system 子类型（含 CLI 新发的 permission_check_status） ----------------
check(
  'permission_check_status 与既有已知子类型（task_progress / informational）识别为已知',
  isKnownSystemSubtype('permission_check_status') &&
    isKnownSystemSubtype('task_progress') &&
    isKnownSystemSubtype('informational')
)
check(
  '陌生 system 子类型不算已知',
  isKnownSystemSubtype('brand_new_subtype') === false && isKnownSystemSubtype('') === false
)

// ---------------- 3. AgentHost.handle：已知静默事件不产生任何事件；未知事件只发 ignored-event ----------------
const events = []
const host = new AgentHost({
  cwd: process.cwd(),
  onEvent: (ev) => events.push(ev),
  requestPermission: async () => ({ decision: 'allow' })
})
const handle = (raw) => host.handle(raw)
handle({ type: 'tool_progress', tool_use_id: 't1', tool_name: 'Bash' })
handle({ type: 'tool_use_summary', summary: 'ran' })
handle({ type: 'auth_status', isAuthenticating: false, output: [] })
handle({ type: 'rate_limit_event' })
handle({ type: 'keep_alive' })
handle({ type: 'active_goal', value: null })
handle({ type: 'system', subtype: 'permission_check_status' })
check('已知静默顶层事件与 permission_check_status 不产生任何事件', events.length === 0, JSON.stringify(events))

handle({ type: 'system', subtype: 'brand_new_subtype' })
handle({ type: 'brand_new_event' })
handle({ type: 'brand_new_event' }) // 同类型重复只报一次
handle({ type: 'system', subtype: 'brand_new_subtype' }) // 已有类型不再报
const ignored = events.filter((e) => e.type === 'ignored-event')
check(
  '未知事件只发 ignored-event 并累计类型（重复类型不重复发）',
  ignored.length === 2 &&
    JSON.stringify(ignored[0].types) === JSON.stringify(['system:brand_new_subtype']) &&
    JSON.stringify(ignored[1].types) === JSON.stringify(['system:brand_new_subtype', 'brand_new_event']),
  JSON.stringify(ignored)
)
check(
  '不再发「已忽略未知事件类型」notice',
  !events.some((e) => e.type === 'notice' || (e.type === 'ignored-event' && JSON.stringify(e).includes('已忽略未知事件类型'))),
  JSON.stringify(events)
)

// ---------------- 4. diagnostics：ignored-event 进 events 环形缓冲，不进 apiErrors ----------------
clearDiagnostics()
recordEvent({ type: 'ignored-event', types: ['brand_new_event'] })
const snap = buildDiagnostics('C:/fake-home', 'C:/fake-home/settings.json')
check(
  'ignored-event 写入诊断 events（可读摘要含类型名）',
  snap.events.some((e) => e.kind === 'ignored-event' && /brand_new_event/.test(e.text)),
  JSON.stringify(snap.events)
)
check('ignored-event 不写入 apiErrors', snap.apiErrors.length === 0, JSON.stringify(snap.apiErrors))

fs.rmSync(agentOut, { force: true })
fs.rmSync(diagOut, { force: true })
fs.rmSync(electronStub, { force: true })

console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST EVENT FILTER OK' : `TEST EVENT FILTER FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
