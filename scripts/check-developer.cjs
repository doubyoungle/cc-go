// npm run build, then electron scripts/check-developer.cjs. No writes to user files or clipboard.
const { app, ipcMain, dialog, shell } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const root = path.resolve(__dirname, '..')
const dir = fs.mkdtempSync(path.join(root, 'out', 'dev-check-'))
app.setPath('userData', dir)
app.setAppPath(root)
const session = { title:'Code & Diff', sessionId:'example', lastModified:2, cwd:root }
const code = ['/* multiple', '   lines */', '', ...Array.from({length:55}, (_,i) =>
  'const item' + i + ' = "' + (i === 1 ? '代码'.repeat(120) : '示例') + '";')].join('\n') + '\n'
const file = path.join(dir, 'test.txt')
fs.writeFileSync(file, 'NOT A HISTORICAL VERSION')
const sample = [
  {kind:'user',id:1,text:'Test'},
  {kind:'assistant',id:2,text:'```typescript\n' + code + '```',thinking:''},
  {kind:'tool',name:'MultiEdit',callId:'multi',id:3,ok:true,result:'ok',input:{file_path:file,edits:[
    {old_string:'a\nb\nc',new_string:'a\nd\ne\nc'},
    {old_string:'x',new_string:''}
  ]}},
  {kind:'tool',name:'Write',id:4,callId:'write',ok:true,result:'ok',input:{file_path:file,content:code.repeat(5)}},
  {kind:'tool',name:'Edit',id:5,callId:'failed',ok:false,result:'failed',input:{file_path:file,old_string:'x',new_string:'y'}}
]
let saved, copied, opened
dialog.showSaveDialog = async (_w,options) => {
  saved = path.join(dir,options.defaultPath)
  return {filePath:saved,canceled:false}
}
shell.openPath = async p => {opened=p; return ''}
app.once('browser-window-created',(_,win)=>{
  const wc=win.webContents
  for(const [channel,result] of Object.entries({
    'sessions:list':{projects:[{name:'Example',cwd:root,sessions:[session],lastModified:2}],total:1,hasMore:false},
    'sessions:messages':sample
  })) {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel,()=>result)
  }
  ipcMain.removeHandler('app:copyText')
  ipcMain.handle('app:copyText',(_,text)=>{copied=text})
  wc.once('did-finish-load',async()=>{
    const run=fn=>wc.executeJavaScript('('+fn+')()')
    const waitFor=async(check,timeout=3000)=>{
      const start=Date.now()
      let last
      while(Date.now()-start<timeout){
        try{if(await check())return}catch(err){last=err}
        await wait(50)
      }
      throw last||new Error('Timed out waiting for rendered UI')
    }
    try {
      await wait(950)
      await run(()=>{window.q=s=>document.querySelector(s);window.qa=s=>[...document.querySelectorAll(s)];q('.session-main').click()})
      await wait(550)
      assert.equal(await run(()=>qa('.numbered.folded .source-line').length),58)
      await run(()=>{q('.code-copy').click();q('.code-save').click();q('.show-code').click()})
      await wait(250)
      assert.equal(copied,code)
      assert.equal(path.extname(saved),'.ts')
      assert.equal(fs.readFileSync(saved,'utf8'),code)
      await run(()=>{q('.code-block').scrollIntoView();q('.messages').scrollTop+=310})
      await wait(200)
      const gap=await run(()=>q('.code-head').getBoundingClientRect().top-q('.messages').getBoundingClientRect().top-parseFloat(getComputedStyle(q('.messages')).paddingTop))
      const crop=await run(()=>{const r=q('.code-head').getBoundingClientRect();return {x:Math.floor(r.left),y:Math.floor(r.top),width:Math.round(r.width),height:164}})
      fs.writeFileSync(path.join(dir,'toolbar.png'),(await wc.capturePage(crop)).toPNG())
      assert.ok(Math.abs(gap)<2,'sticky header gap '+gap)
      await run(()=>{const btns=qa('.code-head button');btns[0].click();btns[1].click()})
      await wait(150)
      assert.ok(await run(()=>!!q('.wrapped:not(.numbered)') && q('pre').scrollWidth<=q('pre').clientWidth+1))
      await run(()=>q('.code-full').click())
      await wait(180)
      assert.equal(await run(()=>q('.code-dialog[open] pre').textContent),code)
      await run(()=>q('.code-dialog .code-full').click())
      await wait(180)
      await run(()=>q('.run-toggle').click())
      await waitFor(()=>run(()=>{
        const rows=qa('.run-steps .row.tool')
        return rows.length===3&&rows.every(row=>!!row.querySelector('.tool-head'))
      }))
      await run(()=>qa('.run-steps .tool-head').forEach(b=>b.click()))
      await waitFor(()=>run(()=>{
        const rows=qa('.run-steps .row.tool')
        return rows.length===3&&rows.every(row=>!!row.querySelector('.tool-body .file-change'))
      }))
      await wait(300)
      assert.equal(await run(()=>q('.tool-head .change-count').textContent),'+2 −2')
      assert.ok(await run(()=>q('[data-call-id="write"] .file-change').textContent.includes('无原文')))
      assert.ok(await run(()=>q('[data-call-id="failed"] .file-change').textContent.includes('未应用')))
      await run(()=>{q('.diff-more').click();q('.source-path').click();q('.diff-switch button:last-child').click()})
      await wait(280)
      assert.equal(opened,file)
      assert.equal(await run(()=>qa('[data-call-id="write"] .diff-line').length),290)
      assert.equal(await run(()=>qa('.diff-pair .add').length),2)
      assert.equal(fs.readFileSync(file,'utf8'),'NOT A HISTORICAL VERSION')
      console.log('Developer UI checks passed')
      app.exit(0)
    } catch (err) {
      console.error(String(err).slice(0,300),err.stack.split('\n').find(l=>l.includes(__filename)))
      app.exit(1)
    }
  })
})
import('../out/main/index.js')
