// Electron integration test. No live SDK requests or user session writes.
const {app,ipcMain}=require('electron')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const root=path.resolve(__dirname,'..')
app.setAppPath(root)
app.setPath('userData',fs.mkdtempSync(path.join(root,'out','tasks-')))
const temp=app.getPath('userData')
process.env.USERPROFILE=process.env.HOME=temp
process.env.CLAUDE_CONFIG_DIR=path.join(temp,'.claude')
const dir=path.join(temp,'.claude','projects',root.replace(/[^A-Za-z0-9]/g,'-'))
fs.mkdirSync(dir,{recursive:true})
const {randomUUID}=require('node:crypto')
const id=randomUUID()
let parentUuid=null
const rows=['first','answer','second','old'].map((content,i)=>{
  const type=i%2?'assistant':'user'
  const row={sessionId:id,cwd:root,parentUuid,uuid:randomUUID(),type,timestamp:new Date().toISOString(),
    message:{role:type,content:[{type:'text',text:content}],id:randomUUID(),stop_reason:'end_turn'}}
  parentUuid=row.uuid
  return JSON.stringify(row)
}).join('\n')+'\n'
const original=path.join(dir,id+'.jsonl')
fs.writeFileSync(original,rows)
const sent=[],starts=[]
const session={title:'Queue',sessionId:id,cwd:root,lastModified:42}
let reject=false, interrupted=false
app.once('browser-window-created',(_,win)=>{
  const wc=win.webContents
  for(const [key,fn] of Object.entries({
    'sessions:list':()=>({projects:[{name:'QA',cwd:root,lastModified:42,sessions:[session]}],total:1,hasMore:false}),
    
    'agent:start':(_,x)=>{starts.push(x.resume);return {ok:true}},
    'agent:stop':()=>{},
    'agent:send':(_,x)=>{if(reject)return {ok:false,error:'offline'};sent.push(x);return {ok:true}},
    'agent:interrupt':()=>{interrupted=true},
    'dialog:pickAttachments':()=>[{name:'a.pdf',mediaType:'application/pdf',data:'AQ=='}]
  })) {
    ipcMain.removeHandler(key)
    ipcMain.handle(key,fn)
  }
  wc.once('did-finish-load',async()=>{
    const run=async fn=>{
      const value=await wc.executeJavaScript('('+fn+')()')
      await wait(110)
      return value
    }
    const finish=async(isError=false)=>{
      wc.send('agent:event',{type:'result',isError,subtype:isError?'error':'success',durationMs:1200,outputTokens:24})
      await wait(200)
    }
    try {
      await wait(980)
      await run(()=>{
        window.confirm=()=>true
        window.q=s=>document.querySelector(s)
        window.set=(s,v)=>{
          const el=q(s)
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,v)
          el.dispatchEvent(new Event('input',{bubbles:true}))
        }
        window.send=v=>{set('.composer-input',v);q('.send-btn').click()}
        q('.session-main').click()
      })
      await wait(450)
      await run(()=>document.querySelectorAll('.user .branch-action')[1].click())
      await run(()=>set('.branch-editor textarea','revised'))
      await run(()=>q('.branch-editor footer button:last-child').click())
      await wait(900)
      assert.equal(await run(()=>q('.branch-editor')?.innerText),undefined)
      assert.equal(sent[0]?.text,'revised')
      assert.ok(starts[0]&&starts[0]!==id)
      assert.deepEqual(await run(()=>[...document.querySelectorAll('.row.user .bubble')].map(b=>b.textContent)),['first','revised'])
      await finish()
      await run(()=>q('.branch-nav button').click())
      await wait(500)
      await run(()=>q('.assistant .branch-action').click())
      await run(()=>q('.branch-editor footer button:last-child').click())
      await wait(600)
      assert.equal(sent[1]?.text,'first')
      assert.ok(fs.existsSync(path.join(dir,starts[0]+'.jsonl')))
      assert.equal(starts[1],undefined)
      assert.equal(fs.readFileSync(original,'utf8'),rows)
      console.log('Branch checks passed')
      app.exit(0)
    } catch(err){console.error(err);app.exit(1)}
  })
})
import('../out/main/index.js')
