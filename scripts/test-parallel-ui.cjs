/** Real BrowserWindows, production window creation / routing and React UI, synthetic history only. */
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')
const assert = require('node:assert/strict')
const {app, BrowserWindow, ipcMain, screen} = require('electron')
const {setTimeout: wait} = require('node:timers/promises')
const read = file => fs.readFileSync(path.resolve(__dirname, file), 'utf8')
const compile = source => ts.transpileModule(source, {compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS}}).outputText

// Reuse the Phase 1 loopback fixture and replace only the window bridge with real IPC.
const base = read('test-phase1-ui.cjs')
const fixtureSource = base.slice(0, base.indexOf('async function main()')).replace(
  'window.cc = new Proxy(api,', 'Object.assign(api, window.parallel); window.cc = new Proxy(api,'
)
const {profile, startServer, buildFixture} = Function('require','__dirname',fixtureSource +
  '\nreturn {profile, startServer, buildFixture}')(require,__dirname)
const preload = path.join(profile, 'parallel.cjs')
const api = read('../src/preload/index.ts')
fs.writeFileSync(preload, compile("const {contextBridge,ipcRenderer}=require('electron');\n" +
  api.slice(api.indexOf('const api:'),api.indexOf('contextBridge.exposeInMainWorld')) +
  "contextBridge.exposeInMainWorld('parallel',Object.fromEntries(['windowSlot','initialSession','newWindow','windowControl','onParallel'].map(k=>[k,api[k]])))"))

async function check() {
  const fixture = buildFixture()
  const {server,url} = await startServer(fixture)
  try {
    const main = read('../src/main/index.ts')
    const body = main.slice(main.indexOf('let mainWindow:'),main.indexOf('const singleInstanceOk'))
      .replaceAll('import.meta.dirname', JSON.stringify(path.join(__dirname,'../out/main')))
      .replace("path.join(" + JSON.stringify(path.join(__dirname,'../out/main')) + ", '../preload/index.mjs')",JSON.stringify(preload))
      .replace("process.env['ELECTRON_RENDERER_URL']",JSON.stringify(url))
      .replace('win?.show()', 'void 0')
    assert.ok(body.includes(JSON.stringify(preload)))
    const env = {app, BrowserWindow, ipcMain, screen, path, getSettings:()=>({minimizeToTray:false}),
      SessionSyncService:class { dispose(){} }, registerCodeActions(){} }
    const pool = Function(...Object.keys(env),compile(body)+'\nregisterIpc(); createWindow(); return windows')( ...Object.values(env))
    async function until(test, description) {
      for (let i=0; i<120; i++) {
        if (await test()) return
        await wait(80)
      }
      throw new Error(description)
    }
    const run=(w,js)=>w.webContents.executeJavaScript(js)
    const [first]=[...pool.values()].map(w=>w.win)
    await until(()=>run(first,"!!document.querySelector('.session-main')"),'fixture list')
    await run(first,"document.querySelector('.session-main').click()")
    const hasHistory = w => run(w,"!!document.querySelector('[data-message-uuid=uuid-second]')")
    await until(()=>hasHistory(first),'first history')
    const input = w => run(w,"document.querySelector('.composer-input').value")
    const type = (w,text) => run(w,"(()=>{const el=document.querySelector('.composer-input');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,"+JSON.stringify(text)+");el.dispatchEvent(new Event('input',{bubbles:true}))})()")
    await type(first,'window one')
    await until(async()=>await input(first)==='window one','first draft')
    await run(first,'window.cc.newWindow('+JSON.stringify(fixture.session)+')')
    assert.equal(pool.size,2)
    const second=[...pool.values()][1].win
    await until(()=>hasHistory(second),'second auto-resume')
    assert.equal(await input(second),'')
    await type(second,'window two')
    await until(async()=>await input(second)==='window two','second draft')
    assert.equal(await input(first),'window one')
    const drafts=await run(first,'Object.values(localStorage)')
    assert.ok(drafts.includes('window one') && drafts.includes('window two'))
    assert.equal(await run(second,"window.cc.windowControl('getState').then(r=>r.maximized)"),false)
    await run(second,"setTimeout(()=>window.cc.windowControl('close'),50);true")
    await until(()=>pool.size===1,'close secondary')
    assert.ok(second.isDestroyed()&&!first.isDestroyed())
    assert.equal(await input(first),'window one')
    console.log('Parallel Electron windows passed')
  } finally {
    server.close()
    for(const win of BrowserWindow.getAllWindows()) win.destroy()
  }
}
app.on('window-all-closed',()=>{})
app.whenReady().then(async()=>{
  let code=0
  try {await check()} catch(error){console.error(error);code=1}
  try{fs.rmSync(profile,{recursive:true,force:true})}catch{}
  app.exit(code)
})
