// Phase 1 UI acceptance test (isolated, synthetic data only).
//
// Prerequisites:
//   1. All Phase 1 changes are merged and the project is built: npm run build
//   2. Run with the local Electron binary:
//        .\node_modules\.bin\electron.cmd scripts\test-phase1-ui.cjs
//
// This script does NOT import out/main, does NOT touch ~/.claude, does NOT start an
// agent, and does NOT make network/model requests. It serves the built renderer from
// a loopback-only HTTP server, injects a mocked window.cc, and drives a hidden local
// Electron window with synthetic fixtures in a temporary userData profile.
//
// Covered checks:
//   - External append sync updates the open session while preserving the composer draft.
//   - Ctrl+K finds a term that appears in two messages and locates the second occurrence
//     by messageUuid (highlight + viewport), not the first occurrence.

const { app, BrowserWindow } = require('electron')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const { setTimeout: wait } = require('node:timers/promises')

const root = path.resolve(__dirname, '..')
const rendererDir = path.join(root, 'out', 'renderer')
const indexPath = path.join(rendererDir, 'index.html')

if (!fs.existsSync(indexPath)) {
  console.error('Missing out/renderer/index.html. Run `npm run build` first.')
  process.exit(1)
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ccgo-phase1-ui-'))
app.setPath('userData', profile)

const fixtureCwd = path.join(os.tmpdir(), 'ccgo-phase1-synthetic-project')
const query = 'needle'
const firstUuid = 'uuid-first'
const secondUuid = 'uuid-second'
const firstMarker = 'first-hit-marker'
const secondMarker = 'second-hit-marker'
const draft = '草稿保留 DRAFT-KEEP-801'
const appendUserMarker = 'EXT_APPEND_USER'
const appendAssistantMarker = 'EXT_APPEND_REPLY'

function buildFixture() {
  const messages = []
  let id = 1
  const push = (kind, text, uuid, extra = {}) => {
    messages.push({ kind, id: id++, text, uuid, ...(kind === 'assistant' ? { thinking: '' } : {}), ...extra })
  }

  push('user', `${firstMarker} ${query} alpha`, firstUuid)
  for (let i = 1; i <= 4; i++) {
    push('user', `filler-before user ${i}`, `uuid-before-u-${i}`)
    push('assistant', `filler-before assistant ${i}\n\nsecond line ${i}`, `uuid-before-a-${i}`)
  }
  push('assistant', `${secondMarker} ${query} omega`, secondUuid)
  for (let i = 1; i <= 14; i++) {
    push('user', `filler-after user ${i}`, `uuid-after-u-${i}`)
    push('assistant', `filler-after assistant ${i}\n\nsecond line ${i}`, `uuid-after-a-${i}`)
  }

  const settings = {
    theme: 'dark',
    notifications: false,
    minimizeToTray: false,
    pinnedProjects: [],
    pinnedSessions: [],
    archivedProjects: [],
    projectAliases: {},
    showArchived: false,
    projectSort: 'recent',
    showEmptyProjects: false,
    sidebarWidth: 268,
    compactSessions: true,
    showThinking: true,
    sendKey: 'enter',
    language: 'zh-CN',
    autoCheckUpdates: false,
    modelContextWindows: {}
  }

  const model = {
    model: 'phase1-mock-model',
    label: 'Phase 1 Mock Model',
    source: 'modelPicker',
    contextWindow: 200000
  }

  const session = {
    sessionId: 'phase1-session',
    title: 'Phase 1 Synthetic Session',
    cwd: fixtureCwd,
    lastModified: Date.now()
  }

  return {
    platform: process.platform,
    query,
    firstUuid,
    secondUuid,
    firstMarker,
    secondMarker,
    draft,
    appendUserMarker,
    appendAssistantMarker,
    messages,
    appendedItems: [
      { kind: 'user', id: 9001, text: `external append user ${appendUserMarker}`, uuid: 'uuid-append-user' },
      { kind: 'assistant', id: 9002, text: `external append assistant ${appendAssistantMarker}`, thinking: '', uuid: 'uuid-append-assistant' }
    ],
    session,
    settings,
    preflight: {
      at: new Date().toISOString(),
      claudeHome: path.join(fixtureCwd, 'synthetic-claude-home'),
      settings: {
        configPath: path.join(fixtureCwd, 'synthetic-settings.json'),
        exists: true,
        model: model.model,
        effortLevel: 'high',
        authTokenPresent: false,
        envKeys: [],
        modelPicker: [model],
        envModels: [],
        modelCapabilities: {}
      },
      auth: { loggedIn: true },
      cli: { bundledCliVersion: '0.0.0-mock' },
      models: [model],
      appVersion: '0.0.0-phase1',
      userData: path.join(fixtureCwd, 'synthetic-user-data')
    },
    list: {
      projects: [{ name: 'Phase 1 Synthetic', cwd: fixtureCwd, sessions: [session], lastModified: session.lastModified }],
      total: 1,
      limit: 300,
      offset: 0,
      hasMore: false
    },
    // A single aggregated session hit whose messageUuid points to the *second*
    // occurrence, even though the same word also appears in the first message.
    searchHits: [
      {
        sessionId: session.sessionId,
        snippet: `${secondMarker} ${query} omega`,
        count: 2,
        messageUuid: secondUuid,
        role: 'assistant',
        timestamp: '2026-01-01T00:00:02.000Z',
        score: 2
      }
    ],
    diagnostics: {
      at: new Date().toISOString(),
      appVersion: '0.0.0-phase1',
      electron: 'mock',
      chrome: 'mock',
      node: 'mock',
      platform: process.platform,
      claudeHome: path.join(fixtureCwd, 'synthetic-claude-home'),
      settingsPath: path.join(fixtureCwd, 'synthetic-settings.json'),
      sessionId: '',
      stderr: [],
      apiErrors: [],
      events: []
    }
  }
}

function installMock(fixture) {
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))
  const listeners = {
    agent: new Set(),
    permission: new Set(),
    sessions: new Set(),
    menu: new Set(),
    update: new Set(),
    synced: new Set(),
    maximized: new Set()
  }
  const calls = {
    watchSession: [],
    loadMessages: [],
    searchSessions: [],
    startAgent: [],
    sendPrompt: [],
    unknown: []
  }
  let settings = clone(fixture.settings)
  let messages = clone(fixture.messages)
  let lastWatchRef = null

  const subscribe = (set) => (cb) => {
    set.add(cb)
    return () => set.delete(cb)
  }

  const api = {
    platform: fixture.platform,
    getPreflight: async () => clone(fixture.preflight),
    getSettings: async () => clone(settings),
    setSettings: async (patch) => {
      settings = { ...settings, ...clone(patch || {}) }
      return clone(settings)
    },
    listSessions: async () => clone(fixture.list),
    searchSessions: async (q) => {
      calls.searchSessions.push(q)
      return clone(fixture.searchHits)
    },
    saveCode: async () => false,
    openSource: async () => ({ ok: true }),
    saveConversation: async () => null,
    loadMessages: async (ref) => {
      calls.loadMessages.push(clone(ref))
      return clone(messages)
    },
    loadUsage: async () => ({}),
    loadUsageScopes: async () => ({}),
    watchSession: async (ref) => {
      const next = ref ? { sessionId: ref.sessionId, dir: ref.dir, token: ref.token } : null
      calls.watchSession.push(clone(next))
      lastWatchRef = clone(next)
    },
    onSessionSynced: subscribe(listeners.synced),
    renameSession: async () => ({ ok: true }),
    forkSession: async () => ({ ok: false, error: 'mock fork disabled' }),
    setArchived: async () => ({ ok: true }),
    bulkSetArchived: async () => ({ ok: true, done: 0, failed: [] }),
    bulkDelete: async () => ({ ok: true, done: 0, failed: [], skipped: [] }),
    deleteSession: async () => ({ ok: true }),
    deleteProject: async () => ({ ok: true }),
    deletedSessions: async () => [],
    restoreDeletedSession: async () => ({ ok: true }),
    registryBackups: async () => [],
    previewRegistry: async () => ({}),
    restoreRegistry: async () => 'mock',
    scanProjects: async () => ({}),
    cleanProjects: async () => 'mock',
    openRecord: async () => 'mock',
    openPath: async () => ({ ok: true }),
    copyText: async () => {},
    onSessionsChanged: subscribe(listeners.sessions),
    startAgent: async (input) => {
      calls.startAgent.push(clone(input))
      return { ok: false, error: 'mock agent disabled' }
    },
    sendPrompt: async (input) => {
      calls.sendPrompt.push(clone(input))
      return { ok: false, error: 'mock agent disabled' }
    },
    interrupt: async () => {},
    stopAgent: async () => {},
    setPermissionMode: async () => ({ ok: true }),
    setModel: async () => ({ ok: true }),
    setEffort: async () => ({ ok: true }),
    searchFiles: async () => [],
    pickDirectory: async () => null,
    pickAttachments: async () => [],
    answerPermission: async () => {},
    onAgentEvent: subscribe(listeners.agent),
    onPermissionRequest: subscribe(listeners.permission),
    listSubagents: async () => [],
    loadSubagentMessages: async () => [],
    windowControl: async () => ({ maximized: false }),
    onWindowMaximized: subscribe(listeners.maximized),
    notify: async () => {},
    getDiagnostics: async () => clone(fixture.diagnostics),
    clearDiagnostics: async () => {},
    openExternal: async () => {},
    getUpdateState: async () => ({ status: 'idle', currentVersion: '0.0.0-phase1' }),
    checkForUpdates: async () => {},
    downloadUpdate: async () => {},
    installUpdate: async () => {},
    onUpdateState: subscribe(listeners.update),
    onMenuAction: subscribe(listeners.menu)
  }

  window.cc = new Proxy(api, {
    get(target, prop) {
      if (prop in target) return target[prop]
      if (typeof prop === 'string') {
        return async (...args) => {
          calls.unknown.push({ method: prop, argCount: args.length })
          return null
        }
      }
      return undefined
    }
  })

  window.__phase1 = {
    calls,
    listenerCounts: () => ({
      synced: listeners.synced.size,
      sessions: listeners.sessions.size,
      agent: listeners.agent.size
    }),
    lastWatchRef: () => clone(lastWatchRef),
    emitSessionSynced(event) {
      const ev = clone(event)
      if (ev.mode === 'snapshot') messages = clone(ev.items)
      else if (ev.mode === 'append' && Array.isArray(ev.items)) messages.push(...clone(ev.items))
      let delivered = 0
      for (const cb of listeners.synced) {
        delivered++
        try {
          cb(clone(ev))
        } catch (err) {
          console.error(err)
        }
      }
      return delivered
    },
    emitSessionsChanged() {
      for (const cb of listeners.sessions) {
        try {
          cb()
        } catch {
          /* ignore */
        }
      }
    }
  }
}

