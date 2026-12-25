// Phase 2 UI acceptance test (isolated, synthetic data only).
//
// Prerequisites:
//   1. Phase 1 and Phase 2 changes are present and the project is built: npm run build
//   2. Run with the local Electron binary:
//        .\node_modules\.bin\electron.cmd scripts\test-phase2-ui.cjs
//
// This script does NOT import out/main, does NOT touch ~/.claude, does NOT start an
// agent, and does NOT make network/model requests. It serves the built renderer from
// a loopback-only HTTP server, injects a mocked window.cc, and drives a hidden local
// Electron window with synthetic fixtures in a temporary userData profile.
//
// Covered checks:
//   - Assistant body text is visible by default while completed tool activity is collapsed.
//   - Multiple consecutive tool groups keep native order relative to surrounding body text.
//   - [data-activity-summary] exposes a semantic summary and expands/collapses to tool details.
//   - Tool results can be expanded; failure state and error output remain visible.
//   - External append (new message) still renders, preserves the composer draft, and does
//     not force the long conversation back to the bottom while scrolled up.
//   - Long code blocks collapse by default; in-thread search unfolds and centers the target line.
//   - Narrow layout closes the sidebar via toggle, keeps .chat at least 90% of viewport width,
//     and keeps assistant body text readable after reopening and closing the sidebar.
//   - Narrow layout has no page-level horizontal overflow even with tools expanded.
//   - Saves review screenshots to out/test/phase2-wide.png and out/test/phase2-narrow.png.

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
const outDir = path.join(root, 'out', 'test')
const wideShotPath = path.join(outDir, 'phase2-wide.png')
const narrowShotPath = path.join(outDir, 'phase2-narrow.png')

if (!fs.existsSync(indexPath)) {
  console.error('Missing out/renderer/index.html. Run `npm run build` first.')
  process.exit(1)
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'ccgo-phase2-ui-'))
app.setPath('userData', profile)

const fixtureCwd = path.join(os.tmpdir(), 'ccgo-phase2-synthetic-project')
const longSyntheticPath =
  'C:\\synthetic\\phase2\\workspace\\packages\\acceptance-fixtures\\src\\deeply\\nested\\directories\\' +
  'a-very-long-synthetic-file-name-that-must-wrap-without-horizontal-overflow.synthetic.ts'

const markers = {
  userPrompt: 'PHASE2_USER_PROMPT',
  bodyIntro: 'PHASE2_BODY_INTRO',
  bodyMid1: 'PHASE2_BODY_MID_ONE',
  bodyMid2: 'PHASE2_BODY_MID_TWO',
  bodyFinal: 'PHASE2_BODY_FINAL',
  readAlpha: 'PHASE2_READ_ALPHA_OUTPUT',
  bashAlpha: 'PHASE2_BASH_ALPHA_OUTPUT',
  grepOmega: 'PHASE2_GREP_OMEGA_OUTPUT',
  editOmega: 'PHASE2_EDIT_OMEGA_OUTPUT',
  bashFail: 'PHASE2_BASH_FAIL_OUTPUT',
  readLog: 'PHASE2_READ_LOG_OUTPUT',
  appendUser: 'PHASE2_APPEND_USER_AFTER_SCROLL',
  appendAssistant: 'PHASE2_APPEND_ASSISTANT_AFTER_SCROLL',
  lastFiller: 'PHASE2_FILLER_ROW_18',
  codeFoldIntro: 'PHASE2_LONG_CODE_FOLD_INTRO',
  codeFoldTarget: 'PHASE2_LONG_CODE_SEARCH_TARGET_57'
}

const groups = [
  {
    key: 'group1',
    callIds: ['phase2-call-read-1', 'phase2-call-bash-1'],
    names: ['Read', 'Bash']
  },
  {
    key: 'group2',
    callIds: ['phase2-call-grep-1', 'phase2-call-edit-1'],
    names: ['Grep', 'Edit']
  },
  {
    key: 'group3',
    callIds: ['phase2-call-bash-fail-1', 'phase2-call-read-3'],
    names: ['Bash', 'Read']
  }
]

const toolSpecs = [
  {
    callId: 'phase2-call-read-1',
    name: 'Read',
    ok: true,
    resultMarker: markers.readAlpha,
    input: { file_path: longSyntheticPath },
    result: `${markers.readAlpha}\nexport const syntheticAlpha = 1`
  },
  {
    callId: 'phase2-call-bash-1',
    name: 'Bash',
    ok: true,
    resultMarker: markers.bashAlpha,
    input: { command: 'node scripts/synthetic-check.mjs --mode=alpha --target=phase2-fixture' },
    result: `${markers.bashAlpha}\nall synthetic checks passed`
  },
  {
    callId: 'phase2-call-grep-1',
    name: 'Grep',
    ok: true,
    resultMarker: markers.grepOmega,
    input: { pattern: 'SYNTH_OMEGA_TOKEN', path: 'C:\\synthetic\\phase2\\workspace\\src' },
    result: `${markers.grepOmega}\nsrc/omega.ts:12: const marker = "SYNTH_OMEGA_TOKEN"`
  },
  {
    callId: 'phase2-call-edit-1',
    name: 'Edit',
    ok: true,
    resultMarker: markers.editOmega,
    input: {
      file_path: 'C:\\synthetic\\phase2\\workspace\\src\\omega.ts',
      old_string: 'SYNTH_OMEGA_OLD',
      new_string: 'SYNTH_OMEGA_TOKEN'
    },
    result: `${markers.editOmega}\nThe file was updated successfully`
  },
  {
    callId: 'phase2-call-bash-fail-1',
    name: 'Bash',
    ok: false,
    resultMarker: markers.bashFail,
    input: { command: 'node scripts/synthetic-check.mjs --mode=fail --target=phase2-fixture' },
    result: `${markers.bashFail}\nError: synthetic check failed with exit code 1`
  },
  {
    callId: 'phase2-call-read-3',
    name: 'Read',
    ok: true,
    resultMarker: markers.readLog,
    input: { file_path: 'C:\\synthetic\\phase2\\workspace\\logs\\check-fail.log' },
    result: `${markers.readLog}\nsynthetic failure line`
  }
]

