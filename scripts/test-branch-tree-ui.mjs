// Isolated renderer fixture. Run with node scripts/test-branch-tree-ui.mjs.
import { build } from 'esbuild'
import electron from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'

const out = path.resolve('out/test')
fs.mkdirSync(out,{recursive:true})
const tmp = fs.mkdtempSync(path.join(out,'branch-test-'))
const shot = path.join(out,'tree-phase3.png')
try {
  await build({
    bundle:true, jsx:'automatic', outfile:path.join(tmp,'demo.js'),
    stdin:{resolveDir: path.resolve('src/renderer/src'), loader:'tsx', contents:`
      import React from 'react'
      import {createRoot} from 'react-dom/client'
      import './styles.css'
      import {BranchTree} from './BranchTree'
      const sessions=[
        ['main','检查会话同步和消息渲染'],
        ['first','增量读取外部会话','main'],
        ['sqlite','持久化检索与排序','first'],
        ['search','定位到历史消息','first'],
        ['layout','改进对话阅读体验','main']
      ].map(([sessionId,title,parentSessionId])=>({sessionId,title,parentSessionId,lastModified:1781664000000}))
      window.cc={listSessions:async({offset})=>({projects:[{ sessions:sessions.slice(offset,offset+2) }],hasMore:offset+2<sessions.length})}
      function Fixture(){
        const [id,setId]=React.useState('sqlite')
        return <div className="message-fold" data-chosen={id}><BranchTree current={id} links={[]} disabled={false}
          onChoose={async s=>setId(s.sessionId)}/></div>
      }
      createRoot(document.getElementById('root')).render(<Fixture/>)
    `},
    define:{'process.env.NODE_ENV':'"production"'}
  })
  fs.writeFileSync(path.join(tmp,'index.html'),`<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'"><link rel="stylesheet" href="./demo.css"><div id="root"></div><script src="./demo.js"></script>`)
  fs.writeFileSync(path.join(tmp,'run.cjs'),`
    const {app,BrowserWindow}=require('electron')
    const assert=require('node:assert/strict')
    const path=require('node:path')
    const fs=require('node:fs')
    const wait=require('node:timers/promises').setTimeout
    app.setPath('userData',__dirname)
    app.whenReady().then(async()=>{
      const win=new BrowserWindow({show:false,width:800,height:540,webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true}})
      const wc=win.webContents
      wc.on('console-message',m=>console.log(m.message))
      const run=s=>wc.executeJavaScript(s)
      await win.loadFile(path.join(__dirname,'index.html'))
      const until=async s=>{for(let i=0;i<60;i++){if(await run(s))return;await wait(50)}throw Error(s)}
      await until('document.querySelector(".branch-launch") !== null')
      await run('document.querySelector(".branch-launch").click()')
      await until('document.activeElement.dataset.sessionId==="sqlite"')
      assert.equal(await run('document.querySelectorAll(".branch-node").length'),5)
      // Hidden windows can briefly have no compositor surface on first paint.
      for (let attempt=0; attempt<5; attempt++) {
        await wait(220)
        try {
          const shot=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
          assert.ok(!shot.isEmpty())
          fs.writeFileSync(process.argv[2],shot.toPNG())
          break
        } catch (err) {
          if (attempt===4) throw err
        }
      }
      const key=async k=>{wc.sendInputEvent({type:'keyDown',keyCode:k});if(k==='Enter')wc.sendInputEvent({type:'char',keyCode:String.fromCharCode(13)});wc.sendInputEvent({type:'keyUp',keyCode:k});await wait(100)}
      await key('Left')
      assert.equal(await run('document.activeElement.dataset.sessionId'),'first')
      await key('Right')
      await key('Down')
      assert.equal(await run('document.activeElement.dataset.sessionId'),'search')
      await key('Enter')
      await until('document.querySelector("[data-chosen]").dataset.chosen==="search" && !document.querySelector("dialog")')
      console.log('Branch UI checks passed')
      app.exit(0)
    }).catch(e=>{console.error(e);app.exit(1)})
  `)
  const child=spawnSync(electron,[path.join(tmp,'run.cjs'),shot],{windowsHide:true,timeout:25000,encoding:'utf8'})
  console.log(child.stdout,child.stderr)
  assert.equal(child.status,0)
  assert.match(child.stdout,/Branch UI checks passed/)
} finally {
  if(path.dirname(tmp)===out && path.basename(tmp).startsWith('branch-test-')) fs.rmSync(tmp,{recursive:true,force:true,maxRetries:3})
}
