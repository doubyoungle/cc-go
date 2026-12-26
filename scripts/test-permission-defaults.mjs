// Only temporary fixtures; load actual settings and IPC handlers without Electron or Claude.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { transform } from 'esbuild'

const source = name => fs.readFileSync(new URL('../src/main/' + name + '.ts', import.meta.url), 'utf8')
const compile = async text => (await transform(text, {loader:'ts', format:'cjs', logLevel:'silent'})).code
const code = await compile(source('settings'))
const main = source('index')
const ipc = await compile(main.slice(main.indexOf('interface WindowState'), main.indexOf('const singleInstanceOk')) +
  '\nregisterIpc();globalThis.pool=windows')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-go-prefs-'))
const home = path.join(tmp, '.claude')
const userFile = path.join(tmp, 'settings.json')
const globalFile = path.join(home, 'settings.json')
const electron = { app:{getPath:()=>tmp}, nativeTheme:{} }
function load() {
  const module = {exports:{}}
  runInNewContext(code, {module,require: name => {
    if (name === 'electron') return electron
    if (name === 'node:fs') return fs
    if (name === 'node:path') return path
    throw Error(name)
  }})
  return module.exports
}
try {
  fs.mkdirSync(home)
  fs.writeFileSync(userFile, '{"language":"en-US"}')
  const settings = load()
  const handlers = new Map()
  const env = {path, app:electron.app, getSettings:settings.getSettings,updateSettings:settings.updateSettings,
    resolveNewPermission:settings.resolveNewPermission,resolveClaudeHome:async()=>home,claudeHomeCache:'',
    registerCodeActions(){}, ipcMain:{handle:(k,fn)=>handlers.set(k,fn)}}
  runInNewContext(ipc,env)
  const notices = []
  for (const id of [1,2]) env.pool.set(id,{win:{isDestroyed:()=>false,webContents:{
    send:(key,data)=>{assert.equal(key,'settings:permissionPreferencesChanged');notices.push([id,data])}
  }}})
  const set = patch => handlers.get('settings:set')({},patch)
  const resolve = () => handlers.get('settings:resolveNewPermission')()
  assert.equal(settings.getSettings().permissionStrategy,'fixed')
  assert.equal(await resolve(),'default')
  set({theme:'light'})
  assert.equal(notices.length,0)
  set({permissionStrategy:'remember'})
  assert.equal(await resolve(),'default')
  set({lastPermissionMode:'plan'})
  set({lastPermissionMode:'plan'})
  assert.equal(notices.length,4)
  assert.equal(await load().resolveNewPermission(home),'plan')
  set({permissionStrategy:'fixed',fixedPermissionMode:'acceptEdits'})
  assert.equal(await resolve(),'acceptEdits')
  set({permissionStrategy:'global'})
  assert.equal(await resolve(),'default')
  for (const mode of ['default','acceptEdits','plan','auto','dontAsk','bypassPermissions']) {
    const raw = '\uFEFF' + JSON.stringify({permissions:{defaultMode:mode},env:{secret:'SYNTHETIC_SECRET'}})
    fs.writeFileSync(globalFile,raw)
    assert.equal(await resolve(),mode)
    assert.equal(fs.readFileSync(globalFile,'utf8'),raw)
  }
  for (const raw of ['bad','null','{}','{"permissions":{"defaultMode":"unknown"}}']) {
    fs.writeFileSync(globalFile,raw)
    assert.equal(await resolve(),'default')
  }
  set({permissionStrategy:'fixed',fixedPermissionMode:'invalid'})
  assert.equal(await resolve(),'default')
  set({permissionStrategy:'bad',fixedPermissionMode:'bypassPermissions'})
  assert.equal(await resolve(),'default')
  assert.equal(load().getSettings().language,'en-US')
  assert.ok(!JSON.stringify(notices).includes('SYNTHETIC_SECRET'))
  assert.ok(!fs.readFileSync(userFile,'utf8').includes('SYNTHETIC_SECRET'))
  console.log('Permission defaults passed')
} finally {
  fs.rmSync(tmp,{recursive:true,force:true})
}
