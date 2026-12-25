/**
 * 会话同步纯逻辑测试：去重 / 增量合并 / 忙时与切换决策 / 后台防抖执行器。
 * 不依赖 Electron、不读真实用户数据。
 *
 * 用法：node scripts/test-sync-merge.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'session-sync-shared.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'shared', 'sessionSync.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const {
  chatItemSyncKey,
  dedupeSyncedItems,
  mergeSyncedItems,
  applySessionSyncItems,
  decideSessionSync,
  findExternalUserTurnIndex,
  coalesceSessionSyncEvents,
  createDebouncedRunner
} = await import(pathToFileURL(outFile).href)

const checks = []
const check = (name, ok, extra) => checks.push([name, !!ok, extra])

const user = (uuid, text = 'hello') => ({ kind: 'user', id: 1, text, ...(uuid ? { uuid } : {}) })
const assistant = (uuid, text = 'answer') => ({ kind: 'assistant', id: 2, text, thinking: '', ...(uuid ? { uuid } : {}) })
const tool = (callId, result) => ({ kind: 'tool', id: 3, callId, name: 'Read', input: { p: 1 }, ...(result ? { result, ok: true } : {}) })
const notice = (text) => ({ kind: 'notice', id: 4, level: 'info', text })

// 键：正文用原生 uuid，工具用 callId
check('user/assistant/tool 同步键', chatItemSyncKey(user('u1')).key === 'u:u1' && chatItemSyncKey(assistant('a1')).key === 'a:a1' && chatItemSyncKey(tool('c1')).key === 't:c1', '')
check('user/assistant/tool 为唯一键', chatItemSyncKey(user('u1')).unique && chatItemSyncKey(assistant('a1')).unique && chatItemSyncKey(tool('c1')).unique, '')

// snapshot 去重：同一 uuid 只保留一份（后到的更新覆盖）
{
  const out = dedupeSyncedItems([user('u1', 'old'), assistant('a1'), user('u1', 'new'), notice('n1'), notice('n1')])
  check('snapshot 按 uuid 去重并保留后到内容', out.length === 4 && out[0].text === 'new' && out.filter((i) => i.kind === 'user').length === 1, JSON.stringify(out))
  check('非唯一键条目原样保留', out.filter((i) => i.kind === 'notice').length === 2, JSON.stringify(out))
}

// append 合并：重复事件不会产生重复条目；同 uuid / callId 就地更新
{
  const prev = [user('u1', 'q'), assistant('a1', 'a'), tool('c1')]
  const incoming = [user('u1', 'q'), assistant('a2', 'b'), tool('c1', 'done'), tool('c1', 'done2'), notice('n1')]
  const out = mergeSyncedItems(prev, incoming, 'append')
  check('append 同 uuid 不重复', out.filter((i) => i.kind === 'user').length === 1 && out.filter((i) => i.kind === 'assistant').length === 2, JSON.stringify(out))
  check('append 同 callId 工具卡片就地更新且不重复', out.filter((i) => i.kind === 'tool').length === 1 && out.find((i) => i.kind === 'tool')?.result === 'done2', JSON.stringify(out))
  check('append 非唯一键提示照常追加', out.filter((i) => i.kind === 'notice').length === 1, JSON.stringify(out))
  const again = applySessionSyncItems(out, { mode: 'append', items: incoming })
  check('重复 apply 同一 append 事件不新增重复消息', again.filter((i) => i.kind === 'assistant').length === 2 && again.filter((i) => i.kind === 'tool').length === 1, JSON.stringify(again))
}

// 同一 uuid 多块不丢（例如一条 assistant 记录里 text / tool_use / 再 text 拆出多个 ChatItem）
{
  const blocks = [
    { kind: 'assistant', id: 1, text: 'first block', thinking: '', uuid: 'same-uuid' },
    { kind: 'tool', id: 2, callId: 'call-x', name: 'Read', input: { p: 1 } },
    { kind: 'assistant', id: 3, text: 'second block', thinking: '', uuid: 'same-uuid' }
  ]
  const deduped = dedupeSyncedItems(blocks)
  check('snapshot 去重保留同 uuid 多个不同内容块', deduped.filter((i) => i.kind === 'assistant').length === 2, JSON.stringify(deduped))
  const merged = mergeSyncedItems(blocks, [blocks[0], blocks[2]], 'append')
  check('append 重复事件保留同 uuid 两块且不重复', merged.filter((i) => i.kind === 'assistant').length === 2 && merged.filter((i) => i.kind === 'tool').length === 1, JSON.stringify(merged))
}

// snapshot 无变化时返回原引用（避免无意义重渲染）
{
  const prev = [user('u1', 'q'), assistant('a1', 'a')]
  const same = applySessionSyncItems(prev, { mode: 'snapshot', items: [user('u1', 'q'), assistant('a1', 'a')] })
  check('snapshot 内容相同返回原数组引用', same === prev, '')
  const changed = applySessionSyncItems(prev, { mode: 'snapshot', items: [user('u1', 'q'), assistant('a1', 'a2'), user('u2', 'next')] })
  check('snapshot 内容变化替换为去重后的新数组', changed !== prev && changed.length === 3 && changed[2].uuid === 'u2', JSON.stringify(changed))
}

// 外部新用户轮次识别：自身实时轮次（无 uuid）/ 旧历史 uuid / 外部新 uuid
{
  const livePrev = [
    user('old-history', '旧历史'),
    { kind: 'user', id: 10, text: '我在 CC Go 发的' },
    assistant('live-a', '实时回答')
  ]
  const ownEvent = [
    { kind: 'user', id: 1, text: '我在 CC Go 发的', uuid: 'self-uuid' },
    assistant('self-a', '自身写盘的助手')
  ]
  check('自身写盘（prompt 匹配本地实时轮次）不算外部新用户轮次', findExternalUserTurnIndex(livePrev, ownEvent) === -1, '')
  const ownWithAttachment = [{ kind: 'user', id: 2, text: '看附件', uuid: 'self-u2' }]
  const liveAttachment = [{ kind: 'user', id: 11, text: '看附件\n[附件 a.png]' }]
  check('带附件标签的自身轮次也能匹配', findExternalUserTurnIndex(liveAttachment, ownWithAttachment) === -1, '')
  check('旧历史同 uuid 不重复算外部轮次', findExternalUserTurnIndex(livePrev, [{ kind: 'user', id: 3, text: '旧历史', uuid: 'old-history' }]) === -1, '')
  const externalEvent = [
    { kind: 'user', id: 4, text: '外部 CLI 发送', uuid: 'ext-uuid' },
    assistant('ext-a', '外部回答')
  ]
  check('外部新 uuid 用户轮次定位到其下标', findExternalUserTurnIndex(livePrev, externalEvent) === 0, '')
  const mixed = [ownEvent[0], ownEvent[1], externalEvent[0], externalEvent[1]]
  check('自身写盘 + 外部轮次混合事件定位到外部起点', findExternalUserTurnIndex(livePrev, mixed) === 2, '')
  check('只有助手/tool 追加不算外部新用户轮次', findExternalUserTurnIndex(livePrev, [assistant('orphan-a', 'x')]) === -1, '')
}

// 忙时暂存防重：连续 append 合并，snapshot 覆盖旧事件
{
  const ev = (mode, items, extra = {}) => ({ sessionId: 's1', token: 5, mode, items, incremental: mode === 'append', ...extra })
  const a1 = ev('append', [user('u1', 'q')])
  const a2 = ev('append', [user('u1', 'q'), assistant('a1', 'a')])
  const coalescedAppend = coalesceSessionSyncEvents([a1, a2, a2])
  check('连续 append 合并为一条并按 uuid 去重', coalescedAppend.length === 1 && coalescedAppend[0].mode === 'append' && coalescedAppend[0].items.length === 2, JSON.stringify(coalescedAppend))
  const snap = ev('snapshot', [user('u1', 'q'), user('u2', 'q2')], { incremental: false, fallback: true })
  const afterSnap = ev('append', [assistant('a3', 'after')])
  const coalescedSnap = coalesceSessionSyncEvents([a1, a2, snap])
  check('snapshot 覆盖之前的暂存事件', coalescedSnap.length === 1 && coalescedSnap[0].mode === 'snapshot' && coalescedSnap[0].items.length === 2, JSON.stringify(coalescedSnap))
  const snapThenAppend = coalesceSessionSyncEvents([a1, snap, afterSnap])
  check('snapshot 之后的追加保留顺序', snapThenAppend.length === 2 && snapThenAppend[0].mode === 'snapshot' && snapThenAppend[1].mode === 'append' && snapThenAppend[1].items[0].uuid === 'a3', JSON.stringify(snapThenAppend))
}

// 同步决策：切换竞态 / 长驻 SDK / 外部新用户轮次 / 忙时暂存
{
  const ev = (over = {}) => ({ sessionId: 's1', token: 5, ...over })
  const view = { sessionId: 's1', token: 5 }
  const idle = { busy: false, switching: false, sdkActive: false }
  check('正常空闲：apply', decideSessionSync(ev(), view, idle) === 'apply', '')
  check('会话不匹配：ignore（防切换竞态）', decideSessionSync(ev({ sessionId: 's2' }), view, idle) === 'ignore', '')
  check('token 不匹配：ignore（迟到旧事件）', decideSessionSync(ev({ token: 4 }), view, idle) === 'ignore', '')
  check('SDK 长驻且仅为自身写盘（无外部轮次）：ignore，不覆盖实时轮次', decideSessionSync(ev(), view, { busy: false, switching: false, sdkActive: true, hasExternalUserTurn: false }) === 'ignore', '')
  check('SDK 长驻忙时自身写盘也 ignore（不排队自身写盘）', decideSessionSync(ev(), view, { busy: true, switching: false, sdkActive: true, hasExternalUserTurn: false }) === 'ignore', '')
  check('SDK 长驻空闲出现外部新用户轮次：apply（随后重置 SDK 上下文）', decideSessionSync(ev(), view, { busy: false, switching: false, sdkActive: true, hasExternalUserTurn: true }) === 'apply', '')
  check('SDK 长驻忙时出现外部新用户轮次：defer 到空闲后同步', decideSessionSync(ev(), view, { busy: true, switching: false, sdkActive: true, hasExternalUserTurn: true }) === 'defer', '')
  check('非 SDK 忙时：defer', decideSessionSync(ev(), view, { busy: true, switching: false, sdkActive: false }) === 'defer', '')
  check('切换中：defer', decideSessionSync(ev(), view, { busy: false, switching: true, sdkActive: false }) === 'defer', '')
  check('空会话视图：ignore', decideSessionSync(ev(), { sessionId: '', token: 5 }, idle) === 'ignore', '')
}

// 后台防抖执行器
{
  let calls = 0
  const runner = createDebouncedRunner(() => { calls++ }, 25)
  runner.trigger()
  runner.trigger()
  runner.trigger()
  check('防抖：多次触发只标记待执行', runner.pending === true && calls === 0, `${runner.pending}/${calls}`)
  await new Promise((r) => setTimeout(r, 60))
  check('防抖：窗口内多次触发只执行一次', calls === 1 && runner.pending === false, `${calls}`)
  runner.trigger()
  await runner.flush()
  check('flush 立即执行待执行任务', calls === 2, `${calls}`)
  runner.trigger()
  runner.cancel()
  await new Promise((r) => setTimeout(r, 40))
  check('cancel 取消尚未执行的任务', calls === 2 && runner.pending === false, `${calls}`)

  let failCalls = 0
  const failing = createDebouncedRunner(() => { failCalls++; throw new Error('bg fail') }, 5)
  failing.trigger()
  await failing.flush()
  failing.trigger(0)
  await new Promise((r) => setTimeout(r, 20))
  check('后台任务异常不向外抛且后续仍可触发', failCalls === 2, `${failCalls}`)
}

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SYNC MERGE OK' : `TEST SYNC MERGE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
