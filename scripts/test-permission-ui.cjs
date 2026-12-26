// Isolated Electron renderer test. No main entry point, Claude process, real settings or account.
const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

// Same profile, loopback server and preflight fixtures as Phase 1. A synthetic settings
// store uses the isolated profile's localStorage and storage events to model two windows.
function installPermissions(api, calls, listeners) {
  const key = 'mock.permission.settings'
  const read = api.getSettings
  const subscribers = new Set()
  function notify(settings) { for (const cb of subscribers) cb({ ...settings }) }
  api.getSettings = async () => ({ ...await read(), ...JSON.parse(localStorage.getItem(key) || '{}') })
  api.setSettings = async patch => {
    const settings = { ...await api.getSettings(), ...patch }
    localStorage.setItem(key, JSON.stringify(settings))
    notify(settings)
    return settings
  }
  addEventListener('storage', e => { if (e.key === key) notify(JSON.parse(e.newValue)) })
  api.onPermissionPreferencesChanged = cb => { subscribers.add(cb); return () => subscribers.delete(cb) }
  window.testMode = 'plan'
  window.attempts = []
  window.resolutions = 0
  api.resolveNewPermission = async () => {
    window.resolutions++
    const s = await api.getSettings()
    if (s.permissionStrategy === 'global') return window.testMode
    if (s.permissionStrategy === 'remember') return s.lastPermissionMode || 'default'
    return s.fixedPermissionMode || 'default'
  }
  api.startAgent = async start => { calls.startAgent.push(start); return { ok: true } }
  api.sendPrompt = async msg => { calls.sendPrompt.push(msg); return { ok: true } }
  api.setPermissionMode = async mode => {
    window.attempts.push(mode)
    return { ok: false, error: 'Synthetic permission rejection' }
  }
  window.testEvent = event => { for (const cb of listeners.agent) cb(event) }
}
const base = fs.readFileSync(path.join(__dirname, 'test-phase1-ui.cjs'), 'utf8')
const source = base.slice(0, base.indexOf('async function main()')).replace('window.cc = new Proxy(api,',
  ';(' + installPermissions.toString() + ')(api,calls,listeners); window.cc = new Proxy(api,')
const { profile, startServer, buildFixture } = Function('require', '__dirname', source +
  '\nreturn {profile,startServer,buildFixture}')(require, __dirname)