function startServer(fixture) {
  const mockSource = `(${installMock.toString()})(${JSON.stringify(fixture)});`
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.ico': 'image/x-icon',
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf'
  }

  const server = http.createServer((req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1')
    if (url.pathname === '/__phase1_mock.js') {
      res.writeHead(200, { 'content-type': types['.js'], 'cache-control': 'no-store' })
      res.end(mockSource)
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = fs.readFileSync(indexPath, 'utf8')
      const injected = html.replace(/<head([^>]*)>/i, '<head$1><script src="/__phase1_mock.js"></script>')
      res.writeHead(200, { 'content-type': types['.html'], 'cache-control': 'no-store' })
      res.end(injected)
      return
    }
    let relative
    try {
      relative = decodeURIComponent(url.pathname).replace(/^\/+/, '')
    } catch {
      res.writeHead(400).end('bad path')
      return
    }
    const target = path.resolve(rendererDir, relative)
    if (target !== rendererDir && !target.startsWith(rendererDir + path.sep)) {
      res.writeHead(403).end('forbidden')
      return
    }
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
      res.writeHead(404).end('not found')
      return
    }
    res.writeHead(200, {
      'content-type': types[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-store'
    })
    res.end(fs.readFileSync(target))
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      resolve({ server, url: `http://127.0.0.1:${address.port}/` })
    })
  })
}