function buildFixture() {
  const messages = []
  let id = 1
  const pushUser = (text, uuid) => {
    messages.push({ kind: 'user', id: id++, text, uuid })
  }
  const pushAssistant = (text, uuid, thinking = '') => {
    messages.push({ kind: 'assistant', id: id++, text, thinking, uuid })
  }
  const pushTool = (spec) => {
    messages.push({
      kind: 'tool',
      id: id++,
      callId: spec.callId,
      name: spec.name,
      input: spec.input,
      result: spec.result,
      ok: spec.ok
    })
  }

  pushUser(`${markers.userPrompt}\n请检查合成记录：读取配置、运行校验，并说明失败原因。`, 'phase2-uuid-user-prompt')
  pushAssistant(
    `**${markers.bodyIntro}** 我会先读取合成配置并运行校验命令。\n\n` +
      `目标文件位于 \`${longSyntheticPath}\`，所有数据均为合成数据。`,
    'phase2-uuid-body-intro',
    '先确认读取与校验步骤。'
  )
  pushTool(toolSpecs[0])
  pushTool(toolSpecs[1])
  pushAssistant(
    `**${markers.bodyMid1}** 读取与校验完成，接下来搜索并更新目标文件中的合成标记。`,
    'phase2-uuid-body-mid1'
  )
  pushTool(toolSpecs[2])
  pushTool(toolSpecs[3])
  pushAssistant(
    `**${markers.bodyMid2}** 更新已完成，但校验出现失败，我会再读取一次日志定位原因。`,
    'phase2-uuid-body-mid2'
  )
  pushTool(toolSpecs[4])
  pushTool(toolSpecs[5])
  pushAssistant(
    `**${markers.bodyFinal}** 合成校验失败原因已定位到命令退出码 1。\n\n` +
      '- 成功步骤：读取配置、运行校验、搜索并更新文件。\n' +
      '- 失败步骤：第二次校验命令返回错误，后续读取仅用于定位日志。',
    'phase2-uuid-body-final',
    '汇总结果并说明失败。'
  )

  const longCodeLineCount = 64
  const longCodeTargetLine = 57
  const longCodeLines = Array.from({ length: longCodeLineCount }, (_, index) => {
    const line = index + 1
    if (line === longCodeTargetLine) return `// ${markers.codeFoldTarget}`
    return `const phase2CodeLine${String(line).padStart(2, '0')} = ${line}`
  })
  pushAssistant(
    `**${markers.codeFoldIntro}** 以下为用于验证折叠与查找定位的长合成代码块。\n\n` +
      ['```ts', ...longCodeLines, '```'].join('\n'),
    'phase2-uuid-long-code'
  )

  for (let i = 1; i <= 18; i++) {
    pushUser(`合成补充提问 ${i}：请继续核对第 ${i} 段合成记录。`, `phase2-uuid-filler-u-${i}`)
    pushAssistant(
      `合成补充回复 ${i}：第 ${i} 段核对完成，未发现额外异常。\n\n` +
        `这一段仅用于撑开长记录，验证上滚后收到新消息不会被强制拉到底部。${i === 18 ? ` ${markers.lastFiller}` : ''}`,
      `phase2-uuid-filler-a-${i}`
    )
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
    model: 'phase2-mock-model',
    label: 'Phase 2 Mock Model',
    source: 'modelPicker',
    contextWindow: 200000
  }

  const session = {
    sessionId: 'phase2-session',
    title: 'Phase 2 合成验收会话',
    cwd: fixtureCwd,
    lastModified: Date.now()
  }

  const draft = '草稿保留 PHASE2_DRAFT_901'

  return {
    platform: process.platform,
    markers,
    groups,
    toolSpecs,
    draft,
    bodyMarkers: [markers.bodyIntro, markers.bodyMid1, markers.bodyMid2, markers.bodyFinal],
    codeFold: {
      intro: markers.codeFoldIntro,
      target: markers.codeFoldTarget,
      lineCount: longCodeLineCount,
      targetLine: longCodeTargetLine
    },
    successResultMarkers: [markers.readAlpha, markers.bashAlpha, markers.grepOmega, markers.editOmega, markers.readLog],
    allResultMarkers: [markers.readAlpha, markers.bashAlpha, markers.grepOmega, markers.editOmega, markers.bashFail, markers.readLog],
    messages,
    appendedItems: [
      {
        kind: 'user',
        id: 9001,
        text: `外部追加用户消息 ${markers.appendUser}`,
        uuid: 'phase2-uuid-append-user'
      },
      {
        kind: 'assistant',
        id: 9002,
        text: `外部追加助手消息 **${markers.appendAssistant}**`,
        thinking: '',
        uuid: 'phase2-uuid-append-assistant'
      }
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
      appVersion: '0.0.0-phase2',
      userData: path.join(fixtureCwd, 'synthetic-user-data')
    },
    list: {
      projects: [{ name: 'Phase 2 Synthetic', cwd: fixtureCwd, sessions: [session], lastModified: session.lastModified }],
      total: 1,
      limit: 300,
      offset: 0,
      hasMore: false
    },
    searchHits: [],
    diagnostics: {
      at: new Date().toISOString(),
      appVersion: '0.0.0-phase2',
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
    getUpdateState: async () => ({ status: 'idle', currentVersion: '0.0.0-phase2' }),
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

  window.__phase2 = {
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

function installPhase2Helpers() {
  const isVisible = (el) => {
    if (!el || el.nodeType !== 1) return false
    if (el.closest('[hidden]')) return false
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return false
    if (typeof el.getClientRects === 'function' && el.getClientRects().length === 0) return false
    const rect = el.getBoundingClientRect()
    return rect.width > 0 && rect.height > 0
  }

  const summaryEls = () => Array.from(document.querySelectorAll('[data-activity-summary]'))

  const summaryControl = (el) => {
    if (!el) return null
    if (el.matches('button, [role="button"], summary')) return el
    const inner = el.querySelector(
      'button[aria-expanded], [role="button"][aria-expanded], summary, button, [role="button"]'
    )
    if (inner) return inner
    const outer = el.closest('button, [role="button"], summary')
    if (outer) return outer
    return el
  }

  const readSummaries = () =>
    summaryEls()
      .map((el, index) => {
        const ctrl = summaryControl(el)
        const visible = !!(ctrl && isVisible(ctrl)) || isVisible(el)
        const attr = (el.getAttribute('data-activity-summary') || '').trim()
        let text = ''
        if (ctrl) text = (ctrl.innerText || '').trim() || (ctrl.textContent || '').trim()
        if (!text) text = (el.innerText || '').trim() || (el.textContent || '').trim()
        if (!text) text = attr
        const expandedAttr = el.getAttribute('aria-expanded') ?? ctrl?.getAttribute('aria-expanded') ?? null
        return {
          index,
          visible,
          text,
          attr,
          semantic: [text, attr].filter(Boolean).join(' ').trim(),
          expandedAttr,
          controlTag: ctrl ? ctrl.tagName : '',
          clickable: !!ctrl
        }
      })
      .filter((s) => s.visible)

  const clickSummary = (index) => {
    const el = summaryEls()[index]
    const ctrl = summaryControl(el)
    if (!el || !ctrl) return { clicked: false }
    ctrl.click()
    return { clicked: true, tag: ctrl.tagName }
  }

  const callIdOf = (el) =>
    el.getAttribute('data-call-id') ||
    el.closest('[data-call-id]')?.getAttribute('data-call-id') ||
    el.querySelector('[data-call-id]')?.getAttribute('data-call-id') ||
    ''

  const allToolEls = () => {
    const rows = Array.from(document.querySelectorAll('.thread .row.tool'))
    if (rows.length) return rows
    return Array.from(document.querySelectorAll('.thread .tool-card'))
  }

  const visibleTools = () =>
    allToolEls()
      .filter(isVisible)
      .map((el) => {
        const nameEl = el.querySelector('.tool-name, [data-tool-name]')
        return {
          callId: callIdOf(el),
          name: nameEl ? (nameEl.textContent || '').trim() : '',
          text: (el.innerText || '').trim()
        }
      })

  const visibleToolCallIds = () => visibleTools().map((t) => t.callId)

  const findAssistant = (marker) =>
    Array.from(document.querySelectorAll('.thread .row.assistant')).find((r) =>
      (r.textContent || '').includes(marker)
    )

  const markerVisibleIn = (root, marker) => {
    if (!root || !isVisible(root)) return false
    const all = [root, ...Array.from(root.querySelectorAll('*'))]
    const leaves = all.filter(
      (el) =>
        (el.textContent || '').includes(marker) &&
        !Array.from(el.children).some((c) => (c.textContent || '').includes(marker))
    )
    return leaves.some((el) => isVisible(el))
  }

  const toolCardFor = (callId) => allToolEls().find((el) => callIdOf(el) === callId) || null

  const toolResultVisible = (callId, marker) => {
    const card = toolCardFor(callId)
    return !!card && isVisible(card) && markerVisibleIn(card, marker)
  }

  const toolState = (callId) => {
    const card = toolCardFor(callId)
    if (!card) return { found: false, visible: false }
    const text = card.innerText || card.textContent || ''
    return {
      found: true,
      visible: isVisible(card),
      text: text.slice(0, 1000),
      failedAttr:
        card.getAttribute('data-status') === 'failed' ||
        card.getAttribute('data-state') === 'error' ||
        card.classList.contains('failed') ||
        !!card.querySelector('.failed, .tool-status.failed, [data-status="failed"], [data-state="error"]')
    }
  }

  const openToolIfNeeded = (callId, marker) => {
    const card = toolCardFor(callId)
    if (!card || !isVisible(card)) return { found: false, visible: false, clicked: false }
    if (markerVisibleIn(card, marker)) return { found: true, visible: true, clicked: false }
    const head = card.querySelector('.tool-head, button[aria-expanded], summary, button')
    if (!head) return { found: true, visible: true, clicked: false, hasHead: false }
    head.click()
    return { found: true, visible: true, clicked: true, hasHead: true }
  }

  const closeToolIfOpen = (callId, marker) => {
    const card = toolCardFor(callId)
    if (!card || !isVisible(card)) return { clicked: false }
    if (!markerVisibleIn(card, marker)) return { clicked: false }
    const head = card.querySelector('.tool-head, button[aria-expanded], summary, button')
    if (!head) return { clicked: false }
    head.click()
    return { clicked: true }
  }

  const scrollInfo = () => {
    const box = document.querySelector('.messages')
    if (!box) return null
    const jump = document.querySelector('.jump-bottom')
    return {
      scrollTop: Math.round(box.scrollTop),
      scrollHeight: box.scrollHeight,
      clientHeight: box.clientHeight,
      gap: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight),
      jumpVisible: !!jump && isVisible(jump)
    }
  }

  const setScroll = (value) => {
    const box = document.querySelector('.messages')
    if (!box) return null
    const max = Math.max(0, box.scrollHeight - box.clientHeight)
    const next =
      typeof value === 'number'
        ? Math.max(0, Math.min(max, value))
        : Math.max(0, Math.min(max, Math.round(max * value)))
    box.scrollTop = next
    box.dispatchEvent(new Event('scroll'))
    return scrollInfo()
  }

  const orderState = (args) => {
    const thread = document.querySelector('.thread')
    if (!thread) return { ok: false, reason: 'no thread' }
    const summaries = summaryEls()
    const nodes = [
      [
        'userPrompt',
        Array.from(document.querySelectorAll('.thread .row.user')).find((r) =>
          (r.textContent || '').includes(args.userMarker)
        )
      ],
      ['bodyIntro', findAssistant(args.bodyIntro)],
      ['group1', summaries[args.idx1]],
      ['bodyMid1', findAssistant(args.bodyMid1)],
      ['group2', summaries[args.idx2]],
      ['bodyMid2', findAssistant(args.bodyMid2)],
      ['group3', summaries[args.idx3]],
      ['bodyFinal', findAssistant(args.bodyFinal)]
    ]
    const missing = nodes.filter(([, el]) => !el).map(([name]) => name)
    if (missing.length) return { ok: false, reason: 'missing ' + missing.join(','), missing }
    const broken = []
    for (let i = 1; i < nodes.length; i++) {
      const prev = nodes[i - 1][1]
      const cur = nodes[i][1]
      const following =
        prev !== cur && (prev.compareDocumentPosition(cur) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
      if (!following) broken.push(`${nodes[i - 1][0]} !< ${nodes[i][0]}`)
    }
    return {
      ok: broken.length === 0,
      broken,
      nodes: nodes.map(([name, el]) => ({
        name,
        tag: el.tagName,
        cls: (el.className || '').toString().slice(0, 60)
      }))
    }
  }

  const overflowReport = () => {
    const rootEl = document.documentElement
    const bodyEl = document.body
    const vw = rootEl.clientWidth
    const overflowContainers = []
    for (const sel of [
      '.app',
      '.layout',
      '.chat',
      '.messages',
      '.thread',
      '.composer',
      '.composer-stack',
      '.composer-shell',
      '.session-toolbar',
      '.titlebar'
    ]) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue
        if (el.scrollWidth > el.clientWidth + 1) {
          overflowContainers.push({
            sel,
            clientWidth: el.clientWidth,
            scrollWidth: el.scrollWidth,
            cls: (el.className || '').toString().slice(0, 80)
          })
        }
      }
    }

    const offenders = []
    outer: for (const sel of [
      '.thread > *',
      '.row.user .bubble',
      '.row.user .user-stack',
      '.row.assistant .content',
      '.tool-card',
      '.tool-head',
      '[data-activity-summary]',
      '.composer-stack',
      '.composer-shell',
      '.titlebar',
      '.titlebar-right'
    ]) {
      for (const el of document.querySelectorAll(sel)) {
        if (!isVisible(el)) continue
        const r = el.getBoundingClientRect()
        if (r.width < 1 || r.height < 1) continue
        if (r.left < -1 || r.right > vw + 1.5) {
          offenders.push({
            sel,
            left: Math.round(r.left),
            right: Math.round(r.right),
            vw,
            cls: (el.className || '').toString().slice(0, 80),
            text: (el.textContent || '').replace(/\s+/g, ' ').slice(0, 60)
          })
          if (offenders.length >= 12) break outer
        }
      }
    }

    return {
      innerWidth: window.innerWidth,
      documentClientWidth: vw,
      docScrollWidth: rootEl.scrollWidth,
      bodyScrollWidth: bodyEl.scrollWidth,
      bodyClientWidth: bodyEl.clientWidth,
      horizontalPageOverflow: Math.max(
        rootEl.scrollWidth - vw,
        bodyEl.scrollWidth - bodyEl.clientWidth,
        0
      ),
      overflowContainers,
      offenders,
      visibleToolCount: visibleTools().length,
      visibleSummaryCount: readSummaries().length
    }
  }

  const locateText = (marker, scopeSelector = '.thread') => {
    const root = document.querySelector(scopeSelector)
    if (!root || !marker) return null
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const value = node.textContent || ''
      const index = value.indexOf(marker)
      if (index < 0) continue
      const el = node.parentElement
      if (!el || el.closest('.code-head, .katex-mathml, button')) continue
      if (!isVisible(el)) continue
      const range = document.createRange()
      range.setStart(node, index)
      range.setEnd(node, index + marker.length)
      const rect = range.getBoundingClientRect()
      return {
        el,
        rect: {
          top: rect.top,
          bottom: rect.bottom,
          left: rect.left,
          right: rect.right,
          width: rect.width,
          height: rect.height
        }
      }
    }
    return null
  }

  const markerViewportState = (marker, scopeSelector = '.thread') => {
    const hit = locateText(marker, scopeSelector)
    const box = document.querySelector('.messages')?.getBoundingClientRect() ?? null
    if (!hit) return { found: false, inMessages: false, inViewport: false }
    const { rect } = hit
    const inViewport =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top >= -1 &&
      rect.bottom <= window.innerHeight + 1 &&
      rect.left >= -1 &&
      rect.right <= window.innerWidth + 1
    const inMessages =
      !!box &&
      rect.width > 0 &&
      rect.height > 0 &&
      rect.top >= box.top - 2 &&
      rect.bottom <= box.bottom + 2 &&
      rect.left >= box.left - 2 &&
      rect.right <= box.right + 2
    return {
      found: true,
      rect,
      inMessages,
      inViewport,
      messages: box
        ? { top: box.top, bottom: box.bottom, left: box.left, right: box.right }
        : null
    }
  }

  const codeFoldState = (introMarker, targetMarker) => {
    const row = findAssistant(introMarker)
    if (!row) return { found: false, block: false }
    const block = row.querySelector('.code-block.enhanced') || row.querySelector('.code-block')
    if (!block) return { found: true, block: false }
    const pre = block.querySelector('pre')
    const showCode = block.querySelector('.show-code')
    const foldButton = Array.from(block.querySelectorAll('.code-head button')).find((b) =>
      b.hasAttribute('aria-expanded')
    )
    const preRect = pre ? pre.getBoundingClientRect() : null
    const hit = targetMarker ? locateText(targetMarker, '.thread') : null
    return {
      found: true,
      block: true,
      blockVisible: isVisible(block),
      folded: block.classList.contains('folded'),
      showCodeVisible: !!showCode && isVisible(showCode),
      showCodeText: showCode ? (showCode.textContent || '').trim() : '',
      foldExpandedAttr: foldButton ? foldButton.getAttribute('aria-expanded') : null,
      preRect: preRect
        ? {
            top: preRect.top,
            bottom: preRect.bottom,
            left: preRect.left,
            right: preRect.right,
            width: preRect.width,
            height: preRect.height
          }
        : null,
      preOverflowY: pre ? getComputedStyle(pre).overflowY : '',
      markerRect: hit ? hit.rect : null,
      markerClippedByFoldedPre: !!(preRect && hit && hit.rect.top >= preRect.bottom - 1)
    }
  }

  const sidebarToggle = () =>
    document.querySelector('.titlebar button[aria-label="切换侧栏"]') ||
    document.querySelector('.titlebar .titlebar-left button[aria-pressed]') ||
    Array.from(document.querySelectorAll('.titlebar button')).find((b) =>
      /侧栏|sidebar/i.test(`${b.getAttribute('title') || ''} ${b.getAttribute('aria-label') || ''}`)
    ) ||
    null

  const sidebarState = () => {
    const toggle = sidebarToggle()
    const sidebar = document.querySelector('.sidebar')
    const layout = document.querySelector('.layout')
    const chat = document.querySelector('.chat')
    const sidebarRect = sidebar ? sidebar.getBoundingClientRect() : null
    const chatRect = chat ? chat.getBoundingClientRect() : null
    const sidebarStyle = sidebar ? getComputedStyle(sidebar) : null
    const sidebarVisible = !!sidebar && isVisible(sidebar)
    const sidebarOnScreen =
      sidebarVisible &&
      !!sidebarRect &&
      sidebarRect.width > 0 &&
      sidebarRect.height > 0 &&
      sidebarRect.right > 1 &&
      sidebarRect.left < window.innerWidth - 1 &&
      !!sidebarStyle &&
      sidebarStyle.visibility !== 'hidden'
    const pressed = toggle ? toggle.getAttribute('aria-pressed') : null
    const layoutCollapsed = !!layout && layout.classList.contains('sidebar-collapsed')
    const open =
      pressed === 'true' ? true : pressed === 'false' ? false : sidebarOnScreen && !layoutCollapsed
    return {
      toggleFound: !!toggle,
      pressed,
      open,
      layoutCollapsed,
      sidebarVisible,
      sidebarOnScreen,
      sidebarRect: sidebarRect
        ? { left: sidebarRect.left, right: sidebarRect.right, width: sidebarRect.width }
        : null,
      innerWidth: window.innerWidth,
      chatWidth: chatRect ? chatRect.width : 0
    }
  }

  const clickSidebarToggle = () => {
    const toggle = sidebarToggle()
    if (!toggle) return { clicked: false }
    toggle.click()
    return { clicked: true, pressed: toggle.getAttribute('aria-pressed') }
  }

  const chatMetrics = () => {
    const chat = document.querySelector('.chat')
    const rect = chat ? chat.getBoundingClientRect() : null
    return {
      found: !!chat,
      visible: !!chat && isVisible(chat),
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      width: rect ? rect.width : 0,
      left: rect ? rect.left : 0,
      right: rect ? rect.right : 0,
      ratio: rect && window.innerWidth ? rect.width / window.innerWidth : 0
    }
  }

  const readabilityState = (marker) => {
    const row = findAssistant(marker)
    const md = row ? row.querySelector('.md') : null
    const box = document.querySelector('.messages')
    const boxRect = box ? box.getBoundingClientRect() : null
    const rect = md ? md.getBoundingClientRect() : null
    const markerHit = locateText(marker, '.thread')
    const within = (r, outer) =>
      !!r &&
      !!outer &&
      r.left >= outer.left - 2 &&
      r.right <= outer.right + 2 &&
      r.top >= outer.top - 2 &&
      r.bottom <= outer.bottom + 2
    return {
      found: !!row && !!md,
      rowVisible: !!row && isVisible(row),
      mdVisible: !!md && isVisible(md),
      markerVisible: !!row && markerVisibleIn(row, marker),
      markerInMessages: !!(markerHit && boxRect && within(markerHit.rect, boxRect)),
      textLength: md ? (md.innerText || md.textContent || '').trim().length : 0,
      width: rect ? rect.width : 0,
      height: rect ? rect.height : 0,
      top: rect ? rect.top : 0,
      bottom: rect ? rect.bottom : 0,
      left: rect ? rect.left : 0,
      right: rect ? rect.right : 0,
      innerWidth: window.innerWidth,
      withinViewportX: !!rect && rect.left >= -1 && rect.right <= window.innerWidth + 1.5,
      withinMessages: within(rect, boxRect),
      readableWidth: !!rect && rect.width >= window.innerWidth * 0.6
    }
  }

  const findToggle = () =>
    document.querySelector('.titlebar button[aria-label="会话内查找"]') ||
    Array.from(document.querySelectorAll('.titlebar button')).find((b) =>
      /查找|find/i.test(`${b.getAttribute('title') || ''} ${b.getAttribute('aria-label') || ''}`)
    ) ||
    null

  const openThreadSearch = () => {
    const toggle = findToggle()
    if (!toggle) return { opened: false }
    toggle.click()
    return { opened: true }
  }

  const setFindQuery = (value) => {
    const input = document.querySelector('.thread-find input')
    if (!input) return { found: false }
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (!setter) return { found: false }
    setter.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return { found: true, value }
  }

  const findState = () => {
    const bar = document.querySelector('.thread-find')
    const input = bar ? bar.querySelector('input') : null
    const counter = bar ? bar.querySelector('span') : null
    const text = (counter?.textContent || '').trim()
    const match = /^(\d+)\s*\/\s*(\d+)$/.exec(text)
    const hasHighlights =
      typeof CSS !== 'undefined' &&
      !!CSS.highlights &&
      typeof CSS.highlights.has === 'function'
    return {
      open: !!bar && isVisible(bar),
      query: input ? input.value : '',
      counter: text,
      current: match ? Number(match[1]) : 0,
      total: match ? Number(match[2]) : 0,
      currentHighlight: hasHighlights ? CSS.highlights.has('cc-current') : null,
      matchHighlight: hasHighlights ? CSS.highlights.has('cc-match') : null
    }
  }

  const closeThreadSearch = () => {
    const bar = document.querySelector('.thread-find')
    if (!bar) return { closed: true }
    const button =
      bar.querySelector('button[title*="关闭"]') ||
      Array.from(bar.querySelectorAll('button')).find((b) => (b.textContent || '').trim() === '×')
    if (button) {
      button.click()
      return { closed: true, via: 'button' }
    }
    const input = bar.querySelector('input')
    if (input) {
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      return { closed: true, via: 'escape' }
    }
    return { closed: false }
  }

  window.__phase2Test = {
    isVisible,
    summaryEls,
    summaryControl,
    readSummaries,
    clickSummary,
    allToolEls,
    visibleTools,
    visibleToolCallIds,
    findAssistant,
    markerVisibleIn,
    toolCardFor,
    toolResultVisible,
    toolState,
    openToolIfNeeded,
    closeToolIfOpen,
    scrollInfo,
    setScroll,
    orderState,
    overflowReport,
    locateText,
    markerViewportState,
    codeFoldState,
    sidebarToggle,
    sidebarState,
    clickSidebarToggle,
    chatMetrics,
    readabilityState,
    findToggle,
    openThreadSearch,
    setFindQuery,
    findState,
    closeThreadSearch
  }
  return true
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
    if (url.pathname === '/__phase2_mock.js') {
      res.writeHead(200, { 'content-type': types['.js'], 'cache-control': 'no-store' })
      res.end(mockSource)
      return
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = fs.readFileSync(indexPath, 'utf8')
      const injected = html.replace(
        /<head([^>]*)>/i,
        '<head$1><script src="/__phase2_mock.js"></script>'
      )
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

function sameIds(left, right) {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

async function main() {
  const fixture = buildFixture()
  const { server, url } = await startServer(fixture)
  const win = new BrowserWindow({
    show: false,
    useContentSize: true,
    width: 1440,
    height: 900,
    backgroundColor: '#111111',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  const wc = win.webContents
  const run = (fn, ...args) =>
    wc.executeJavaScript(`(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(',')})`)
  const page = (method, ...args) =>
    run(
      (payload) => {
        const helpers = window.__phase2Test
        if (!helpers || typeof helpers[payload.method] !== 'function') {
          throw new Error(`missing phase2 page helper: ${payload.method}`)
        }
        return helpers[payload.method](...payload.args)
      },
      { method, args }
    )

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

  async function collapseAllSummaries() {
    for (let pass = 0; pass < 10; pass++) {
      const summaries = await page('readSummaries')
      const visibleCalls = await page('visibleToolCallIds')
      if (!visibleCalls.length) return summaries
      const expanded = summaries.find((summary) => summary.expandedAttr === 'true')
      if (expanded) {
        await page('clickSummary', expanded.index)
        await wait(70)
        continue
      }
      let changed = false
      for (const summary of summaries) {
        const before = (await page('visibleToolCallIds')).length
        await page('clickSummary', summary.index)
        await wait(50)
        const after = (await page('visibleToolCallIds')).length
        if (after < before) {
          changed = true
          break
        }
        if (after > before) {
          await page('clickSummary', summary.index)
          await wait(50)
        }
      }
      if (!changed) return page('readSummaries')
    }
    return page('readSummaries')
  }

  async function assertNarrowChatWidth(label) {
    const chat = await page('chatMetrics')
    assert.ok(chat.found && chat.visible, `${label}: .chat should exist and be visible`)
    assert.ok(
      chat.width >= chat.innerWidth * 0.9 - 1,
      `${label}: narrow .chat width should be at least 90% of viewport, got ${JSON.stringify(chat)}`
    )
    assert.ok(
      chat.left >= -1 && chat.right <= chat.innerWidth + 1.5,
      `${label}: narrow .chat should stay inside viewport: ${JSON.stringify(chat)}`
    )
    return chat
  }

  async function captureScreenshot(targetPath) {
    await run(
      () =>
        new Promise((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))
        })
    )
    let image = await wc.capturePage()
    if (image.isEmpty()) {
      if (typeof win.showInactive === 'function') win.showInactive()
      else win.show()
      await wait(350)
      image = await wc.capturePage()
      win.hide()
    }
    assert.ok(!image.isEmpty(), `screenshot should not be empty: ${path.basename(targetPath)}`)
    const png = image.toPNG()
    assert.ok(png.length > 5000, `screenshot PNG is unexpectedly small: ${png.length} bytes`)
    const bitmap = image.toBitmap()
    const colors = new Set()
    const stride = Math.max(4, Math.floor(bitmap.length / 4 / 1500) * 4)
    for (let offset = 0; offset + 3 < bitmap.length; offset += stride) {
      colors.add(`${bitmap[offset]},${bitmap[offset + 1]},${bitmap[offset + 2]},${bitmap[offset + 3]}`)
    }
    assert.ok(colors.size > 8, 'screenshot should contain rendered content, not a blank frame')
    fs.mkdirSync(path.dirname(targetPath), { recursive: true })
    fs.writeFileSync(targetPath, png)
    const size = image.getSize()
    return { width: size.width, height: size.height, bytes: png.length }
  }

  try {
    await win.loadURL(url)
    await wc.executeJavaScript(`(${installPhase2Helpers.toString()})(); true`)

    // 1. Boot with the synthetic session list and open the session.
    await waitFor(
      () =>
        run(() => {
          const row = document.querySelector('.session-main')
          if (!row) return false
          row.click()
          return true
        }),
      'synthetic session row'
    )
    await waitFor(
      () =>
        run((args) => {
          const thread = document.querySelector('.thread')
          if (!thread) return false
          const text = thread.textContent || ''
          return args.every((marker) => text.includes(marker))
        }, [
          ...fixture.bodyMarkers,
          fixture.markers.userPrompt,
          fixture.markers.lastFiller
        ]),
      'initial synthetic conversation'
    )
    await waitFor(
      async () => (await page('readSummaries')).length >= 3,
      'activity summaries rendered'
    )
    await wait(450) // let the initial bottom reading position settle

    // 2. Body-first: body rows visible, completed activity groups collapsed, failure visible.
    const bodyState = await run((markersToCheck) => {
      const helpers = window.__phase2Test
      const result = {}
      for (const marker of markersToCheck) {
        const row = helpers.findAssistant(marker)
        result[marker] = {
          present: !!row,
          visible: !!row && helpers.isVisible(row),
          chars: row ? (row.textContent || '').trim().length : 0
        }
      }
      return result
    }, fixture.bodyMarkers)
    for (const marker of fixture.bodyMarkers) {
      const state = bodyState[marker]
      assert.ok(state.present, `assistant body row should exist for ${marker}`)
      assert.ok(state.visible, `assistant body row should be visible by default for ${marker}`)
      assert.ok(state.chars >= marker.length, `assistant body row should contain readable text for ${marker}`)
    }

    const initialSummaries = await page('readSummaries')
    assert.ok(initialSummaries.length >= fixture.groups.length, 'expected one visible activity summary per tool group')
    assert.ok(
      initialSummaries.every((summary) => summary.text.trim().length > 0),
      'activity summaries must have visible non-empty text'
    )

    const initialVisibleTools = await page('visibleTools')
    const initialVisibleCallIds = initialVisibleTools.map((tool) => tool.callId)
    assert.ok(
      !initialVisibleCallIds.some((id) => fixture.groups[0].callIds.includes(id)),
      `completed tool group 1 should be collapsed by default, got ${JSON.stringify(initialVisibleCallIds)}`
    )
    assert.ok(
      !initialVisibleCallIds.some((id) => fixture.groups[1].callIds.includes(id)),
      `completed tool group 2 should be collapsed by default, got ${JSON.stringify(initialVisibleCallIds)}`
    )

    const initialSuccessResultMarkers = await run((resultMarkers) => {
      const helpers = window.__phase2Test
      const thread = document.querySelector('.thread')
      return resultMarkers.filter(([key, marker]) => helpers.markerVisibleIn(thread, marker))
        .map(([key]) => key)
    }, [
      ['readAlpha', fixture.markers.readAlpha],
      ['bashAlpha', fixture.markers.bashAlpha],
      ['grepOmega', fixture.markers.grepOmega],
      ['editOmega', fixture.markers.editOmega],
      ['readLog', fixture.markers.readLog]
    ])
    assert.deepEqual(
      initialSuccessResultMarkers,
      [],
      'raw tool results must not be visible before expanding tool details'
    )

    const initialFailureVisible =
      initialSummaries.some((summary) => /失败|错误|出错|异常|error|fail/i.test(summary.semantic)) ||
      initialVisibleTools.some(
        (tool) =>
          fixture.groups[2].callIds.includes(tool.callId) &&
          /失败|错误|出错|异常|error|fail/i.test(tool.text)
      )
    assert.ok(
      initialFailureVisible,
      `failed activity must be visible while collapsed; summaries=${JSON.stringify(
        initialSummaries.map((summary) => summary.semantic)
      )}`
    )

    // 3. Collapse any initially expanded group (e.g. an auto-expanded failure), then map
    //    each [data-activity-summary] to the tool calls it reveals and verify order.
    await collapseAllSummaries()
    const summaryCount = await run(() => document.querySelectorAll('[data-activity-summary]').length)
    const summaryGroupCalls = []
    for (let index = 0; index < summaryCount; index++) {
      const info = (await page('readSummaries')).find((summary) => summary.index === index)
      if (!info) continue
      await page('clickSummary', index)
      let calls = []
      try {
        calls = await waitFor(
          async () => {
            const ids = await page('visibleToolCallIds')
            return ids.length ? ids : false
          },
          `activity summary ${index} to reveal tool details`,
          2500
        )
      } catch {
        calls = []
      }
      const tools = await page('visibleTools')
      summaryGroupCalls.push({ index, calls, tools })
      await collapseAllSummaries()
    }

    const mapped = fixture.groups.map((group) => {
      const match = summaryGroupCalls.find((entry) => sameIds(entry.calls, group.callIds))
      assert.ok(
        match,
        `activity summary for ${group.key} must expand to ${JSON.stringify(group.callIds)}; got ${JSON.stringify(
          summaryGroupCalls.map((entry) => ({ index: entry.index, calls: entry.calls }))
        )}`
      )
      return match
    })
    assert.ok(
      mapped[0].index < mapped[1].index && mapped[1].index < mapped[2].index,
      `activity summaries must preserve tool group order, got indexes ${mapped
        .map((entry) => entry.index)
        .join(', ')}`
    )

    const semanticRules = [
      { key: 'group1', pattern: /读取|查看|读|Read|命令|运行|执行|Bash|终端|工具|步骤|操作/i },
      { key: 'group2', pattern: /搜索|查找|Grep|编辑|修改|Edit|改动|文件|工具|步骤|操作/i },
      {
        key: 'group3',
        pattern: /失败|错误|出错|异常|error|fail|Bash|读取|Read|命令|工具|步骤|操作/i
      }
    ]
    for (let i = 0; i < fixture.groups.length; i++) {
      const snapshot = initialSummaries.find((summary) => summary.index === mapped[i].index)
      assert.ok(snapshot, `initial summary snapshot missing for ${fixture.groups[i].key}`)
      assert.ok(
        snapshot.text.trim().length > 0,
        `${fixture.groups[i].key} summary should be visible text`
      )
      assert.ok(
        semanticRules[i].pattern.test(snapshot.semantic),
        `${fixture.groups[i].key} summary should be semantic, got "${snapshot.semantic}"`
      )
      assert.ok(
        !snapshot.semantic.includes('"file_path"'),
        `${fixture.groups[i].key} summary should describe activity, not dump raw input JSON`
      )
    }

    const failureSummary = initialSummaries.find((summary) => summary.index === mapped[2].index)
    const failureVisibleWhileCollapsed =
      /失败|错误|出错|异常|error|fail/i.test(failureSummary.semantic) ||
      initialVisibleTools.some((tool) => fixture.groups[2].callIds.includes(tool.callId))
    assert.ok(
      failureVisibleWhileCollapsed,
      `collapsed failure group should expose failure status, got "${failureSummary.semantic}"`
    )

    const order = await page('orderState', {
      userMarker: fixture.markers.userPrompt,
      bodyIntro: fixture.markers.bodyIntro,
      idx1: mapped[0].index,
      bodyMid1: fixture.markers.bodyMid1,
      idx2: mapped[1].index,
      bodyMid2: fixture.markers.bodyMid2,
      idx3: mapped[2].index,
      bodyFinal: fixture.markers.bodyFinal
    })
    assert.ok(order.ok, `body and tool groups should preserve native order: ${JSON.stringify(order)}`)

    // 4. Expand/collapse group 1 and verify tool details + result expansion.
    await page('clickSummary', mapped[0].index)
    await waitFor(
      async () => sameIds(await page('visibleToolCallIds'), fixture.groups[0].callIds),
      'group 1 to expand in order',
      3000
    )
    const openedGroup = await page('readSummaries')
    const openedSummary = openedGroup.find((summary) => summary.index === mapped[0].index)
    if (openedSummary && openedSummary.expandedAttr !== null) {
      assert.equal(openedSummary.expandedAttr, 'true', 'expanded summary should expose aria-expanded=true')
    }
    const group1Tools = await page('visibleTools')
    assert.deepEqual(
      group1Tools.map((tool) => tool.callId),
      fixture.groups[0].callIds,
      'expanded group 1 should show its tool calls in native order'
    )
    for (let i = 0; i < fixture.groups[0].names.length; i++) {
      const expectedName = fixture.groups[0].names[i]
      assert.ok(
        group1Tools[i].name === expectedName || group1Tools[i].text.includes(expectedName),
        `tool ${group1Tools[i].callId} should display ${expectedName}`
      )
    }

    const firstToolSpec = toolSpecs[0]
    const firstOpen = await page('openToolIfNeeded', firstToolSpec.callId, firstToolSpec.resultMarker)
    assert.ok(firstOpen.found && firstOpen.visible, 'expanded group should expose clickable tool details')
    await waitFor(
      () => page('toolResultVisible', firstToolSpec.callId, firstToolSpec.resultMarker),
      'tool result to become visible after expanding tool card',
      3000
    )
    if (firstOpen.clicked) {
      await page('closeToolIfOpen', firstToolSpec.callId, firstToolSpec.resultMarker)
      await waitFor(
        async () => !(await page('toolResultVisible', firstToolSpec.callId, firstToolSpec.resultMarker)),
        'tool result to collapse again',
        2500
      ).catch(() => undefined)
    }

    await page('clickSummary', mapped[0].index)
    await waitFor(
      async () => (await page('visibleToolCallIds')).length === 0,
      'group 1 to collapse',
      3000
    )
    const closedGroup = await page('readSummaries')
    const closedSummary = closedGroup.find((summary) => summary.index === mapped[0].index)
    if (closedSummary && closedSummary.expandedAttr !== null) {
      assert.equal(closedSummary.expandedAttr, 'false', 'collapsed summary should expose aria-expanded=false')
    }
    assert.equal(
      (await page('visibleToolCallIds')).length,
      0,
      'collapsing group 1 should hide all tool details'
    )

    // 5. Expand every group at once: check native tool/result order and failure visibility.
    for (const entry of mapped) {
      await page('clickSummary', entry.index)
      await wait(60)
    }
    const allExpectedCallIds = fixture.groups.flatMap((group) => group.callIds)
    const allExpectedNames = fixture.groups.flatMap((group) => group.names)
    const allVisibleTools = await waitFor(
      async () => {
        const tools = await page('visibleTools')
        return tools.length === allExpectedCallIds.length ? tools : false
      },
      'all tool groups to expand',
      4000
    )
    assert.deepEqual(
      allVisibleTools.map((tool) => tool.callId),
      allExpectedCallIds,
      'all expanded tool details should preserve native call order across groups'
    )
    for (let i = 0; i < allExpectedNames.length; i++) {
      assert.ok(
        allVisibleTools[i].name === allExpectedNames[i] ||
          allVisibleTools[i].text.includes(allExpectedNames[i]),
        `tool ${allExpectedCallIds[i]} should display ${allExpectedNames[i]}`
      )
    }

    for (const spec of toolSpecs) {
      const opened = await page('openToolIfNeeded', spec.callId, spec.resultMarker)
      assert.ok(opened.found && opened.visible, `tool detail should exist and be visible for ${spec.callId}`)
      await waitFor(
        () => page('toolResultVisible', spec.callId, spec.resultMarker),
        `result marker for ${spec.callId}`,
        3000
      )
      if (spec.ok === false) {
        const state = await page('toolState', spec.callId)
        assert.ok(
          state.failedAttr || /失败|错误|error|fail/i.test(state.text),
          `failed tool ${spec.callId} should indicate failure, got ${JSON.stringify(state)}`
        )
        assert.ok(
          state.text.includes(spec.resultMarker),
          `failed tool ${spec.callId} should show its error result`
        )
      }
      if (opened.clicked) {
        await page('closeToolIfOpen', spec.callId, spec.resultMarker)
        await waitFor(
          async () => !(await page('toolResultVisible', spec.callId, spec.resultMarker)),
          `tool ${spec.callId} to close`,
          2500
        ).catch(() => undefined)
      }
    }

    await collapseAllSummaries()
    await waitFor(
      async () => (await page('visibleToolCallIds')).length === 0,
      'all tool groups to collapse before scroll test',
      3000
    )

    // 6. Long record: scroll up, append a new message externally, stay put + keep draft.
    const initialScroll = await page('scrollInfo')
    assert.ok(initialScroll, 'messages scroller should exist')
    assert.ok(
      initialScroll.scrollHeight > initialScroll.clientHeight + 600,
      `fixture should be a long scrollable record, got ${JSON.stringify(initialScroll)}`
    )

    await page('setScroll', 0.28)
    await wait(150)
    const scrolled = await page('scrollInfo')
    assert.ok(scrolled && scrolled.gap > 300, `test should scroll away from bottom, got ${JSON.stringify(scrolled)}`)
    const beforeAppendTop = scrolled.scrollTop

    await run((value) => {
      const el = document.querySelector('.composer-input')
      if (!el) throw new Error('composer input not found')
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
      setter.call(el, value)
      el.dispatchEvent(new Event('input', { bubbles: true }))
    }, fixture.draft)
    await waitFor(
      () => run((value) => document.querySelector('.composer-input')?.value === value, fixture.draft),
      'composer draft input'
    )

    const watchRef = await waitFor(
      () =>
        run((sessionId) => {
          const ref = window.__phase2.lastWatchRef()
          const counts = window.__phase2.listenerCounts()
          return ref && ref.sessionId === sessionId && counts.synced > 0 ? ref : false
        }, fixture.session.sessionId),
      'watchSession + onSessionSynced registration'
    )
    const syncEvent = {
      sessionId: fixture.session.sessionId,
      mode: 'append',
      items: fixture.appendedItems,
      incremental: true,
      fileSize: 8192
    }
    if (watchRef.token !== undefined) syncEvent.token = watchRef.token

    const delivered = await run((event) => window.__phase2.emitSessionSynced(event), syncEvent)
    assert.ok(delivered > 0, 'onSessionSynced listener should receive the append event')

    await waitFor(
      () =>
        run((markersToCheck) => {
          const rows = Array.from(document.querySelectorAll('.thread .row.user, .thread .row.assistant'))
          return markersToCheck.every((marker) =>
            rows.some((row) => (row.textContent || '').includes(marker))
          )
        }, [fixture.markers.appendUser, fixture.markers.appendAssistant]),
      'appended new message rows'
    )
    await wait(500)

    const afterAppend = await page('scrollInfo')
    const appendResult = await run(
      ({ sessionId, userMarker, assistantMarker }) => {
        const rows = Array.from(document.querySelectorAll('.thread .row.user, .thread .row.assistant'))
        const user = rows.find((row) => (row.textContent || '').includes(userMarker))
        const assistant = rows.find((row) => (row.textContent || '').includes(assistantMarker))
        return {
          user: !!user,
          assistant: !!assistant,
          draft: document.querySelector('.composer-input')?.value ?? null,
          stored: localStorage.getItem('cc-go.draft:' + sessionId)
        }
      },
      {
        sessionId: fixture.session.sessionId,
        userMarker: fixture.markers.appendUser,
        assistantMarker: fixture.markers.appendAssistant
      }
    )
    assert.ok(appendResult.user, 'new user message should be rendered in the thread')
    assert.ok(appendResult.assistant, 'new assistant message should be rendered in the thread')
    assert.equal(appendResult.draft, fixture.draft, 'external append must preserve the composer draft')
    assert.equal(appendResult.stored, fixture.draft, 'external append must preserve the saved draft')
    assert.ok(
      Math.abs(afterAppend.scrollTop - beforeAppendTop) <= 120,
      `external append must not force scroll to bottom (before=${beforeAppendTop}, after=${afterAppend.scrollTop})`
    )
    assert.ok(
      afterAppend.gap > 200,
      `external append while scrolled up should keep a bottom gap, got ${JSON.stringify(afterAppend)}`
    )

    // 6b. Long synthetic code block: folded by default, then in-thread search unfolds and
    //     centers the deep target line inside the message viewport.
    await waitFor(
      () =>
        run((intro) => {
          const row = window.__phase2Test.findAssistant(intro)
          if (!row) return false
          row.scrollIntoView({ block: 'center' })
          return true
        }, fixture.codeFold.intro),
      'long code synthetic message row',
      3000
    )
    await wait(200)
    await waitFor(
      () =>
        run(
          (args) => {
            const state = window.__phase2Test.codeFoldState(args.intro, args.target)
            return state.found &&
              state.block &&
              state.blockVisible &&
              state.preRect &&
              state.preRect.width > 0 &&
              state.preRect.height > 40
              ? state
              : false
          },
          { intro: fixture.codeFold.intro, target: fixture.codeFold.target }
        ),
      'long code block rendered in view',
      3000
    )
    const foldedCode = await page('codeFoldState', fixture.codeFold.intro, fixture.codeFold.target)
    assert.ok(
      foldedCode.folded,
      `long code block should fold by default: ${JSON.stringify(foldedCode)}`
    )
    assert.ok(
      foldedCode.showCodeVisible,
      `folded long code block should expose a visible expand control: ${JSON.stringify(foldedCode)}`
    )
    assert.ok(
      foldedCode.showCodeText.length > 0,
      `folded long code block expand control should have text: ${JSON.stringify(foldedCode)}`
    )
    if (foldedCode.foldExpandedAttr !== null) {
      assert.equal(
        foldedCode.foldExpandedAttr,
        'false',
        `folded long code block should expose aria-expanded=false: ${JSON.stringify(foldedCode)}`
      )
    }
    assert.ok(
      foldedCode.markerClippedByFoldedPre,
      `deep code target should be clipped while folded: ${JSON.stringify(foldedCode)}`
    )

    const searchOpened = await page('openThreadSearch')
    assert.ok(searchOpened.opened, 'in-conversation find button should open thread search')
    await waitFor(
      () => run(() => !!document.querySelector('.thread-find input')),
      'thread search input to appear',
      2000
    )
    const searchInput = await page('setFindQuery', fixture.codeFold.target)
    assert.ok(searchInput.found, 'thread search input should accept a query')
    const searchHits = await waitFor(
      () =>
        run((target) => {
          const state = window.__phase2Test.findState()
          return state.open && state.query === target && state.total >= 1 ? state : false
        }, fixture.codeFold.target),
      'search hits for folded long code target',
      3000
    )
    assert.ok(
      searchHits.current >= 1 && searchHits.current <= searchHits.total,
      `search hit counter should select a valid match: ${JSON.stringify(searchHits)}`
    )

    const revealedCode = await waitFor(
      () =>
        run(
          (args) => {
            const helpers = window.__phase2Test
            const fold = helpers.codeFoldState(args.intro, args.target)
            const view = helpers.markerViewportState(args.target)
            if (!fold.block || fold.folded || fold.showCodeVisible) return false
            if (!view.found || !view.inMessages || !view.inViewport) return false
            return { fold, view }
          },
          { intro: fixture.codeFold.intro, target: fixture.codeFold.target }
        ),
      'long code search target to unfold and become visible',
      4000
    )
    assert.ok(!revealedCode.fold.folded, 'search should unfold the long code block')
    if (revealedCode.fold.foldExpandedAttr !== null) {
      assert.equal(
        revealedCode.fold.foldExpandedAttr,
        'true',
        'revealed long code block should expose aria-expanded=true'
      )
    }
    assert.ok(
      revealedCode.view.rect.width > 0 && revealedCode.view.rect.height > 0,
      `search target should have a visible text rect: ${JSON.stringify(revealedCode.view)}`
    )
    assert.ok(
      revealedCode.view.inMessages && revealedCode.view.inViewport,
      `search target should be visible within the message viewport: ${JSON.stringify(revealedCode.view)}`
    )
    assert.ok(
      !revealedCode.fold.markerClippedByFoldedPre,
      `search target should no longer be clipped after unfolding: ${JSON.stringify(revealedCode.fold)}`
    )

    const closedSearch = await page('closeThreadSearch')
    assert.ok(closedSearch.closed, 'thread search should close without error')
    await waitFor(
      () => run(() => !document.querySelector('.thread-find')),
      'thread search to close',
      2500
    )

    // 7. Wide screenshot: body-first view with one normal group and the failed group open.
    await page('setScroll', 0)
    await wait(100)
    await collapseAllSummaries()
    await page('clickSummary', mapped[0].index)
    await page('clickSummary', mapped[2].index)
    await waitFor(
      async () =>
        (await page('visibleToolCallIds')).length ===
        fixture.groups[0].callIds.length + fixture.groups[2].callIds.length,
      'wide screenshot tool groups to expand',
      3000
    )
    await page('setScroll', 0)
    await wait(250)
    win.setContentSize(1440, 900)
    await waitFor(() => run(() => window.innerWidth >= 1000), 'wide viewport', 3000)
    await wait(250)
    const wideShot = await captureScreenshot(wideShotPath)

    // 8. Narrow viewport: screenshot the body-first state, then stress with all tools open.
    await collapseAllSummaries()
    await page('setScroll', 0)
    await wait(100)
    win.setContentSize(430, 860)
    try {
      await waitFor(() => run(() => window.innerWidth <= 480), 'narrow viewport', 3000)
    } catch {
      win.setSize(430, 860)
      await waitFor(() => run(() => window.innerWidth <= 480), 'narrow viewport after setSize', 3000)
    }
    await wait(300)
    const narrowBeforeExpand = await page('overflowReport')
    assert.ok(
      narrowBeforeExpand.innerWidth <= 480,
      `expected narrow viewport, got innerWidth=${narrowBeforeExpand.innerWidth}`
    )

    const narrowShot = await captureScreenshot(narrowShotPath)

    for (const entry of mapped) {
      await page('clickSummary', entry.index)
      await wait(60)
    }
    await waitFor(
      async () => (await page('visibleTools')).length === fixture.toolSpecs.length,
      'all tool groups to expand at narrow width',
      4000
    )
    for (const spec of toolSpecs) {
      const opened = await page('openToolIfNeeded', spec.callId, spec.resultMarker)
      assert.ok(opened.found && opened.visible, `narrow tool detail missing for ${spec.callId}`)
      await waitFor(
        () => page('toolResultVisible', spec.callId, spec.resultMarker),
        `narrow result marker for ${spec.callId}`,
        3000
      )
    }

    const reports = []
    await page('setScroll', 0)
    await wait(120)
    reports.push({ label: 'top', report: await page('overflowReport') })
    await run((index) => {
      const summary = document.querySelectorAll('[data-activity-summary]')[index]
      if (summary) summary.scrollIntoView({ block: 'center' })
      return true
    }, mapped[2].index)
    await wait(180)
    reports.push({ label: 'failure-group', report: await page('overflowReport') })
    await page('setScroll', 1)
    await wait(180)
    reports.push({ label: 'bottom', report: await page('overflowReport') })

    for (const { label, report } of reports) {
      assert.ok(
        report.horizontalPageOverflow <= 1.5,
        `narrow (${label}) page has horizontal overflow: ${JSON.stringify(report)}`
      )
      assert.ok(
        report.docScrollWidth <= report.documentClientWidth + 1,
        `narrow (${label}) documentElement overflow: ${JSON.stringify(report)}`
      )
      assert.ok(
        report.bodyScrollWidth <= report.bodyClientWidth + 1,
        `narrow (${label}) body overflow: ${JSON.stringify(report)}`
      )
      assert.deepEqual(
        report.overflowContainers,
        [],
        `narrow (${label}) container horizontal overflow: ${JSON.stringify(report.overflowContainers)}`
      )
      assert.deepEqual(
        report.offenders,
        [],
        `narrow (${label}) visible elements outside viewport: ${JSON.stringify(report.offenders)}`
      )
      assert.ok(report.visibleToolCount >= fixture.toolSpecs.length, `narrow (${label}) tool details should stay visible`)
    }

    // 9. Narrow sidebar toggle: close the sidebar for full-width reading, require .chat to
    //    occupy at least 90% of the viewport, then reopen -> close via the toggle and verify
    //    assistant body text remains readable.
    await collapseAllSummaries()
    await waitFor(
      async () => (await page('visibleToolCallIds')).length === 0,
      'tool groups collapsed before narrow sidebar readability check',
      3000
    )

    let sidebar = await page('sidebarState')
    assert.ok(sidebar.toggleFound, 'sidebar toggle button should be present at narrow width')
    if (sidebar.open) {
      const closeResult = await page('clickSidebarToggle')
      assert.ok(closeResult.clicked, 'sidebar toggle should respond to a closing click')
      sidebar = await waitFor(
        async () => {
          const state = await page('sidebarState')
          return !state.open && !state.sidebarOnScreen ? state : false
        },
        'sidebar to close at narrow width',
        2500
      )
    }
    assert.ok(
      !sidebar.open && !sidebar.sidebarOnScreen,
      `narrow sidebar should be closed before width check: ${JSON.stringify(sidebar)}`
    )
    await assertNarrowChatWidth('narrow sidebar closed')

    const openSidebarClick = await page('clickSidebarToggle')
    assert.ok(openSidebarClick.clicked, 'sidebar toggle should reopen the sidebar')
    const openedSidebar = await waitFor(
      async () => {
        const state = await page('sidebarState')
        return state.open && state.sidebarOnScreen ? state : false
      },
      'sidebar to open via toggle at narrow width',
      2500
    )
    assert.ok(openedSidebar.open, 'sidebar toggle should open the sidebar')

    const recloseSidebarClick = await page('clickSidebarToggle')
    assert.ok(recloseSidebarClick.clicked, 'sidebar toggle should close the sidebar again')
    const reclosedSidebar = await waitFor(
      async () => {
        const state = await page('sidebarState')
        return !state.open && !state.sidebarOnScreen ? state : false
      },
      'sidebar to close again via toggle at narrow width',
      2500
    )
    assert.ok(
      !reclosedSidebar.open && !reclosedSidebar.sidebarOnScreen,
      `sidebar should stay closed after second toggle: ${JSON.stringify(reclosedSidebar)}`
    )
    await assertNarrowChatWidth('narrow sidebar reopened then closed')

    await waitFor(
      () =>
        run((marker) => {
          const row = window.__phase2Test.findAssistant(marker)
          if (!row) return false
          row.scrollIntoView({ block: 'center' })
          return true
        }, fixture.markers.bodyIntro),
      'assistant body row for narrow readability check',
      3000
    )
    await wait(180)
    const readable = await waitFor(
      () =>
        run((marker) => {
          const state = window.__phase2Test.readabilityState(marker)
          return state.found &&
            state.rowVisible &&
            state.mdVisible &&
            state.markerVisible &&
            state.markerInMessages &&
            state.withinViewportX &&
            state.withinMessages &&
            state.readableWidth
            ? state
            : false
        }, fixture.markers.bodyIntro),
      'assistant body readable after sidebar toggle at narrow width',
      3000
    )
    assert.ok(
      readable.textLength >= fixture.markers.bodyIntro.length,
      `assistant body should keep readable text after sidebar toggle: ${JSON.stringify(readable)}`
    )
    assert.ok(
      readable.width >= readable.innerWidth * 0.6,
      `assistant body should keep readable width after sidebar toggle: ${JSON.stringify(readable)}`
    )

    // Guard: this acceptance run must never start or message a real agent.
    const calls = await run(() => ({
      startAgent: window.__phase2.calls.startAgent.length,
      sendPrompt: window.__phase2.calls.sendPrompt.length
    }))
    assert.equal(calls.startAgent, 0, 'test must not start a real agent')
    assert.equal(calls.sendPrompt, 0, 'test must not send a real prompt')

    console.log(
      `Phase 2 UI checks passed (wide ${wideShot.width}x${wideShot.height} ${wideShot.bytes}B, narrow ${narrowShot.width}x${narrowShot.height} ${narrowShot.bytes}B)`
    )
    console.log(`Screenshots: ${path.relative(root, wideShotPath)}, ${path.relative(root, narrowShotPath)}`)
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
    console.error(String(err && err.message ? err.message : err).slice(0, 1200))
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
