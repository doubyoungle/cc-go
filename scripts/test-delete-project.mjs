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

const afterJson = JSON.parse(fs.readFileSync(claudeJsonPath, 'utf8'))
const backupFiles = fs.existsSync(backupDir) ? fs.readdirSync(backupDir) : []
const backupContent = backupFiles.length ? fs.readFileSync(path.join(backupDir, backupFiles[0]), 'utf8') : ''

// 编码冲突保护：删除 C:\fake_x 不应删掉属于 C:\fake\x 的目录
const resCollide = await deleteProjectByCwd('C:\\fake_x', { backupDir })

// 未知项目
const resUnknown = await deleteProjectByCwd('C:\\fake\\does-not-exist', { backupDir })

const checks = [
  ['返回 ok 且计数正确（2 会话 / 1 目录 / 移除了注册项）', resA.ok === true && resA.removedSessions === 2 && resA.removedDirs === 1 && resA.registryRemoved === true, JSON.stringify(resA)],
  ['~/.claude/projects/<A> 目录（含 memory 子目录）已删除', !fs.existsSync(dirA)],
  ['其它项目目录未被波及（B 保留）', fs.existsSync(dirB)],
  ['~/.claude.json 里该项目条目已移除', !('C:/fake/proj-a' in (afterJson.projects ?? {}))],
  ['~/.claude.json 其它项目与顶层键保持不变', 'C:/fake/proj-b' in afterJson.projects && 'C:/fake/other' in afterJson.projects && afterJson.numStartups === 7 && afterJson.keepMe === 'yes'],
  ['~/.claude.json 原有缩进格式保持（2 空格）', fs.readFileSync(claudeJsonPath, 'utf8').includes('\n  "numStartups": 7')],
  ['写前备份存在且内容等于原始文件', backupFiles.length === 1 && backupContent === originalJson, `${backupFiles.join(',')}`],
  ['编码冲突时不误删他人目录（C:\\fake_x）', resCollide.ok === true && resCollide.removedDirs === 0 && fs.existsSync(dirCollide), JSON.stringify(resCollide)],
  ['未知项目返回 ok 且什么都没删', resUnknown.ok === true && resUnknown.removedDirs === 0 && resUnknown.registryRemoved === false, JSON.stringify(resUnknown)]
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