async function main() {
  const fixture = buildFixture()
  const { server, url } = await startServer(fixture)
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 820,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  const wc = win.webContents
  const run = (fn, ...args) =>
    wc.executeJavaScript(`(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(',')})`)

  async function waitFor(check, label, timeoutMs = 8000) {
    const deadline = Date.now() + timeoutMs
    let lastValue
    let lastError
    while (Date.now() < deadline) {
      try {
        lastValue = await check()
        if (lastValue) return lastValue
      } catch (err) {
        lastError = err
      }
      await wait(50)
    }
    const detail = lastError ? `: ${lastError.message}` : `; last=${JSON.stringify(lastValue)}`
    throw new Error(`Timed out waiting for ${label}${detail}`)
  }

  try {
    await win.loadURL(url)

    // 1. Boot with the synthetic session list and open the session.
    await waitFor(
      () => run(() => {
        const row = document.querySelector('.session-main')
        if (!row) return false
        row.click()
        return true
      }),
      'synthetic session row'
    )
    await waitFor(
      () => run((uuid) => {
        const row = document.querySelector(`.thread .row[data-message-uuid="${uuid}"]`)
        if (!row) return false
        return document.querySelectorAll('.thread .row.user, .thread .row.assistant').length >= 20
      }, secondUuid),
      'initial synthetic messages'
    )
    await wait(450) // let the reading position settle at the bottom

    // 2. External append must update the open session and keep the draft untouched.
    await run((value) => {
      const el = document.querySelector('.composer-input')
      if (!el) throw new Error('composer input not found')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, draft)
    await waitFor(
      () => run((value) => document.querySelector('.composer-input')?.value === value, draft),
      'composer draft input'
    )
    const beforeAppend = await run(() =>
      document.querySelectorAll('.thread .row.user, .thread .row.assistant').length
    )

    const watchRef = await waitFor(
      () => run((sessionId) => {
        const ref = window.__phase1.lastWatchRef()
        const counts = window.__phase1.listenerCounts()
        return ref && ref.sessionId === sessionId && counts.synced > 0 ? ref : false
      }, fixture.session.sessionId),
      'watchSession + onSessionSynced registration'
    )
    const syncEvent = {
      sessionId: fixture.session.sessionId,
      mode: 'append',
      items: fixture.appendedItems,
      incremental: true,
      fileSize: 4096
    }
    if (watchRef.token !== undefined) syncEvent.token = watchRef.token

    const delivered = await run((event) => {
      return window.__phase1.emitSessionSynced(event)
    }, syncEvent)
    assert.ok(delivered > 0, 'onSessionSynced listener should receive the append event')

    await waitFor(
      () => run(({ userMarker, assistantMarker, userUuid, assistantUuid }) => {
        const rows = [...document.querySelectorAll('.thread .row')]
        const user = rows.find((r) => r.getAttribute('data-message-uuid') === userUuid)
        const assistant = rows.find((r) => r.getAttribute('data-message-uuid') === assistantUuid)
        const text = document.querySelector('.thread')?.textContent || ''
        return (
          !!user &&
          !!assistant &&
          text.includes(userMarker) &&
          text.includes(assistantMarker)
        )
      }, {
        userMarker: appendUserMarker,
        assistantMarker: appendAssistantMarker,
        userUuid: 'uuid-append-user',
        assistantUuid: 'uuid-append-assistant'
      }),
      'externally appended rows'
    )

    const appendResult = await run(({ sessionId, expectedDraft, expectedBefore }) => {
      const rows = document.querySelectorAll('.thread .row.user, .thread .row.assistant').length
      const value = document.querySelector('.composer-input')?.value
      const stored = localStorage.getItem('cc-go.draft:' + sessionId)
      return { rows, value, stored, expectedDraft, expectedBefore }
    }, { sessionId: fixture.session.sessionId, expectedDraft: draft, expectedBefore: beforeAppend })
    assert.ok(
      appendResult.rows >= appendResult.expectedBefore + 2,
      `append should add rows (before=${appendResult.expectedBefore}, after=${appendResult.rows})`
    )
    assert.equal(appendResult.value, draft, 'external append must preserve the composer draft')
    assert.equal(appendResult.stored, draft, 'external append must preserve the saved draft')

    // 3. Ctrl+K: the query occurs twice, the hit points to the second message by
    //    messageUuid, and the app must locate/highlight the second occurrence.
    const beforeSearch = await run(({ secondUuid, firstUuid }) => {
      const box = document.querySelector('.messages')
      const second = document.querySelector(`.thread .row[data-message-uuid="${secondUuid}"]`)
      if (!box || !second) return null
      const br = box.getBoundingClientRect()
      const rr = second.getBoundingClientRect()
      return {
        secondVisible: rr.bottom > br.top + 1 && rr.top < br.bottom - 1,
        scrollTop: box.scrollTop,
        firstExists: !!document.querySelector(`.thread .row[data-message-uuid="${firstUuid}"]`)
      }
    }, { secondUuid, firstUuid })
    assert.ok(beforeSearch && beforeSearch.firstExists, 'both duplicate-term messages should exist')
    assert.equal(beforeSearch.secondVisible, false, 'fixture should start below the second occurrence')

    await run(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: 'k',
        code: 'KeyK',
        ctrlKey: true,
        bubbles: true,
        cancelable: true
      }))
    })
    await waitFor(() => run(() => !!document.querySelector('.library')), 'Ctrl+K library dialog')

    await run((value) => {
      const el = document.querySelector('.library-input input')
      if (!el) throw new Error('library search input not found')
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, query)
    await waitFor(
      () => run((q) => {
        const searched = window.__phase1.calls.searchSessions.includes(q)
        const option = document.querySelector('.library-list [role="option"]')
        return searched && !!option
      }, query),
      'Ctrl+K search result'
    )

    const chosenOption = await run((value) => {
      const options = [...document.querySelectorAll('.library-list [role="option"]')]
      if (!options.length) return null
      const target =
        options.find((el) => el.getAttribute('data-message-uuid') === value.secondUuid) ||
        options.find((el) => (el.textContent || '').includes(value.secondMarker)) ||
        options[0]
      target.click()
      return target.textContent
    }, { secondUuid, secondMarker })
    assert.ok(chosenOption, 'a search result option should be clickable')

    await waitFor(
      () => run((q) => {
        const find = document.querySelector('.thread-find')
        return !!find && find.querySelector('input')?.value === q
      }, query),
      'in-thread search opened with the query'
    )

    const inspectLocate = (args) => {
      const rows = [...document.querySelectorAll('.thread .row.user, .thread .row.assistant')]
      const second = rows.find((r) => r.getAttribute('data-message-uuid') === args.secondUuid)
      const first = rows.find((r) => r.getAttribute('data-message-uuid') === args.firstUuid)
      const box = document.querySelector('.messages')
      const find = document.querySelector('.thread-find')
      const highlight = CSS.highlights ? CSS.highlights.get('cc-current') : null
      let current = []
      let highlightError = null
      if (highlight) {
        try {
          for (const range of highlight) {
            const start = range.startContainer
            const el = start.nodeType === 3 ? start.parentElement : start
            const row = el && el.closest ? el.closest('.row') : null
            current.push({
              rowUuid: row ? row.getAttribute('data-message-uuid') : null,
              rowText: row ? (row.textContent || '').slice(0, 120) : '',
              text: range.toString()
            })
          }
        } catch (err) {
          highlightError = String(err)
        }
      }
      let secondVisible = false
      let centered = false
      let scrollTop = null
      if (box && second) {
        const br = box.getBoundingClientRect()
        const rr = second.getBoundingClientRect()
        secondVisible = rr.bottom > br.top + 1 && rr.top < br.bottom - 1
        const mid = (rr.top + rr.bottom) / 2
        const bmid = (br.top + br.bottom) / 2
        centered = Math.abs(mid - bmid) <= br.height / 2 + 2
        scrollTop = box.scrollTop
      }
      return {
        findOpen: !!find,
        findInput: find ? find.querySelector('input')?.value : null,
        counter: find ? find.querySelector('span')?.textContent : null,
        highlightPresent: !!highlight,
        highlightError,
        current,
        firstUuid: args.firstUuid,
        secondUuid: args.secondUuid,
        secondExists: !!second,
        secondVisible,
        centered,
        scrollTop
      }
    }

    const located = await waitFor(
      async () => {
        const state = await run(inspectLocate, { firstUuid, secondUuid })
        const targetIsSecond =
          state.current.length > 0 &&
          state.current.every((hit) => hit.rowUuid === secondUuid || hit.rowText.includes(secondMarker))
        return state.findOpen && targetIsSecond && state.secondVisible ? state : false
      },
      'Ctrl+K locate second occurrence by messageUuid'
    )

    assert.equal(located.findInput, query, 'find input should keep the query')
    assert.ok(located.current.length > 0, 'the current match highlight should exist')
    assert.ok(
      located.current.every((hit) => hit.rowUuid === secondUuid || hit.rowText.includes(secondMarker)),
      `current highlight should be inside the second message, got ${JSON.stringify(located.current)}`
    )
    assert.ok(
      located.current.every((hit) => hit.rowUuid !== firstUuid && !hit.rowText.includes(firstMarker)),
      'current highlight must not be inside the first occurrence'
    )
    assert.ok(located.scrollTop !== beforeSearch.scrollTop || located.centered, 'second occurrence should be scrolled into view')
    assert.ok(located.secondVisible, 'second occurrence row should be visible after locating')

    // Guard: this acceptance run must never start or message a real agent.
    const calls = await run(() => ({
      startAgent: window.__phase1.calls.startAgent.length,
      sendPrompt: window.__phase1.calls.sendPrompt.length
    }))
    assert.equal(calls.startAgent, 0, 'test must not start a real agent')
    assert.equal(calls.sendPrompt, 0, 'test must not send a real prompt')

    console.log('Phase 1 UI checks passed')
  } finally {
    server.close()
    win.destroy()
  }
}

app.whenReady().then(async () => {
  let code = 0
  try {
    await main()
  } catch (err) {
    console.error(String(err && err.message ? err.message : err).slice(0, 500))
    if (err && err.stack) {
      const line = err.stack.split('\n').find((l) => l.includes(__filename))
      if (line) console.error(line.trim())
    }
    code = 1
  } finally {
    try {
      fs.rmSync(profile, { recursive: true, force: true })
    } catch {
      /* temp profile cleanup is best-effort; Chromium may still hold a lock */
    }
    app.exit(code)
  }
})
