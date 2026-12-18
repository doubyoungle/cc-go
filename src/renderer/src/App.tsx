import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AppSettings,
  AgentEvent,
  AttachmentPayload,
  ChatItem,
  EffortLevelName,
  MenuAction,
  PermissionDestination,
  PermissionModeName,
  PermissionRequestPayload,
  DiagnosticsSnapshot,
  PreflightSnapshot,
  ProjectGroup,
  SessionListResult,
  SessionSummary,
  ThemeMode
} from '../../shared/types'
import { ToolCard, ToolPreview } from './ToolCard'
import { TitleBar, THEME_LABEL } from './TitleBar'
import { SessionRow } from './SessionRow'
import { ProjectRow } from './ProjectRow'
import { DeleteProjectDialog, EditProjectDialog } from './ProjectDialogs'
import { Diagnostics } from './Diagnostics'
import { SettingsDialog } from './SettingsDialog'
import { Markdown } from './Markdown'
import { ContextStatusLine, ModelThinkingChip, PermissionChip } from './ComposerControls'
import type { UsageSnapshot } from './ComposerControls'

type Item = ChatItem

let seq = 0
const nextId = (): number => ++seq
const bumpSeq = (items: Item[]): void => {
  for (const it of items) if (it.id > seq) seq = it.id
}

