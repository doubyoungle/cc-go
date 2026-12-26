import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  entryPoints: ['src/renderer/src/minimapModel.ts'],
  platform: 'node', format: 'esm', bundle: true, write: false
})
const { buildMinimapTurns } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))
const user = id => ({kind: 'user', id, text: '  提问 ' + id + '  '})
const answer = (id, text) => ({kind: 'assistant', id, text, thinking: 'secret'})
const items = [
  answer(1, 'orphan'), user(2), answer(3, '   '), {kind:'tool', children:[{kind:'tool'}]},
  answer(4, '> # nested\n\n前言\n\n## **小节** [链接](https://example.org)\n\n~~~\n# fake\n~~~\n\n标题\n===\n\n#### skipped\n\n### 末尾'),
  {kind:'tool'}, {kind:'result', text:'secret'}, {kind:'notice', text:'secret'},
  answer(5, '\n\n- list\n\n```md\n## false\n```\n\n正文 `code`\n\nnext'),
  user(6), answer(7, '~~~\n# fake'), user(8)
]
const turns = buildMinimapTurns(items)
assert.deepEqual(turns.map(t => [t.number,t.userId,t.text,t.tools,t.assistants.map(a=>a.id)]), [
  [1,2,'提问 2',2,[4,5]], [2,6,'提问 6',0,[7]], [3,8,'提问 8',0,[]]
])
assert.deepEqual(turns[0].assistants[0].outline, [
  {level:2,text:'小节 链接',index:1}, {level:1,text:'标题',index:2}, {level:3,text:'末尾',index:3}
])
assert.deepEqual(turns[0].assistants[1].outline, [{level:0,text:'正文 code',index:0}])
assert.deepEqual(turns[1].assistants[0].outline, [])
assert.ok(!JSON.stringify(turns).includes('secret'))
const streaming = {...answer(9,'## WIP'), open:true}
assert.deepEqual(buildMinimapTurns([...items,streaming])[2].assistants[0].outline, [])
const updated = buildMinimapTurns([...items,answer(9,'## Done')])
assert.equal(updated[2].assistants[0].outline[0].text, 'Done')
assert.equal(updated[0].assistants[0].outline, turns[0].assistants[0].outline)
assert.deepEqual(buildMinimapTurns([]), [])
assert.equal(buildMinimapTurns(Array.from({length:10000}, (_, i)=>user(i))).at(-1).number, 10000)
console.log('Minimap model checks passed')
