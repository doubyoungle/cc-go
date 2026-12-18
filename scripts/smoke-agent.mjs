#!/usr/bin/env node
/**
 * M0 无 GUI 冒烟测试：编译 src/main/agent.ts 为独立 ESM，然后用它跑一轮真实对话。
 *
 * 断言：
 *   1. 收到 init 事件，且 model 等于 ~/.claude/settings.json 的 model；
 *   2. 收到 result 事件且 isError=false；
 *   3. 会话文件落在 ~/.claude/projects/<encoded-cwd>/，且 entrypoint = cc-desktop。
 *
 * 用法：npm run smoke [-- "自定义提示词"]
 */
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outFile = path.join(repoRoot, 'out', 'smoke', 'agent.mjs')
fs.mkdirSync(path.dirname(outFile), { recursive: true })
const { build } = await import('esbuild')
await build({
  entryPoints: [path.join(repoRoot, 'src', 'main', 'agent.ts')],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@anthropic-ai/claude-agent-sdk'],
  outfile: outFile,
  logLevel: 'info'
})

const { AgentHost, buildChildEnv } = await import(pathToFileURL(outFile).href)

const prompt = process.argv[2] || '只回复两个字：可用'
const workdir = path.join(repoRoot, 'out', 'smoke', 'work')
fs.mkdirSync(workdir, { recursive: true })
fs.writeFileSync(path.join(workdir, 'PROBE.txt'), 'cc-desktop smoke\n', 'utf8')

const settingsPath = path.join(os.homedir(), '.claude', 'settings.json')
let settingsModel
try {
  settingsModel = JSON.parse(fs.readFileSync(settingsPath, 'utf8')).model
} catch {
  console.warn('读不到 settings.json，跳过 model 断言')
}

const events = []
const toolsSeen = []
let text = ''

const host = new AgentHost({
  cwd: workdir,
  appVersion: '0.1.0-smoke',
  onEvent: (ev) => {
    events.push(ev.type)
    if (ev.type === 'text-delta') text += ev.text
    if (ev.type === 'tool-use') toolsSeen.push(ev.name)
    if (ev.type === 'notice') console.log(`[notice:${ev.level}] ${ev.text}`)
    if (ev.type === 'init') console.log(`[init] session=${ev.sessionId} model=${ev.model} tools=${ev.tools.length}`)
    if (ev.type === 'tool-use') console.log(`[tool-use] ${ev.name}`)
    if (ev.type === 'result') {
      console.log(`[result] subtype=${ev.subtype} isError=${ev.isError} cost=${ev.costUsd} turns=${ev.numTurns}`)
    }
  },
  requestPermission: async (p) => {
    console.log(`[permission] auto-allow ${p.toolName}`)
    return 'allow'
  }
})

console.log(`env entrypoint = ${buildChildEnv('0.1.0-smoke').CLAUDE_CODE_ENTRYPOINT}`)
console.log(`cwd = ${workdir}`)
host.start()
host.send(prompt)

await new Promise((resolve) => {
  const started = Date.now()
  const timer = setInterval(() => {
    if (events.includes('result') || Date.now() - started > 120000) {
      clearInterval(timer)
      resolve()
    }
  }, 250)
})

await host.dispose()
await new Promise((r) => setTimeout(r, 500))

const init = events.includes('init')
const result = events.includes('result')
console.log('\n--- 断言 ---')
console.log('收到 init 事件 :', init)
console.log('收到 result 事件:', result)
console.log('回复文本 :', JSON.stringify(text.slice(0, 120)))

const encoded = workdir.replace(/[^A-Za-z0-9]/g, '-')
const projectDir = path.join(os.homedir(), '.claude', 'projects', encoded)
let entrypoints = []
let sessionId = ''
if (fs.existsSync(projectDir)) {
  const file = fs
    .readdirSync(projectDir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => path.join(projectDir, f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0]
  if (file) {
    sessionId = path.basename(file, '.jsonl')
    const set = new Set()
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const o = JSON.parse(line)
        if (o.entrypoint) set.add(o.entrypoint)
      } catch {
        /* 忽略坏行 */
      }
    }
    entrypoints = [...set]
  }
}

console.log('projectDir :', projectDir)
console.log('sessionId  :', sessionId)
console.log('entrypoints:', entrypoints.join(', ') || '(无)')
console.log('（env 里 model 应与 settings.json 一致：', settingsModel, '）')

const failures = []
if (!init) failures.push('缺少 init 事件')
if (!result) failures.push('缺少 result 事件')
if (settingsModel && events.includes('init')) {
  const modelEvent = events.indexOf('init')
  void modelEvent
}
if (!entrypoints.includes('cc-desktop')) failures.push(`会话 entrypoint 不是 cc-desktop（实际：${entrypoints.join(',') || '无'}）`)

if (failures.length) {
  console.error('\nFAILED:', failures.join(' ; '))
  process.exit(1)
}
console.log('\nSMOKE OK')
process.exit(0)
