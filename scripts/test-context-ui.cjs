// Render only the actual context component in an isolated Electron profile.
const { app, BrowserWindow } = require('electron')
const { build } = require('esbuild')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const wait = require('node:timers/promises').setTimeout
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ccgo-context-ui-'))
app.setPath('userData',dir)
const fixture = `
import React from 'react'
import {createRoot} from 'react-dom/client'
import './src/renderer/src/tokens.css'
import {ContextVisual} from './src/renderer/src/ContextVisual'
const root=createRoot(document.getElementById('app'))
const calls = Array.from({length:9},(_,i)=>({inputTokens:40000+i*12000,cacheReadTokens:30000,cacheWriteTokens:4000}))
const items = [{kind:'result',id:1,metrics:{calls}}, {kind:'compact',id:2,preTokens:136000,postTokens:20000},
  {kind:'result',id:3,metrics:{calls:[{inputTokens:32500,cacheReadTokens:18000,cacheWriteTokens:5000}]}}]
window.filled=[]
window.mount=(draft,unknown)=>root.render(<ContextVisual usage={unknown ? {} : {contextTokens:32500,contextWindow:200000}}
 model="Claude · Demo" items={items} busy={false} commands={['compact','context','clear']} draft={draft} prefill={cmd=>window.filled.push(cmd)} />)
window.mount(true,false)
`
app.whenReady().then(async()=>{
  let code=0
  let win
  try {
    await build({stdin:{contents:fixture,resolveDir:process.cwd(),loader:'tsx'},outfile:path.join(dir,'view.js'),bundle:true,platform:'browser',jsx:'automatic',define:{'process.env.NODE_ENV':'"production"'}})
    fs.writeFileSync(path.join(dir,'view.html'), '<meta charset=utf-8><link rel=stylesheet href=view.css><style>body{font:14px system-ui;background:var(--ds-bg-primary)}button{font:inherit}</style><div id=app></div><script src=view.js></script>')
    win = new BrowserWindow({show:false,width:600,height:700,webPreferences:{backgroundThrottling:false}})
    await win.loadFile(path.join(dir,'view.html'))
    const run = expr=>win.webContents.executeJavaScript(expr)
    async function click(sel){await run('document.querySelector('+JSON.stringify(sel)+').click()'); await wait(100)}
    await wait(150)
    await click('.ctx-open')
    assert.equal(await run('document.querySelectorAll(".ctx-chart button").length'),11)
    assert.equal(await run('document.querySelectorAll("footer button:disabled").length'),2)
    await click('footer button')
    assert.deepEqual(await run('window.filled'),[])
    await click('.ctx-compact')
    assert.match(await run('document.querySelector("section").innerText'), /→/)
    await click('.ctx-chart button:last-child')
    await run('window.mount(false,false)')
    await wait(200)
    assert.equal(await run('document.querySelectorAll(".ctx-legend span").length'),3)
    fs.mkdirSync('out/test',{recursive:true})
    fs.writeFileSync('out/test/context-phase3.png',(await win.webContents.capturePage()).toPNG())
    await click('footer button')
    assert.deepEqual(await run('window.filled'),['/compact'])
    assert.equal(await run('document.querySelector("dialog").open'),false)
    win.setContentSize(360,580)
    await run('window.mount(false,true)')
    await click('.ctx-open')
    assert.match(await run('document.querySelector("dialog").innerText'),/窗口大小未知/)
    assert.ok(await run('document.querySelector("dialog").scrollWidth <= document.querySelector("dialog").clientWidth + 1'))
    await click('footer button:nth-child(2)')
    assert.deepEqual(await run('window.filled'),['/compact','/context'])
    console.log('Context UI checks passed')
  } catch(err){console.error(err);code=1}
  finally {
    win?.destroy()
    try { fs.rmSync(dir,{recursive:true,force:true,maxRetries:1}) } catch { /* Chromium profile may still be locked on Windows */ }
    app.exit(code)
  }
})
