// Static accessibility and layout checks. Interactive behavior is covered in test-minimap-ui.cjs.
import { build } from 'esbuild'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const result = await build({
  entryPoints: ['src/renderer/src/QuestionRail.tsx'],
  write: false, bundle: true, platform: 'node', external: ['react', 'react-dom'],
  format: 'cjs', jsx: 'automatic', loader: { '.css': 'empty' }
})
const mod = { exports: {} }
new Function('module', 'exports', 'require', result.outputFiles[0].text)(mod, mod.exports, createRequire(import.meta.url))
const { QuestionRail, minimapGap } = mod.exports
assert.equal(minimapGap(0,500),0)
assert.equal(minimapGap(1,500),0)
assert.equal(minimapGap(2,500),50)
assert.equal(minimapGap(12,500),40)
assert.equal(minimapGap(1201,660),0.5)
assert.equal(minimapGap(4,30),0)

const render = items => renderToStaticMarkup(React.createElement(QuestionRail, { items }))
const first = { kind:'user', id:1, text:'第一条提问' }
const second = { kind:'user', id:3, text:'第二条提问' }
const html = render([first, { kind:'assistant', id:2, text:'好的' }, second])
assert.equal((html.match(/data-minimap-node-index=/g) || []).length, 2)
assert.match(html, /aria-label="第 1 条提问 第一条提问"/)
assert.match(html, /aria-label="第 2 条提问 第二条提问"/)
assert.match(html, /data-minimap-lock="off"/)
assert.match(html, /data-minimap-node-active=/)
assert.doesNotMatch(html, /\btitle=|data-minimap-preview-box/)
assert.equal(render([first]), '')
assert.equal(render([]), '')
console.log('TEST QUESTION PREVIEW OK')
