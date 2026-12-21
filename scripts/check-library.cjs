// Run after npm run build with electron scripts/check-library.cjs.
// Isolated profile, synthetic sessions and no model request.
const { app, ipcMain, dialog, BrowserWindow } = require('electron')
const fs = require('node:fs')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')
const root = path.resolve(__dirname, '..')
const profile = fs.mkdtempSync(path.join(root, 'out', 'library-'))
app.setPath('userData', profile)
app.setAppPath(root)
const output = path.join(profile, 'test.html')
dialog.showSaveDialog = async () => ({ filePath: output, canceled: false })
const s = { title: 'Offline test', sessionId: 'qa', lastModified: 42, cwd: root }
const fixture = [
  { kind:'user', id:1, text:'<script>bad()</script> password=MY_SECRET' },
  { kind:'assistant', id:2, text:'$x^2$\n\n```js\nconst answer = 42\n```', thinking:'PRIVATE_THOUGHT' },
  { kind:'tool', id:3, input:{ test:'PRIVATE_TOOL' }, name:'Read' }
]
app.once('browser-window-created', (_, win) => {
  const wc = win.webContents
  for (const [channel, value] of Object.entries({
    'sessions:list': { projects:[{ name:'Sample',cwd:root,sessions:[s],lastModified:42 }],total:1,hasMore:false },
    'sessions:messages': fixture,
    'sessions:searchAll': [{ sessionId: 'qa', snippet: 'answer = 42', count: 1 }]
  })) {
    ipcMain.removeHandler(channel)
    ipcMain.handle(channel, () => value)
  }
  wc.once('did-finish-load', async () => {
    const run = fn => wc.executeJavaScript('(' + fn + ')()')
    try {
      await wait(800)
      await run(() => document.querySelector('.session-kebab').click())
      await wait(120)
      await run(() => [...document.querySelectorAll('.session-menu button')].find(b => b.textContent.includes('HTML')).click())
      await wait(120)
      await run(() => document.querySelector('.export-dialog .primary').click())
      for (let i=0; i<40 && !fs.existsSync(output); i++) await wait(100)
      await wait(200)
      assert.equal(await run(() => document.querySelector('.export-dialog .bad')?.textContent || ''), '')
      const html = fs.readFileSync(output,'utf8')
      assert.doesNotMatch(html,/MY_SECRET|PRIVATE_THOUGHT|PRIVATE_TOOL|<script>bad|file:\/\//)
      assert.match(html,/data:font\/woff2/)
      const preview = new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false}})
      await preview.loadFile(output)
      assert.equal(await preview.webContents.executeJavaScript("!!document.querySelector('.katex') && !!document.querySelector('.code-copy') && !!document.querySelector('.hljs-keyword')"),true)
      preview.destroy()
      console.log('Offline HTML test passed')
      app.exit(0)
    } catch (error) {
      console.error(String(error).slice(0,250))
      app.exit(1)
    }
  })
})
import('../out/main/index.js')