const strategy = '[data-testid=permission-strategy]'
const fixed = '[data-testid=fixed-permission-mode]'
const chip = '.composer-permission-chip'
const js = JSON.stringify
async function open(url) {
  const win = new BrowserWindow({ show: false, width: 1130, height: 820, webPreferences: { backgroundThrottling: false, offscreen: true } })
  const run = code => win.webContents.executeJavaScript(code)
  const q = sel => 'document.querySelector(' + js(sel) + ')'
  const until = async expr => {
    for (let n = 0; n < 100; n++) {
      if (await run('!!(' + expr + ')')) return
      await wait(50)
    }
    throw Error('Timeout: ' + expr + ' / ' + await run(q(chip) + '?.className'))
  }
  async function click(sel) {
    await until(q(sel) + ' && !' + q(sel) + '.disabled')
    await run(q(sel) + '.click()')
  }
  async function select(sel, value) {
    await until(q(sel))
    await run('(()=>{const el=' + q(sel) + '; el.value=' + js(value) + ';el.dispatchEvent(new Event("change",{bubbles:true}))})()')
    await until(q(sel) + '?.value===' + js(value))
  }
  async function settings() {
    await click('.title-settings-btn')
    await until('document.querySelectorAll(".settings-nav-item").length>1')
    await run('document.querySelectorAll(".settings-nav-item")[1].click()')
    await until(q(strategy))
  }
  const mode = m => until(q(chip + '.perm-' + m))
  async function choose(m) { await click(chip); await click('.composer-permission-option.perm-' + m) }
  async function send() {
    await run('(()=>{const el=document.querySelector(".composer-input");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(el,"demo");el.dispatchEvent(new Event("input",{bubbles:true}))})()')
    await click('.send-btn')
    await until('window.__phase1.calls.sendPrompt.length === 1')
    return run('window.__phase1.calls.startAgent[0]')
  }
  await win.loadURL(url)
  await until(q('.project-new') + ' && !' + q(chip) + '.disabled')
  return {win,run,until,click,settings,select,mode,choose,send}
}
async function main() {
  const {server,url} = await startServer(buildFixture())
  try {
    const a = await open(url)
    await a.mode('default')
    await a.settings()
    assert.equal(await a.run('document.querySelector("' + strategy + '").value'), 'fixed')
    assert.deepEqual((await a.run('Array.from(document.querySelector("' + fixed + '").options,o=>o.value)')).sort(),
      ['acceptEdits','auto','bypassPermissions','default','dontAsk','plan'])
    await a.select(fixed, 'acceptEdits')
    await a.mode('acceptEdits')
    await wait(180)
    const out = path.resolve(__dirname,'../out/test')
    fs.mkdirSync(out,{recursive:true})
    const wc = a.win.webContents
    const rect = await a.run('(()=>{const r=document.querySelector(".settings-dialog").getBoundingClientRect();return {x:Math.floor(r.x),y:Math.floor(r.y),width:Math.ceil(r.width),height:Math.ceil(r.height)}})()')
    wc.invalidate()
    await wait(300)
    const image = await wc.capturePage(rect)
    assert.ok(!image.isEmpty())
    fs.writeFileSync(path.join(out,'permission-defaults.png'),image.toPNG())
    const b = await open(url)
    await b.mode('acceptEdits')
    await a.select(strategy,'global')
    await a.mode('plan')
    await b.mode('plan')
    await a.click('.settings-close')
    await b.run('window.testMode="dontAsk"')
    await b.click('.project-new')
    await b.mode('dontAsk')
    await b.choose('acceptEdits')
    await b.mode('acceptEdits')
    await a.until('JSON.parse(localStorage.getItem("mock.permission.settings")).lastPermissionMode==="acceptEdits"')
    await a.settings()
    await a.select(strategy,'fixed')
    await a.select(fixed,'plan')
    await a.click('.settings-close')
    await a.mode('plan')
    await b.mode('acceptEdits')
    const first = await b.send()
    assert.equal(first.permissionMode,'acceptEdits')
    assert.ok(!first.resume)
    await b.run('testEvent({type:"init",sessionId:"mock-active",permissionMode:"acceptEdits"})')
    await a.settings()
    await a.select(strategy,'remember')
    await a.click('.settings-close')
    await a.mode('acceptEdits')
    await a.choose('plan')
    await a.until('JSON.parse(localStorage.getItem("mock.permission.settings")).lastPermissionMode==="plan"')
    await b.mode('acceptEdits')
    await b.choose('dontAsk')
    await b.until('attempts.length===1')
    await wait(150)
    await b.mode('acceptEdits')
    assert.equal(await b.run('(async()=> (await window.cc.getSettings()).lastPermissionMode)()'),'plan')
    await b.run('testEvent({type:"mode-changed",permissionMode:"default"})')
    await b.mode('default')
    await wait(100)
    assert.equal(await b.run('(async()=> (await window.cc.getSettings()).lastPermissionMode)()'),'plan')
    const c = await open(url)
    await c.mode('plan')
    await c.click('.session-main')
    await c.until('document.querySelector("[data-message-uuid=uuid-second]")')
    await c.mode('default')
    const resumed = await c.send()
    assert.equal(resumed.resume,'phase1-session')
    assert.equal(resumed.permissionMode,'default')
    console.log('Permission UI checks passed: fixed/global/remember, new windows, manual override, SDK rejection, history, actual dispatch')
  } finally {
    for (const win of BrowserWindow.getAllWindows()) win.destroy()
    server.close()
  }
}
app.whenReady().then(main).then(()=>app.exit(0),err=>{console.error(err);app.exit(1)})
app.on('will-quit',()=>{try{fs.rmSync(profile,{force:true,recursive:true})}catch{}})
