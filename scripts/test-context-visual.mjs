import { build } from 'esbuild'
import { createRequire } from 'node:module'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
const bundle = await build({ stdin:{ contents:`export * from './src/renderer/src/ContextVisual'
export * from './src/renderer/src/contextRefresh'
export { mapSessionMessages } from './src/main/sessions'`,resolveDir:process.cwd()}, write:false, bundle:true, platform:'node', packages:'external', format:'cjs', jsx:'automatic', loader:{'.css':'empty'} })
const mod = { exports:{} }
const localRequire = createRequire(import.meta.url)
new Function('module','exports','require',bundle.outputFiles[0].text)(mod,mod.exports,name=>name.startsWith('@anthropic-ai/')?{}:localRequire(name))
const { contextPoints, composition, ContextPanel } = mod.exports
const call = { inputTokens: 50, cacheReadTokens: 25, cacheWriteTokens: 10 }
const items = [{ id:1,kind:'result',metrics:{inputTokens:500,calls:[call,{inputTokens:75}]} },
  { id:2,kind:'compact',preTokens:75,postTokens:10 },{id:3,kind:'result',metrics:{inputTokens:450}}]
assert.deepEqual(contextPoints(items).map(p=>p.size),[50,75,10])
assert.deepEqual(composition(call),[15,25,10])
assert.equal(composition({inputTokens:50}),null)
assert.equal(composition({...call,cacheReadTokens:99}),null)
assert.deepEqual(composition({inputTokens:0,cacheReadTokens:0,cacheWriteTokens:0}),[0,0,0])
const render = (props={}) => renderToStaticMarkup(React.createElement(ContextPanel,{items,commands:['compact','clear'],model:'test',usage:{contextTokens:75,contextWindow:100}, ...props}))
assert.match(render(),/75%/)
assert.match(render(),/75 → 10/)
assert.match(render(),/\/compact/)
assert.doesNotMatch(render(),/\/clear/)
assert.match(render({usage:{}}),/窗口大小未知/)
assert.match(render({draft:true}),/disabled="">\/compact/)
assert.match(render({busy:true}),/disabled="">\/compact/)
assert.match(render({items:[]}),/暂无逐次请求/)
assert.equal((render({items:Array.from({length:24},(_,id)=>({...items[1],id}))}).match(/aria-pressed=/g)||[]).length,18)
const { createContextRefresh, livePromptTokens, mapSessionMessages } = mod.exports
const history = mapSessionMessages([
  { type:'user', uuid:'u',message:{content:'hello'} },
  { type:'assistant', uuid:'a',message:{id:'m',stop_reason:'end_turn',content:[{type:'text',text:'ok'}],
    usage:{input_tokens:15,cache_read_input_tokens:25,cache_creation_input_tokens:10,output_tokens:9}} }
],true)
assert.equal(contextPoints(history)[0].size,50)
assert.equal(livePromptTokens({...call,inputTokens:15}),50)
assert.equal(livePromptTokens({}),undefined)
const refresh = createContextRefresh(0)
const tick = () => new Promise(resolve => setTimeout(resolve,10))
const applied = []
let calls = 0
let finish
let active = true
function schedule(value) {
  refresh.schedule(()=>active,async()=>{calls++;return value},v=>applied.push(v))
}
schedule(1);schedule(2)
await tick()
assert.deepEqual(applied,[2])
assert.equal(calls,1)
schedule(new Promise(resolve=>{finish=resolve}))
await tick()
schedule(3)
finish(10)
await tick()
assert.deepEqual(applied,[2,3])
schedule(new Promise(resolve=>{finish=resolve}))
await tick()
active=false
finish(11)
await tick()
active=true
schedule(12);refresh.cancel()
await tick()
assert.deepEqual(applied,[2,3])
console.log('Context visual checks passed')
