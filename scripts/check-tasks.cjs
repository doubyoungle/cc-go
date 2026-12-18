// Electron integration test. No live SDK requests or user session writes.
const {app,ipcMain}=require('electron')
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
const {setTimeout:wait}=require('node:timers/promises')
const root=path.resolve(__dirname,'..')
app.setAppPath(root)
app.setPath('userData',fs.mkdtempSync(path.join(root,'out','tasks-')))
const sent=[]
const session={title:'Queue',sessionId:'qa',cwd:root,lastModified:42}
let reject=false, interrupted=false
app.once('browser-window-created',(_,win)=>{
  const wc=win.webContents
  for(const [key,fn] of Object.entries({
    'sessions:list':()=>({projects:[{name:'QA',cwd:root,lastModified:42,sessions:[session]}],total:1,hasMore:false}),
    'sessions:messages':()=>[],
    'agent:start':(_,x)=>{assert.equal(x.resume,'qa');return {ok:true}},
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
      await run(()=>send('first'))
      await run(()=>q('[aria-label="附加附件"]').click())
      await run(()=>send('second'))
      await run(()=>send('third'))
      await run(()=>send('discard'))
      assert.deepEqual(sent.map(x=>x.text),['first'])
      await run(()=>q('.queue-entry:last-child [title="移除等待消息"]').click())
      await run(()=>q('[title="下移"]').click())
      assert.match(await run(()=>q('.queue-text').textContent),/third/)
      await run(()=>{
        const dataTransfer=new DataTransfer()
        q('.queue-grip').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer}))
        q('.queue-entry:last-child').dispatchEvent(new DragEvent('drop',{bubbles:true,dataTransfer}))
      })
      assert.match(await run(()=>q('.queue-text').textContent),/second/)
      await run(()=>q('.queue-line button:nth-last-child(2)').click())
      await finish()
      assert.equal(sent.length,1)
      await run(()=>set('.queue-edit textarea','edited'))
      await run(()=>q('.queue-edit button:last-child').click())
      assert.equal(sent[1].text,'edited')
      assert.equal(sent[1].attachments[0].name,'a.pdf')
      await finish(true)
      assert.equal(sent.length,2)
      await run(()=>q('.queue-pause').click())
      assert.equal(sent[2].text,'third')
      await run(()=>send('fourth'))
      await run(()=>q('.composer-icon.stop').click())
      assert.ok(interrupted)
      await finish()
      assert.equal(sent.length,3)
      assert.match(await run(()=>q('.turn-summary:last-of-type')?.parentElement.textContent),/已中断/)
      reject=true
      await run(()=>q('.queue-pause').click())
      assert.match(await run(()=>q('.queue-entry .bad').textContent),/offline/)
      reject=false
      await run(()=>q('.queue-pause').click())
      await run(()=>send('clear'))
      await run(()=>q('.queue-head button:last-child').click())
      await finish()
      assert.deepEqual(sent.map(x=>x.text),['first','edited','third','fourth'])
      assert.equal(await run(()=>!!q('.prompt-queue')),false)
      console.log('Task queue and result checks passed')
      app.exit(0)
    } catch(err){ console.error(err);app.exit(1) }
  })
})
import('../out/main/index.js')
