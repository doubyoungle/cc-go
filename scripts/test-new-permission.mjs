// Pure renderer tests. A deferred IPC reply must not silently elevate permissions.
import { strict as assert } from 'node:assert'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const { outputFiles } = await build({
  entryPoints: [fileURLToPath(new URL('../src/renderer/src/newPermission.ts', import.meta.url))],
  bundle: true, write: false, platform: 'node', format: 'esm'
})
const { newPermissionState } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
const requests = []
globalThis.window = { cc: { resolveNewPermission: () => new Promise(resolve => requests.push(resolve)) } }
let shown
const choice = newPermissionState(mode => { shown = mode })
choice.refresh()
const first = choice.forStart()
choice.refresh()
requests[1]('plan')
requests[0]('bypassPermissions')
assert.equal(await first, 'plan')
assert.equal(shown, 'plan')
choice.refresh()
assert.equal(requests.length, 2)

choice.fresh()
choice.select('dontAsk')
requests[2]('bypassPermissions')
assert.equal(await choice.forStart(), 'dontAsk')
assert.equal(shown, 'dontAsk')
choice.fresh()
choice.select('default')
requests[3]('auto')
assert.equal(await choice.forStart(), 'default')
choice.fresh()
requests[4]('constructor')
assert.equal(await choice.forStart(), 'default')
window.cc.resolveNewPermission = async () => { throw new Error('IPC failed') }
choice.fresh()
assert.equal(await choice.forStart(), 'default')
console.log('New permission renderer checks passed')
