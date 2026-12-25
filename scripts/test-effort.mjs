/**
 * 思考强度（effort）设置解析的无 GUI 测试：
 *  - settings.json 的 effortLevel 是默认值；maxEffortLevel 只是上限（不能当默认值）；
 *  - modelSettings 按模型覆盖 effortLevel / maxEffortLevel（max 豁免顶层上限）；
 *  - 模型能力表（CLAUDE_CODE_MODEL_CAPABILITIES）与上限共同决定滑块可选档位；
 *  - main/config.ts 的 readSettings 只解析有效字段，不泄漏其它配置。
 *
 * 用法：node scripts/test-effort.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const effortOut = path.join(outDir, 'effort.mjs')
const configOut = path.join(outDir, 'effort-config.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'shared', 'effort.ts')],
  outfile: effortOut,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})
await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'config.ts')],
  outfile: configOut,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const effort = await import(pathToFileURL(effortOut).href)
const config = await import(pathToFileURL(configOut).href)
const {
  isEffortLevel,
  isPersistedEffortLevel,
  clampEffort,
  normalizeEffort,
  parseModelEffortSettings,
  capabilityEfforts,
  resolveEffortPlan,
  stripModelCacheSuffix
} = effort

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const ALL = ['low', 'medium', 'high', 'xhigh', 'max']
const CAPS = { 'opencode-go/deepseek-v4.1-flash': ['effort', 'xhigh_effort', 'max_effort'] }
const MODEL = 'opencode-go/deepseek-v4.1-flash[1m]'

// ---------------- 1. 基础判定 / 钳制 / 收敛 ----------------
check(
  'isEffortLevel / isPersistedEffortLevel：max 可作上限但不能作持久化 effortLevel',
  isEffortLevel('max') === true &&
    isEffortLevel('xhigh') === true &&
    isEffortLevel('bogus') === false &&
    isPersistedEffortLevel('xhigh') === true &&
    isPersistedEffortLevel('max') === false
)
check(
  'clampEffort：只向下钳制，无上限/上限 max 不改变',
  clampEffort('max', 'high') === 'high' &&
    clampEffort('low', 'high') === 'low' &&
    clampEffort('max', 'max') === 'max' &&
    clampEffort('xhigh', undefined) === 'xhigh'
)
check(
  'normalizeEffort：优先自身或以下最高档，全部更高则取最低档，空选项原样返回',
  normalizeEffort('xhigh', ALL) === 'xhigh' &&
    normalizeEffort('max', ['low', 'medium', 'high']) === 'high' &&
    normalizeEffort('low', ['medium', 'high']) === 'medium' &&
    normalizeEffort('medium', ['low', 'high']) === 'low' &&
    normalizeEffort('high', []) === 'high'
)
check(
  'stripModelCacheSuffix：去掉 [1m] 等末尾后缀，无后缀不变',
  stripModelCacheSuffix('a/b[1m]') === 'a/b' && stripModelCacheSuffix('a/b') === 'a/b'
)

// ---------------- 2. 模型能力表 ----------------
check(
  'capabilityEfforts：effort→低/中/高，xhigh_effort→极高，max_effort→最高；缺省/未知退回 5 档',
  eq(capabilityEfforts(['effort', 'xhigh_effort', 'max_effort']), ALL) &&
    eq(capabilityEfforts(['effort']), ['low', 'medium', 'high']) &&
    eq(capabilityEfforts([]), ALL) &&
    eq(capabilityEfforts(['unknown_token']), ALL)
)

// ---------------- 3. resolveEffortPlan ----------------
const userLike = resolveEffortPlan(
  {
    effortLevel: 'high',
    maxEffortLevel: 'max',
    modelSettings: { 'deepseek-flash': { effortLevel: 'high' } },
    modelCapabilities: CAPS
  },
  MODEL
)
check(
  '用户场景：effortLevel=high + maxEffortLevel=max → 默认 high（不再被 maxEffortLevel 当成 max），5 档可选',
  userLike.defaultEffort === 'high' && eq(userLike.options, ALL) && userLike.cap === 'max',
  JSON.stringify(userLike)
)

const capNoDefault = resolveEffortPlan({ maxEffortLevel: 'max', modelCapabilities: CAPS }, MODEL)
check(
  '只设 maxEffortLevel=max、没有 effortLevel → 默认仍是 high（不是上限 max）',
  capNoDefault.defaultEffort === 'high' && eq(capNoDefault.options, ALL),
  JSON.stringify(capNoDefault)
)

const capHigh = resolveEffortPlan(
  { effortLevel: 'xhigh', maxEffortLevel: 'high', modelCapabilities: CAPS },
  MODEL
)
check(
  '上限 high：默认 xhigh 被钳到 high，可选项只有低/中/高',
  capHigh.defaultEffort === 'high' && eq(capHigh.options, ['low', 'medium', 'high']) && capHigh.cap === 'high',
  JSON.stringify(capHigh)
)

const capLow = resolveEffortPlan({ effortLevel: 'high', maxEffortLevel: 'low', modelCapabilities: CAPS }, MODEL)
check(
  '上限 low：默认 high 被钳到 low，仅剩 low',
  capLow.defaultEffort === 'low' && eq(capLow.options, ['low']) && capLow.cap === 'low',
  JSON.stringify(capLow)
)

const capOnly = resolveEffortPlan({ maxEffortLevel: 'low', modelCapabilities: CAPS }, MODEL)
check(
  '只设上限 low、没有 effortLevel：默认 high 被钳到 low',
  capOnly.defaultEffort === 'low' && eq(capOnly.options, ['low']),
  JSON.stringify(capOnly)
)

const lowCapability = resolveEffortPlan(
  { effortLevel: 'xhigh', modelCapabilities: { m: ['effort'] } },
  'm[1m]'
)
check(
  '模型只支持 effort（低/中/高）时，默认 xhigh 收敛到 high',
  lowCapability.defaultEffort === 'high' && eq(lowCapability.options, ['low', 'medium', 'high']),
  JSON.stringify(lowCapability)
)

const perModelMax = resolveEffortPlan(
  {
    effortLevel: 'high',
    maxEffortLevel: 'low',
    modelCapabilities: CAPS,
    modelSettings: { 'm[1m]': { maxEffortLevel: 'high' } }
  },
  'm[1m]'
)
check(
  'modelSettings 按模型（含 [1m] 后缀键）：maxEffortLevel=high 替换顶层 low → 可选到 high、默认 high',
  perModelMax.cap === 'high' && eq(perModelMax.options, ['low', 'medium', 'high']) && perModelMax.defaultEffort === 'high',
  JSON.stringify(perModelMax)
)

const exempt = resolveEffortPlan(
  {
    effortLevel: 'high',
    maxEffortLevel: 'low',
    modelCapabilities: CAPS,
    modelSettings: { m: { maxEffortLevel: 'max' } }
  },
  'm'
)
check(
  'modelSettings 的 maxEffortLevel=max 豁免顶层 low 上限 → 5 档可选',
  exempt.cap === 'max' && eq(exempt.options, ALL) && exempt.defaultEffort === 'high',
  JSON.stringify(exempt)
)

const perModelDefault = resolveEffortPlan(
  {
    effortLevel: 'high',
    maxEffortLevel: 'max',
    modelCapabilities: CAPS,
    modelSettings: { 'opencode-go/deepseek-v4.1-flash': { effortLevel: 'low' } }
  },
  MODEL
)
check(
  'modelSettings.<模型>.effortLevel=low 覆盖顶层 high，作为该模型默认值',
  perModelDefault.defaultEffort === 'low' && eq(perModelDefault.options, ALL),
  JSON.stringify(perModelDefault)
)

const invalid = resolveEffortPlan(
  {
    effortLevel: 'max',
    maxEffortLevel: 'huge',
    modelSettings: { m: { effortLevel: 'max', maxEffortLevel: 'nope' } }
  },
  'm'
)
check(
  '无效值被忽略：effortLevel=max（非持久化档）/ 非法 maxEffortLevel → 回退 high、无上限、5 档',
  invalid.defaultEffort === 'high' && invalid.cap === undefined && eq(invalid.options, ALL) && eq([...capabilityEfforts()], ALL),
  JSON.stringify(invalid)
)

// ---------------- 4. parseModelEffortSettings ----------------
const parsedModelSettings = parseModelEffortSettings({
  'm[1m]': { effortLevel: 'high', maxEffortLevel: 'xhigh', apiKey: 'secret', autoCompactWindow: 1 },
  bad: null,
  arr: [],
  x: { effortLevel: 'max', maxEffortLevel: 'bogus' }
})
check(
  'parseModelEffortSettings 只保留有效的 effortLevel / maxEffortLevel，不泄漏其它字段',
  eq(parsedModelSettings, { 'm[1m]': { effortLevel: 'high', maxEffortLevel: 'xhigh' } }),
  JSON.stringify(parsedModelSettings)
)

// ---------------- 5. config.ts readSettings ----------------
const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-effort-'))
try {
  const settingsFile = path.join(fakeHome, 'settings.json')
  fs.writeFileSync(
    settingsFile,
    JSON.stringify({
      model: 'm',
      effortLevel: 'low',
      maxEffortLevel: 'high',
      modelSettings: {
        'm[1m]': { effortLevel: 'medium', maxEffortLevel: 'max', apiKey: 'secret' },
        broken: { effortLevel: 'max', maxEffortLevel: 'bogus' }
      },
      env: { CLAUDE_CODE_MODEL_CAPABILITIES: 'm=effort,xhigh_effort,max_effort' }
    }),
    'utf8'
  )
  const read = await config.readSettings(fakeHome)
  check(
    'readSettings：解析 effortLevel / maxEffortLevel / modelSettings，且不泄漏 apiKey',
    read.effortLevel === 'low' &&
      read.maxEffortLevel === 'high' &&
      eq(read.modelSettings, { 'm[1m]': { effortLevel: 'medium', maxEffortLevel: 'max' } }) &&
      !JSON.stringify(read).includes('secret'),
    JSON.stringify({ effortLevel: read.effortLevel, maxEffortLevel: read.maxEffortLevel, modelSettings: read.modelSettings })
  )
  const plan = resolveEffortPlan(read, 'm[1m]')
  check(
    'readSettings 结果交给 resolveEffortPlan：per-model 覆盖生效（默认 medium、上限 max → 5 档）',
    plan.defaultEffort === 'medium' && eq(plan.options, ALL) && plan.cap === 'max',
    JSON.stringify(plan)
  )

  fs.writeFileSync(settingsFile, JSON.stringify({ effortLevel: 'max', maxEffortLevel: 'bogus' }), 'utf8')
  const badRead = await config.readSettings(fakeHome)
  check(
    'readSettings：非法的 effortLevel=max / maxEffortLevel=bogus 不进入快照',
    badRead.effortLevel === undefined && badRead.maxEffortLevel === undefined && badRead.modelSettings === undefined,
    JSON.stringify({ effortLevel: badRead.effortLevel, maxEffortLevel: badRead.maxEffortLevel, modelSettings: badRead.modelSettings })
  )
} finally {
  fs.rmSync(fakeHome, { recursive: true, force: true })
}

fs.rmSync(effortOut, { force: true })
fs.rmSync(configOut, { force: true })

console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST EFFORT OK' : `TEST EFFORT FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
