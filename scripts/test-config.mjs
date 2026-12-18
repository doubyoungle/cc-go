import assert from 'node:assert/strict'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { build } from 'esbuild'

const home = await mkdtemp(join(tmpdir(), 'cc-go-config-'))
try {
  const outfile = join(home, 'config.mjs')
  await build({ entryPoints: ['src/main/config.ts'], outfile, platform: 'node', format: 'esm', bundle: true })
  const { readSettings, listModels, cliEnvironment } = await import(pathToFileURL(outfile))
  assert.deepEqual(cliEnvironment({
    Path: 'keep', anthropic_model: 'old', ANTHROPIC_AUTH_TOKEN: 'old',
    ANTHROPIC_BASE_URL: 'old', CLAUDE_CONFIG_DIR: 'old', CLAUDE_CODE_SUBAGENT_MODEL: 'old'
  }), { Path: 'keep' })
  const file = join(home, 'settings.json')
  assert.deepEqual(listModels(await readSettings(home)), [])
  const env = {
    ANTHROPIC_MODEL: 'flash[1m]', ANTHROPIC_DEFAULT_OPUS_MODEL: 'flash[1m]',
    ANTHROPIC_DEFAULT_HAIKU_MODEL: 'flash', CLAUDE_CODE_SUBAGENT_MODEL: 'flash',
    ANTHROPIC_AUTH_TOKEN: 'never-serialize'
  }
  await writeFile(file, JSON.stringify({ env }))
  const settings = await readSettings(home)
  assert.equal(settings.model, 'flash[1m]')
  assert.deepEqual(listModels(settings).map(m => m.model), ['flash[1m]', 'flash'])
  assert.ok(!JSON.stringify(settings).includes('never-serialize'))
  await writeFile(file, JSON.stringify({
    env, model: 'preferred', modelPicker: { options: [{ model: 'flash', label: 'Flash' }] }
  }))
  const custom = await readSettings(home)
  assert.equal(custom.model, 'preferred')
  assert.equal(listModels(custom)[0].label, 'Flash')
  assert.equal(listModels(custom).length, 3)
  await writeFile(file, '{')
  assert.ok((await readSettings(home)).error)
  console.log('Local config tests passed')
} finally {
  await rm(home, { recursive: true, force: true })
}
