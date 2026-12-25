/**
 * src/shared/compact.ts 的无 GUI 测试：esbuild 打包纯函数模块后逐项断言。
 * 不依赖真实转录数据（fixture 手工构造），也不触碰 ~/.claude。
 *
 * 用法：node scripts/test-compact-core.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'compact-core.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'shared', 'compact.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const mod = await import(pathToFileURL(outFile).href)
const {
  isCompactBoundary,
  compactMetaFrom,
  isCompactSummaryRecord,
  isLocalMetaText,
  parseLocalCommand,
  stripAnsi,
  parseLocalCommandStdout,
  parseLocalCommandStderr,
  isLocalCommandStdout,
  isLocalCommandStderr,
  formatFullTokenCount,
  compactDroppedTokens,
  compactDurationSeconds,
  compactTriggerKey
} = mod

const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const checks = []

// 1. isCompactBoundary
checks.push([
  'isCompactBoundary：system/compact_boundary 为 true，其他为 false',
  isCompactBoundary({ type: 'system', subtype: 'compact_boundary' }) === true &&
    isCompactBoundary({ type: 'system', subtype: 'status' }) === false &&
    isCompactBoundary({}) === false
])

// 2. compactMetaFrom：jsonl camelCase 形态
{
  const meta = compactMetaFrom({
    type: 'system',
    subtype: 'compact_boundary',
    compactMetadata: { trigger: 'manual', preTokens: 387736, postTokens: 4818, durationMs: 8711 }
  })
  checks.push([
    'compactMetaFrom：jsonl compactMetadata（manual / 387736 / 4818 / 8711）',
    meta &&
      meta.trigger === 'manual' &&
      meta.preTokens === 387736 &&
      meta.postTokens === 4818 &&
      meta.durationMs === 8711
  ])
}

// 3. compactMetaFrom：SDK snake_case 形态
{
  const meta = compactMetaFrom({
    subtype: 'compact_boundary',
    compact_metadata: { trigger: 'auto', pre_tokens: 1000, post_tokens: 200, duration_ms: 1500 }
  })
  checks.push([
    'compactMetaFrom：SDK compact_metadata snake_case（auto / 1000 / 200 / 1500）',
    meta &&
      meta.trigger === 'auto' &&
      meta.preTokens === 1000 &&
      meta.postTokens === 200 &&
      meta.durationMs === 1500
  ])
}

// 4. compactMetaFrom：空元信息 → null
checks.push([
  'compactMetaFrom：空元信息返回 null',
  compactMetaFrom({ type: 'system', subtype: 'compact_boundary' }) === null &&
    compactMetaFrom({}) === null &&
    compactMetaFrom(undefined) === null
])

// 5. isCompactSummaryRecord
checks.push([
  'isCompactSummaryRecord：isCompactSummary===true 为 true，否则 false',
  isCompactSummaryRecord({ type: 'user', isCompactSummary: true }) === true &&
    isCompactSummaryRecord({ type: 'user' }) === false
])

// 6. parseLocalCommand
{
  const fixture =
    '<command-name>/compact</command-name>\n            <command-message>compact</command-message>\n            <command-args></command-args>'
  const withArgs =
    '<command-name>/compact</command-name>\n  <command-message>compact</command-message>\n  <command-args>保留 代码</command-args>'
  checks.push([
    'parseLocalCommand：真实文本 → /compact；带 args；普通文本 null',
    eq(parseLocalCommand(fixture), { name: '/compact', args: '' }) &&
      eq(parseLocalCommand(withArgs), { name: '/compact', args: '保留 代码' }) &&
      parseLocalCommand('普通用户消息') === null
  ])
}

// 7. parseLocalCommandStdout
{
  const fixture = '<local-command-stdout>\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m</local-command-stdout>'
  checks.push([
    'parseLocalCommandStdout：真实文本去 ANSI；空 stdout → null；普通文本 → null',
    parseLocalCommandStdout(fixture) === 'Compacted (ctrl+o to see full summary)' &&
      parseLocalCommandStdout('<local-command-stdout>   </local-command-stdout>') === null &&
      parseLocalCommandStdout('普通文本') === null
  ])
}

// 7b. isLocalCommandStdout / isLocalCommandStderr：含标签即 true（空输出也要能认出来）
checks.push([
  'isLocalCommandStdout / isLocalCommandStderr：空标签 / 纯 ANSI 为 true，普通文本与另一标签为 false',
  isLocalCommandStdout('<local-command-stdout></local-command-stdout>') === true &&
    isLocalCommandStdout('<local-command-stdout>\u001b[2m \u001b[22m</local-command-stdout>') === true &&
    isLocalCommandStdout('<command-name>/compact</command-name>') === false &&
    isLocalCommandStdout('普通文本') === false &&
    isLocalCommandStderr('<local-command-stderr></local-command-stderr>') === true &&
    isLocalCommandStderr('<local-command-stderr>err</local-command-stderr>') === true &&
    isLocalCommandStderr('<local-command-stdout>x</local-command-stdout>') === false &&
    isLocalCommandStderr('普通文本') === false
])

// 7c. parseLocalCommandStderr
{
  const fixture = '<local-command-stderr>\u001b[31mboom\u001b[39m</local-command-stderr>'
  checks.push([
    'parseLocalCommandStderr：真实文本去 ANSI；空 stderr → null；普通文本 → null',
    parseLocalCommandStderr(fixture) === 'boom' &&
      parseLocalCommandStderr('<local-command-stderr>   </local-command-stderr>') === null &&
      parseLocalCommandStderr('普通文本') === null
  ])
}

// 8. isLocalMetaText
checks.push([
  'isLocalMetaText：caveat 开头为 true，你好为 false',
  isLocalMetaText('<local-command-caveat>上下文注记</local-command-caveat>') === true &&
    isLocalMetaText('你好') === false
])

// 9. stripAnsi
checks.push([
  'stripAnsi：去掉 \\u001b[2m 与 \\u001b[22m',
  stripAnsi('\u001b[2mCompacted (ctrl+o to see full summary)\u001b[22m') ===
    'Compacted (ctrl+o to see full summary)'
])

// 10. formatFullTokenCount
checks.push([
  'formatFullTokenCount：千分位（387736→387,736 / 4818→4,818 / 999 / 1000000 / undefined）',
  formatFullTokenCount(387736) === '387,736' &&
    formatFullTokenCount(4818) === '4,818' &&
    formatFullTokenCount(999) === '999' &&
    formatFullTokenCount(1000000) === '1,000,000' &&
    formatFullTokenCount(undefined) === ''
])

// 11. compactDroppedTokens
checks.push([
  'compactDroppedTokens：pre-post / 反转 undefined / 空 undefined',
  compactDroppedTokens({ preTokens: 387736, postTokens: 4818 }) === 382918 &&
    compactDroppedTokens({ preTokens: 100, postTokens: 200 }) === undefined &&
    compactDroppedTokens({}) === undefined
])

// 12. compactDurationSeconds
checks.push([
  'compactDurationSeconds：8711→8.7；0 与 undefined → 空',
  compactDurationSeconds(8711) === '8.7' &&
    compactDurationSeconds(0) === '' &&
    compactDurationSeconds(undefined) === ''
])

// 13. compactTriggerKey
checks.push([
  'compactTriggerKey：manual→手动、auto→自动、MANUAL→手动、x→空',
  compactTriggerKey('manual') === '手动' &&
    compactTriggerKey('auto') === '自动' &&
    compactTriggerKey('MANUAL') === '手动' &&
    compactTriggerKey('x') === ''
])

let failed = 0
for (const [name, ok] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST COMPACT CORE OK' : `TEST COMPACT CORE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
