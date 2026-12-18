// Offline UI regression tests. No Claude account, network or user data required.
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

async function load(file) {
  const result = await build({
    entryPoints: ['src/renderer/src/' + file + '.tsx'], write: false, bundle: true,
    platform: 'node', packages: 'external', format: 'cjs', jsx: 'automatic', loader: { '.css': 'empty' }
  })
  const mod = { exports: {} }
  new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
  return mod.exports
}

const { readingRows, ExecutionRun } = await load('Reading')
const { ContextStatusLine } = await load('ComposerControls')
const thinking = { kind: 'assistant', thinking: 'thought', text: '', id: 1 }
const first = { kind: 'tool', name: 'Read', callId: 'a', id: 2, ok: true, result: 'ok' }
const second = { kind: 'tool', name: 'Read', callId: 'b', id: 3 }
const failed = { ...second, ok: false, result: 'error' }
const reply = { ...thinking, text: 'visible', id: 4 }
for (const boundary of [reply, { ...thinking, open: true }, { kind: 'user' }, { kind: 'notice' }, { kind: 'result' }]) {
  const sequence = [thinking, first, boundary, failed]
  assert.deepEqual(readingRows(sequence), sequence)
}
const sequence = [thinking, first, { ...thinking, id: 5 }, failed]
const [run] = readingRows(sequence)
assert.deepEqual(run.parts, sequence)
assert.equal(run.failed, 1)
assert.equal(run.thoughts, 2)
assert.equal(run.tools, 2)
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))
const history = render(ExecutionRun, { run, live: false })
assert.match(history, /1 次失败/)
assert.match(history, /aria-expanded="false"/)
assert.match(render(ExecutionRun, { run: readingRows([first, second])[0], live: true }), /aria-expanded="true"/)
assert.equal(render(ContextStatusLine, { usage: {}, busy: false }), '')
const usage = { contextWindow: 10000, contextTokens: 2500, throughput: 35 }
const status = render(ContextStatusLine, { usage, busy: false })
assert.match(status, /25%/)
assert.match(status, /35 tokens\/s/)
console.log('Reading tests passed')
