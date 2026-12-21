/**
 * 会话能力清单（MCP 服务器 / 子代理 / 技能）归一化的无 GUI 测试。
 * 纯函数，不需要伪造 HOME，也不触碰真实 ~/.claude。
 *
 * 用法：npm run test:capabilities
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'capabilities.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'capabilities.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const { mcpServersFromInit, namesFromInit, capabilitiesFromInit } = await import(
  pathToFileURL(outFile).href
)

const asJson = (v) => JSON.stringify(v)

const mcpStrings = mcpServersFromInit(['github', 'filesystem'])
const mcpObjects = mcpServersFromInit([
  { name: 'github', status: 'connected' },
  { name: 'sqlite' }
])
const mcpMixed = mcpServersFromInit(['plain', { name: 'obj', status: 'failed' }, { status: 'no-name' }, '', 42])
const mcpBad = mcpServersFromInit('not-an-array')
const mcpUndef = mcpServersFromInit(undefined)

const agents = namesFromInit(['explore', { name: 'reviewer' }, { nope: 1 }, ''])
const skills = namesFromInit(['pdf', { name: 'xlsx' }])
const skillsBad = namesFromInit(null)

const caps = capabilitiesFromInit({
  mcpServers: [{ name: 'github', status: 'connected' }],
  agents: ['a1'],
  skills: [{ name: 's1' }]
})
const capsEmpty = capabilitiesFromInit({})

const checks = [
  ['mcp_servers 字符串数组 → 名字列表', asJson(mcpStrings) === asJson([{ name: 'github' }, { name: 'filesystem' }]), asJson(mcpStrings)],
  ['mcp_servers 对象数组 → 带 status', asJson(mcpObjects) === asJson([{ name: 'github', status: 'connected' }, { name: 'sqlite', status: undefined }]), asJson(mcpObjects)],
  ['mcp_servers 混合形态：丢弃无名条目与空串', asJson(mcpMixed) === asJson([{ name: 'plain' }, { name: 'obj', status: 'failed' }]), asJson(mcpMixed)],
  ['mcp_servers 非数组 → 空列表', mcpBad.length === 0 && mcpUndef.length === 0, `${mcpBad.length}/${mcpUndef.length}`],
  ['agents 字符串与对象混合 → 只要名字', asJson(agents) === asJson(['explore', 'reviewer']), asJson(agents)],
  ['skills 对象数组 → 名字列表', asJson(skills) === asJson(['pdf', 'xlsx']), asJson(skills)],
  ['skills 非数组 → 空列表', Array.isArray(skillsBad) && skillsBad.length === 0, asJson(skillsBad)],
  ['capabilitiesFromInit 拼出三项', asJson(caps) === asJson({ mcpServers: [{ name: 'github', status: 'connected' }], agents: ['a1'], skills: ['s1'] }), asJson(caps)],
  ['capabilitiesFromInit 空对象 → 三个空数组', asJson(capsEmpty) === asJson({ mcpServers: [], agents: [], skills: [] }), asJson(capsEmpty)]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST CAPABILITIES OK' : `TEST CAPABILITIES FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
