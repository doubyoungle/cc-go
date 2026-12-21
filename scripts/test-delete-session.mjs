/**
 * 删除单个会话前自动备份的无 GUI 测试：在临时目录里伪造 HOME，
 * 构造 ~/.claude/projects 与 backups，验证 deleteSessionById 的行为，
 * 完全不触碰真实的 ~/.claude。
 *
 * SDK 用桩替换（只实现 deleteSession 的“删文件”语义），
 * 这样测试不依赖真实 SDK 的内部实现。
 *
 * 用法：npm run test:delsess
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions-delsess.mjs')
const stubFile = path.join(outDir, 'sdk-stub.mjs')

fs.writeFileSync(
  stubFile,
  `import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
export async function deleteSession(sessionId) {
  const root = path.join(os.homedir(), '.claude', 'projects')
  for (const name of fs.readdirSync(root)) {
    const base = path.join(root, name)
    for (const f of [path.join(base, sessionId + '.jsonl'), path.join(base, sessionId)]) {
      if (fs.existsSync(f)) fs.rmSync(f, { recursive: true, force: true })
    }
  }
}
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

// 只编译 sessions.ts；SDK 换成桩，避免测试依赖真实 SDK 的删文件实现
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  alias: { '@anthropic-ai/claude-agent-sdk': stubFile }
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-delsess-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')

function seed(dirName, sessionId, cwd) {
  const dir = path.join(projectsRoot, dirName)
  fs.mkdirSync(dir, { recursive: true })
  const jsonl = path.join(dir, `${sessionId}.jsonl`)
  fs.writeFileSync(jsonl, `${JSON.stringify({ type: 'user', cwd, sessionId })}\n`)
  // 同名子目录：工具产物 + 子代理记录
  const sub = path.join(dir, sessionId, 'subagents')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(sub, 'agent-1.jsonl'), '{"type":"assistant"}\n')
  return jsonl
}

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { deleteSessionById, DELETED_SESSIONS_BACKUP_SUBDIR, SESSION_BACKUP_KEEP } = mod

const backupDir = path.join(fakeHome, 'backups')

// 情况 1：带 backupDir 删除 → 先备份（jsonl + 同名子目录），再删除
const s1 = 'aaaa1111-0000-4000-8000-000000000001'
const jsonl1 = seed('C--fake-proj', s1, 'C:\\fake\\proj')
const res1 = await deleteSessionById({ sessionId: s1, dir: 'C:\\fake\\proj' }, { backupDir })
const backupRoot = path.join(backupDir, DELETED_SESSIONS_BACKUP_SUBDIR)
const backups1 = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot) : []
const b1 = backups1.find((n) => n.includes(s1.slice(0, 8)))
const b1Files = b1 ? fs.readdirSync(path.join(backupRoot, b1), { recursive: true }).map(String) : []
const b1Jsonl = b1 ? path.join(backupRoot, b1, `${s1}.jsonl`) : ''
const b1JsonlOk = b1Jsonl && fs.existsSync(b1Jsonl) && fs.readFileSync(b1Jsonl, 'utf8').includes(s1)
const b1SubOk = b1Files.some((f) => f.includes('agent-1.jsonl'))

// 情况 2：不带 backupDir 删除 → 不产生备份，直接删除
const s2 = 'bbbb2222-0000-4000-8000-000000000001'
const jsonl2 = seed('C--fake-proj', s2, 'C:\\fake\\proj')
const before2 = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot).length : 0
const res2 = await deleteSessionById({ sessionId: s2, dir: 'C:\\fake\\proj' })
const after2 = fs.existsSync(backupRoot) ? fs.readdirSync(backupRoot).length : 0

// 情况 3：ref.dir 缺失（历史会话 / 别的入口建的）→ 扫描项目目录仍能找到并备份
const s3 = 'cccc3333-0000-4000-8000-000000000001'
const jsonl3 = seed('C--fake-untracked', s3, 'C:\\fake\\untracked')
const res3 = await deleteSessionById({ sessionId: s3 }, { backupDir })
const backups3 = fs.readdirSync(backupRoot)
const b3 = backups3.find((n) => n.includes(s3.slice(0, 8)))

// 情况 4：备份失败 → 不删（把 deleted-sessions 占成一个同名文件）
const badBackupDir = path.join(fakeHome, 'bad-backups')
fs.mkdirSync(badBackupDir, { recursive: true })
fs.writeFileSync(path.join(badBackupDir, DELETED_SESSIONS_BACKUP_SUBDIR), 'not a dir')
const s4 = 'dddd4444-0000-4000-8000-000000000001'
const jsonl4 = seed('C--fake-proj', s4, 'C:\\fake\\proj')
const res4 = await deleteSessionById({ sessionId: s4, dir: 'C:\\fake\\proj' }, { backupDir: badBackupDir })

// 情况 5：磁盘上找不到记录 → 删除成功但没有 backupPath
const res5 = await deleteSessionById({ sessionId: 'eeee5555-0000-4000-8000-000000000001' }, { backupDir })

// 情况 6：保留策略 —— 塞超过 SESSION_BACKUP_KEEP 份旧备份（其中 1 份 40 天前），再删一个会话
for (let i = 0; i < SESSION_BACKUP_KEEP + 2; i++) {
  const d = path.join(backupRoot, `dummy-20200101-0000${String(i).padStart(2, '0')}`)
  fs.mkdirSync(d, { recursive: true })
  const t = Date.now() / 1000 - (i === 0 ? 40 * 24 * 3600 : 3600)
  fs.utimesSync(d, t, t)
}
const s6 = 'ffff6666-0000-4000-8000-000000000001'
seed('C--fake-proj', s6, 'C:\\fake\\proj')
const res6 = await deleteSessionById({ sessionId: s6, dir: 'C:\\fake\\proj' }, { backupDir })
const after6 = fs.readdirSync(backupRoot)

const checks = [
  ['返回 ok 且带 backupPath', res1.ok === true && typeof res1.backupPath === 'string', JSON.stringify(res1)],
  ['backupPath 目录存在且含 jsonl 原件副本（内容一致）', !!res1.backupPath && fs.existsSync(res1.backupPath) && b1JsonlOk, b1Jsonl],
  ['同名子目录（工具产物 / 子代理）一并备份', b1SubOk, JSON.stringify(b1Files)],
  ['删除后 ~/.claude/projects 里的 jsonl 与子目录都消失', !fs.existsSync(jsonl1) && !fs.existsSync(path.join(path.dirname(jsonl1), s1)), ''],
  ['不带 backupDir 时：会话照常删除且不新增备份', res2.ok === true && !fs.existsSync(jsonl2) && after2 === before2, `${before2} → ${after2}`],
  ['ref.dir 缺失时仍能定位并备份该会话', res3.ok === true && !!b3 && !fs.existsSync(jsonl3), JSON.stringify(res3)],
  ['备份失败时不删除会话（原文件仍在）', res4.ok === false && fs.existsSync(jsonl4), JSON.stringify(res4)],
  ['磁盘上找不到记录时删除成功且无 backupPath', res5.ok === true && res5.backupPath === undefined, JSON.stringify(res5)],
  ['保留策略：不超过 SESSION_BACKUP_KEEP 份', res6.ok === true && after6.length <= SESSION_BACKUP_KEEP, `${after6.length} 份`],
  ['过期备份（>30 天）被清理', !after6.includes('dummy-20200101-000000'), '']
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
console.log(failed === 0 ? 'TEST DELETE SESSION OK' : `TEST DELETE SESSION FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
