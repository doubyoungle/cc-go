/** Run actual IPC handlers against synthetic windows and agents, without loading Electron/SDK. */
import assert from 'node:assert/strict'
import { transform } from 'esbuild'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../src/main/index.ts', import.meta.url), 'utf8')
const body = source.slice(source.indexOf('interface WindowState'), source.indexOf('const singleInstanceOk'))
const { code } = await transform(body + '\nregisterIpc();globalThis.pool=windows', { loader:'ts', format:'cjs', logLevel:'silent' })
const handlers = new Map()
const hosts = []
class FakeHost {
  constructor(opts) { this.opts = opts; hosts.push(this); this.prompts=[] }
  start() { if (this.opts.cwd === 'bad') throw new Error('synthetic') }
  send(prompt) { this.prompts.push(prompt) }
  interrupt() { this.interrupted = true }
  dispose() { this.disposed = true }
}
const test = {
  path, randomUUID, process:{}, registerCodeActions(){}, resolveClaudeExecutable(){},
  app:{ getPath(){return "fake"}, getAppPath(){},getVersion(){} }, AgentHost:FakeHost, recordEvent(){},
  ipcMain:{handle:(name,fn)=>handlers.set(name,fn)}
}
runInNewContext(code,test)
function add(id) {
  const events=[]
  const state={
    sessionId:'',cwd:'',busy:false,starting:false,revision:0,host:null,
    pendingPermissions:new Map(),sessionSync:{ setActive(ref){state.ref=ref} },
    win:{isDestroyed:()=>false, isVisible:()=>true, isMinimized:()=>false,focus(){state.focus=true},
      webContents:{send:(key,data)=>events.push({key,data})}}
  }
  test.pool.set(id,state)
  const call=(name,...args)=>handlers.get(name)({sender:{id}},...args)
  return { state,call,events, start:(resume,cwd=resume)=>call('agent:start',{resume,cwd}) }
}
const a=add(1), b=add(2), c=add(3)
const race=await Promise.all([a.start('a'),b.start('a')])
assert.deepEqual(race.map(r=>r.ok),[true,false])
assert.equal(hosts.length,1)
assert.equal(a.state.focus,true)
assert.equal((await b.start('b')).ok,true)
assert.equal((await c.start('c','bad')).ok,false)
assert.equal(c.state.host,null)
assert.equal(c.state.sessionId,'')
a.call('agent:send','first')
b.call('agent:send','second')
assert.deepEqual(hosts[0].prompts,['first'])
assert.deepEqual(hosts[1].prompts,['second'])
hosts[0].opts.onEvent({type:'notice',text:'private'})
assert.equal(a.events.at(-1).data.text,'private')
assert.equal(b.events.some(e=>e.key==='agent:event'),false)
const approval=hosts[0].opts.requestPermission({toolName:'synthetic',input:{}})
const id=a.events.at(-1).data.id
assert.equal(b.call('windows:list')[0].waiting,true)
b.call('permission:answer',{id,decision:'allow'})
assert.equal(a.state.pendingPermissions.size,1)
a.call('permission:answer',{id,decision:'allow'})
assert.equal((await approval).decision,'allow')
await b.call('sessions:watch',{sessionId:'b'})
assert.equal(a.state.ref,undefined)
assert.equal(b.state.ref.sessionId,'b')
assert.equal((await c.call('sessions:delete',{sessionId:'a'})).ok,false)
assert.equal((await c.call('sessions:deleteProject',{cwd:'a'})).ok,false)
assert.equal((await c.call('sessions:bulkDelete',{sessions:[{sessionId:'a'}],projects:['b']})).done,0)
await b.call('agent:interrupt')
assert.equal(hosts[0].interrupted,undefined)
assert.equal(hosts[1].interrupted,true)
const pending=hosts[1].opts.requestPermission({toolName:'synthetic',input:{}})
await b.call('agent:stop')
assert.equal((await pending).decision,'deny')
assert.equal(hosts[0].disposed,undefined)
assert.equal(hosts[1].disposed,true)
assert.equal((await c.start('b')).ok,true)
hosts[1].opts.onEvent({type:'notice',text:'late'})
assert.equal(b.events.some(e=>e.key==='agent:event'),false)
assert.equal((await c.start('a')).ok,false)
hosts[0].opts.onEvent({type:'conversation-reset',newSessionId:'fresh'})
assert.equal(a.state.sessionId,'fresh')
assert.equal((await b.start('fresh')).ok,false)
assert.equal((await b.start('a')).ok,true)
console.log('Parallel IPC isolation passed')
