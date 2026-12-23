/**
 * 「已删除会话」备份的列表 + 恢复（设置 → 路径与数据 → 已删除的会话）的无 GUI 测试：
 * 在临时目录里伪造 HOME，构造 ~/.claude/projects 与 backups/deleted-sessions，
 * 验证 listDeletedSessionBackups / restoreDeletedSessionBackup 的行为，完全不触碰真实 ~/.claude。
 *
 * SDK 用桩替换（本测试不需要 SDK 会话 API）。
 * 用法：npm run test:restoresess
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions-restore.mjs')
const stubFile = path.join(outDir, 'sdk-stub-restore.mjs')

fs.writeFileSync(
  stubFile,
  `export const deleteSession = async () => {}
export const listSessions = async () => []
export const getSessionMessages = async () => []
export const renameSession = async () => {}
export const forkSession = async () => ({ sessionId: 'forked' })
export const archiveSession = async () => {}
export const unarchiveSession = async () => {}
export const listSubagents = async () => []
export const getSubagentMessages = async () => []
`
)

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-restore-sess-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')
const backupDir = path.join(fakeHome, 'backups')
const deletedRoot = path.join(backupDir, 'deleted-sessions')
fs.mkdirSync(projectsRoot, { recursive: true })
fs.mkdirSync(deletedRoot, { recursive: true })

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { listDeletedSessionBackups, restoreDeletedSessionBackup, parseSessionBackupName } = mod

/** 造一份备份目录：<项目目录名>-<sessionId 前 8 位>-<时间戳>/ 下放 jsonl（+ 同名子目录） */
function seedBackup(label, projectDir, sessionId, opts = {}) {
  const dir = path.join(deletedRoot, label)
  fs.mkdirSync(dir, { recursive: true })
  if (opts.jsonl !== false) {
    const lines = [`{"type":"user","cwd":${JSON.stringify(opts.cwd ?? 'C:\\fake\\proj')},"sessionId":"${sessionId}"}`]
    if (opts.customTitle) lines.push(JSON.stringify({ type: 'custom-title', customTitle: opts.customTitle }))
    if (opts.aiTitle) lines.push(JSON.stringify({ type: 'ai-title', aiTitle: opts.aiTitle }))
    fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), lines.join('\n') + '\n')
  }
  if (opts.subdir !== false) {
    const sub = path.join(dir, sessionId, 'subagents')
    fs.mkdirSync(sub, { recursive: true })
    fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), '{"type":"assistant"}\n')
  }
  return dir
}

const s1 = 'aaaa1111-0000-4000-8000-000000000001'
const s2 = 'bbbb2222-0000-4000-8000-000000000001'
const s3 = 'cccc3333-0000-4000-8000-000000000001'
const s6 = 'ffff6666-0000-4000-8000-000000000001'

// 新的在前：20261223-145254 > 20261223-145046
const label1 = `C--fake-proj-${s1.slice(0, 8)}-20261223-145254`
const label2 = `C--fake-proj-${s2.slice(0, 8)}-20261223-145046`
const label3 = `C--fake-proj-${s3.slice(0, 8)}-20261221-173302`
const label4 = 'empty-backup' // 空备份目录：认不出会话，不该出现在列表里
seedBackup(label1, 'C--fake-proj', s1, { customTitle: '演示会话（已重命名）', aiTitle: '演示' })
seedBackup(label2, 'C--fake-proj', s2, { aiTitle: '只有 AI 标题' })
seedBackup(label3, 'C--fake-proj', s3, { customTitle: '第三个' })
fs.mkdirSync(path.join(deletedRoot, label4), { recursive: true })

// ---- 1. 列表 ----
const list = await listDeletedSessionBackups(backupDir)
const names = list.map((b) => b.name)
const first = list[0]
const second = list[1]

// ---- 2. 恢复第一份 ----
const targetJsonl = path.join(projectsRoot, 'C--fake-proj', `${s1}.jsonl`)
const targetSub = path.join(projectsRoot, 'C--fake-proj', s1, 'subagents', 'agent-1.jsonl')
const res1 = await restoreDeletedSessionBackup(backupDir, label1)
const restoredJsonlOk =
  fs.existsSync(targetJsonl) &&
  fs.readFileSync(targetJsonl, 'utf8').includes('演示会话（已重命名）') &&
  fs.readFileSync(targetJsonl, 'utf8').includes(s1)
const restoredSubOk = fs.existsSync(targetSub)
const backupKept = fs.existsSync(path.join(deletedRoot, label1, `${s1}.jsonl`))
const listAfter = await listDeletedSessionBackups(backupDir)
const after1 = listAfter.find((b) => b.name === label1)
const after2 = listAfter.find((b) => b.name === label2)

// ---- 3. 重复恢复：报错且不覆盖、不改内容 ----
fs.appendFileSync(targetJsonl, '{"type":"extra"}\n')
const beforeDup = fs.readFileSync(targetJsonl, 'utf8')
const resDup = await restoreDeletedSessionBackup(backupDir, label1)
const afterDup = fs.readFileSync(targetJsonl, 'utf8')