type DialogState =
  | { kind: 'rename'; session: SessionSummary }
  | { kind: 'delete'; session: SessionSummary }
  | { kind: 'deleteProject'; project: ProjectGroup; running: number }
  | { kind: 'editProject'; project: ProjectGroup }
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
  const [dialogBusy, setDialogBusy] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [showArchived, setShowArchived] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null)
  const [settings, setSettings] = useState<AppSettings>({
    theme: 'auto',
    notifications: true,
    minimizeToTray: false,
    pinnedProjects: [],
    archivedProjects: [],
    projectAliases: {},
    showArchived: false,
    sendKey: 'enter'
  })
  const [systemDark, setSystemDark] = useState(true)
  const [diagOpen, setDiagOpen] = useState(false)
  const [menuAction, setMenuAction] = useState<MenuAction | null>(null)
  const [usage, setUsage] = useState<UsageSnapshot>({})
  const [streamedChars, setStreamedChars] = useState(0)
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null)
  const [sugIndex, setSugIndex] = useState(0)
  const [sugDismissed, setSugDismissed] = useState(false)
  const [phase, setPhase] = useState<string | null>(null)
  const [thinkingTokens, setThinkingTokens] = useState(0)
  const [promptSuggestion, setPromptSuggestion] = useState('')
  const settingsRef = useRef(settings)
  const titleRef = useRef('CC Desktop')
  const stickRef = useRef(true)
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const startedRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const fileSearchSeq = useRef(0)

  const busy = pending > 0

  const resolvedTheme: 'light' | 'dark' = settings.theme === 'auto' ? (systemDark ? 'dark' : 'light') : settings.theme

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  // 主题：auto 跟随系统（nativeTheme.themeSource 已由主进程按设置同步）
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: light)')
    const sync = (): void => setSystemDark(!mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
  }, [resolvedTheme])

  const cycleTheme = useCallback(async (): Promise<void> => {
    const order: ThemeMode[] = ['auto', 'dark', 'light']
    const next = order[(order.indexOf(settingsRef.current.theme) + 1) % order.length]
    setSettings(await window.cc.setSettings({ theme: next }))
  }, [])

  const toggleSetting = useCallback(async (key: 'notifications' | 'minimizeToTray'): Promise<void> => {
    setSettings(await window.cc.setSettings({ [key]: !settingsRef.current[key] }))
  }, [])

  const changeSetting = useCallback(async (patch: Partial<AppSettings>): Promise<void> => {
    setSettings(await window.cc.setSettings(patch))
  }, [])

  // 打开设置时拉一次诊断快照（版本号 / 设置路径 / claude 目录 / Electron 版本）
  useEffect(() => {
    if (!settingsOpen) return
    void window.cc
      .getDiagnostics()
      .then((s) => setSnapshot(s))
      .catch(() => undefined)
  }, [settingsOpen])

  // M4：全局快捷键（Ctrl+N 新会话 / Ctrl+B 侧栏 / Ctrl+K 聚焦输入 / Ctrl+. 中断 / Ctrl+D 诊断）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        void startFreshSession(cwd || undefined)
      } else if (k === 'b') {
        e.preventDefault()
        setSidebarOpen((v) => !v)
      } else if (k === 'k') {
        e.preventDefault()
        composerRef.current?.focus()
      } else if (k === '.') {
        if (startedRef.current) {
          e.preventDefault()
          void window.cc.interrupt()
        }
      } else if (k === 'd') {
        e.preventDefault()
        setDiagOpen((v) => !v)
      }
      else if (k === ',') {
        e.preventDefault()
        setSettingsOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cwd])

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
          setStreamedChars((n) => n + ev.text.length)
          // 开始出正文 → 不再处于思考阶段
          setThinkingTokens((n) => (n === 0 ? n : 0))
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
          // 本地斜杠命令（/cost、/rename、/clear…）不算「回合结束」：只收起正在进行的气泡，不补结果行
          if (ev.local) {
            setItems((prev) => closeAssistant(prev))
          } else {
            setItems((prev) => [
              ...closeAssistant(prev),
              { kind: 'result', id: nextId(), isError: ev.isError, text: formatResult(ev) }
            ])
          }
          setPending((n) => Math.max(0, n - 1))
          if (!ev.local && settingsRef.current.notifications && !document.hasFocus()) {
            void window.cc.notify({
              title: `CC Desktop · ${titleRef.current}`,
              body: ev.isError ? '回合出错，回到窗口查看' : '回合已完成'
            })
          }
          return
        case 'usage': {
          setUsage((prev) => {
            const next: UsageSnapshot = { ...prev }
            if (ev.contextTokens !== undefined) next.contextTokens = ev.contextTokens
            if (ev.contextWindow !== undefined) next.contextWindow = ev.contextWindow
            if (ev.inputTokens !== undefined) next.inputTokens = ev.inputTokens
            if (ev.outputTokens !== undefined) next.outputTokens = ev.outputTokens
            if (ev.cacheReadTokens !== undefined) next.cacheReadTokens = ev.cacheReadTokens
            if (ev.cacheWriteTokens !== undefined) next.cacheWriteTokens = ev.cacheWriteTokens
            if (ev.durationMs !== undefined) next.durationMs = ev.durationMs
            if (ev.costUsd !== undefined) next.costUsd = ev.costUsd
            if (ev.numTurns !== undefined) next.numTurns = ev.numTurns
            if (ev.durationMs && ev.outputTokens) {
              const sec = ev.durationMs / 1000
              if (sec > 0) next.throughput = Math.max(1, Math.round(ev.outputTokens / sec))
            }
            return next
          })
          return
        }
        case 'status': {
          setPhase(
            ev.status === 'compacting' ? '压缩上下文…' : ev.status === 'requesting' ? '请求中…' : null
          )
          return
        }
        case 'thinking-tokens': {
          setThinkingTokens(ev.estimated)
          return
        }
        case 'prompt-suggestion': {
          // Claude Code 自带的「下一句提示」预测
          setPromptSuggestion(ev.text.trim())
          return
        }
        case 'session-title': {
          // /rename 之后 CLI 发来的新标题（侧栏由 watchProjects 自动刷新）
          if (ev.title) pushNotice('info', `会话已重命名为「${ev.title}」`)
          return
        }
        case 'conversation-reset': {
          // /clear：CLI 开了新的 conversation，清空当前消息流
          setItems([])
          setActiveSessionId('')
          if (ev.newSessionId) setSessionId(ev.newSessionId)
          setStreamedChars(0)
          setThinkingTokens(0)
          pushNotice('info', '已清空上下文（/clear）')
          return
        }
        case 'closed':
          startedRef.current = false
          setPending(0)
          setPhase(null)
          setThinkingTokens(0)
          return
      }
    },
    [pushNotice]
  )

  // 首屏：预检 + 列表 + 事件订阅
  useEffect(() => {
    void loadPreflight()
    void loadSessions(false)
    void window.cc.getSettings().then((s) => {
      settingsRef.current = s
      setSettings(s)
      setShowArchived(s.showArchived)
    })
    const offEvent = window.cc.onAgentEvent((ev) => applyEvent(ev))
    const offPermission = window.cc.onPermissionRequest((req) => {
      setPermDest('')
      setPermission(req)
    })
    const offSessions = window.cc.onSessionsChanged(() => {
      void loadSessions(false)
    })
    const offMenu = window.cc.onMenuAction((action) => setMenuAction(action))
    return () => {
      offEvent()
      offPermission()
      offSessions()
      offMenu()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 托盘菜单动作（新会话 / 诊断）用最新闭包执行
  useEffect(() => {
    if (!menuAction) return
    if (menuAction === 'new-session') void startFreshSession(cwd || undefined)
    else if (menuAction === 'open-diagnostics') setDiagOpen(true)
    setMenuAction(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [menuAction])

  useEffect(() => {
    const el = scrollRef.current
    if (el && stickRef.current) el.scrollTop = el.scrollHeight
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
      // 已经完整敲了命令（如 /compact）时，回车直接执行；否则补全成「/名字 」让用户接着敲参数
      const exact = input.slice(1).trim().toLowerCase() === item.toLowerCase()
      setInput('/' + item + ' ')
      setPalette(null)
      if (exact) void send('/' + item)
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
    stickRef.current = true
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
    stickRef.current = true
    setActiveSessionId('')
    setSessionId('')
    setInitModel('')
    setItems([])
    setPending(0)
    setAttachments([])
    setPalette(null)
    setCwd(dir)
  }

  const send = async (override?: string): Promise<void> => {
    const text = (override ?? input).trim()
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
    setPromptSuggestion('')
    setStreamedChars(0)
    setPhase(null)
    setThinkingTokens(0)
    setTurnStartedAt(Date.now())
    setSugIndex(0)
    setSugDismissed(false)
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
    const res = await window.cc.forkSession({ sessionId: s.sessionId, dir: s.cwd, title: `${s.title} (branch)` })
    if (!res.ok || !res.sessionId) {
      pushNotice('error', res.error ?? '分叉失败')
      return
    }
    await loadSessions(false)
    pushNotice('info', `已分叉为 ${res.sessionId.slice(0, 8)}…`)
    await openSession({
      sessionId: res.sessionId,
      title: `${s.title} (branch)`,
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

  /* --------------------- 项目操作（对齐 PI-Desktop 项目菜单） --------------------- */

  const openProjectFolder = async (target: string): Promise<void> => {
    const res = await window.cc.openPath(target)
    if (!res.ok) pushNotice('error', res.error ?? '打开文件夹失败')
  }

  const copyProjectText = async (text: string, what: string): Promise<void> => {
    await window.cc.copyText(text)
    pushNotice('info', `已复制${what}`)
  }

  const togglePinnedProject = async (p: ProjectGroup): Promise<void> => {
    const cur = settingsRef.current.pinnedProjects ?? []
    const has = cur.some((x) => x.toLowerCase() === p.cwd.toLowerCase())
    const next = has ? cur.filter((x) => x.toLowerCase() !== p.cwd.toLowerCase()) : [...cur, p.cwd]
    setSettings(await window.cc.setSettings({ pinnedProjects: next }))
  }

  const toggleArchivedProject = async (p: ProjectGroup): Promise<void> => {
    const cur = settingsRef.current.archivedProjects ?? []
    const has = cur.some((x) => x.toLowerCase() === p.cwd.toLowerCase())
    const next = has ? cur.filter((x) => x.toLowerCase() !== p.cwd.toLowerCase()) : [...cur, p.cwd]
    setSettings(await window.cc.setSettings({ archivedProjects: next }))
    pushNotice(
      'info',
      has ? `已恢复项目「${p.name}」` : `已归档项目「${p.name}」，点侧栏顶部「显示已归档」可见`
    )
  }

  const submitEditProject = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'editProject') return
    const project = dialog.project
    const name = dialogValue.trim()
    const map: Record<string, string> = { ...(settingsRef.current.projectAliases ?? {}) }
    for (const k of Object.keys(map)) {
      if (k.toLowerCase() === project.cwd.toLowerCase()) delete map[k]
    }
    if (name && name !== project.name) map[project.cwd] = name
    setDialog(null)
    setSettings(await window.cc.setSettings({ projectAliases: map }))
  }

  const confirmDeleteProject = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'deleteProject') return
    const project = dialog.project
    setDialogBusy(true)
    try {
      if (dialog.running > 0) await window.cc.stopAgent()
      const res = await window.cc.deleteProject({ cwd: project.cwd })
      if (!res.ok) {
        pushNotice('error', res.error ?? '删除项目失败')
        return
      }
      const key = project.cwd.toLowerCase()
      const cur = settingsRef.current
      const drop = (arr: string[]): string[] => (arr ?? []).filter((x) => x.toLowerCase() !== key)
      const aliases: Record<string, string> = {}
      for (const [k, v] of Object.entries(cur.projectAliases ?? {})) {
        if (k.toLowerCase() !== key) aliases[k] = v
      }
      setSettings(
        await window.cc.setSettings({
          pinnedProjects: drop(cur.pinnedProjects),
          archivedProjects: drop(cur.archivedProjects),
          projectAliases: aliases
        })
      )
      if (cwd.toLowerCase() === key) {
        setActiveSessionId('')
        setSessionId('')
        setItems([])
        setCwd('')
      }
      setDialog(null)
      pushNotice(
        'info',
        `已删除项目「${project.name}」${res.removedSessions ? `（${res.removedSessions} 个会话记录）` : ''}`
      )
      await loadSessions(false)
    } finally {
      setDialogBusy(false)
    }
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

  // 项目显示状态：置顶 / 归档 / 别名（都存在应用自身设置里，不写 ~/.claude）
  const pinnedSet = useMemo(
    () => new Set((settings.pinnedProjects ?? []).map((x) => x.toLowerCase())),
    [settings.pinnedProjects]
  )
  const archivedSet = useMemo(
    () => new Set((settings.archivedProjects ?? []).map((x) => x.toLowerCase())),
    [settings.archivedProjects]
  )
  const aliasMap = useMemo(() => {
    const m = new Map<string, string>()
    for (const [k, v] of Object.entries(settings.projectAliases ?? {})) m.set(k.toLowerCase(), v)
    return m
  }, [settings.projectAliases])

  useEffect(() => {
    titleRef.current = activeSummary?.title ?? 'CC Desktop'
  }, [activeSummary])

  /* ---------- 输入建议：Claude Code 自带的「下一句提示」（prompt_suggestion） ---------- */
  const suggestionList = useMemo(() => {
    const cli = promptSuggestion.includes('\n') ? '' : promptSuggestion.trim()
    const out: string[] = []
    if (!input) {
      if (cli) out.push(cli)
      return out
    }
    const q = input.toLowerCase()
    if (cli && cli.length > input.length && cli.toLowerCase().startsWith(q)) out.push(cli)
    if (input.startsWith('/')) {
      for (const c of slashCommands) {
        if (c.toLowerCase().startsWith(q) && c.length > input.length && !out.includes(c)) out.push(c)
      }
    }
    return out.slice(0, 6)
  }, [input, promptSuggestion, slashCommands])
  const suggestionIdx = suggestionList.length ? sugIndex % suggestionList.length : 0
  const suggestion = suggestionList[suggestionIdx] ?? ''
  const ghostSuffix =
    input && !sugDismissed && suggestion && suggestion.length > input.length &&
    suggestion.toLowerCase().startsWith(input.toLowerCase())
      ? suggestion.slice(input.length)
      : ''
  const showPlaceholderSuggestion = !input && !sugDismissed && !!suggestion
  const cycleSuggestion = (dir: number): void => {
    if (!suggestionList.length) return
    setSugIndex((i) => (i + dir + suggestionList.length) % suggestionList.length)
    setSugDismissed(false)
  }
  const acceptSuggestion = (): void => {
    if (!suggestion) return
    setInput(suggestion)
    setSugDismissed(false)
    requestAnimationFrame(() => {
      const el = composerRef.current
      if (el) {
        el.focus()
        el.setSelectionRange(suggestion.length, suggestion.length)
      }
    })
  }

  // 输入变化后重新允许建议
  useEffect(() => {
    setSugDismissed(false)
  }, [input])

  /* ----------------------------- 渲染 ----------------------------- */

  return (
    <div className="app">
      <TitleBar
        title={activeSummary?.title ?? 'CC Desktop'}
        sidebarOpen={sidebarOpen}
        theme={settings.theme}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onNewSession={() => void startFreshSession(cwd || undefined)}
        onCycleTheme={() => void cycleTheme()}
        onOpenDiagnostics={() => setDiagOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main className={`layout ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
        <aside className="sidebar">
          <div className="sidebar-head">
            <span>项目 / 会话</span>
            <div className="sidebar-head-actions">
              <button
                className={`archived-toggle ${showArchived ? 'on' : ''}`}
                title="显示或隐藏已归档的会话与项目"
                aria-pressed={showArchived}
                onClick={async () => {
                  const next = !settingsRef.current.showArchived
                  setShowArchived(next)
                  setSettings(await window.cc.setSettings({ showArchived: next }))
                }}
              >
                {showArchived ? '隐藏已归档' : '显示已归档'}
              </button>
              <button onClick={() => void loadSessions(false)} title="刷新列表">
                刷新
              </button>
            </div>
          </div>
          {listError && <p className="bad sidebar-msg">列表读取失败：{listError}</p>}
          {!list && !listError && <p className="sidebar-msg">加载中…</p>}
          <div className="projects">
            {(list?.projects ?? [])
              .map((p) => ({ ...p, visible: p.sessions.filter((s) => showArchived || !s.archived) }))
              .map((p) => {
                const key = p.cwd.toLowerCase()
                const open = expanded[key] ?? false
                const total = p.sessions.length
                const shown = p.visible.length
                return { p, key, open, total, shown }
              })
              .filter(({ key }) => showArchived || !archivedSet.has(key))
              .sort((a, b) => {
                const pa = pinnedSet.has(a.key) ? 0 : 1
                const pb = pinnedSet.has(b.key) ? 0 : 1
                return pa - pb || b.p.lastModified - a.p.lastModified
              })
              .map(({ p, key, open, total, shown }) => {
                const name = aliasMap.get(key) ?? p.name
                return (
                  <div key={p.cwd} className="project">
                    <ProjectRow
                      cwd={p.cwd}
                      name={name}
                      baseName={p.name}
                      open={open}
                      current={cwd === p.cwd}
                      pinned={pinnedSet.has(key)}
                      archived={archivedSet.has(key)}
                      count={shown}
                      total={total}
                      onToggle={() => {
                        setExpanded((prev) => ({ ...prev, [key]: !open }))
                        setCwd(p.cwd)
                      }}
                      onNewTask={() => void startFreshSession(p.cwd)}
                      onOpenFolder={() => void openProjectFolder(p.cwd)}
                      onEdit={() => {
                        setDialogValue(aliasMap.get(key) ?? p.name)
                        setDialog({ kind: 'editProject', project: p })
                      }}
                      onTogglePin={() => void togglePinnedProject(p)}
                      onToggleArchive={() => void toggleArchivedProject(p)}
                      onCopyName={() => void copyProjectText(name, '项目名称')}
                      onCopyPath={() => void copyProjectText(p.cwd, '项目路径')}
                      onDelete={() =>
                        setDialog({
                          kind: 'deleteProject',
                          project: p,
                          running: busy && cwd !== '' && cwd.toLowerCase() === key ? 1 : 0
                        })
                      }
                    />
                    {open && (
                      <div className="sessions">
                        {shown === 0 && (
                          <div className="session-empty">
                            {total === 0 ? '（暂无会话）' : `（已归档 ${total} 个，点上方「显示已归档」）`}
                          </div>
                        )}
                        {p.visible.map((s) => (
                          <SessionRow
                            key={s.sessionId}
                            s={s}
                            active={s.sessionId === activeSessionId}
                            running={s.sessionId === activeSessionId && pending > 0}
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

          <div className="sidebar-foot">
            <div className="sidebar-foot-row">
              <button onClick={() => setDiagOpen(true)} title="诊断中心 (Ctrl+D)">
                诊断
              </button>
              <button onClick={() => void cycleTheme()} title="切换主题：跟随系统 / 深色 / 浅色">
                主题·{THEME_LABEL[settings.theme]}
              </button>
            </div>
            <div className="sidebar-foot-row">
              <button
                className={settings.notifications ? 'on' : ''}
                aria-pressed={settings.notifications}
                onClick={() => void toggleSetting('notifications')}
                title="回合结束且窗口未聚焦时发系统通知"
              >
                通知
              </button>
              <button
                className={settings.minimizeToTray ? 'on' : ''}
                aria-pressed={settings.minimizeToTray}
                onClick={() => void toggleSetting('minimizeToTray')}
                title="关闭窗口时最小化到托盘而不是退出"
              >
                关闭到托盘
              </button>
              <span className="sidebar-version">{preflight?.appVersion ? `v${preflight.appVersion}` : ''}</span>
            </div>
          </div>
        </aside>

        <section className="chat">
          <div
            className="messages"
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget
              stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
            }}
          >
            <div className="thread">
              {items.length === 0 && (
                <div className="empty">
                  <div className="empty-mark">&gt;_</div>
                  <h1>{activeSessionId ? '这个会话还没有消息' : '开始新的对话'}</h1>
                  <p>
                    {cwd ? (
                      <>
                        当前目录 <code>{cwd}</code>
                      </>
                    ) : (
                      '先在左侧选一个项目，或用输入框里的目录按钮选择工作目录。'
                    )}
                  </p>
                  <p className="empty-tips">
                    输入 / 唤起斜杠命令 · 输入 @ 引用文件 · 模型与供应商来自 ~/.claude/settings.json
                  </p>
                </div>
              )}
              {items.map((it) => (
                <MessageRow key={it.id} item={it} onLoadSubagents={loadSubagentsFor} />
              ))}
            </div>
          </div>

          <footer className="composer">
            <div className="composer-stack">
              {palette && palette.items.length > 0 && (
                <div className="palette" role="listbox">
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
              <div className="composer-shell">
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
                <div className="composer-input-stage">
                  {showPlaceholderSuggestion && suggestion && (
                    <div className="composer-placeholder-suggestion" aria-hidden="true">
                      <span className="composer-suggestion-text">{suggestion}</span>
                      <span className="composer-suggestion-hint">Tab 接受 · Esc 忽略</span>
                      {suggestionList.length > 1 && (
                        <span className="composer-suggestion-navigation">
                          <button
                            type="button"
                            className="composer-suggestion-nav-button"
                            title="上一条建议"
                            aria-label="上一条建议"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => cycleSuggestion(-1)}
                          >
                            ‹
                          </button>
                          <span className="composer-suggestion-position">
                            {suggestionIdx + 1}/{suggestionList.length}
                          </span>
                          <button
                            type="button"
                            className="composer-suggestion-nav-button"
                            title="下一条建议"
                            aria-label="下一条建议"
                            onMouseDown={(e) => e.preventDefault()}
                            onClick={() => cycleSuggestion(1)}
                          >
                            ›
                          </button>
                        </span>
                      )}
                    </div>
                  )}
                  {!!ghostSuffix && (
                    <div className="composer-ghost" aria-hidden="true">
                      <span className="composer-ghost-typed">{input}</span>
                      <span className="composer-ghost-rest">{ghostSuffix}</span>
                    </div>
                  )}
                <textarea
                  ref={composerRef}
                  className="composer-input"
                  value={input}
                  placeholder={
                    showPlaceholderSuggestion || ghostSuffix
                      ? ''
                      : busy
                        ? '正在回复…（可继续输入，会排队）'
                        : activeSessionId
                          ? `继续「${activeSummary?.title ?? activeSessionId.slice(0, 8)}」…`
                          : '输入消息，/ 唤起命令，@ 引用文件'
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
                        setPalette({
                          ...palette,
                          index: (palette.index - 1 + palette.items.length) % palette.items.length
                        })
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
                    // M5.7 输入建议：Tab / → 采纳，Esc 忽略，空输入 ↑↓ 切换候选
                    if (!e.nativeEvent.isComposing && suggestion) {
                      const el = e.currentTarget
                      const atEnd =
                        el.selectionStart === el.value.length && el.selectionEnd === el.value.length
                      const plain = !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
                      const wantAccept =
                        (e.key === 'Tab' && plain) || (e.key === 'ArrowRight' && plain && atEnd)
                      if (wantAccept) {
                        e.preventDefault()
                        acceptSuggestion()
                        return
                      }
                      if (e.key === 'Escape' && (ghostSuffix || showPlaceholderSuggestion)) {
                        e.preventDefault()
                        setSugDismissed(true)
                        return
                      }
                    }
                    if (!input && suggestionList.length > 1) {
                      if (e.key === 'ArrowUp') {
                        e.preventDefault()
                        cycleSuggestion(-1)
                        return
                      }
                      if (e.key === 'ArrowDown') {
                        e.preventDefault()
                        cycleSuggestion(1)
                        return
                      }
                    }
                    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                      const ctrlSend = (settingsRef.current.sendKey ?? 'enter') === 'ctrl-enter'
                      const withMod = e.ctrlKey || e.metaKey
                      const shouldSend = ctrlSend ? withMod : !e.shiftKey
                      if (shouldSend) {
                        e.preventDefault()
                        void send()
                      }
                    }
                  }}
                  rows={2}
                />
                </div>
                <div className="composer-toolbar">
                  <div className="composer-left">
                    <button
                      className="composer-icon"
                      title="附加图片或 PDF"
                      aria-label="附加附件"
                      onClick={() => void attachFiles()}
                    >
                      <IconPlusSmall />
                    </button>
                    <button
                      className="composer-chip"
                      title={cwd ? `工作目录：${cwd}（点击更换）` : '选择工作目录'}
                      onClick={pickDirectory}
                    >
                      <span className="chip-label">
                        {cwd ? (cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd) : '选择目录'}
                      </span>
                    </button>
                    <PermissionChip
                      mode={permissionMode}
                      onChange={(m) => void changeMode(m)}
                      disabled={!preflight}
                    />
                  </div>
                  <div className="composer-right">
                    <ModelThinkingChip
                      model={model}
                      effort={effort}
                      effortOptions={effortOptions}
                      models={preflight?.models ?? []}
                      onModel={(m) => void changeModel(m)}
                      onEffort={(l) => void changeEffort(l)}
                      disabled={!preflight}
                    />
                    {pending > 1 && <span className="queue-tag">队列 {pending - 1}</span>}
                    {busy && (
                      <button
                        className="composer-icon stop"
                        title="中断 (Ctrl+.)"
                        aria-label="中断"
                        onClick={() => void window.cc.interrupt()}
                      >
                        <IconStop />
                      </button>
                    )}
                    <button
                      className="send-btn"
                      title="发送 (Enter)"
                      aria-label="发送"
                      onClick={() => void send()}
                      disabled={!input.trim() && attachments.length === 0}
                    >
                      <IconSend />
                    </button>
                  </div>
                </div>
              </div>
              <ContextStatusLine
                usage={usage}
                busy={busy}
                streamedChars={streamedChars}
                turnStartedAt={turnStartedAt}
                phase={phase}
                thinkingTokens={thinkingTokens}
              />
            </div>
          </footer>
        </section>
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

      {dialog?.kind === 'deleteProject' && (
        <DeleteProjectDialog
          name={aliasMap.get(dialog.project.cwd.toLowerCase()) ?? dialog.project.name}
          cwd={dialog.project.cwd}
          sessionCount={dialog.project.sessions.length}
          runningCount={dialog.running}
          busy={dialogBusy}
          onCancel={() => {
            if (!dialogBusy) setDialog(null)
          }}
          onConfirm={() => void confirmDeleteProject()}
        />
      )}

      {dialog?.kind === 'editProject' && (
        <EditProjectDialog
          baseName={dialog.project.name}
          cwd={dialog.project.cwd}
          value={dialogValue}
          onChange={setDialogValue}
          onOpenFolder={() => void openProjectFolder(dialog.project.cwd)}
          onSave={() => void submitEditProject()}
          onCancel={() => setDialog(null)}
        />
      )}

      <SettingsDialog
        open={settingsOpen}
        settings={settings}
        preflight={preflight}
        snapshot={snapshot}
        onChange={changeSetting}
        onOpenPath={(p) => void openProjectFolder(p)}
        onOpenExternal={(u) => void window.cc.openExternal(u)}
        onClearDiagnostics={() => {
          void window.cc.clearDiagnostics().then(() => window.cc.getDiagnostics().then(setSnapshot))
        }}
        onClose={() => setSettingsOpen(false)}
      />

      <Diagnostics
        open={diagOpen}
        sessionId={sessionId || activeSessionId || undefined}
        preflight={preflight}
        preflightError={preflightError}
        onReloadPreflight={() => void loadPreflight()}
        onClose={() => setDiagOpen(false)}
      />
      <div className="window-border" aria-hidden="true" />
    </div>
  )
}

/* ----------------------------- 子组件 ----------------------------- */

function IconSend(): React.JSX.Element {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 13V3.5M8 3.5L4 7.5M8 3.5l4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

function IconStop(): React.JSX.Element {
  return (
    <svg width="11" height="11" viewBox="0 0 12 12" aria-hidden="true">
      <rect x="1.5" y="1.5" width="9" height="9" rx="2" fill="currentColor" />
    </svg>
  )
}

function IconPlusSmall(): React.JSX.Element {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}

const MessageRow = memo(function MessageRow({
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
          <div className="bubble">{item.text}</div>
        </div>
      )
    case 'assistant':
      return (
        <div className="row assistant">
          <div className="content">
            {item.thinking && (
              <details className="thinking">
                <summary>思考 · {item.thinking.length} 字</summary>
                <div className="pre">{item.thinking}</div>
              </details>
            )}
            {item.text ? (
              <Markdown text={item.text} />
            ) : (
              <div className="text">{item.open ? '…' : '(空回复)'}</div>
            )}
          </div>
        </div>
      )
    case 'tool':
      return <ToolCard item={item} onLoadSubagents={onLoadSubagents} />
    case 'notice':
      return (
        <div className={`row notice ${item.level}`}>
          <div className="text">{item.text}</div>
        </div>
      )
    case 'result':
      return (
        <div className="row result">
          <span className={`pill ${item.isError ? 'bad' : ''}`}>{item.text}</span>
        </div>
      )
  }
})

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
