import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AgentEvent,
  AttachmentPayload,
  ChatItem,
  EffortLevelName,
  PermissionDestination,
  PermissionModeName,
  PermissionRequestPayload,
  PreflightSnapshot,
  ProjectGroup,
  SessionListResult,
  SessionSummary
} from '../../shared/types'
import { ToolCard, ToolPreview } from './ToolCard'

type Item = ChatItem

let seq = 0
const nextId = (): number => ++seq
const bumpSeq = (items: Item[]): void => {
  for (const it of items) if (it.id > seq) seq = it.id
}

type DialogState =
  | { kind: 'rename'; session: SessionSummary }
  | { kind: 'delete'; session: SessionSummary }
  | null

type PaletteState = { kind: 'slash' | 'file'; items: string[]; index: number } | null

interface UiAttachment extends AttachmentPayload {
  key: string
}

const PAGE_SIZE = 300
const MENTION_RE = /(?:^|\s)@([^\s@]*)$/
const PERMISSION_MODES: Array<{ value: PermissionModeName; label: string }> = [
  { value: 'default', label: '默认（逐次询问）' },
  { value: 'acceptEdits', label: '自动接受编辑' },
  { value: 'plan', label: '计划模式' },
  { value: 'auto', label: '自动（分类器判定）' },
  { value: 'dontAsk', label: '不询问（拒绝未授权）' },
  { value: 'bypassPermissions', label: '跳过全部权限' }
]
const ALL_EFFORTS: EffortLevelName[] = ['low', 'medium', 'high', 'xhigh', 'max']

const stripCacheSuffix = (m: string): string => m.replace(/\[[^\]]*\]$/, '')