// ---- 4. 非法 / 不存在的备份名 ----
const resTraversal = await restoreDeletedSessionBackup(backupDir, '../..')
const resMissing = await restoreDeletedSessionBackup(backupDir, 'C--fake-proj-deadbeef-20200101-000000')
const resEmpty = await restoreDeletedSessionBackup(backupDir, label4)

// ---- 5. 备份名不合规（没有时间戳后缀）时，退回用 jsonl 首行的 cwd 定位项目目录 ----
const labelWeird = 'weird-backup-name'
seedBackup(labelWeird, '', s6, { customTitle: '怪名字的备份', cwd: 'C:\\fake\\weird' })
const resWeird = await restoreDeletedSessionBackup(backupDir, labelWeird)
const weirdJsonl = path.join(projectsRoot, 'C--fake-weird', `${s6}.jsonl`)
const weirdListed = (await listDeletedSessionBackups(backupDir)).find((b) => b.name === labelWeird)

// ---- 6. 备份目录不存在时列表为空 ----
const emptyList = await listDeletedSessionBackups(path.join(fakeHome, 'no-such-backups'))

// ---- 7. 备份名解析 ----
const parsed = parseSessionBackupName(label1)
const parsedBad = parseSessionBackupName('not-a-backup')

const checks = [
  ['列表列出 3 份有内容的备份（空目录不列）', list.length === 3 && !names.includes(label4), JSON.stringify(names)],
  ['列表新的在前（按备份时间倒序）', names[0] === label1 && names[1] === label2, JSON.stringify(names)],
  [
    '每项带 sessionId / projectDir / 删除时间',
    first?.sessionId === s1 &&
      first?.projectDir === 'C--fake-proj' &&
      second?.projectDir === 'C--fake-proj' &&
      first?.deletedAt > second?.deletedAt,
    JSON.stringify({ id: first?.sessionId, dir: first?.projectDir, t: first?.deletedAt })
  ],
  ['标题取 custom-title（重命名过）', first?.title === '演示会话（已重命名）', String(first?.title)],
  ['没有 custom-title 时退回 ai-title', second?.title === '只有 AI 标题', String(second?.title)],
  ['jsonl 大小作为 bytes', typeof first?.bytes === 'number' && first.bytes > 0, String(first?.bytes)],
  ['恢复前 restored=false', first?.restored === false && second?.restored === false, ''],
  ['恢复返回 ok + sessionId + 目标路径', res1.ok === true && res1.sessionId === s1 && res1.path === targetJsonl, JSON.stringify(res1)],
  ['jsonl 复制回 ~/.claude/projects/<项目>/（内容一致）', restoredJsonlOk, String(targetJsonl)],
  ['同名子目录（工具产物 / 子代理）一并恢复', restoredSubOk, String(targetSub)],
  ['恢复后备份仍保留（不删备份）', backupKept, ''],
  ['恢复后列表里该份 restored=true，其他仍 false', after1?.restored === true && after2?.restored === false, JSON.stringify({ a: after1?.restored, b: after2?.restored })],
  ['重复恢复：ok=false 且不覆盖已恢复的 jsonl', resDup.ok === false && afterDup === beforeDup && !!resDup.error, JSON.stringify(resDup)],
  ['路径穿越（../..）被拒绝', resTraversal.ok === false && !!resTraversal.error, JSON.stringify(resTraversal)],
  ['备份不存在时报错而不是崩溃', resMissing.ok === false && !!resMissing.error, JSON.stringify(resMissing)],
  ['空备份目录恢复失败', resEmpty.ok === false && !!resEmpty.error, JSON.stringify(resEmpty)],
  ['备份名不合规时用 jsonl 首行 cwd 定位并恢复', resWeird.ok === true && fs.existsSync(weirdJsonl), JSON.stringify(resWeird)],
  ['名字不合规的备份也能列出（projectDir 由 jsonl 的 cwd 推出）', weirdListed?.projectDir === 'C--fake-weird' && weirdListed?.sessionId === s6, JSON.stringify(weirdListed)],
  ['deleted-sessions 目录不存在时列表返回空数组', Array.isArray(emptyList) && emptyList.length === 0, JSON.stringify(emptyList)],
  ['备份名解析出项目目录与会话前缀', parsed?.projectDir === 'C--fake-proj' && parsed?.sessionPrefix === s1.slice(0, 8), JSON.stringify(parsed)],
  ['不合规的备份名解析为 null', parsedBad === null, JSON.stringify(parsedBad)]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

process.env.HOME = prevHome
process.env.USERPROFILE = prevProfile
fs.rmSync(fakeHome, { recursive: true, force: true })
fs.rmSync(outFile, { force: true })
fs.rmSync(stubFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST RESTORE SESSION OK' : `TEST RESTORE SESSION FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
