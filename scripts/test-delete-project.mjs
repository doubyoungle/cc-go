/**
 * 删除项目（M5.3）的无 GUI 测试：在临时目录里伪造一个 HOME，
 * 构造 ~/.claude/projects 与 ~/.claude.json，验证 deleteProjectByCwd 的行为，
 * 完全不触碰真实的 ~/.claude。
 *
 * 用法：npm run test:delproj
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessions.mjs')

// 只编译 sessions.ts（SDK 外部化 → 运行时从项目 node_modules 解析；不引入 electron）
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'sessions.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent',
  external: ['@anthropic-ai/claude-agent-sdk']
})

const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-delproj-'))
const projectsRoot = path.join(fakeHome, '.claude', 'projects')

function writeSession(dirName, file, cwd) {
  const dir = path.join(projectsRoot, dirName)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(
    path.join(dir, file),
    `${JSON.stringify({ type: 'user', cwd, sessionId: file.replace('.jsonl', '') })}\n`
  )
  return dir
}

const dirA = writeSession('C--fake-proj-a', 'aaaa1111-0000-4000-8000-000000000001.jsonl', 'C:\\fake\\proj-a')
writeSession('C--fake-proj-a', 'aaaa1111-0000-4000-8000-000000000002.jsonl', 'C:\\fake\\proj-a')
fs.mkdirSync(path.join(dirA, 'memory'), { recursive: true })
fs.writeFileSync(path.join(dirA, 'memory', 'notes.md'), 'project memory')

const dirB = writeSession('C--fake-proj-b', 'bbbb2222-0000-4000-8000-000000000001.jsonl', 'C:\\fake\\proj-b')

// 编码冲突：C:\fake\x 与 C:\fake_x 都会编码成 C--fake-x；目录里实际属于 C:\fake\x
const dirCollide = writeSession('C--fake-x', 'cccc3333-0000-4000-8000-000000000001.jsonl', 'C:\\fake\\x')

const claudeJson = {
  numStartups: 7,
  projects: {
    'C:/fake/proj-a': { allowedTools: ['Edit'], hasTrustDialogAccepted: true },
    'C:/fake/proj-b': { mcpServers: {} },
    'C:/fake/other': { keep: true }
  },
  keepMe: 'yes'
}
const claudeJsonPath = path.join(fakeHome, '.claude.json')
const originalJson = JSON.stringify(claudeJson, null, 2)
fs.writeFileSync(claudeJsonPath, originalJson, 'utf8')

// 让 os.homedir() 指向伪造 HOME
const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
process.env.HOME = fakeHome
process.env.USERPROFILE = fakeHome

const mod = await import(pathToFileURL(outFile).href)
const { deleteProjectByCwd } = mod

const backupDir = path.join(fakeHome, 'backups')
const resA = await deleteProjectByCwd('C:\\fake\\proj-a', { backupDir })
const bAliveAfterA = fs.existsSync(dirB)

// 会话记录（~/.claude/projects/<项目>）的备份
const transcribedBackupRoot = path.join(backupDir, 'deleted-projects')
const backupsAfterA = fs.existsSync(transcribedBackupRoot) ? fs.readdirSync(transcribedBackupRoot) : []
const backupA = backupsAfterA.find((n) => n.startsWith('C--fake-proj-a-'))
const backupAFiles = backupA
  ? fs.readdirSync(path.join(transcribedBackupRoot, backupA), { recursive: true }).map(String)
  : []

const afterJson = JSON.parse(fs.readFileSync(claudeJsonPath, 'utf8'))
const backupFiles = (fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []).filter((n) => n.endsWith('.bak.json'))
const backupContent = backupFiles.length ? fs.readFileSync(path.join(backupDir, backupFiles[0]), 'utf8') : ''

// 编码冲突保护：删除 C:\fake_x 不应删掉属于 C:\fake\x 的目录
const resCollide = await deleteProjectByCwd('C:\\fake_x', { backupDir })

// 未知项目
const resUnknown = await deleteProjectByCwd('C:\\fake\\does-not-exist', { backupDir })

// 保留策略：塞 11 个更旧的目录（其中 1 个 40 天前），再删 proj-b → 只留最近 10 份且清掉过期
fs.mkdirSync(transcribedBackupRoot, { recursive: true })
const nowSec = Date.now() / 1000
for (let i = 0; i < 11; i++) {
  const d = path.join(transcribedBackupRoot, `dummy-20200101-0000${String(i).padStart(2, '0')}`)
  fs.mkdirSync(d, { recursive: true })
  const t = i === 0 ? nowSec - 40 * 24 * 3600 : nowSec - 3600
  fs.utimesSync(d, t, t)
}
const resB = await deleteProjectByCwd('C:\\fake\\proj-b', { backupDir })
const afterB = fs.existsSync(transcribedBackupRoot) ? fs.readdirSync(transcribedBackupRoot) : []
const keptBackupA = afterB.some((n) => n.startsWith('C--fake-proj-a-'))
const keptBackupB = afterB.some((n) => n.startsWith('C--fake-proj-b-'))
const oldDummyKept = afterB.includes('dummy-20200101-000000')

// 备份失败时不能删：把 deleted-projects 占成一个同名文件，让 mkdir/cp 失败
const badBackupDir = path.join(fakeHome, 'bad-backups')
fs.mkdirSync(badBackupDir, { recursive: true })
fs.writeFileSync(path.join(badBackupDir, 'deleted-projects'), 'not a dir')
const dirC = writeSession('C--fake-proj-c', 'dddd4444-0000-4000-8000-000000000001.jsonl', 'C:\\\\fake\\\\proj-c')
const resBad = await deleteProjectByCwd('C:\\\\fake\\\\proj-c', { backupDir: badBackupDir })

// 目录识别边界（findProjectDirs）：扫描全部 jsonl；全不可读才按编码目录名兜底；可读但不匹配不认领
const hBackupDir = path.join(fakeHome, 'h-backups')
// H1：>5 个 jsonl，前 5 个无 cwd，第 6 个才是目标项目 → 仍能匹配并删除
const dirMany = path.join(projectsRoot, 'C--fake-many')
fs.mkdirSync(dirMany, { recursive: true })
for (let i = 1; i <= 5; i++) {
  fs.writeFileSync(path.join(dirMany, `many-000${i}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: `many-${i}` })}\n`)
}
fs.writeFileSync(
  path.join(dirMany, 'many-0006.jsonl'),
  `${JSON.stringify({ type: 'user', cwd: 'C:\\fake\\many', sessionId: 'many-6' })}\n`
)
const resMany = await deleteProjectByCwd('C:\\fake\\many', { backupDir: hBackupDir })

// H2：全部 jsonl 都读不出 cwd，且目录名 === encodeProjectDirName(cwd) → 按目录名认领
const dirUnreadable = path.join(projectsRoot, 'C--fake-unreadable')
fs.mkdirSync(dirUnreadable, { recursive: true })
fs.writeFileSync(path.join(dirUnreadable, 'u1.jsonl'), `${JSON.stringify({ type: 'user', sessionId: 'u1' })}\n`)
fs.writeFileSync(path.join(dirUnreadable, 'u2.jsonl'), 'not-json\n')
const resUnreadable = await deleteProjectByCwd('C:\\fake\\unreadable', { backupDir: hBackupDir })

// H3：目录名与编码后的目标一致，但可读 cwd 属于别的项目 → 不认领、不删除
const dirTrap = path.join(projectsRoot, 'C--fake-trap')
fs.mkdirSync(dirTrap, { recursive: true })
for (let i = 1; i <= 5; i++) {
  fs.writeFileSync(path.join(dirTrap, `trap-000${i}.jsonl`), `${JSON.stringify({ type: 'user', sessionId: `trap-${i}` })}\n`)
}
fs.writeFileSync(
  path.join(dirTrap, 'trap-0006.jsonl'),
  `${JSON.stringify({ type: 'user', cwd: 'C:\\fake\\elsewhere', sessionId: 'trap-6' })}\n`
)
const resTrap = await deleteProjectByCwd('C:\\fake\\trap', { backupDir: hBackupDir })

const checks = [
  ['返回 ok 且计数正确（2 会话 / 1 目录 / 移除了注册项）', resA.ok === true && resA.removedSessions === 2 && resA.removedDirs === 1 && resA.registryRemoved === true, JSON.stringify(resA)],
  ['~/.claude/projects/<A> 目录（含 memory 子目录）已删除', !fs.existsSync(dirA)],
  ['其它项目目录未被波及（删 A 时 B 保留）', bAliveAfterA],
  ['~/.claude.json 里该项目条目已移除', !('C:/fake/proj-a' in (afterJson.projects ?? {}))],
  ['~/.claude.json 其它项目与顶层键保持不变', 'C:/fake/proj-b' in afterJson.projects && 'C:/fake/other' in afterJson.projects && afterJson.numStartups === 7 && afterJson.keepMe === 'yes'],
  ['~/.claude.json 原有缩进格式保持（2 空格）', fs.readFileSync(claudeJsonPath, 'utf8').includes('\n  "numStartups": 7')],
  ['写前备份存在且内容等于原始文件', backupFiles.length === 1 && backupContent === originalJson, `${backupFiles.join(',')}`],
  ['编码冲突时不误删他人目录（C:\\fake_x）', resCollide.ok === true && resCollide.removedDirs === 0 && fs.existsSync(dirCollide), JSON.stringify(resCollide)],
  ['未知项目返回 ok 且什么都没删', resUnknown.ok === true && resUnknown.removedDirs === 0 && resUnknown.registryRemoved === false, JSON.stringify(resUnknown)],
  ['删除前先把会话记录目录整体备份（jsonl + memory 都在）', !!backupA && backupAFiles.some((f) => f.endsWith('.jsonl')) && backupAFiles.some((f) => f.endsWith('notes.md')), JSON.stringify(backupAFiles)],
  ['返回值带 backupPaths 且目录存在', Array.isArray(resA.backupPaths) && resA.backupPaths.length === 1 && fs.existsSync(resA.backupPaths[0]), JSON.stringify(resA.backupPaths)],
  ['备份保留策略：最多 10 份（新的留、旧的删）', resB.ok === true && keptBackupA && keptBackupB && afterB.length === 10, JSON.stringify(afterB)],
  ['过期备份（>30 天）被清理', !oldDummyKept],
  ['备份失败时不删项目（返回错误且目录仍在）', resBad.ok === false && fs.existsSync(dirC), JSON.stringify(resBad)],
  ['目录识别：前 5 个 jsonl 无 cwd 时继续扫描第 6 个并删除（6 会话 / 1 目录）', resMany.ok === true && resMany.removedSessions === 6 && resMany.removedDirs === 1 && !fs.existsSync(dirMany), JSON.stringify(resMany)],
  ['目录识别：全部 jsonl 读不出 cwd 且目录名等于编码 cwd → 按目录名认领并删除（2 会话 / 1 目录）', resUnreadable.ok === true && resUnreadable.removedSessions === 2 && resUnreadable.removedDirs === 1 && !fs.existsSync(dirUnreadable), JSON.stringify(resUnreadable)],
  ['目录识别：有可读 cwd 但属于别的项目（编码目录名碰撞）→ 不删除', resTrap.ok === true && resTrap.removedDirs === 0 && fs.existsSync(dirTrap), JSON.stringify(resTrap)]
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
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST DELETE PROJECT OK' : `TEST DELETE PROJECT FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
