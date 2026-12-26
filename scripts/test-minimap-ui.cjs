// Production renderer + isolated mock, never imports the main process or SDK.
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const { app, BrowserWindow } = require('electron')
const source = fs.readFileSync(path.join(__dirname, 'test-phase2-ui.cjs'), 'utf8')
const { startServer, buildFixture, profile, outDir } = Function('require', '__dirname',
  source.slice(0, source.indexOf('async function main()')) +
  '\nreturn {startServer,buildFixture,profile,outDir}')(require, __dirname)

function syntheticThread() {
  const fixture = buildFixture()
  const topics = ['配置文件位置', '权限与审批', '多窗口隔离', '会话增量同步', '搜索索引', '分支与恢复', '缓存管理', '测试结果']
  fixture.messages = topics.flatMap((topic, index) => {
    const id = index * 10 + 1
    return [
      {kind:'user', id, uuid:'user-' + index, text:'请说明' + topic + '，并给出具体示例。'},
      {kind:'tool', id:id+1, callId:'read-' + index, name:'Read', input:{file_path:'config.ts'}, result:'ok', ok:true},
      {kind:'assistant', id:id+2, uuid:'answer-' + index, thinking:'hidden-thought',
        text:'# ' + topic + '\n\n以下为演示数据。\n\n## 操作步骤\n\n' +
          Array.from({length:8}, (_,i) => (i+1) + '. 核对本地设置与运行状态。').join('\n') +
          '\n\n### 验证方式\n\n请检查操作结果。'}
    ]
  })
  fixture.session.title = '会话管理说明'
  return fixture
}

async function main() {
  const {server, url} = await startServer(syntheticThread())
  const win = new BrowserWindow({show:false, width:1280, height:840, useContentSize:true,
    webPreferences:{sandbox:true, contextIsolation:true, offscreen:true, backgroundThrottling:false}})
  const wc = win.webContents
  const run = js => wc.executeJavaScript(js)
  const q = selector => 'document.querySelector(' + JSON.stringify(selector) + ')'
  async function until(js) {
    for (let i = 0; i < 100; i++) {
      if (await run('Boolean(' + js + ')')) return
      await wait(60)
    }
    throw Error('Timed out: ' + js)
  }
  async function click(selector) {
    await until(q(selector))
    await run(q(selector) + '.click()')
  }
  async function hover(selector) {
    await until(q(selector))
    const pos = await run('(()=>{const r=' + q(selector) + '.getBoundingClientRect(); return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()')
    wc.sendInputEvent({type:'mouseMove', ...pos})
  }
  const rail = '.question-rail'
  const preview = '[data-minimap-preview-box]'
  const third = '[data-turn-index="2"]'
  const node = '[data-minimap-node-index="2"]'
  try {
    await win.loadURL(url)
    await click('.session-main')
    await until(q(node))
    await wait(500)
    const rect = s => run(q(s) + '.getBoundingClientRect().toJSON()')
    const r = await rect(rail)
    assert.ok(r.width > 0 && r.width <= 48 && r.right > (await run('innerWidth')) - 60)
    // DOM click() bypasses :active and misses displacement between press and release.
    const probes = []
    for (const location of ['center', 'left edge']) {
      const lock = await rect('.mm-lock')
      const pos = { x: Math.round(lock.left + (location === 'center' ? lock.width / 2 : 3)),
        y: Math.round(lock.top + lock.height / 2) }
      const measure = () => run(`(() => {
        const coords = selector => {
          const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect()
          return [x,y,width,height]
        }
        const button = document.querySelector('.mm-lock')
        return {lock: coords('.mm-lock'), chat: coords('.messages'), version: coords('.sidebar-version'),
          width: document.body.scrollWidth, hit: button.contains(document.elementFromPoint(${pos.x}, ${pos.y})),
          state: button.dataset.minimapLock, active:button.matches(':active')}
      })()`)
      wc.sendInputEvent({type:'mouseMove', ...pos})
      await wait(250)
      const before = await measure()
      wc.sendInputEvent({type:'mouseDown', button:'left', clickCount:1, ...pos})
      await wait(180)
      const down = await measure()
      wc.sendInputEvent({type:'mouseUp', button:'left', clickCount:1, ...pos})
      await wait(250)
      const after = await measure()
      console.log(location, JSON.stringify({before,down,after}))
      probes.push({before,down,after})
    }
    for (const {before,down,after} of probes) {
      assert.ok(before.hit && down.active && down.hit && after.hit)
      for (const key of ['lock','chat','version','width']) {
        assert.deepEqual(down[key],before[key],key + ' moved during press')
        assert.deepEqual(after[key],before[key],key + ' moved after release')
      }
      assert.equal(after.state,before.state === 'off' ? 'on' : 'off')
    }
    await hover(node)
    await until(q(preview))
    await until(q(third + ' .mm-user'))
    assert.equal(await run('document.querySelectorAll("[data-turn-index]").length'), 8)
    assert.match(await run(q(third+' .mm-number')+'.textContent'), /3/)
    assert.match(await run(q(third+' .mm-user')+'.textContent'), /多窗口隔离/)
    assert.match(await run(q(third+' .mm-entry[data-level="1"]')+'.textContent'), /多窗口隔离/)
    assert.ok(await run(q(third+' .mm-tools')+' !== null'))
    assert.ok(!(await run(q(preview)+'.textContent.includes("hidden-thought")')))
    await click(third + ' .mm-user')
    await until(q(node + '[data-minimap-node-active]'))
    const visible = selector => until('(()=>{const a='+q(selector)+'.getBoundingClientRect(), b='+q('.messages')+'.getBoundingClientRect(); return a.top >= b.top-2 && a.top < b.bottom})()')
    await visible('[data-message-uuid="user-2"]')
    wc.sendInputEvent({type:'mouseMove', x:50, y:50})
    await wait(450)
    await hover(node)
    await until(q(preview))
    await wait(400)
    wc.invalidate()
    await wait(180)
    const box = await rect(preview)
    const crop = {x:Math.floor(box.x)-12, y:Math.floor(box.y), width:Math.floor((await run('innerWidth'))-box.x)+12, height:Math.floor(box.height)}
    fs.mkdirSync(outDir, {recursive:true})
    fs.writeFileSync(path.join(outDir,'minimap.png'),(await wc.capturePage(crop)).toPNG())
    await click('[data-turn-index="5"] .mm-entry[data-level="1"]')
    await visible('[data-message-uuid="answer-5"] h1')
    await click('[data-minimap-lock="off"]')
    await until(q('[data-minimap-lock="on"]'))
    wc.sendInputEvent({type:'mouseMove', x:50, y:50})
    await wait(450)
    await hover(node)
    await wait(450)
    assert.equal(await run('!!'+q(preview)), false)
    await click('[data-minimap-lock="on"]')
    wc.sendInputEvent({type:'mouseMove', x:50, y:50})
    win.setContentSize(430,800)
    await wait(550)
    await hover(node)
    await until(q(preview))
    await wait(300)
    const narrow = await rect(preview)
    assert.ok(narrow.left >= 0 && narrow.right <= await run('innerWidth') && narrow.width > 120)
    assert.equal(await run('window.__phase2.calls.startAgent.length + window.__phase2.calls.sendPrompt.length'),0)
    console.log('Minimap UI checks passed')
  } finally {
    win.destroy()
    server.close()
  }
}
app.whenReady().then(main).then(()=>app.exit(0), err=>{ console.error(err); app.exit(1) })
app.on('will-quit',()=>{try{fs.rmSync(profile,{recursive:true,force:true})}catch{}})