export function App(): React.JSX.Element {
  const [preflight, setPreflight] = useState<PreflightSnapshot | null>(null)
  const [preflightError, setPreflightError] = useState<string | null>(null)
  const [list, setList] = useState<SessionListResult | null>(null)
  const [listError, setListError] = useState<string | null>(null)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [cwd, setCwd] = useState<string>('')
  const [activeSessionId, setActiveSessionId] = useState<string>('')
  const [model, setModel] = useState<string>('')
  const [effort, setEffort] = useState<EffortLevelName>('high')
  const [permissionMode, setPermissionMode] = useState<PermissionModeName>('default')
  const [slashCommands, setSlashCommands] = useState<string[]>([])
  const [items, setItems] = useState<Item[]>([])
  const [input, setInput] = useState('')
  const [attachments, setAttachments] = useState<UiAttachment[]>([])
  const [palette, setPalette] = useState<PaletteState>(null)
  const [pending, setPending] = useState(0)
  const [sessionId, setSessionId] = useState<string>('')
  const [initModel, setInitModel] = useState<string>('')
  const [permission, setPermission] = useState<PermissionRequestPayload | null>(null)
  const [permDest, setPermDest] = useState<string>('')
  const [stderrCount, setStderrCount] = useState(0)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [dialogValue, setDialogValue] = useState('')
  const [loadingMore, setLoadingMore] = useState(false)
  const startedRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const fileSearchSeq = useRef(0)

  const busy = pending > 0

  const pushNotice = useCallback((level: 'info' | 'warn' | 'error', text: string) => {
    setItems((prev) => [...prev, { kind: 'notice', id: nextId(), level, text }])
  }, [])

  /* ----------------------------- 预检 ----------------------------- */

  const loadPreflight = useCallback(async () => {
    try {
      const p = await window.cc.getPreflight()
      setPreflight(p)
      setPreflightError(null)
      setModel((cur) => cur || p.settings.model || p.models[0]?.model || '')
      if (p.settings.maxEffortLevel && ALL_EFFORTS.includes(p.settings.maxEffortLevel as EffortLevelName)) {
        setEffort(p.settings.maxEffortLevel as EffortLevelName)
      }
    } catch (err) {
      setPreflightError((err as Error).message)
    }
  }, [])

  /* ----------------------------- 会话列表 ----------------------------- */

  const loadSessions = useCallback(
    async (append = false) => {
      try {
        const offset = append && list ? list.projects.reduce((n, p) => n + p.sessions.length, 0) : 0
        const res = await window.cc.listSessions({ limit: PAGE_SIZE, offset })
        setListError(null)
        setList((prev) => {
          if (!append || !prev) return res
          const merged = new Map<string, ProjectGroup>()
          for (const p of prev.projects) merged.set(p.cwd.toLowerCase(), { ...p, sessions: [...p.sessions] })
          for (const p of res.projects) {
            const key = p.cwd.toLowerCase()
            const exist = merged.get(key)
            if (!exist) {
              merged.set(key, p)
              continue
            }
            const seen = new Set(exist.sessions.map((s) => s.sessionId))
            for (const s of p.sessions) if (!seen.has(s.sessionId)) exist.sessions.push(s)
            exist.sessions.sort((a, b) => b.lastModified - a.lastModified)
          }
          const projects = [...merged.values()].sort((a, b) => b.lastModified - a.lastModified)
          return { ...res, projects }
        })
      } catch (err) {
        setListError((err as Error).message)
      }
    },
    [list]
  )

  const applyEvent = useCallback(
    (ev: AgentEvent) => {
      switch (ev.type) {
        case 'init':
          setSessionId(ev.sessionId)
          setInitModel(ev.model ?? '')
          {
            const terminal = new Set(ev.terminalSlashCommands ?? [])
            setSlashCommands((ev.slashCommands ?? []).filter((c) => !terminal.has(c)))
            const m = ev.permissionMode as PermissionModeName | undefined
            if (m && PERMISSION_MODES.some((p) => p.value === m)) setPermissionMode(m)
          }
          return
        case 'text-delta':
          setItems((prev) => appendDelta(prev, 'text', ev.text))
          return
        case 'thinking-delta':
          setItems((prev) => appendDelta(prev, 'thinking', ev.text))
          return
        case 'tool-use': {
          const child: Item = { kind: 'tool', id: nextId(), callId: ev.id, name: ev.name, input: ev.input }
          if (ev.parentToolUseId) {
            setItems((prev) => addToToolChildren(prev, ev.parentToolUseId as string, child))
            return
          }
          setItems((prev) => [...closeAssistant(prev), child])
          return
        }
        case 'tool-result': {
          if (ev.parentToolUseId) {
            setItems((prev) => updateToolChildResult(prev, ev.id, ev.preview, ev.ok))
            return
          }
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.kind === 'tool' && it.callId === ev.id)
            if (idx < 0) return prev
            const target = prev[idx] as Extract<Item, { kind: 'tool' }>
            const updated: Item = { ...target, result: ev.preview, ok: ev.ok }
            return [...prev.slice(0, idx), updated, ...prev.slice(idx + 1)]
          })
          return
        }
        case 'subagent-text': {
          const child: Item = { kind: 'assistant', id: nextId(), text: ev.text, thinking: '' }
          setItems((prev) => addToToolChildren(prev, ev.parentToolUseId, child))
          return
        }
        case 'notice':
          pushNotice(ev.level, ev.text)
          return
        case 'stderr':
          if (ev.text.trim()) setStderrCount((n) => n + 1)
          return
        case 'mode-changed':
          setPermissionMode(ev.permissionMode as PermissionModeName)
          pushNotice('info', `权限模式已切换为 ${ev.permissionMode}`)
          return
        case 'model-changed':
          setInitModel(ev.model)
          pushNotice('info', `模型已切换为 ${ev.model}`)
          return
        case 'effort-changed':
          setEffort(ev.effort as EffortLevelName)
          return
        case 'result':
          setItems((prev) => [
            ...closeAssistant(prev),
            { kind: 'result', id: nextId(), isError: ev.isError, text: formatResult(ev) }
          ])
          setPending((n) => Math.max(0, n - 1))
          return
        case 'closed':
          startedRef.current = false
          setPending(0)
          return
      }
    },
    [pushNotice]
  )

  // 首屏：预检 + 列表 + 事件订阅
  useEffect(() => {
    void loadPreflight()
    void loadSessions(false)
    const offEvent = window.cc.onAgentEvent((ev) => applyEvent(ev))
    const offPermission = window.cc.onPermissionRequest((req) => {
      setPermDest('')
      setPermission(req)
    })
    const offSessions = window.cc.onSessionsChanged(() => {
      void loadSessions(false)
    })
    return () => {
      offEvent()
      offPermission()
      offSessions()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items])

  useEffect(() => {
    if (!list) return
    setExpanded((prev) => {
      if (Object.keys(prev).length) return prev
      const next: Record<string, boolean> = {}
      list.projects.slice(0, 3).forEach((p) => (next[p.cwd.toLowerCase()] = true))
      return next
    })
  }, [list])

  /* ----------------------------- 命令面板 / 文件联想 ----------------------------- */

  useEffect(() => {
    if (input.startsWith('/') && !/\s/.test(input)) {
      const q = input.slice(1).toLowerCase()
      const found = slashCommands.filter((c) => c.toLowerCase().startsWith(q)).slice(0, 40)
      if (found.length) {
        setPalette({ kind: 'slash', items: found, index: 0 })
        return
      }
    }
    setPalette((p) => (p?.kind === 'slash' ? null : p))
  }, [input, slashCommands])

  useEffect(() => {
    const m = MENTION_RE.exec(input)
    if (!m || !cwd) {
      setPalette((p) => (p?.kind === 'file' ? null : p))
      return
    }
    const query = m[1]
    const mySeq = ++fileSearchSeq.current
    const timer = setTimeout(async () => {
      try {
        const hits = await window.cc.searchFiles({ cwd, query, limit: 40 })
        if (fileSearchSeq.current !== mySeq) return
        setPalette(hits.length ? { kind: 'file', items: hits, index: 0 } : null)
      } catch {
        if (fileSearchSeq.current === mySeq) setPalette(null)
      }
    }, 120)
    return () => clearTimeout(timer)
  }, [input, cwd])

  const pickPaletteItem = (item: string): void => {
    if (palette?.kind === 'slash') {
      setInput('/' + item + ' ')
      setPalette(null)
      return
    }
    setInput((cur) => cur.replace(/@[^\s@]*$/, '@' + item + ' '))
    setPalette(null)
  }

  /* ----------------------------- 动作 ----------------------------- */

  const pickDirectory = async (): Promise<void> => {
    const dir = await window.cc.pickDirectory()
    if (!dir) return
    setCwd(dir)
    setExpanded((prev) => ({ ...prev, [dir.toLowerCase()]: true }))
  }

  const openSession = async (s: SessionSummary): Promise<void> => {
    if (s.sessionId === activeSessionId) return
    await window.cc.stopAgent()
    startedRef.current = false
    setPending(0)
    setPermission(null)
    setPalette(null)
    setAttachments([])
    setActiveSessionId(s.sessionId)
    setSessionId(s.sessionId)
    setInitModel('')
    if (s.cwd) setCwd(s.cwd)
    try {
      const history = await window.cc.loadMessages({ sessionId: s.sessionId, dir: s.cwd })
      bumpSeq(history)
      setItems(history)
      if (!history.length) pushNotice('info', '该会话没有可显示的消息。')
    } catch (err) {
      setItems([])
      pushNotice('error', `读取历史失败：${(err as Error).message}`)
    }
  }

  const startFreshSession = async (dirOverride?: string): Promise<void> => {
    const dir = dirOverride ?? cwd
    if (!dir) {
      pushNotice('warn', '先在左侧选一个项目目录，或点「选择目录」。')
      return
    }
    await window.cc.stopAgent()
    startedRef.current = false
    setActiveSessionId('')
    setSessionId('')
    setInitModel('')
    setItems([])
    setPending(0)
    setAttachments([])
    setPalette(null)
    setCwd(dir)
  }

  const send = async (): Promise<void> => {
    const text = input.trim()
    const files = attachments
    if (!text && !files.length) return
    if (!cwd) {
      pushNotice('warn', '先选择一个项目目录。')
      return
    }
    if (!startedRef.current) {
      const res = await window.cc.startAgent({
        cwd,
        model: model || undefined,
        effort,
        permissionMode,
        resume: activeSessionId || undefined
      })
      if (!res.ok) {
        pushNotice('error', res.error ?? '启动会话失败')
        return
      }
      startedRef.current = true
    }
    setInput('')
    setAttachments([])
    setPalette(null)
    const label = files.length ? `[附件 ${files.map((f) => f.name).join(', ')}]` : ''
    const shown = [text, label].filter(Boolean).join('\n')
    setItems((prev) => [...closeAssistant(prev), { kind: 'user', id: nextId(), text: shown }])
    setPending((n) => n + 1)
    const res = await window.cc.sendPrompt({ text, attachments: files.length ? files : undefined })
    if (!res.ok) {
      setPending((n) => Math.max(0, n - 1))
      pushNotice('error', res.error ?? '发送失败')
    }
  }

  const attachFiles = async (): Promise<void> => {
    try {
      const picked = await window.cc.pickAttachments()
      if (!picked.length) return
      setAttachments((prev) => [...prev, ...picked.map((a) => ({ ...a, key: `${a.name}-${Date.now()}-${Math.random()}` }))])
    } catch (err) {
      pushNotice('error', `选择附件失败：${(err as Error).message}`)
    }
  }

  const removeAttachment = (key: string): void => {
    setAttachments((prev) => prev.filter((a) => a.key !== key))
  }

  const answerPermission = async (
    decision: 'allow' | 'allow-always' | 'deny',
    destination?: string
  ): Promise<void> => {
    const req = permission
    setPermission(null)
    setPermDest('')
    if (!req) return
    await window.cc.answerPermission(req.id, decision, destination as PermissionDestination | undefined)
  }

  /** M3：历史会话里按需加载 Task 子代理的对话 */
  const loadSubagentsFor = useCallback(
    async (callId: string): Promise<void> => {
      if (!activeSessionId) return
      try {
        const ids = await window.cc.listSubagents({ sessionId: activeSessionId, dir: cwd || undefined })
        let children: Item[] = []
        for (const agentId of ids.slice(0, 8)) {
          const msgs = await window.cc.loadSubagentMessages({
            sessionId: activeSessionId,
            dir: cwd || undefined,
            agentId
          })
          bumpSeq(msgs)
          children = children.concat(msgs)
        }
        setItems((prev) =>
          updateToolItem(prev, callId, (t) => ({ ...t, children, subagentLoaded: true, subagentIds: ids }))
        )
      } catch (err) {
        pushNotice('error', `加载子代理记录失败：${(err as Error).message}`)
      }
    },
    [activeSessionId, cwd, pushNotice]
  )

  const changeMode = async (next: PermissionModeName): Promise<void> => {
    setPermissionMode(next)
    if (startedRef.current) {
      const res = await window.cc.setPermissionMode(next)
      if (!res.ok) pushNotice('warn', res.error ?? '切换权限模式失败')
    }
  }

  const changeModel = async (next: string): Promise<void> => {
    setModel(next)
    if (startedRef.current) {
      const res = await window.cc.setModel(next)
      if (!res.ok) pushNotice('warn', res.error ?? '切换模型失败')
    }
  }

  const changeEffort = async (next: EffortLevelName): Promise<void> => {
    setEffort(next)
    if (startedRef.current) {
      const res = await window.cc.setEffort(next)
      if (!res.ok) pushNotice('warn', res.error ?? '调整 effort 失败')
    }
  }

  const submitRename = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'rename') return
    const title = dialogValue.trim()
    setDialog(null)
    if (!title) return
    const res = await window.cc.renameSession({
      sessionId: dialog.session.sessionId,
      dir: dialog.session.cwd,
      title
    })
    if (!res.ok) pushNotice('error', res.error ?? '改名失败')
    await loadSessions(false)
  }

  const doFork = async (s: SessionSummary): Promise<void> => {
    const res = await window.cc.forkSession({ sessionId: s.sessionId, dir: s.cwd })
    if (!res.ok || !res.sessionId) {
      pushNotice('error', res.error ?? '分叉失败')
      return
    }
    await loadSessions(false)
    pushNotice('info', `已分叉为 ${res.sessionId.slice(0, 8)}…`)
    await openSession({
      sessionId: res.sessionId,
      title: `${s.title} (fork)`,
      cwd: s.cwd,
      lastModified: Date.now()
    })
  }

  const toggleArchive = async (s: SessionSummary): Promise<void> => {
    const res = await window.cc.setArchived({
      sessionId: s.sessionId,
      dir: s.cwd,
      archived: !s.archived
    })
    if (!res.ok) pushNotice('error', res.error ?? '归档操作失败')
    await loadSessions(false)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'delete') return
    const target = dialog.session
    setDialog(null)
    const res = await window.cc.deleteSession({ sessionId: target.sessionId, dir: target.cwd })
    if (!res.ok) {
      pushNotice('error', res.error ?? '删除失败')
      return
    }
    if (target.sessionId === activeSessionId) {
      setActiveSessionId('')
      setSessionId('')
      setItems([])
    }
    await loadSessions(false)
  }

  const loadMore = async (): Promise<void> => {
    setLoadingMore(true)
    await loadSessions(true)
    setLoadingMore(false)
  }

  /* ----------------------------- 派生数据 ----------------------------- */

  const effortOptions = useMemo<EffortLevelName[]>(() => {
    const tokens = preflight?.settings.modelCapabilities?.[stripCacheSuffix(model)] ?? []
    if (!tokens.length) return ALL_EFFORTS
    const levels: EffortLevelName[] = []
    if (tokens.includes('effort')) levels.push('low', 'medium', 'high')
    if (tokens.includes('xhigh_effort')) levels.push('xhigh')
    if (tokens.includes('max_effort')) levels.push('max')
    return levels.length ? levels : ALL_EFFORTS
  }, [preflight, model])

  const activeSummary = list?.projects
    .flatMap((p) => p.sessions)
    .find((s) => s.sessionId === activeSessionId)

  /* ----------------------------- 渲染 ----------------------------- */

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">&gt;_</span>
          <span className="name">CC Desktop</span>
          <span className="version">0.1.0 · M2</span>
        </div>
        <div className="cwd">
          <button onClick={pickDirectory}>选择目录</button>
          <span className="path" title={cwd || '未选择'}>
            {cwd || '（未选择工作目录）'}
          </span>
        </div>
        <div className="spacer" />
        <label className="model">
          <span>模型</span>
          <select value={model} onChange={(e) => void changeModel(e.target.value)} disabled={!preflight}>
            {(preflight?.models ?? []).map((m) => (
              <option key={m.model} value={m.model}>
                {m.label ? `${m.label} · ${m.model}` : m.model}
              </option>
            ))}
            {!preflight?.models?.length && <option value="">（来自 settings.json）</option>}
          </select>
        </label>
        <label className="model">
          <span>effort</span>
          <select value={effort} onChange={(e) => void changeEffort(e.target.value as EffortLevelName)}>
            {effortOptions.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
        <label className="model">
          <span>权限</span>
          <select value={permissionMode} onChange={(e) => void changeMode(e.target.value as PermissionModeName)}>
            {PERMISSION_MODES.map((m) => (
              <option key={m.value} value={m.value}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        <button onClick={() => void loadPreflight()}>重跑预检</button>
        <button onClick={() => void startFreshSession(cwd || undefined)}>新会话</button>
      </header>

      <main className="layout">
        <aside className="sidebar">
          <div className="sidebar-head">
            <span>项目 / 会话</span>
            <button onClick={() => void loadSessions(false)} title="刷新列表">
              刷新
            </button>
          </div>
          {listError && <p className="bad sidebar-msg">列表读取失败：{listError}</p>}
          {!list && !listError && <p className="sidebar-msg">加载中…</p>}
          <div className="projects">
            {(list?.projects ?? []).map((p) => {
              const key = p.cwd.toLowerCase()
              const open = expanded[key] ?? false
              return (
                <div key={p.cwd} className="project">
                  <button
                    className={`project-head ${cwd === p.cwd ? 'current' : ''}`}
                    onClick={() => {
                      setExpanded((prev) => ({ ...prev, [key]: !open }))
                      setCwd(p.cwd)
                    }}
                    title={p.cwd}
                  >
                    <span className="caret">{open ? '▾' : '▸'}</span>
                    <span className="project-name">{p.name}</span>
                    <span className="count">{p.sessions.length}</span>
                  </button>
                  {open && (
                    <div className="sessions">
                      {p.sessions.length === 0 && <div className="session-empty">（暂无会话）</div>}
                      {p.sessions.map((s) => (
                        <SessionRow
                          key={s.sessionId}
                          s={s}
                          active={s.sessionId === activeSessionId}
                          onOpen={() => void openSession(s)}
                          onRename={() => {
                            setDialogValue(s.customTitle || s.title)
                            setDialog({ kind: 'rename', session: s })
                          }}
                          onFork={() => void doFork(s)}
                          onArchive={() => void toggleArchive(s)}
                          onDelete={() => setDialog({ kind: 'delete', session: s })}
                        />
                      ))}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
          {list?.hasMore && (
            <button className="load-more" onClick={() => void loadMore()} disabled={loadingMore}>
              {loadingMore ? '加载中…' : '加载更多会话'}
            </button>
          )}
        </aside>

        <section className="chat">
          <div className="messages" ref={scrollRef}>
            {items.length === 0 && (
              <div className="empty">
                <h1>{activeSessionId ? '这个会话还没有消息' : '从 Claude Code 的配置跑起'}</h1>
                <p>
                  模型与供应商来自 <code>~/.claude/settings.json</code>；会话在{' '}
                  <code>~/.claude/projects</code>，与终端 <code>claude</code> 共用。
                </p>
                <p>输入 / 唤起斜杠命令，输入 @ 引用文件；左侧可选项目里的会话直接续聊。</p>
              </div>
            )}
            {items.map((it) => (
              <MessageRow key={it.id} item={it} onLoadSubagents={(id) => void loadSubagentsFor(id)} />
            ))}
          </div>

          <footer className="composer">
            <div className="composer-main">
              {palette && palette.items.length > 0 && (
                <div className="palette">
                  {palette.items.map((it, i) => (
                    <button
                      key={it}
                      className={i === palette.index ? 'active' : ''}
                      onMouseEnter={() => setPalette({ ...palette, index: i })}
                      onMouseDown={(e) => {
                        e.preventDefault()
                        pickPaletteItem(it)
                      }}
                    >
                      {palette.kind === 'slash' ? '/' + it : it}
                    </button>
                  ))}
                </div>
              )}
              {attachments.length > 0 && (
                <div className="attachments">
                  {attachments.map((a) => (
                    <span key={a.key} className="chip">
                      <span className="chip-name">{a.name}</span>
                      <span className="chip-size">{(a.sizeBytes / 1024).toFixed(0)} KB</span>
                      <button onClick={() => removeAttachment(a.key)} title="移除">
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <textarea
                value={input}
                placeholder={
                  busy
                    ? '正在回复…（可继续输入并发送，会排队） Enter 发送'
                    : activeSessionId
                      ? `继续「${activeSummary?.title ?? activeSessionId.slice(0, 8)}」…  / 命令，@ 引用文件`
                      : '输入消息，/ 唤起命令，@ 引用文件；Enter 发送，Shift+Enter 换行'
                }
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (palette && palette.items.length) {
                    if (e.key === 'ArrowDown') {
                      e.preventDefault()
                      setPalette({ ...palette, index: (palette.index + 1) % palette.items.length })
                      return
                    }
                    if (e.key === 'ArrowUp') {
                      e.preventDefault()
                      setPalette({ ...palette, index: (palette.index - 1 + palette.items.length) % palette.items.length })
                      return
                    }
                    if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
                      e.preventDefault()
                      pickPaletteItem(palette.items[palette.index] ?? palette.items[0])
                      return
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault()
                      setPalette(null)
                      return
                    }
                  }
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    void send()
                  }
                }}
                rows={3}
              />
              <div className="composer-row">
                <div className="composer-tools">
                  <button onClick={() => void attachFiles()} title="附加图片或 PDF">
                    附件
                  </button>
                  <span className="mode-tag">
                    {permissionMode}
                    {pending > 1 ? ` · 队列 ${pending - 1}` : ''}
                  </span>
                </div>
                <div className="composer-side">
                  {busy && (
                    <button className="danger" onClick={() => void window.cc.interrupt()}>
                      中断
                    </button>
                  )}
                  <button
                    className="primary"
                    onClick={() => void send()}
                    disabled={!input.trim() && attachments.length === 0}
                  >
                    发送
                  </button>
                </div>
              </div>
            </div>
          </footer>
        </section>

        <aside className="side">
          <h2>预检</h2>
          {preflightError && <p className="bad">预检失败：{preflightError}</p>}
          {preflight && <PreflightView p={preflight} />}
          <h2>当前会话</h2>
          <dl className="kv">
            <dt>session</dt>
            <dd className="mono">{sessionId || '（尚未创建）'}</dd>
            <dt>model</dt>
            <dd className="mono">{initModel || '（init 后显示）'}</dd>
            <dt>effort</dt>
            <dd>{effort}</dd>
            <dt>权限模式</dt>
            <dd>{permissionMode}</dd>
            <dt>命令数</dt>
            <dd>{slashCommands.length || '（init 后显示）'}</dd>
            <dt>stderr</dt>
            <dd>{stderrCount} 行（已折叠）</dd>
          </dl>
        </aside>
      </main>

      {permission && (
        <div className="modal-backdrop">
          <div
            className="modal modal-perm"
            tabIndex={-1}
            onKeyDown={(e) => {
              const tag = (e.target as HTMLElement | null)?.tagName ?? ''
              if (e.key === 'Escape') {
                e.preventDefault()
                void answerPermission('deny')
              } else if (e.key === 'Enter' && tag !== 'SELECT' && tag !== 'BUTTON') {
                e.preventDefault()
                void answerPermission('allow')
              }
            }}
          >
            <h2>需要授权：{permission.toolName}</h2>
            <div className="perm-preview">
              <ToolPreview name={permission.toolName} input={permission.input} maxLines={120} />
            </div>
            <div className="modal-actions">
              {permission.destinations.length > 0 && (
                <select
                  value={permDest || permission.destinations[0].destination}
                  onChange={(e) => setPermDest(e.target.value)}
                  title="总是允许时把规则写到哪里"
                >
                  {permission.destinations.map((d) => (
                    <option key={d.destination} value={d.destination}>
                      {destLabel(d.destination)} · {d.summary}
                    </option>
                  ))}
                </select>
              )}
              <button className="primary" autoFocus onClick={() => void answerPermission('allow')}>
                允许一次
              </button>
              <button
                onClick={() =>
                  void answerPermission('allow-always', permDest || permission.destinations[0]?.destination)
                }
                disabled={!permission.hasSuggestions}
                title={permission.hasSuggestions ? '把规则交给 CLI 写入所选范围' : '该请求没有可持久化的建议'}
              >
                总是允许
              </button>
              <button className="danger" onClick={() => void answerPermission('deny')}>
                拒绝
              </button>
            </div>
            <p className="hint">Enter = 允许一次，Esc = 拒绝。「总是允许」会把规则交给 CLI 写入上面所选的范围。</p>
          </div>
        </div>
      )}

      {dialog?.kind === 'rename' && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2>重命名会话</h2>
            <input
              className="text-input"
              autoFocus
              value={dialogValue}
              onChange={(e) => setDialogValue(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitRename()
                if (e.key === 'Escape') setDialog(null)
              }}
            />
            <p className="hint">写入会话的 custom-title 条目（与终端 /rename 等价）。</p>
            <div className="modal-actions">
              <button onClick={() => setDialog(null)}>取消</button>
              <button className="primary" onClick={() => void submitRename()}>
                保存
              </button>
            </div>
          </div>
        </div>
      )}

      {dialog?.kind === 'delete' && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2>删除会话？</h2>
            <p>
              将从 <code>~/.claude/projects</code> 删除「{dialog.session.title}」，不可恢复。
            </p>
            <div className="modal-actions">
              <button onClick={() => setDialog(null)}>取消</button>
              <button className="danger" onClick={() => void confirmDelete()}>
                删除
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

/* ----------------------------- 子组件 ----------------------------- */

function SessionRow(props: {
  s: SessionSummary
  active: boolean
  onOpen: () => void
  onRename: () => void
  onFork: () => void
  onArchive: () => void
  onDelete: () => void
}): React.JSX.Element {
  const { s, active } = props
  return (
    <div className={`session ${active ? 'active' : ''} ${s.archived ? 'archived' : ''}`}>
      <button className="session-main" onClick={props.onOpen} title={`${s.title}\n${s.sessionId}`}>
        <span className="session-title">{s.title}</span>
        <span className="session-meta">
          {relTime(s.lastModified)}
          {s.gitBranch ? ` · ${s.gitBranch}` : ''}
          {s.tag ? ` · #${s.tag}` : ''}
          {s.archived ? ' · 已归档' : ''}
        </span>
      </button>
      <div className="session-actions">
        <button title="重命名" onClick={props.onRename}>
          改
        </button>
        <button title="分叉" onClick={props.onFork}>
          叉
        </button>
        <button title={s.archived ? '取消归档' : '归档'} onClick={props.onArchive}>
          {s.archived ? '解' : '档'}
        </button>
        <button title="删除" className="danger" onClick={props.onDelete}>
          删
        </button>
      </div>
    </div>
  )
}

function MessageRow({
  item,
  onLoadSubagents
}: {
  item: Item
  onLoadSubagents?: (callId: string) => void
}): React.JSX.Element {
  switch (item.kind) {
    case 'user':
      return (
        <div className="row user">
          <div className="tag">你</div>
          <div className="bubble">{item.text}</div>
        </div>
      )
    case 'assistant':
      return (
        <div className="row assistant">
          <div className="tag">助手</div>
          <div className="content">
            {item.thinking && (
              <details className="thinking">
                <summary>思考（{item.thinking.length} 字）</summary>
                <div className="pre">{item.thinking}</div>
              </details>
            )}
            <div className="text">{item.text || (item.open ? '…' : '(空回复)')}</div>
          </div>
        </div>
      )
    case 'tool':
      return <ToolCard item={item} onLoadSubagents={onLoadSubagents} />
    case 'notice':
      return (
        <div className={`row notice ${item.level}`}>
          <div className="tag">提示</div>
          <div className="text">{item.text}</div>
        </div>
      )
    case 'result':
      return <div className={`pill ${item.isError ? 'bad' : ''}`}>{item.text}</div>
  }
}

function PreflightView({ p }: { p: PreflightSnapshot }): React.JSX.Element {
  return (
    <dl className="kv">
      <dt>设置文件</dt>
      <dd className="mono" title={p.settings.configPath}>
        {p.settings.exists ? p.settings.configPath : '（未找到 settings.json）'}
      </dd>
      <dt>默认模型</dt>
      <dd className="mono">{p.settings.model ?? '（未设置）'}</dd>
      <dt>供应商</dt>
      <dd className="mono">{p.settings.baseUrl ?? '官方 Anthropic 端点'}</dd>
      <dt>模型列表</dt>
      <dd>
        {p.models.length} 项（{p.settings.modelPicker.length} 来自 modelPicker）
      </dd>
      <dt>认证</dt>
      <dd>
        {p.auth.loggedIn === undefined
          ? p.auth.error ?? '未知'
          : `${p.auth.loggedIn ? '已登录' : '未登录'} · ${p.auth.authMethod ?? '?'} · ${p.auth.apiProvider ?? '?'}`}
      </dd>
      <dt>网关</dt>
      <dd>
        {p.gateway.baseUrl
          ? p.gateway.reachable
            ? `可连通${p.gateway.httpStatus ? ` (HTTP ${p.gateway.httpStatus})` : ''} · ${p.gateway.modelCount} 个模型${p.gateway.error ? ` · ${p.gateway.error}` : ''}`
            : `不可达：${p.gateway.error ?? '连接失败'}`
          : '未配置 ANTHROPIC_BASE_URL'}
      </dd>
      <dt>CLI 版本</dt>
      <dd className="mono">
        系统 {p.cli.systemVersion ?? '?'} · SDK 自带 {p.cli.bundledCliVersion ?? '?'}
      </dd>
      <dt>Claude 目录</dt>
      <dd className="mono">{p.claudeHome}</dd>
    </dl>
  )
}

/* ----------------------------- 工具函数 ----------------------------- */

function appendDelta(items: Item[], field: 'text' | 'thinking', chunk: string): Item[] {
  const last = items[items.length - 1]
  if (last && last.kind === 'assistant' && last.open) {
    const merged: Item =
      field === 'text' ? { ...last, text: last.text + chunk } : { ...last, thinking: last.thinking + chunk }
    return [...items.slice(0, -1), merged]
  }
  return [
    ...items,
    {
      kind: 'assistant',
      id: nextId(),
      text: field === 'text' ? chunk : '',
      thinking: field === 'thinking' ? chunk : '',
      open: true
    }
  ]
}

function closeAssistant(items: Item[]): Item[] {
  const last = items[items.length - 1]
  if (last && last.kind === 'assistant' && last.open) {
    return [...items.slice(0, -1), { ...last, open: false }]
  }
  return items
}

function formatResult(ev: Extract<AgentEvent, { type: 'result' }>): string {
  const parts: string[] = [ev.isError ? `回合失败 (${ev.subtype})` : `回合结束 (${ev.subtype})`]
  if (ev.durationMs !== undefined) parts.push(`${(ev.durationMs / 1000).toFixed(1)}s`)
  if (ev.numTurns !== undefined) parts.push(`${ev.numTurns} 轮`)
  if (ev.costUsd !== undefined) parts.push(`$${ev.costUsd.toFixed(4)}`)
  if (ev.contextWindow !== undefined) parts.push(`窗口 ${ev.contextWindow.toLocaleString()}`)
  return parts.join(' · ')
}

function destLabel(d: string): string {
  switch (d) {
    case 'session':
      return '仅本次会话'
    case 'localSettings':
      return '项目本地设置'
    case 'projectSettings':
      return '项目设置'
    case 'userSettings':
      return '用户全局设置'
    case 'cliArg':
      return '本次命令行'
    default:
      return d
  }
}

/** M3：子代理事件挂到父工具卡的 children 下 */
function addToToolChildren(items: Item[], parentId: string, child: Item): Item[] {
  let found = false
  const next = items.map((it) => {
    if (it.kind !== 'tool' || it.callId !== parentId) return it
    found = true
    return { ...it, children: mergeChild(it.children ?? [], child) }
  })
  return found ? next : [...items, child]
}

function mergeChild(children: Item[], child: Item): Item[] {
  const last = children[children.length - 1]
  if (child.kind === 'assistant' && child.text) {
    if (last && last.kind === 'assistant') {
      const merged: Item = { ...last, text: last.text ? `${last.text}\n\n${child.text}` : child.text }
      return [...children.slice(0, -1), merged]
    }
  }
  if (child.kind === 'tool' && children.some((c) => c.kind === 'tool' && c.callId === child.callId)) {
    return children
  }
  return [...children, child]
}

function updateToolChildResult(items: Item[], callId: string, result: string, ok: boolean): Item[] {
  return items.map((it) => {
    if (it.kind !== 'tool' || !it.children) return it
    if (!it.children.some((c) => c.kind === 'tool' && c.callId === callId)) return it
    return {
      ...it,
      children: it.children.map((c) =>
        c.kind === 'tool' && c.callId === callId ? { ...c, result, ok } : c
      )
    }
  })
}

function updateToolItem(
  items: Item[],
  callId: string,
  patch: (t: Extract<Item, { kind: 'tool' }>) => Item
): Item[] {
  return items.map((it) => (it.kind === 'tool' && it.callId === callId ? patch(it) : it))
}
function relTime(ms: number): string {
  const diff = Date.now() - ms
  const min = Math.round(diff / 60000)
  if (min < 1) return '刚刚'
  if (min < 60) return `${min} 分钟前`
  const h = Math.round(min / 60)
  if (h < 24) return `${h} 小时前`
  const d = Math.round(h / 24)
  if (d < 30) return `${d} 天前`
  return new Date(ms).toLocaleDateString()
}
