import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { newPermissionState, validPermission } from './newPermission'
import type {
  AppSettings,
  AgentEvent,
  AttachmentPayload,
  ChatItem,
  EffortLevelName,
  MenuAction,
  ModelCallUsage,
  PermissionDestination,
  PermissionModeName,
  PermissionRequestPayload,
  DiagnosticsSnapshot,
  PreflightSnapshot,
  ProjectGroup,
  SessionListResult,
  SessionSyncEvent,
  SessionSummary,
  SessionUsageScopes,
  SessionCapabilities,
  ThemeMode,
  TurnMetrics,
  UpdateState
} from '../../shared/types'
import { CopyMessage, ExecutionRun, readingRows, SidebarGrip } from './Reading'
import { MessageQueue, useMessageQueue } from './MessageQueue'
import { TurnSummary, turnTools } from './TurnSummary'
import { TurnUsageCapsule } from './TurnUsageCapsule'
import { ThinkingRow } from './ThinkingRow'
import { CompactBoundary, CompactSummaryRow } from './CompactRows'
import { userTextPreview } from './userTextPreview'
import './tasks.css'
import './reading.css'
import './developer.css'
import { useReadingPosition } from './useReadingPosition'
import { Library, visited } from './Library'
import { buildSessionTree, mergeBranchLinks, storedParentMap, storedParentTitles, type BranchLink } from './sessionTree'
import { BranchTree } from './BranchTree'
import { ThreadSearch, QuestionRail } from './ThreadSearch'
import { ExportDialog } from './ExportDialog'
import { useDraft, discardDraft } from './useDraft'
import './library.css'
import './conversation.css'
import { ToolCard, ToolPreview } from './ToolCard'
import { TitleBar, THEME_LABEL } from './TitleBar'
import { SessionToolbar } from './SessionToolbar'
import { SessionRow } from './SessionRow'
import { ProjectViewMenu } from './ProjectViewMenu'
import { ProjectRow } from './ProjectRow'
import { DeleteProjectDialog, EditProjectDialog } from './ProjectDialogs'
import { BulkBar } from './BulkBar'
import { BulkDeleteDialog } from './BulkDialogs'
import {
  clearSelection,
  isProjectSelected,
  isSessionSelected,
  planBulkArchive,
  planBulkDelete,
  selectionCount,
  toggleProject,
  toggleSelectAll,
  toggleSession,
  type BulkCandidate,
  type BulkProjectRef,
  type BulkRef,
  type BulkSelection
} from './bulkSelection'
import { Diagnostics } from './Diagnostics'
import { SettingsDialog } from './SettingsDialog'
import { Markdown } from './Markdown'
import { ContextStatusLine, ModelThinkingChip, PermissionChip } from './ComposerControls'
import { ContextVisual } from './ContextVisual'
import { createContextRefresh, livePromptTokens } from './contextRefresh'
import { setLocale, T } from './i18n'
import {
  COMPOSER_METRICS_REFRESH_MS,
  composerRuntimeMetrics,
  endStreamSegment,
  growStreamSegment,
  runtimeHintParts,
  streamingTps,
  type StreamSegment
} from './composerMetrics'
import { clearContextUsage, mergeUsage, resetTurnUsage } from './usageState'
import { turnUsageBreakdown } from './turnUsage'
import type { UsageSnapshot } from './ComposerControls'
import { normalizeEffort, resolveEffortPlan } from '../../shared/effort'
import {
  applySessionSyncItems,
  coalesceSessionSyncEvents,
  decideSessionSync,
  findExternalUserTurnIndex
} from '../../shared/sessionSync'

type Item = ChatItem

/** 旧回合没有工具时复用同一个空数组，避免 memo 行因新数组引用失效 */
const EMPTY_TOOLS: Extract<ChatItem, { kind: 'tool' }>[] = []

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
  | { kind: 'bulkDelete'; sessions: BulkRef[]; projects: BulkProjectRef[]; skipped: number }
  | null

type PaletteState = { kind: 'slash' | 'file'; items: string[]; index: number } | null


const PAGE_SIZE = 300
const projectNames = new Intl.Collator('zh-CN-u-co-pinyin', { numeric: true, sensitivity: 'base' })
const MENTION_RE = /(?:^|\s)@([^\s@]*)$/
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
  const [permissionChoice] = useState(() => newPermissionState(setPermissionMode))
  const changingPermission = useRef(false)
  const startingAgent = useRef(false)
  const [slashCommands, setSlashCommands] = useState<string[]>([])
  const [capabilities, setCapabilities] = useState<SessionCapabilities | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [palette, setPalette] = useState<PaletteState>(null)
  const {state: queue, actions: delivery} = useMessageQueue()
  const toolsByTurn = useMemo(() => turnTools(items), [items])
  const [sessionId, setSessionId] = useState<string>('')
  const draftKey = sessionId || activeSessionId || 'project:' + cwd.toLowerCase()
  const { input, setInput, attachments, setAttachments, clearSent } = useDraft(draftKey)
  const hasDraft = useRef(false)
  hasDraft.current = Boolean(input || attachments.length)
  const [library, setLibrary] = useState<'search' | 'recent' | null>(null)
  const [find, setFind] = useState<{ query: string; messageUuid?: string; nonce: number } | null>(null)
  const [exportSession, setExportSession] = useState<SessionSummary | null>(null)
  const [openedSummary, setOpenedSummary] = useState<SessionSummary | null>(null)
  const [initModel, setInitModel] = useState<string>('')
  const [permission, setPermission] = useState<PermissionRequestPayload | null>(null)
  const [permDest, setPermDest] = useState<string>('')
  const [stderrCount, setStderrCount] = useState(0)
  const [dialog, setDialog] = useState<DialogState>(null)
  const [dialogValue, setDialogValue] = useState('')
  const [dialogBusy, setDialogBusy] = useState(false)
  const [bulk, setBulk] = useState<BulkSelection | null>(null)
  const [bulkBusy, setBulkBusy] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [sidebarOpen, setSidebarOpen] = useState(true)
  /** 窄屏（<=700px）：侧栏自动收起，点开时以浮层覆盖正文；宽屏偏好 sidebarOpen 原样保留 */
  const [narrow, setNarrow] = useState<boolean>(() =>
    typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 700px)').matches : false
  )
  const [narrowSidebarOpen, setNarrowSidebarOpen] = useState(false)
  const sidebarVisible = narrow ? narrowSidebarOpen : sidebarOpen
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<DiagnosticsSnapshot | null>(null)
  const [update, setUpdate] = useState<UpdateState | null>(null)
  const [settings, setSettings] = useState<AppSettings>({
    theme: 'auto',
    notifications: true,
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
    autoCheckUpdates: true,
    modelContextWindows: {}
  })
  // 界面语言：每次渲染按设置同步（T() 读取模块级 locale）
  setLocale(settings.language)
  const [systemDark, setSystemDark] = useState(true)
  const [diagOpen, setDiagOpen] = useState(false)
  const [parallel, setParallel] = useState<import('../../shared/types').ParallelActivity[]>([])
  const initialWindowRead = useRef(false)
  useEffect(() => {
    if (typeof window.cc.windowSlot !== 'number') return
    if (!initialWindowRead.current) {
      initialWindowRead.current = true
      void window.cc.initialSession?.().then(s => { if (s) void openSession(s) })
    }
    return window.cc.onParallel?.(setParallel)
  }, [])
  const [menuAction, setMenuAction] = useState<MenuAction | null>(null)
  const [usage, setUsage] = useState<UsageSnapshot>({})
  /** 会话级三档统计（最近请求 / 本轮 / 全会话）：展开状态行浮层时按需读取 */
  const [usageScopes, setUsageScopes] = useState<SessionUsageScopes>({})
  /** 读一次当前会话的三档统计（要顺序读完整条转录，只在展开用量浮层时调用） */
  const requestUsageScopes = useCallback((): void => {
    const id = sessionId || activeSessionId
    if (!id) return
    window.cc
      .loadUsageScopes({ sessionId: id, dir: cwd })
      .then((next) => setUsageScopes(next))
      .catch(() => undefined)
  }, [sessionId, activeSessionId, cwd])
  /** 当前（或刚结束的）模型响应的流式片段：状态行的实时生成速度按片段算 */
  const [streamSegment, setStreamSegment] = useState<StreamSegment | null>(null)
  const [streamedChars, setStreamedChars] = useState(0)
  const [turnStartedAt, setTurnStartedAt] = useState<number | null>(null)
  const [firstTokenAt, setFirstTokenAt] = useState<number | null>(null)
  const [, setMetricsTick] = useState(0)
  const [sugIndex, setSugIndex] = useState(0)
  const [sugDismissed, setSugDismissed] = useState(false)
  const [phase, setPhase] = useState<string | null>(null)
  const [thinkingTokens, setThinkingTokens] = useState(0)
  const [promptSuggestion, setPromptSuggestion] = useState('')
  const settingsRef = useRef(settings)
  const titleRef = useRef('CC Go')
  /** 主模型 id（init / model-changed 给的那个）：用量事件里给 modelContextWindows 当 key */
  const modelKeyRef = useRef('')
  const reading = useReadingPosition(items)
  const historyRequest = useRef(0)
  const [switching, setSwitching] = useState(false)
  const rows = useMemo(() => readingRows(items), [items])
  // 对话导航只收集提问、工具与已完成的回复，避免每个流式片段触发重绘
  const inMap = (it: ChatItem) => it.kind === 'user' || it.kind === 'tool' || (it.kind === 'assistant' && !it.open && !!it.text.trim())
  const questionItemsRef = useRef<ChatItem[]>([])
  const questionItems = useMemo(() => {
    const prev = questionItemsRef.current
    let count = 0
    let same = true
    for (const item of items) {
      if (!inMap(item)) continue
      if (prev[count] !== item) { same = false; break }
      count++
    }
    if (same && count === prev.length) return prev
    const next = items.filter(inMap)
    questionItemsRef.current = next
    return next
  }, [items])
  /**
   * 每条助手回复 → 本轮整轮用量（挂在回复下面的胶囊用）。
   * 只有「本轮最后一个非空助手回复 + 紧跟着 result 行」才挂：中途的思考 / 工具段不挂，
   * 回合以工具调用收尾时也不挂（那条回复不在回合末尾）。
   */
  const usageByReply = useMemo(() => {
    const map = new Map<number, TurnMetrics>()
    let reply: number | null = null
    for (const it of items) {
      if (it.kind === 'assistant') {
        if (it.text.trim()) reply = it.id
      } else if (it.kind === 'result') {
        if (reply !== null && it.metrics && turnUsageBreakdown(it.metrics).totalTokens > 0) map.set(reply, it.metrics)
        reply = null
      } else if (it.kind === 'tool' || it.kind === 'user') {
        reply = null
      }
    }
    return map
  }, [items])
  const composerRef = useRef<HTMLTextAreaElement | null>(null)
  const startedRef = useRef(false)
  const fileSearchSeq = useRef(0)
  /** 本轮逐次模型调用（回复下方「Token 消耗明细」的「模型调用明细」） */
  const turnCallsRef = useRef<ModelCallUsage[]>([])
  /** 当前这次模型调用的起点：上一响应结束，或本轮发出消息 */
  const callStartRef = useRef<number | null>(null)
  /** 当前这次模型调用的首字时间 */
  const callFirstTokenRef = useRef<number | null>(null)
  /** 当前调用的响应 id（同一响应拆成多个 content block 时复用，不重复计数） */
  const callMessageIdRef = useRef('')
  /** result 的 usage 事件比 result 事件先到：先暂存整轮聚合，等 result 事件一起落到 result 行 */
  const turnTotalsRef = useRef<
    Pick<TurnMetrics, 'inputTokens' | 'outputTokens' | 'cacheReadTokens' | 'cacheWriteTokens' | 'durationMs' | 'costUsd' | 'numTurns'> | null
  >(null)
  /** 新的一次流式输出 / 工具调用：记下本次调用的起点与首字时间 */
  const noteStreamActivity = useCallback((): void => {
    const now = Date.now()
    if (callStartRef.current === null) callStartRef.current = now
    if (callFirstTokenRef.current === null) callFirstTokenRef.current = now
  }, [])
  /** 清掉本轮调用计时（切会话 / 新一轮 / 连接结束） */
  const resetTurnCalls = useCallback((boundary: number | null): void => {
    turnCallsRef.current = []
    turnTotalsRef.current = null
    callMessageIdRef.current = ''
    callFirstTokenRef.current = null
    callStartRef.current = boundary
  }, [])

  const busy = !!queue.active
  const occupied = busy || queue.waiting.length > 0

  /* ----------------------------- 外部 CLI 会话增量同步 ----------------------------- */
  const itemsRef = useRef<Item[]>(items)
  itemsRef.current = items
  const busyRef = useRef(busy)
  busyRef.current = busy
  const switchingRef = useRef(switching)
  switchingRef.current = switching
  const syncTokenRef = useRef(0)
  const syncViewRef = useRef<{ sessionId: string; token: number }>({ sessionId: '', token: 0 })
  syncViewRef.current = { sessionId: sessionId || activeSessionId, token: syncTokenRef.current }
  const pendingSyncRef = useRef<SessionSyncEvent[]>([])
  const applySyncRef = useRef<(event: SessionSyncEvent) => void>(() => undefined)
  const contextRefresh = useMemo(() => createContextRefresh(), [])
  useEffect(() => contextRefresh.cancel, [contextRefresh, sessionId, activeSessionId, cwd, occupied, switching])

  function applySessionSync(event: SessionSyncEvent): void {
    const view = syncViewRef.current
    if (!view.sessionId || event.sessionId !== view.sessionId) return
    if (event.token !== undefined && event.token !== view.token) return
    const prev = itemsRef.current
    let effective = event
    let resetSdk = false
    if (startedRef.current) {
      // SDK 长驻且自己刚写过盘：只有出现真正外部的新用户轮次才同步；
      // 且只取外部轮次起的增量，绝不用自身写盘覆盖当前实时轮次。
      const externalIndex = findExternalUserTurnIndex(prev, event.items)
      if (externalIndex < 0) return
      resetSdk = true
      effective = {
        ...event,
        mode: 'append',
        items: event.items.slice(externalIndex),
        incremental: true
      }
    }
    const next = applySessionSyncItems(prev, effective)
    if (next !== prev) {
      // 保留阅读位置与草稿：只替换消息条目；滚动锚点交给 useReadingPosition 恢复，输入草稿按会话 key 不动
      if (prev.length) reading.remember(view.sessionId)
      reading.prepare(view.sessionId, true)
      itemsRef.current = next
      // 用函数式更新基于最新 state 合并，避免与 openSession 的 startTransition 历史写入互相覆盖
      setItems((current) => applySessionSyncItems(current, effective))
      contextRefresh.schedule(
        () => !busyRef.current && !startedRef.current && !switchingRef.current &&
          syncViewRef.current.sessionId === view.sessionId && syncViewRef.current.token === view.token,
        () => window.cc.loadUsage({ sessionId: view.sessionId, dir: cwd }),
        latest => { setUsage(latest); setUsageScopes({}) }
      )
    }
    if (resetSdk) {
      // 外部新用户轮次已进入会话：长驻 SDK 的上下文已过期。
      // 只清 startedRef，让下一次发送用 resume 重新启动；绝不在这里强行停止正在执行的任务。
      startedRef.current = false
    }
  }
  applySyncRef.current = applySessionSync

  // 切换当前会话时重新挂监听：token 递增，旧会话迟到的事件会被丢弃
  useEffect(() => {
    const id = sessionId || activeSessionId
    const token = ++syncTokenRef.current
    syncViewRef.current = { sessionId: id, token }
    pendingSyncRef.current = []
    // 兼容旧版 preload / 测试 mock：没有 watchSession 时跳过挂监听
    if (typeof window.cc.watchSession !== 'function') return
    if (!id) {
      void window.cc.watchSession(null).catch(() => undefined)
      return
    }
    void window.cc.watchSession({ sessionId: id, dir: cwd || undefined, token }).catch(() => undefined)
  }, [sessionId, activeSessionId, cwd])

  // 监听主进程推送的同步事件：切换 / 忙时暂存，SDK 长驻时仅放行外部新用户轮次
  useEffect(() => {
    if (typeof window.cc.onSessionSynced !== 'function') return
    const off = window.cc.onSessionSynced((event) => {
      const hasExternalUserTurn = findExternalUserTurnIndex(itemsRef.current, event.items) >= 0
      const decision = decideSessionSync(event, syncViewRef.current, {
        busy: busyRef.current,
        switching: switchingRef.current,
        sdkActive: startedRef.current,
        hasExternalUserTurn
      })
      if (decision === 'ignore') return
      if (decision === 'defer') {
        // 忙时防重：按快照覆盖 / 同 uuid 合并压缩暂存队列，避免重复事件越积越多
        pendingSyncRef.current = coalesceSessionSyncEvents([...pendingSyncRef.current, event])
        return
      }
      applySyncRef.current(event)
    })
    return off
  }, [])

  // 空闲后合并暂存的同步事件（按原生 uuid / callId 去重，避免重复条目）
  useEffect(() => {
    if (busy || switching) return
    if (!pendingSyncRef.current.length) return
    const queued = coalesceSessionSyncEvents(pendingSyncRef.current)
    pendingSyncRef.current = []
    for (const event of queued) {
      const hasExternalUserTurn = findExternalUserTurnIndex(itemsRef.current, event.items) >= 0
      const decision = decideSessionSync(event, syncViewRef.current, {
        busy: busyRef.current,
        switching: switchingRef.current,
        sdkActive: startedRef.current,
        hasExternalUserTurn
      })
      if (decision === 'apply') applySyncRef.current(event)
    }
  }, [busy, switching])

  // 运行中每秒重算一次 TTFT / TPS（输入框 placeholder 用，参考 PI-Desktop）
  useEffect(() => {
    if (!busy) return
    const id = window.setInterval(() => setMetricsTick((t) => t + 1), COMPOSER_METRICS_REFRESH_MS)
    return () => window.clearInterval(id)
  }, [busy])
  const interrupt = async (): Promise<void> => {
    if (!delivery.interrupt() || !startedRef.current) return
    try { await window.cc.interrupt() }
    catch { delivery.stopFailed(); pushNotice('error', T('中断请求失败，队列已暂停')) }
  }

  const resolvedTheme: 'light' | 'dark' = settings.theme === 'auto' ? (systemDark ? 'dark' : 'light') : settings.theme

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  // 主模型 id：init / model-changed 更新 initModel；还没 init 时用选中的模型
  useEffect(() => {
    modelKeyRef.current = initModel || model
  }, [initModel, model])

  /**
   * 缓存模型的上下文窗口（%APPDATA%/cc-go/settings.json）：SDK 只在 result.modelUsage 里给窗口，
   * 记下来之后任务一开始（还没收到 result）以及重开 CC Go 打开历史会话时都能算「上下文占比」。
   * 每个模型记自己的窗口（转录里写的是响应模型名，可能和主模型别名不同）。
   */
  const rememberModelWindows = useCallback((windows: Record<string, number>): void => {
    const next = { ...(settingsRef.current.modelContextWindows ?? {}) }
    let changed = false
    for (const [key, win] of Object.entries(windows)) {
      if (!key || typeof win !== 'number' || !(win > 0)) continue
      const rounded = Math.round(win)
      if (next[key] === rounded) continue
      next[key] = rounded
      changed = true
    }
    if (!changed) return
    void window.cc.setSettings({ modelContextWindows: next }).then(setSettings)
  }, [])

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

  // 窄屏断点：进入窄屏自动收起侧栏浮层；不改 sidebarOpen，回到宽屏即恢复原偏好
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia('(max-width: 700px)')
    const sync = (): void => {
      setNarrow(mq.matches)
      if (mq.matches) setNarrowSidebarOpen(false)
    }
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])

  const toggleSidebar = useCallback((): void => {
    if (narrow) setNarrowSidebarOpen((v) => !v)
    else setSidebarOpen((v) => !v)
  }, [narrow])

  /** 窄屏切换会话 / 新建会话后收起浮层（宽屏不处理） */
  const closeNarrowSidebar = useCallback((): void => {
    if (narrow) setNarrowSidebarOpen(false)
  }, [narrow])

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
    if ('permissionStrategy' in patch || 'fixedPermissionMode' in patch) permissionChoice.refresh()
  }, [permissionChoice])

  // 打开设置时拉一次诊断快照（版本号 / 设置路径 / claude 目录 / Electron 版本）
  useEffect(() => {
    if (!settingsOpen) return
    void window.cc
      .getDiagnostics()
      .then((s) => setSnapshot(s))
      .catch(() => undefined)
  }, [settingsOpen])

  // M4：全局快捷键（Ctrl+N 新会话 / Ctrl+B 侧栏 / Ctrl+K 全局搜索 / Ctrl+F 会话内查找 / Ctrl+. 中断 / Ctrl+D 诊断）
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.isComposing || document.querySelector('dialog[open], .modal-backdrop, .settings-dialog')) return
      if (e.key === 'Escape' && narrow && narrowSidebarOpen) {
        e.preventDefault()
        setNarrowSidebarOpen(false)
        return
      }
      const mod = e.ctrlKey || e.metaKey
      if (!mod || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'n') {
        e.preventDefault()
        void startFreshSession(cwd || undefined)
      } else if (k === 'b') {
        e.preventDefault()
        toggleSidebar()
      } else if (k === 'k' || k === 'p') {
        e.preventDefault()
        setLibrary(k === 'k' ? 'search' : 'recent')
      } else if (k === 'f') {
        e.preventDefault()
        setFind(prev => prev ?? { query: '', nonce: Date.now() })
        document.querySelector<HTMLInputElement>('.thread-find input')?.select()
      } else if (k === 'l') {
        e.preventDefault()
        composerRef.current?.focus()
      } else if (k === '.') {
        if (busy) {
          e.preventDefault()
          void interrupt()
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
  })

  const pushNotice = useCallback((level: 'info' | 'warn' | 'error', text: string) => {
    setItems((prev) => [...prev, { kind: 'notice', id: nextId(), level, text }])
  }, [])

  /* ----------------------------- 预检 ----------------------------- */

  const loadPreflight = useCallback(async () => {
    try {
      const p = await window.cc.getPreflight()
      setPreflight(p)
      setPreflightError(null)
      setModel((cur) => p.models.some((m) => m.model === cur) ? cur : p.settings.model || p.models[0]?.model || '')
    } catch (err) {
      setPreflightError((err as Error).message)
    }
  }, [])

  /* ----------------------------- 会话列表 ----------------------------- */

  const listRef = useRef<SessionListResult | null>(null)
  const loadedCountRef = useRef(0)
  const seenAt = useRef(0)
  const [recentWrites, setRecentWrites] = useState<Map<string, number>>(new Map())
  useEffect(() => {
    if (!recentWrites.size) return
    const timer = setTimeout(() => {
      const now = Date.now()
      setRecentWrites(prev => new Map([...prev].filter(([, until]) => until > now)))
    }, Math.max(0, Math.min(...recentWrites.values()) - Date.now()))
    return () => clearTimeout(timer)
  }, [recentWrites])

  const loadSessions = useCallback(
    async (append = false) => {
      try {
        // 后台刷新（append=false）按已加载数量拉取同样多的页，避免文件变化刷新把「加载更多」的分页丢掉
        const prev = listRef.current
        const loaded = loadedCountRef.current
        const offset = append && prev ? loaded : 0
        const limit = append ? PAGE_SIZE : Math.max(PAGE_SIZE, loaded)
        const began = Date.now()
        const res = await window.cc.listSessions({ limit, offset })
        // A stale response must not replace a newer page or discard a just-appended page.
        if (prev !== listRef.current) return
        if (!append && prev) {
          const before = new Map(prev.projects.flatMap(p => p.sessions.map(s => [s.sessionId, s.lastModified] as const)))
          const changed = res.projects.flatMap(p => p.sessions).filter(s => {
            const old = before.get(s.sessionId)
            return old !== undefined ? s.lastModified > old :
              s.lastModified >= Math.max(seenAt.current, began - 60000) && s.lastModified <= Date.now()
          })
          if (changed.length) setRecentWrites(prev => {
            const next = new Map(prev)
            for (const s of changed) next.set(s.sessionId, began + 60000)
            return next
          })
        }
        if (!append) seenAt.current = began
        setListError(null)
        let next: SessionListResult
        if (!append || !prev) {
          next = res
        } else {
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
            exist.lastModified = Math.max(exist.lastModified, p.lastModified)
            exist.sessions.sort((a, b) => b.lastModified - a.lastModified)
          }
          const projects = [...merged.values()].sort((a, b) => b.lastModified - a.lastModified)
          next = { ...res, projects }
        }
        listRef.current = next
        loadedCountRef.current = next.projects.reduce((n, p) => n + p.sessions.length, 0)
        setList(next)
      } catch (err) {
        setListError((err as Error).message)
      }
    },
    []
  )

  const applyEvent = useCallback(
    (ev: AgentEvent) => {
      switch (ev.type) {
        case 'init':
          setSessionId(ev.sessionId)
          if(firstBranch.current){
            const parent=firstBranch.current
            firstBranch.current=null
            rememberBranch(parent,{sessionId:ev.sessionId,title:parent.title + ' · ' + T('首轮分支'),cwd:parent.cwd,lastModified:Date.now()})
          }
          visited(ev.sessionId)
          setInitModel(ev.model ?? '')
          {
            const terminal = new Set(ev.terminalSlashCommands ?? [])
            setSlashCommands((ev.slashCommands ?? []).filter((c) => !terminal.has(c)))
            const m = ev.permissionMode as PermissionModeName | undefined
            if (validPermission(m)) permissionChoice.select(m)
            setCapabilities({
              mcpServers: ev.mcpServers ?? [],
              agents: ev.agents ?? [],
              skills: ev.skills ?? []
            })
          }
          return
        case 'text-delta':
          noteStreamActivity()
          setStreamedChars((n) => n + ev.text.length)
          setFirstTokenAt((t) => t ?? Date.now())
          setStreamSegment((seg) => growStreamSegment(seg, ev.text.length, Date.now()))
          // 开始出正文 → 不再处于思考阶段
          setThinkingTokens((n) => (n === 0 ? n : 0))
          setItems((prev) => appendDelta(prev, 'text', ev.text))
          return
        case 'thinking-delta':
          noteStreamActivity()
          setStreamedChars((n) => n + ev.text.length)
          setFirstTokenAt((t) => t ?? Date.now())
          setStreamSegment((seg) => growStreamSegment(seg, ev.text.length, Date.now()))
          setItems((prev) => appendDelta(prev, 'thinking', ev.text))
          return
        case 'tool-use': {
          noteStreamActivity()
          setFirstTokenAt((t) => t ?? Date.now())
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
            setItems((prev) => updateToolChildResult(prev, ev.id, ev.preview, ev.ok, ev.patch))
            return
          }
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.kind === 'tool' && it.callId === ev.id)
            if (idx < 0) return prev
            const target = prev[idx] as Extract<Item, { kind: 'tool' }>
            const updated: Item = { ...target, result: ev.preview, ok: ev.ok, patch: ev.patch }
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
          if (validPermission(ev.permissionMode)) permissionChoice.select(ev.permissionMode)
          pushNotice('info', T('权限模式已切换为 {mode}', { mode: ev.permissionMode }))
          return
        case 'model-changed':
          setInitModel(ev.model)
          pushNotice('info', T('模型已切换为 {model}', { model: ev.model }))
          return
        case 'effort-changed':
          setEffort(ev.effort as EffortLevelName)
          return
        case 'result': {
          setStreamSegment((seg) => endStreamSegment(seg))
          const interrupted = delivery.finish(ev.isError)
          // 本地斜杠命令（/cost、/rename、/clear…）不算「回合结束」：只收起正在进行的气泡，不补结果行
          if (ev.local) {
            setItems((prev) => closeAssistant(prev))
          } else {
            const totals = turnTotalsRef.current
            const calls = turnCallsRef.current
            const callCount = calls.length || totals?.numTurns
            // ev.inputTokens（result 事件）已经是「含缓存」的 prompt 总量；没有时用 usage 事件自己加
            const inputTokens =
              ev.inputTokens ??
              (totals?.inputTokens !== undefined
                ? totals.inputTokens + (totals.cacheReadTokens ?? 0) + (totals.cacheWriteTokens ?? 0)
                : undefined)
            setItems((prev) => [
              ...closeAssistant(prev),
              { kind: 'result', id: nextId(), isError: ev.isError || interrupted,
                text: ev.isError ? T('回合失败 · {subtype}', { subtype: ev.subtype }) : T('回合结束'),
                metrics: {
                  durationMs: totals?.durationMs ?? ev.durationMs,
                  costUsd: totals?.costUsd ?? ev.costUsd,
                  inputTokens,
                  outputTokens: totals?.outputTokens ?? ev.outputTokens,
                  cacheReadTokens: totals?.cacheReadTokens,
                  cacheWriteTokens: totals?.cacheWriteTokens,
                  numTurns: callCount,
                  stopReason: ev.stopReason,
                  calls: calls.length ? [...calls] : undefined,
                  interrupted
                } }
            ])
          }
          // 本轮调用计时清零：下一轮从新的起点重新开始
          resetTurnCalls(null)
          if (!ev.local && settingsRef.current.notifications && !document.hasFocus()) {
            void window.cc.notify({
              title: `CC Go · ${titleRef.current}`,
              body: interrupted ? T('已中断') : ev.isError ? T('回合出错，回到窗口查看') : T('回合已完成')
            })
          }
          return
        }
        case 'usage': {
          // assistant 的 usage 是「单次请求」→ 更新上下文占用，并结束当前流式片段（响应完成）
          // result 的 usage 是「整轮所有请求的累加」→ 只更新耗时 / 费用 / 轮次 / 上下文窗口（见 usageState.ts）
          if (ev.source === 'assistant') {
            setStreamSegment((seg) => endStreamSegment(seg))
            const now = Date.now()
            const start = callStartRef.current ?? now
            const first = callFirstTokenRef.current
            const id = ev.messageId ?? ''
            const input = livePromptTokens(ev)
            const entry: ModelCallUsage = {
              durationMs: Math.max(0, now - start),
              firstTokenMs: first !== null && first >= start ? first - start : undefined,
              inputTokens: input,
              outputTokens: ev.outputTokens,
              cacheReadTokens: ev.cacheReadTokens,
              cacheWriteTokens: ev.cacheWriteTokens,
              stopReason: ev.stopReason
            }
            const list = turnCallsRef.current
            if (id && id === callMessageIdRef.current && list.length) {
              // 同一条响应拆成多个 content block：覆盖更新最后一条，不重复计数
              const prev = list[list.length - 1]
              list[list.length - 1] = {
                ...prev,
                ...entry,
                firstTokenMs: prev.firstTokenMs ?? entry.firstTokenMs,
                stopReason: entry.stopReason ?? prev.stopReason
              }
            } else {
              list.push(entry)
              callMessageIdRef.current = id
            }
            callStartRef.current = now
            callFirstTokenRef.current = null
          } else if (ev.source === 'result') {
            turnTotalsRef.current = {
              inputTokens: ev.inputTokens,
              outputTokens: ev.outputTokens,
              cacheReadTokens: ev.cacheReadTokens,
              cacheWriteTokens: ev.cacheWriteTokens,
              durationMs: ev.durationMs,
              costUsd: ev.costUsd,
              numTurns: ev.numTurns
            }
          }
          if (ev.modelContextWindows) rememberModelWindows(ev.modelContextWindows)
          else if (ev.contextWindow !== undefined && modelKeyRef.current) {
            rememberModelWindows({ [modelKeyRef.current]: ev.contextWindow })
          }
          setUsage((prev) => mergeUsage(prev, ev))
          return
        }
        case 'compact': {
          // CLI 完成了上下文压缩（/compact 或自动）：插一条边界行，并把状态行上下文占用改成压缩后的值
          setItems((prev) => [
            ...closeAssistant(prev),
            {
              kind: 'compact',
              id: nextId(),
              trigger: ev.trigger,
              preTokens: ev.preTokens,
              postTokens: ev.postTokens,
              durationMs: ev.durationMs
            }
          ])
          if (ev.postTokens !== undefined) {
            const postTokens = ev.postTokens
            setUsage((prev) => ({ ...prev, contextTokens: postTokens }))
            // 已展开的三档浮层同步更新「本轮」的上下文占用（只改该字段，其它档与其它字段不动）
            setUsageScopes((prev) => {
              const lastTurn = prev.lastTurn
              if (!lastTurn || lastTurn.contextTokens === postTokens) return prev
              return { ...prev, lastTurn: { ...lastTurn, contextTokens: postTokens } }
            })
          }
          return
        }
        case 'ignored-event':
          // 未知 / 未呈现的 SDK 事件只在诊断中心留痕，不在聊天区弹提示
          return
        case 'status': {
          setPhase(
            ev.status === 'compacting' ? T('压缩上下文…') : ev.status === 'requesting' ? T('请求中…') : null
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
          if (ev.title) pushNotice('info', T('会话已重命名为「{title}」', { title: ev.title }))
          return
        }
        case 'conversation-reset': {
          // /clear：CLI 开了新的 conversation，清空当前消息流与上下文占用（窗口保留）
          setItems([])
          setActiveSessionId('')
          setSessionId(ev.newSessionId || '')
          setFind(null)
          setStreamedChars(0)
          setThinkingTokens(0)
          setStreamSegment(null)
          setUsage((prev) => clearContextUsage(prev))
          resetTurnCalls(null)
          pushNotice('info', T('已清空上下文（/clear）'))
          return
        }
        case 'closed':
          startedRef.current = false
          setStreamSegment((seg) => endStreamSegment(seg))
          if (delivery.hasActive()) {
            const interrupted = delivery.finish(true)
            const calls = turnCallsRef.current
            const sumOf = (pick: (c: ModelCallUsage) => number | undefined): number | undefined =>
              calls.length ? calls.reduce((n, c) => n + (pick(c) ?? 0), 0) : undefined
            setItems(prev => [...closeAssistant(prev), {
              kind:'result', id:nextId(), isError:true, text:T('连接已结束 · 未收到回合结果'),
              metrics: {
                interrupted,
                calls: calls.length ? [...calls] : undefined,
                inputTokens: sumOf((c) => c.inputTokens),
                outputTokens: sumOf((c) => c.outputTokens),
                cacheReadTokens: sumOf((c) => c.cacheReadTokens),
                cacheWriteTokens: sumOf((c) => c.cacheWriteTokens)
              }
            }])
          }
          setPhase(null)
          setThinkingTokens(0)
          resetTurnCalls(null)
          return
      }
    },
    [pushNotice, delivery, rememberModelWindows, noteStreamActivity, resetTurnCalls]
  )

  // 首屏：预检 + 列表 + 事件订阅
  useEffect(() => {
    void loadPreflight()
    void loadSessions(false)
    permissionChoice.refresh()
    const offPreferences = window.cc.onPermissionPreferencesChanged?.(next => {
      setSettings(next)
      if (!hasDraft.current && !busyRef.current) permissionChoice.refresh()
    })
    void window.cc.getSettings().then((s) => {
      settingsRef.current = s
      setSettings(s)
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
    const offUpdate = window.cc.onUpdateState((s) => setUpdate(s))
    void window.cc.getUpdateState().then((s) => setUpdate(s))
    return () => {
      offEvent()
      if (typeof offPreferences === 'function') offPreferences()
      offPermission()
      offSessions()
      offMenu()
      offUpdate()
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
      setPalette(null)
      // 完整命令直接发送（send 会清掉输入框草稿）；不再先 setInput 补空格，否则
      // 草稿值与 send 闭包里的旧 input 不一致，clearSent 不会清空输入框
      if (exact) void send('/' + item)
      else setInput('/' + item + ' ')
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

  // 历史列表的 setItems(history) 走 startTransition（非紧急）：先画出切换反馈再补齐列表。
  // 更新顺序：后续交互产生的 setItems(prev => …) 属于默认 lane，React 会把低优先级更新 rebase 到它之前，
  // 所以 prev 仍能看到 history，不存在丢失风险的竞态。
  const openSession = async (s: SessionSummary): Promise<void> => {
    closeNarrowSidebar()
    if (s.sessionId === (sessionId || activeSessionId)) return
    if (!delivery.leave()) return
    visited(s.sessionId)
    setFind(null)
    setOpenedSummary(s)
    if (s.cwd) setExpanded(prev => ({ ...prev, [s.cwd!.toLowerCase()]: true }))
    setSwitching(true)
    const request = ++historyRequest.current
    if (items.length) reading.remember(sessionId || activeSessionId)
    await window.cc.stopAgent()
    if (request !== historyRequest.current) return
    startedRef.current = false
    setPermission(null)
    permissionChoice.select('default')
    setPalette(null)
    reading.prepare('')
    setItems([])
    setUsage({})
    setUsageScopes({})
    setStreamSegment(null)
    resetTurnCalls(null)
    setPhase(null)
    setThinkingTokens(0)
    setActiveSessionId(s.sessionId)
    setSessionId(s.sessionId)
    setInitModel('')
    if (s.cwd) setCwd(s.cwd)
    try {
      const [history, saved] = await Promise.all([
        window.cc.loadMessages({ sessionId: s.sessionId, dir: s.cwd }),
        // 上次 / 上次打开时的用量状态（从会话转录推导）：重开 CC Go 也能看到上次的上下文占用与速度
        window.cc.loadUsage({ sessionId: s.sessionId, dir: s.cwd }).catch(() => ({}))
      ])
      if (request !== historyRequest.current) return
      reading.prepare(s.sessionId)
      bumpSeq(history)
      // 挂载列表 + 解析 Markdown 是最重的一段，标记为非紧急，别阻塞侧栏高亮 / 输入框等即时反馈
      startTransition(() => setItems(history))
      if (saved && Object.keys(saved).length) setUsage(saved)
      if (!history.length) pushNotice('info', T('该会话没有可显示的消息。'))
    } catch (err) {
      if (request !== historyRequest.current) return
      setItems([])
      pushNotice('error', T('读取历史失败：{message}', { message: (err as Error).message }))
    } finally {
      if (request === historyRequest.current) setSwitching(false)
    }
  }

  const startFreshSession = async (dirOverride?: string): Promise<void> => {
    closeNarrowSidebar()
    const dir = dirOverride ?? cwd
    if (!dir) {
      pushNotice('warn', T('先在左侧选一个项目目录，或点「选择目录」。'))
      return
    }
    if (!delivery.leave()) return
    firstBranch.current=null
    setSwitching(true)
    const request = ++historyRequest.current
    if (items.length) reading.remember(sessionId || activeSessionId)
    await window.cc.stopAgent()
    if (request !== historyRequest.current) return
    startedRef.current = false
    reading.prepare('')
    permissionChoice.fresh()
    setUsage({})
    setUsageScopes({})
    setStreamSegment(null)
    resetTurnCalls(null)
    setPhase(null)
    setThinkingTokens(0)
    setFind(null)
    setActiveSessionId('')
    setSessionId('')
    setInitModel('')
    setItems([])
    setPalette(null)
    setCwd(dir)
    setPermission(null)
    setSwitching(false)
  }

  const send = async (
    override?: string,
    opts?: { keepDraft?: boolean; attachments?: AttachmentPayload[] }
  ): Promise<void> => {
    if (switching) return
    const text = (override ?? input).trim()
    // 显式传 attachments 时覆盖草稿附件（例如 /compact 不应把草稿里的附件一起发出去）
    const files = opts?.attachments ?? attachments
    if (!text && !files.length) return
    if (!cwd) {
      pushNotice('warn', T('先选择一个项目目录。'))
      return
    }
    delivery.enqueue({ text, attachments:files, cwd })
    if (!opts?.keepDraft) clearSent()
    setPalette(null)
    setPromptSuggestion('')
    setSugIndex(0)
    setSugDismissed(false)
  }

  /** 显式入口：往 CLI 发 /compact（保留输入框草稿；运行中或切换会话中不发） */
  const runCompact = async (): Promise<void> => {
    if (occupied || switching) return
    // 不带草稿附件：/compact 只压缩上下文，附件留在输入框里等用户下次正常发送
    await send('/compact', { keepDraft: true, attachments: [] })
  }

  useEffect(() => {
    if (!queue.waiting.length || switching) return
    const message = delivery.take()
    if (!message) return
    const { id, text, cwd: directory, attachments: files = [] } = message
    async function dispatch(): Promise<void> {
      if (!startedRef.current) {
        setSlashCommands([])
        const mode = await permissionChoice.forStart()
        if (!delivery.owns(id)) return
        startingAgent.current = true
        const res = await window.cc.startAgent({
          cwd: directory, model: model || undefined, effort, permissionMode: mode,
          resume: message!.branchTarget === null ? undefined : message!.branchTarget || sessionId || activeSessionId || undefined
        }).finally(() => { startingAgent.current = false })
        if (!delivery.owns(id)) return
        if (!res.ok) throw new Error(res.error || T('启动会话失败'))
        startedRef.current = true
      }
      if (delivery.isStopping()) {
        delivery.fail(id, T('已中断，消息尚未发送'))
        return
      }
      setStreamedChars(0)
      setPhase(null)
      setThinkingTokens(0)
      setTurnStartedAt(Date.now())
      setFirstTokenAt(null)
      // 新一轮：清掉上一轮的耗时 / 费用 / 吞吐（否则上一轮 result 的 outputTokens 会混进本轮实时速度），
      // 上下文占用与窗口保留（状态行不闪成「上下文 —」）
      setStreamSegment(null)
      resetTurnCalls(Date.now())
      setUsage((prev) => resetTurnUsage(prev))
      const label = files.length ? T('[附件 {names}]', { names: files.map(f=>f.name).join(', ') }) : ''
      const shown = [text,label].filter(Boolean).join('\n')
      const userId = nextId()
      setItems(prev => [...closeAssistant(prev), {kind:'user', id:userId, text:shown}])
      try {
        const res = await window.cc.sendPrompt({ text, attachments: files })
        if (!res.ok) throw new Error(res.error || T('发送失败'))
      } catch (err) {
        if (delivery.owns(id)) setItems(prev => prev.filter(it => it.id !== userId))
        throw err
      }
    }
    void dispatch().catch(err => delivery.fail(id, String(err)))
  }, [queue, switching, delivery, model, effort, permissionMode, activeSessionId, sessionId])

  const attachFiles = async (): Promise<void> => {
    try {
      const picked = await window.cc.pickAttachments()
      if (!picked.length) return
      setAttachments((prev) => [...prev, ...picked.map((a) => ({ ...a, key: `${a.name}-${Date.now()}-${Math.random()}` }))])
    } catch (err) {
      pushNotice('error', T('选择附件失败：{message}', { message: (err as Error).message }))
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
        pushNotice('error', T('加载子代理记录失败：{message}', { message: (err as Error).message }))
      }
    },
    [activeSessionId, cwd, pushNotice]
  )

  const changeMode = async (next: PermissionModeName): Promise<void> => {
    if (switchingRef.current || changingPermission.current || startingAgent.current) return
    changingPermission.current = true
    const request = historyRequest.current
    try {
      if (startedRef.current) {
        const res = await window.cc.setPermissionMode(next)
        if (request !== historyRequest.current) return
        if (!res.ok) {
          pushNotice('warn', res.error ?? T('切换权限模式失败'))
          return
        }
      }
      permissionChoice.select(next)
      setSettings(await window.cc.setSettings({ lastPermissionMode: next }))
    } catch {
      pushNotice('warn', T('切换权限模式失败'))
    } finally {
      changingPermission.current = false
    }
  }

  const changeModel = async (next: string): Promise<void> => {
    setModel(next)
    if (startedRef.current) {
      const res = await window.cc.setModel(next)
      if (!res.ok) pushNotice('warn', res.error ?? T('切换模型失败'))
    }
  }

  const changeEffort = async (next: EffortLevelName): Promise<void> => {
    setEffort(next)
    if (startedRef.current) {
      const res = await window.cc.setEffort(next)
      if (!res.ok) pushNotice('warn', res.error ?? T('调整 effort 失败'))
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
    if (!res.ok) pushNotice('error', res.error ?? T('改名失败'))
    await loadSessions(false)
  }

  const doFork = async (s: SessionSummary): Promise<void> => {
    const res = await window.cc.forkSession({ sessionId: s.sessionId, dir: s.cwd, title: `${s.title} (branch)` })
    if (!res.ok || !res.sessionId) {
      pushNotice('error', res.error ?? T('分叉失败'))
      return
    }
    rememberBranch(s,{...s,sessionId:res.sessionId,title:s.title+" (branch)"})
    await loadSessions(false)
    pushNotice('info', T('已分叉为 {id}…', { id: res.sessionId.slice(0, 8) }))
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
    if (!res.ok) pushNotice('error', res.error ?? T('归档操作失败'))
    await loadSessions(false)
  }

  const confirmDelete = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'delete') return
    const target = dialog.session
    setDialog(null)
    const res = await window.cc.deleteSession({ sessionId: target.sessionId, dir: target.cwd })
    if (!res.ok) {
      pushNotice('error', res.error ?? T('删除失败'))
      return
    }
    pushNotice(
      'info',
      res.backupPath
        ? T('已删除「{title}」，记录已备份。需要找回时到「设置 → 路径与数据 → 已删除的会话」里点恢复。', {
            title: target.title
          })
        : T('已删除「{title}」。', { title: target.title })
    )
    discardDraft(target.sessionId)
    if (target.sessionId === (sessionId || activeSessionId)) {
      permissionChoice.fresh()
      setActiveSessionId('')
      setSessionId('')
      setItems([])
    }
    await loadSessions(false)
  }

  /* --------------------- 项目操作（对齐 PI-Desktop 项目菜单） --------------------- */

  async function openRecord(dir:string|undefined,sessionId=''){
    const error=await window.cc.openRecord({dir,sessionId})
    if(error) pushNotice('warn',error)
  }
  function foldMessages(expand:boolean){
    const root=reading.scrollRef.current
    if(!root) return
    root.querySelectorAll<HTMLDetailsElement>('details.thinking').forEach(d=>{d.open=expand})
    root.querySelectorAll<HTMLButtonElement>('.run-toggle,.tool-head,.turn-toggle').forEach(b=>{
      if(b.getAttribute('aria-expanded')!==String(expand)) b.click()
    })
  }
  const openProjectFolder = async (target: string): Promise<void> => {
    const res = await window.cc.openPath(target)
    if (!res.ok) pushNotice('error', res.error ?? T('打开文件夹失败'))
  }

  const copyProjectText = async (text: string, what: string): Promise<void> => {
    await window.cc.copyText(text)
    pushNotice('info', T('已复制{what}', { what }))
  }

  const togglePinnedProject = async (p: ProjectGroup): Promise<void> => {
    const cur = settingsRef.current.pinnedProjects ?? []
    const has = cur.some((x) => x.toLowerCase() === p.cwd.toLowerCase())
    const next = has ? cur.filter((x) => x.toLowerCase() !== p.cwd.toLowerCase()) : [...cur, p.cwd]
    setSettings(await window.cc.setSettings({ pinnedProjects: next }))
  }

  const togglePinnedSession = async (s: SessionSummary): Promise<void> => {
    const cur = settingsRef.current.pinnedSessions ?? []
    const has = cur.includes(s.sessionId)
    const next = has ? cur.filter((id) => id !== s.sessionId) : [...cur, s.sessionId]
    setSettings(await window.cc.setSettings({ pinnedSessions: next }))
  }

  const toggleArchivedProject = async (p: ProjectGroup): Promise<void> => {
    const cur = settingsRef.current.archivedProjects ?? []
    const has = cur.some((x) => x.toLowerCase() === p.cwd.toLowerCase())
    const next = has ? cur.filter((x) => x.toLowerCase() !== p.cwd.toLowerCase()) : [...cur, p.cwd]
    setSettings(await window.cc.setSettings({ archivedProjects: next }))
    pushNotice(
      'info',
      has ? T('已恢复项目「{name}」', { name: p.name }) : T('已归档项目「{name}」，点侧栏顶部「显示已归档」可见', { name: p.name })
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
      if (dialog.running > 0) {
        if (!delivery.leave()) return
        await window.cc.stopAgent()
        startedRef.current = false
      }
      const res = await window.cc.deleteProject({ cwd: project.cwd })
      if (!res.ok) {
        pushNotice('error', res.error ?? T('删除项目失败'))
        return
      }
      discardDraft('project:' + project.cwd.toLowerCase())
      for (const s of project.sessions) discardDraft(s.sessionId)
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
        permissionChoice.fresh()
        setActiveSessionId('')
        setSessionId('')
        setItems([])
        setCwd('')
      }
      setDialog(null)
      pushNotice(
        'info',
        T('已删除项目「{name}」', { name: project.name }) +
          (res.removedSessions ? T('（{count} 个会话记录）', { count: res.removedSessions }) : '')
      )
      await loadSessions(false)
    } finally {
      setDialogBusy(false)
    }
  }

  /* --------------------- 批量管理 --------------------- */

  /** 进入/退出批量管理模式；进入时展开所有项目，方便勾选会话 */
  const toggleBulkMode = (): void => {
    if (bulk) {
      setBulk(null)
      return
    }
    setBulk(clearSelection())
    setExpanded(Object.fromEntries(projectRows.map(({ key }) => [key, true])))
  }

  /** 批量归档（archived=true）或批量恢复（archived=false）；项目归档走 settings.archivedProjects */
  const runBulkArchive = async (archived: boolean): Promise<void> => {
    if (!bulk || bulkBusy) return
    const plan = planBulkArchive(bulk, bulkCandidates, archivedSet)
    const refs = archived ? plan.archiveSessions : plan.unarchiveSessions
    const projects = archived ? plan.archiveProjects : plan.unarchiveProjects
    if (!refs.length && !projects.length) return
    setBulkBusy(true)
    try {
      let done = 0
      let failed = 0
      if (refs.length) {
        const res = await window.cc.bulkSetArchived({
          refs: refs.map((r) => ({ sessionId: r.sessionId, dir: r.dir })),
          archived
        })
        done += res.done
        failed += res.failed.length
      }
      if (projects.length) {
        const cur = settingsRef.current.archivedProjects ?? []
        const keys = new Set(projects.map((p) => p.key))
        const next = archived
          ? [
              ...cur,
              ...projects
                .map((p) => p.cwd)
                .filter((c) => !cur.some((x) => x.toLowerCase() === c.toLowerCase()))
            ]
          : cur.filter((x) => !keys.has(x.toLowerCase()))
        setSettings(await window.cc.setSettings({ archivedProjects: next }))
        done += projects.length
      }
      if (failed > 0) pushNotice('error', T('批量归档完成，但有 {n} 项失败', { n: failed }))
      else pushNotice('info', archived ? T('已归档 {n} 项', { n: done }) : T('已恢复 {n} 项', { n: done }))
      setBulk(clearSelection())
      await loadSessions(false)
    } catch {
      pushNotice('error', T('批量操作失败'))
    } finally {
      setBulkBusy(false)
    }
  }

  /** 打开批量删除确认框：正在运行的会话/项目会被跳过（不在这里停任务） */
  const openBulkDelete = (): void => {
    if (!bulk || bulkBusy) return
    const plan = planBulkDelete(bulk, bulkCandidates)
    const runningId = occupied ? sessionId || activeSessionId : ''
    const runningKey = occupied && cwd ? cwd.toLowerCase() : ''
    const sessions = plan.sessions.filter((r) => r.sessionId !== runningId)
    const projects = plan.projects.filter((p) => p.key !== runningKey)
    const skipped = plan.sessions.length - sessions.length + (plan.projects.length - projects.length)
    if (!sessions.length && !projects.length) {
      if (skipped > 0) pushNotice('warn', T('已跳过 {n} 个正在运行的会话或项目', { n: skipped }))
      return
    }
    setDialog({ kind: 'bulkDelete', sessions, projects, skipped })
  }

  /** 执行批量删除（主进程逐个删除、删除前各自备份） */
  const confirmBulkDelete = async (): Promise<void> => {
    if (!dialog || dialog.kind !== 'bulkDelete') return
    const { sessions, projects, skipped } = dialog
    setDialogBusy(true)
    try {
      const res = await window.cc.bulkDelete({
        sessions: sessions.map((r) => ({ sessionId: r.sessionId, dir: r.dir })),
        projects: projects.map((p) => p.cwd)
      })
      const activeId = sessionId || activeSessionId
      for (const r of sessions) discardDraft(r.sessionId)
      if (sessions.some((r) => r.sessionId === activeId)) {
        permissionChoice.fresh()
        setActiveSessionId('')
        setSessionId('')
        setItems([])
      }
      if (projects.length) {
        const keys = new Set(projects.map((p) => p.key))
        const cur = settingsRef.current
        const drop = (arr: string[] | undefined): string[] =>
          (arr ?? []).filter((x) => !keys.has(x.toLowerCase()))
        const aliases: Record<string, string> = {}
        for (const [k, v] of Object.entries(cur.projectAliases ?? {})) {
          if (!keys.has(k.toLowerCase())) aliases[k] = v
        }
        for (const p of projects) {
          discardDraft('project:' + p.key)
          // 项目下的会话会随项目一起被删：把它们各自的草稿也清掉（list 覆盖全部会话，bulkCandidates 为当前可见子集）
          const listed = list?.projects.find((x) => x.cwd.toLowerCase() === p.key.toLowerCase())
          const cand = bulkCandidates.find((c) => c.key.toLowerCase() === p.key.toLowerCase())
          const ids = new Set([
            ...(listed?.sessions ?? []).map((s) => s.sessionId),
            ...(cand?.sessions ?? []).map((s) => s.sessionId)
          ])
          for (const id of ids) discardDraft(id)
        }
        setSettings(
          await window.cc.setSettings({
            pinnedProjects: drop(cur.pinnedProjects),
            archivedProjects: drop(cur.archivedProjects),
            projectAliases: aliases
          })
        )
        if (cwd && keys.has(cwd.toLowerCase())) {
          permissionChoice.fresh()
          setActiveSessionId('')
          setSessionId('')
          setItems([])
          setCwd('')
        }
      }
      if (res.failed.length > 0)
        pushNotice('error', T('批量删除完成，但有 {n} 项失败', { n: res.failed.length }))
      else pushNotice('info', T('已删除 {n} 项', { n: res.done }))
      if (skipped > 0) pushNotice('warn', T('已跳过 {n} 个正在运行的会话或项目', { n: skipped }))
      setDialog(null)
      setBulk(clearSelection())
      await loadSessions(false)
    } catch {
      pushNotice('error', T('批量操作失败'))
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

  // 思考强度：默认读 settings.json 的 effortLevel（含 modelSettings 按模型覆盖），
  // maxEffortLevel 只作为上限收窄可选档位 / 钳制默认值（不是默认值）。
  const effortPlan = useMemo(
    () => resolveEffortPlan(preflight?.settings, model),
    [preflight, model]
  )
  const effortOptions = effortPlan.options
  /** 每个预检结果只应用一次「初始默认档位」；之后用户选过的档位只做模型能力/上限钳制 */
  const effortSyncedFor = useRef<PreflightSnapshot | null>(null)
  useEffect(() => {
    const applyEffort = (next: EffortLevelName): void => {
      if (next === effort) return
      setEffort(next)
      if (startedRef.current) {
        void window.cc.setEffort(next).then((res) => {
          if (!res.ok) pushNotice('warn', res.error ?? T('调整 effort 失败'))
        })
      }
    }
    if (preflight && model && effortSyncedFor.current !== preflight) {
      effortSyncedFor.current = preflight
      applyEffort(effortPlan.defaultEffort)
      return
    }
    if (!effortOptions.includes(effort)) applyEffort(normalizeEffort(effort, effortOptions))
  }, [preflight, model, effort, effortPlan, effortOptions, pushNotice])

  const activeSummary = list?.projects
    .flatMap((p) => p.sessions)
    .find((s) => s.sessionId === (sessionId || activeSessionId)) ??
    (openedSummary?.sessionId === activeSessionId ? openedSummary : undefined)

  const [branchEdit,setBranchEdit]=useState<{prompt:Prompt;retry:boolean}|null>(null)
  const openBranchEdit = useCallback((prompt: Prompt, retry: boolean): void => {
    setBranchEdit({ prompt, retry })
  }, [])
  const firstBranch=useRef<SessionSummary|null>(null)
  const currentId=sessionId||activeSessionId
  const storedLinks=useMemo(() => readLinks(), [list, openedSummary, currentId])
  // 顶部分支导航：合并转录派生的分叉关系与 localStorage 的本地导航记录（补足首轮分支等无 forkedFrom 的情况）
  const links=useMemo(() => mergeBranchLinks(
    [...(list?.projects.flatMap(p=>p.sessions)??[]), ...(openedSummary?[openedSummary]:[])],
    storedLinks
  ).filter(l=>l.child.sessionId===currentId||l.parent.sessionId===currentId), [list, openedSummary, storedLinks, currentId])
  const canBranch = Boolean(currentId && !occupied && !switching)
  // 分支入口只在空闲时可用：流式输出期间跳过整段 O(n) 扫描，历史行也不会拿到变化的回调 prop。
  const branchTargets=useMemo(() => {
    const targets=new Map<number,Prompt>()
    if(!canBranch) return targets
    let question:Prompt|undefined
    let answer:number|undefined
    for(const row of items){
      if(row.kind==='user'){question=row;answer=undefined}
      if(row.kind==='assistant' && row.text.trim() && question){
        if(answer!==undefined) targets.delete(answer)
        answer=row.id
        targets.set(answer,question)
      }
    }
    return targets
  }, [items, canBranch])
  async function branchSend(text:string){
    if(!branchEdit||occupied||switching||!currentId) throw Error(T('请等待当前任务结束'))
    const parent=activeSummary??{sessionId:currentId,cwd,title:T('原会话'),lastModified:Date.now()}
    const dir=parent.cwd||cwd
    const history=await window.cc.loadMessages({sessionId:currentId,dir})
    const prompts=history.filter((i):i is Prompt=>i.kind==='user')
    const source=branchEdit.prompt
    const index=items.filter(i=>i.kind==='user').indexOf(source)
    const saved=source.uuid?prompts.find(p=>p.uuid===source.uuid):prompts[index]
    if(!saved || (!source.uuid && saved.text!==source.text)) throw Error(T('无法定位原消息，请重新打开会话后重试'))
    let branchTarget:string|null=null
    if(saved !== prompts[0] && saved.before){
      const title=parent.title + ' · ' + T('分支 {n}', { n: links.filter(l=>l.parent.sessionId===currentId).length+1 })
      const result=await window.cc.forkSession({sessionId:currentId,dir,title,upToMessageId:saved.before})
      if(!result.ok||!result.sessionId) throw Error(result.error||T('分叉失败'))
      const child={sessionId:result.sessionId,title,cwd:dir,lastModified:Date.now()}
      branchTarget=child.sessionId
      rememberBranch(parent,child)
      await openSession(child)
      void loadSessions(false)
    } else {
      if(prompts[0]!==saved) throw Error(T('找不到分叉位置'))
      await startFreshSession(dir)
      firstBranch.current=parent
    }
    delivery.enqueue({text,cwd:dir,attachments:[],branchTarget})
  }
  // 项目显示状态：置顶 / 归档 / 别名（都存在应用自身设置里，不写 ~/.claude）
  const pinnedSet = useMemo(
    () => new Set((settings.pinnedProjects ?? []).map((x) => x.toLowerCase())),
    [settings.pinnedProjects]
  )
  const pinnedSessionSet = useMemo(
    () => new Set(settings.pinnedSessions ?? []),
    [settings.pinnedSessions]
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

  const { projectSort, showArchived, showEmptyProjects } = settings
  const projectRows = useMemo(() => {
    const projects = [...(list?.projects ?? [])]
    const current = cwd.toLowerCase()
    // 新选目录在首次发送前尚未登记，只在界面中临时补一行。
    if (cwd && !projects.some((p) => p.cwd.toLowerCase() === current)) {
      projects.push({ cwd, name: cwd.split(/[\\/]/).filter(Boolean).pop() || cwd, sessions: [], lastModified: 0 })
    }
    const storedLinks = readLinks()
    const storedParents = storedParentMap(storedLinks)
    const storedTitles = storedParentTitles(storedLinks)
    return projects
      .map((p) => {
        const key = p.cwd.toLowerCase()
        const visible = p.sessions
          .filter((s) => showArchived || !s.archived)
          .sort((a, b) => Number(pinnedSessionSet.has(b.sessionId)) - Number(pinnedSessionSet.has(a.sessionId)))
        const titleById = new Map<string, string>()
        for (const s of p.sessions) titleById.set(s.sessionId, s.title)
        // 侧栏树形顺序：分叉会话嵌套在父会话下（置顶会话强制作为根，保持排在最前）
        const tree = buildSessionTree(visible, {
          storedParents,
          rootIds: pinnedSessionSet,
          titleOf: (id) => titleById.get(id) ?? storedTitles.get(id)
        })
        return { p, key, name: aliasMap.get(key) ?? p.name, visible, tree, total: p.sessions.length, shown: visible.length }
      })
      .filter(({ key, total, shown }) => {
        if (!showArchived && archivedSet.has(key)) return false
        if (pinnedSet.has(key) || key === current) return true
        // 只有归档会话的项目由归档开关控制。后续分页加载后重新计算。
        return total ? shown > 0 : showEmptyProjects
      })
      .sort((a, b) => {
        const pinned = Number(pinnedSet.has(b.key)) - Number(pinnedSet.has(a.key))
        if (pinned) return pinned
        const names = projectNames.compare(a.name, b.name) || projectNames.compare(a.key, b.key)
        if (projectSort === 'recent') return b.p.lastModified - a.p.lastModified || names
        return projectSort === 'asc' ? names : -names
      })
  }, [list, cwd, aliasMap, archivedSet, pinnedSet, pinnedSessionSet, showArchived, showEmptyProjects, projectSort])

  /** 批量管理的候选：当前侧栏可见的项目 + 它们当前可见的会话 */
  const bulkCandidates = useMemo<BulkCandidate[]>(
    () =>
      projectRows.map(({ key, p, visible }) => ({
        key,
        cwd: p.cwd,
        sessions: visible.map((s) => ({ sessionId: s.sessionId, cwd: s.cwd || p.cwd, archived: s.archived }))
      })),
    [projectRows]
  )
  /** 当前选择下「要归档 / 要恢复」的条目拆分 */
  const bulkArchivePlan = useMemo(
    () => planBulkArchive(bulk ?? clearSelection(), bulkCandidates, archivedSet),
    [bulk, bulkCandidates, archivedSet]
  )
  /** 是否已全选当前可见候选（无候选时为 false） */
  const bulkAllSelected = useMemo(
    () =>
      bulk !== null &&
      bulkCandidates.length > 0 &&
      bulk.projects.length === bulkCandidates.length &&
      bulk.sessions.length === bulkCandidates.reduce((n, c) => n + c.sessions.length, 0),
    [bulk, bulkCandidates]
  )

  useEffect(() => {
    if (!list) return
    setExpanded((prev) => {
      if (Object.keys(prev).length) return prev
      const next: Record<string, boolean> = {}
      projectRows.filter((row) => row.shown).slice(0, 3).forEach(({ key }) => (next[key] = true))
      return next
    })
  }, [list, projectRows])

  useEffect(() => {
    titleRef.current = activeSummary?.title ?? 'CC Go'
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
  // 运行中实时指标：TTFT 按整轮（发出消息 → 第一个流式输出）；TPS 按「当前响应片段」算
  // （不能拿整轮墙钟：整轮里有工具执行 / 等授权，长任务会被算成 1 tokens/s）
  const liveMetrics = composerRuntimeMetrics({
    busy,
    startedAt: turnStartedAt,
    firstTokenAt,
    streamedChars
  })
  const liveTps = busy ? streamingTps(streamSegment) : undefined
  // 去过渡态：没测到 TTFT 显示 0.0、没测到 TPS 显示 —，估算值带 ≈
  const parts = runtimeHintParts(
    { busy },
    { ttftMs: liveMetrics?.ttftMs, tps: liveTps, estimated: liveTps !== undefined }
  )
  const runtimeHint = !busy
    ? ''
    : T('TTFT {seconds}s · TPS {tps} tokens/s', {
        seconds: parts.ttftSeconds,
        tps: parts.tpsText === null ? '—' : `${parts.estimated ? '≈' : ''}${parts.tpsText}`
      })
  // 上下文窗口：本轮 result 还没到就用缓存的「模型 → 窗口」
  // （历史会话恢复的快照带自己的 model；没带时用当前会话的模型）
  const modelKey = usage.model || initModel || model
  const cachedWindow = settings.modelContextWindows?.[modelKey]
  const usageForLine = useMemo<UsageSnapshot>(
    () => (usage.contextWindow === undefined && cachedWindow ? { ...usage, contextWindow: cachedWindow } : usage),
    [usage, cachedWindow]
  )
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
    <div
      className={sidebarVisible ? 'app' : 'app sidebar-collapsed'}
      style={{ '--sidebar-width': settings.sidebarWidth + 'px' } as React.CSSProperties}
    >
      <TitleBar
        title={activeSummary?.title ?? 'CC Go'}
        sidebarOpen={sidebarVisible}
        theme={settings.theme}
        onToggleSidebar={toggleSidebar}
        onNewSession={() => void startFreshSession(cwd || undefined)}
        onCycleTheme={() => void cycleTheme()}
        onFind={() => setFind({ query: '', nonce: Date.now() })}
        onOpenDiagnostics={() => setDiagOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
      />

      <main style={{ '--sidebar-width': settings.sidebarWidth + 'px' } as React.CSSProperties} className={`layout ${sidebarVisible ? '' : 'sidebar-collapsed'}`}>
        {narrow && narrowSidebarOpen && (
          <button
            type="button"
            className="sidebar-scrim"
            aria-label={T('关闭侧栏')}
            title={T('关闭侧栏')}
            onClick={() => setNarrowSidebarOpen(false)}
          />
        )}
        <aside className={settings.compactSessions ? 'sidebar compact' : 'sidebar'}>
          <SidebarGrip width={settings.sidebarWidth} save={(sidebarWidth) => void changeSetting({ sidebarWidth })} />
          <div className="library-buttons">
            <button onClick={() => setLibrary('search')} title={T('全局搜索 (Ctrl+K)')}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                <circle cx="6.7" cy="6.7" r="4.9" /><path d="m10.4 10.4 4 4" />
              </svg>
              {T('搜索会话')} <kbd>Ctrl K</kbd>
            </button>
            {typeof window.cc.windowSlot === 'number' && window.cc.newWindow && <button type="button" aria-label={T('新建并行窗口')} title={T('新建并行窗口')} onClick={() => void window.cc.newWindow?.()}>⧉</button>}
            <button aria-label={T('最近会话')} title={T('最近会话 (Ctrl+P)')} onClick={() => setLibrary('recent')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
                <circle cx="8" cy="8" r="6" /><path d="M8 4v4l3 1.5" />
              </svg>
            </button>
          </div>
          <div className="sidebar-head">
            <span>{T('项目 / 会话')}</span>
            <div className="sidebar-head-actions">
              <button
                className={bulk ? 'on' : ''}
                aria-pressed={bulk !== null}
                title={bulk ? T('退出批量管理') : T('批量管理')}
                onClick={toggleBulkMode}
              >
                {bulk ? T('完成') : T('批量')}
              </button>
              <button title={T('折叠所有项目')} onClick={()=>setExpanded(Object.fromEntries(projectRows.map(({key})=>[key,false])))}>⊟</button>
              <button title={T('展开所有项目')} onClick={()=>setExpanded(Object.fromEntries(projectRows.map(({key})=>[key,true])))}>⊞</button>
              <ProjectViewMenu settings={settings} onChange={changeSetting} />
              <button onClick={() => void loadSessions(false)} title={T('刷新列表')}>
                {T('刷新')}
              </button>
            </div>
          </div>
          {bulk && (
            <BulkBar
              count={selectionCount(bulk)}
              projectCount={bulk.projects.length}
              sessionCount={bulk.sessions.length}
              archiveCount={bulkArchivePlan.archiveSessions.length + bulkArchivePlan.archiveProjects.length}
              restoreCount={bulkArchivePlan.unarchiveSessions.length + bulkArchivePlan.unarchiveProjects.length}
              allSelected={bulkAllSelected}
              busy={bulkBusy}
              onSelectAll={() => setBulk(toggleSelectAll(bulkCandidates, bulkAllSelected))}
              onClear={() => setBulk(clearSelection())}
              onArchive={() => void runBulkArchive(true)}
              onRestore={() => void runBulkArchive(false)}
              onDelete={openBulkDelete}
              onExit={() => setBulk(null)}
            />
          )}
          {listError && <p className="bad sidebar-msg">{T('列表读取失败：{message}', { message: listError })}</p>}
          {!list && !listError && <p className="sidebar-msg">{T('加载中…')}</p>}
          <div className="projects">
            {list && !projectRows.length && !listError && (
              <p className="sidebar-msg">{list.hasMore ? T('请加载更多会话') : T('暂无可见项目，可在排序菜单中调整显示选项。')}</p>
            )}
            {projectRows.map(({ p, key, name, total, shown, tree }) => {
              const open = expanded[key] ?? false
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
                      if (!occupied) setCwd(p.cwd)
                    }}
                    onNewTask={() => void startFreshSession(p.cwd)}
                    onRecord={()=>void openRecord(p.cwd)}
                    onOpenFolder={() => void openProjectFolder(p.cwd)}
                    onEdit={() => {
                      setDialogValue(aliasMap.get(key) ?? p.name)
                      setDialog({ kind: 'editProject', project: p })
                    }}
                    onTogglePin={() => void togglePinnedProject(p)}
                    onToggleArchive={() => void toggleArchivedProject(p)}
                    onCopyName={() => void copyProjectText(name, T('项目名称'))}
                    onCopyPath={() => void copyProjectText(p.cwd, T('项目路径'))}
                    onDelete={() =>
                      setDialog({
                        kind: 'deleteProject',
                        project: p,
                        running: occupied && cwd !== '' && cwd.toLowerCase() === key ? 1 : 0
                      })
                    }
                    bulkMode={bulk !== null}
                    selected={bulk !== null && isProjectSelected(bulk, key)}
                    onToggleSelect={() => bulk && setBulk(toggleProject(bulk, key))}
                  />
                  {open && (
                    <div className="sessions">
                      {shown === 0 && (
                        <div className="session-empty">
                          {total === 0 ? (list?.hasMore ? T('（当前页暂无会话）') : T('（暂无会话）')) : T('（已归档 {count} 个，在「排序」中开启「显示已归档」）', { count: total })}
                        </div>
                      )}
                      {tree.map(({ session: s, depth, forked, parentTitle }) => (
                        <SessionRow
                          key={s.sessionId}
                          s={s}
                          depth={depth}
                          forked={forked}
                          forkedFrom={parentTitle}
                          active={s.sessionId === (sessionId || activeSessionId)}
                          running={s.sessionId === (sessionId || activeSessionId) && occupied}
                          pinned={pinnedSessionSet.has(s.sessionId)}
                          onTogglePin={() => void togglePinnedSession(s)}
                          recent={recentWrites.has(s.sessionId)}
                          parallel={parallel.find(p => p.id === s.sessionId)}
                          onOpen={() => void openSession(s)}
                          onRename={() => {
                            setDialogValue(s.customTitle || s.title)
                            setDialog({ kind: 'rename', session: s })
                          }}
                          onExport={() => setExportSession(s)}
                          onRecord={()=>void openRecord(s.cwd,s.sessionId)}
                          onFork={() => void doFork(s)}
                          onArchive={() => void toggleArchive(s)}
                          onDelete={() => setDialog({ kind: 'delete', session: s })}
                          bulkMode={bulk !== null}
                          selected={bulk !== null && isSessionSelected(bulk, s.sessionId)}
                          onToggleSelect={() => bulk && setBulk(toggleSession(bulk, s.sessionId))}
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
              {loadingMore ? T('加载中…') : T('加载更多会话')}
            </button>
          )}

          <div className="sidebar-foot">
            <div className="sidebar-foot-row">
              <button onClick={() => setDiagOpen(true)} title={T('诊断中心 (Ctrl+D)')}>
                {T('诊断')}
              </button>
              <button onClick={() => void cycleTheme()} title={T('切换主题：跟随系统 / 深色 / 浅色')}>
                {T('主题')}·{T(THEME_LABEL[settings.theme])}
              </button>
            </div>
            <div className="sidebar-foot-row">
              <button
                className={settings.notifications ? 'on' : ''}
                aria-pressed={settings.notifications}
                onClick={() => void toggleSetting('notifications')}
                title={T('回合结束且窗口未聚焦时发系统通知')}
              >
                {T('通知')}
              </button>
              <button
                className={settings.minimizeToTray ? 'on' : ''}
                aria-pressed={settings.minimizeToTray}
                onClick={() => void toggleSetting('minimizeToTray')}
                title={T('关闭窗口时最小化到托盘而不是退出')}
              >
                {T('关闭到托盘')}
              </button>
              <span className="sidebar-version">{preflight?.appVersion ? `v${preflight.appVersion}` : ''}</span>
            </div>
          </div>
        </aside>

        <section className="chat">
          {activeSummary && (
            <SessionToolbar
              session={activeSummary}
              permissionMode={permissionMode}
              permissionDisabled={!preflight}
              onPermissionMode={(m) => void changeMode(m)}
              running={occupied}
              pinned={pinnedSessionSet.has(activeSummary.sessionId)}
              onPin={() => void togglePinnedSession(activeSummary)}
              onRename={() => {
                setDialogValue(activeSummary.customTitle || activeSummary.title)
                setDialog({ kind: 'rename', session: activeSummary })
              }}
              onExport={() => setExportSession(activeSummary)}
              onRecord={() => void openRecord(activeSummary.cwd, activeSummary.sessionId)}
              onFork={() => void doFork(activeSummary)}
              onArchive={() => void toggleArchive(activeSummary)}
              onCompact={() => void runCompact()}
              compactDisabled={occupied || switching}
              compactDisabledReason={
                occupied
                  ? T('先停止正在运行的会话再压缩上下文')
                  : switching
                    ? T('正在切换会话…')
                    : undefined
              }
              onSettings={() => setSettingsOpen(true)}
              onDelete={() => setDialog({ kind: 'delete', session: activeSummary })}
            />
          )}
          {branchEdit && <BranchEditor {...branchEdit} close={()=>setBranchEdit(null)} submit={branchSend}/>}
          {!!links.length && <nav className="branch-nav">{links.map(l=>{
            const back=l.child.sessionId===currentId
            const dest=back?l.parent:l.child
            const target=list?.projects.flatMap(p=>p.sessions).find(s=>s.sessionId===dest.sessionId)??dest
            return <button key={dest.sessionId} title={target.title} onClick={()=>void openSession(target)}>
              {T(back ? '← 来源' : '↳ 分支')} · {target.title}</button>
          })}</nav>}
          {(!!items.length || !!currentId) && <div className="message-fold">
            {!!currentId && <BranchTree key={currentId} current={currentId} links={storedLinks}
              disabled={occupied || switching} onChoose={openSession} />}
            {!!items.length && <>
            <button onClick={()=>foldMessages(false)}>{T('全部折叠')}</button>
            <button onClick={()=>foldMessages(true)}>{T('全部展开')}</button>
            </>}
          </div>}
          {find !== null && <ThreadSearch initial={find.query} messageUuid={find.messageUuid} key={find.nonce} items={items} close={() => setFind(null)} />}
          <div className="conversation-viewport">
          <div
            className="messages"
            ref={reading.scrollRef}
            onScroll={reading.onScroll}
            onWheel={reading.onWheel}
          >
            <div className="thread" key={activeSessionId}>
              {items.length === 0 && (
                <div className="empty">
                  <div className="empty-mark">&gt;_</div>
                  <h1>{activeSessionId ? T('这个会话还没有消息') : T('开始新的对话')}</h1>
                  <p>
                    {cwd ? (
                      <>
                        {T('当前目录')} <code>{cwd}</code>
                      </>
                    ) : (
                      T('先在左侧选一个项目，或用输入框里的目录按钮选择工作目录。')
                    )}
                  </p>
                  <p className="empty-tips">
                    {T('输入 / 唤起斜杠命令 · 输入 @ 引用文件 · 模型与供应商来自 ~/.claude/settings.json')}
                  </p>
                </div>
              )}
              {rows.map((it) => {
                if (it.kind === 'result') {
                  return <TimelineSummary key={it.id} item={it} tools={toolsByTurn.get(it.id) ?? EMPTY_TOOLS} />
                }
                if (it.kind === 'run') {
                  return (
                    <TimelineRun key={it.callId} run={it} live={busy}
                      showThinking={settings.showThinking} onLoadSubagents={loadSubagentsFor} />
                  )
                }
                if (it.kind === 'user' || it.kind === 'assistant') {
                  const prompt = canBranch ? (it.kind === 'user' ? it : branchTargets.get(it.id)) : undefined
                  return (
                    <MessageRow key={it.id} item={it}
                      usage={it.kind === 'assistant' ? usageByReply.get(it.id) : undefined}
                      showThinking={settings.showThinking}
                      branchPrompt={prompt} branchRetry={it.kind === 'assistant'} onBranch={openBranchEdit}
                      onLoadSubagents={loadSubagentsFor} />
                  )
                }
                return (
                  <MessageRow key={it.id} item={it} showThinking={settings.showThinking} onLoadSubagents={loadSubagentsFor} />
                )
              })}
            </div>
          </div>

          <TimelineQuestionRail key={activeSessionId} items={questionItems} />
          </div>
          {reading.away && (
            <div className="jump-anchor">
              <button
                className="jump-bottom"
                data-fresh={reading.fresh || undefined}
                aria-label={reading.fresh ? T('有新内容') : T('回到底部')}
                title={reading.fresh ? T('有新内容') : T('回到底部')}
                onClick={reading.scrollBottom}
              >
                <svg width="17" height="17" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
                  <path d="M8 2v12m-5-5 5 5 5-5" />
                </svg>
                {reading.fresh && <span className="jump-fresh-label">{T('有新内容')}</span>}
              </button>
            </div>
          )}
          <footer className="composer">
            <div className="composer-stack">
              <MessageQueue state={queue} actions={delivery} />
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
                        <button onClick={() => removeAttachment(a.key)} title={T('移除')}>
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
                      <span className="composer-suggestion-hint">{T('Tab 接受 · Esc 忽略')}</span>
                      {suggestionList.length > 1 && (
                        <span className="composer-suggestion-navigation">
                          <button
                            type="button"
                            className="composer-suggestion-nav-button"
                            title={T('上一条建议')}
                            aria-label={T('上一条建议')}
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
                            title={T('下一条建议')}
                            aria-label={T('下一条建议')}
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
                        ? runtimeHint || T('正在回复…（可继续输入，会排队）')
                        : activeSessionId
                          ? T('继续「{name}」…', { name: activeSummary?.title ?? activeSessionId.slice(0, 8) })
                          : T('输入消息，/ 唤起命令，@ 引用文件')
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
                      title={T('附加图片或 PDF')}
                      aria-label={T('附加附件')}
                      onClick={() => void attachFiles()}
                    >
                      <IconPlusSmall />
                    </button>
                    <button
                      className="composer-chip"
                      title={cwd ? T('工作目录：{cwd}（点击更换）', { cwd }) : T('选择工作目录')}
                      disabled={occupied}
                      onClick={pickDirectory}
                    >
                      <span className="chip-label">
                        {cwd ? (cwd.split(/[\\/]/).filter(Boolean).pop() ?? cwd) : T('选择目录')}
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
                    {busy && (
                      <button
                        className="composer-icon stop"
                        title={T('中断 (Ctrl+.)')}
                        aria-label={T('中断')}
                        disabled={queue.stopping}
                        onClick={() => void interrupt()}
                      >
                        <IconStop />
                      </button>
                    )}
                    <button
                      className="send-btn"
                      title={occupied ? T('加入等待队列') : T('发送 (Enter)')}
                      aria-label={T('发送')}
                      onClick={() => void send()}
                      disabled={switching || (!input.trim() && attachments.length === 0)}
                    >
                      <IconSend />
                    </button>
                  </div>
                </div>
              </div>
              <ContextStatusLine
                visual={currentId || usageForLine.contextTokens !== undefined ? (
                  <ContextVisual key={currentId} items={items} usage={usageForLine}
                    model={modelKey} cached={usage.contextWindow === undefined || Boolean(usage.model)}
                    commands={startedRef.current ? slashCommands : []}
                    busy={occupied || switching} draft={Boolean(input || attachments.length)}
                    prefill={(command) => {
                      if (occupied || switching || input || attachments.length) return
                      setInput(command + ' ')
                      requestAnimationFrame(() => composerRef.current?.focus())
                    }} />
                ) : null}
                usage={usageForLine}
                busy={busy}
                streamSegment={streamSegment}
                phase={phase}
                thinkingTokens={thinkingTokens}
                scopes={usageScopes}
                onRequestScopes={requestUsageScopes}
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
            <h2>{T('需要授权：{tool}', { tool: permission.toolName })}</h2>
            <div className="perm-preview">
              <ToolPreview name={permission.toolName} input={permission.input} maxLines={120} />
            </div>
            <div className="modal-actions">
              {permission.destinations.length > 0 && (
                <select
                  value={permDest || permission.destinations[0].destination}
                  onChange={(e) => setPermDest(e.target.value)}
                  title={T('总是允许时把规则写到哪里')}
                >
                  {permission.destinations.map((d) => (
                    <option key={d.destination} value={d.destination}>
                      {destLabel(d.destination)} · {d.summary}
                    </option>
                  ))}
                </select>
              )}
              <button className="primary" autoFocus onClick={() => void answerPermission('allow')}>
                {T('允许一次')}
              </button>
              <button
                onClick={() =>
                  void answerPermission('allow-always', permDest || permission.destinations[0]?.destination)
                }
                disabled={!permission.hasSuggestions}
                title={permission.hasSuggestions ? T('把规则交给 CLI 写入所选范围') : T('该请求没有可持久化的建议')}
              >
                {T('总是允许')}
              </button>
              <button className="danger" onClick={() => void answerPermission('deny')}>
                {T('拒绝')}
              </button>
            </div>
            <p className="hint">{T('Enter = 允许一次，Esc = 拒绝。「总是允许」会把规则交给 CLI 写入上面所选的范围。')}</p>
          </div>
        </div>
      )}

      {dialog?.kind === 'rename' && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2>{T('重命名会话')}</h2>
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
            <p className="hint">{T('写入会话的 custom-title 条目（与终端 /rename 等价）。')}</p>
            <div className="modal-actions">
              <button onClick={() => setDialog(null)}>{T('取消')}</button>
              <button className="primary" onClick={() => void submitRename()}>
                {T('保存')}
              </button>
            </div>
          </div>
        </div>
      )}

      {dialog?.kind === 'delete' && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2>{T('删除会话？')}</h2>
            <p>
              {T('将从')} <code>~/.claude/projects</code>{' '}
              {T('删除「{title}」。删除前会先把该会话的记录备份到', { title: dialog.session.title })}{' '}
              <code>backups\deleted-sessions</code>
              {T('（保留最近 20 份 / 30 天），之后可在「设置 → 路径与数据 → 已删除的会话」里一键恢复。')}
            </p>
            <div className="modal-actions">
              <button onClick={() => setDialog(null)}>{T('取消')}</button>
              <button className="danger" onClick={() => void confirmDelete()}>
                {T('删除')}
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

      {dialog?.kind === 'bulkDelete' && (
        <BulkDeleteDialog
          sessionCount={dialog.sessions.length}
          projectCount={dialog.projects.length}
          skipped={dialog.skipped}
          busy={dialogBusy}
          onCancel={() => {
            if (!dialogBusy) setDialog(null)
          }}
          onConfirm={() => void confirmBulkDelete()}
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

      {library && <Library currentId={sessionId || activeSessionId} aliases={aliasMap} recentOnly={library === 'recent'} onClose={() => setLibrary(null)}
        onChoose={async ({ session, cwd: dir, messageUuid }, query) => {
          setLibrary(null)
          if (narrow) setNarrowSidebarOpen(false)
          else setSidebarOpen(true)
          if (session) {
            await openSession(session)
            if (query || messageUuid) setFind({ query, messageUuid, nonce: Date.now() })
          } else {
            setExpanded(prev => ({ ...prev, [dir.toLowerCase()]: true }))
            await startFreshSession(dir)
          }
        }} />}
      {exportSession && <ExportDialog session={exportSession} close={() => setExportSession(null)} />}
      <SettingsDialog
        capabilities={capabilities}
        update={update}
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

type Prompt = Extract<Item,{kind:'user'}>
type Link = BranchLink
const branchKey = 'cc-go.branches.v1'
function readLinks(): Link[] {
  try {
    const links = JSON.parse(localStorage.getItem(branchKey) || '[]')
    return Array.isArray(links) ? links.filter(l => typeof l?.parent?.sessionId === 'string' && typeof l?.child?.sessionId === 'string') : []
  } catch { return [] }
}
function rememberBranch(parent:SessionSummary, child:SessionSummary) {
  const minimal = ({sessionId,title,cwd,lastModified}:SessionSummary) => ({sessionId,title,cwd,lastModified})
  try { localStorage.setItem(branchKey,JSON.stringify([...readLinks(),{parent:minimal(parent),child:minimal(child)}])) }
  catch { window.alert(T('分支已创建，但无法保存导航记录')) }
}

function BranchEditor({prompt, retry, submit, close}:{
  prompt:Prompt; retry:boolean; submit:(text:string)=>Promise<void>; close:()=>void
}) {
  const [value,setValue]=useState(prompt.hasFiles && prompt.text==='[附件]' ? '' : prompt.text)
  const [pending,setPending]=useState(false)
  const [error,setError]=useState('')
  const ref=useRef<HTMLDialogElement>(null)
  useEffect(()=>{ref.current?.showModal()},[])
  const trimmed=value.trim()
  const submitEdit=async():Promise<void>=>{
    if(pending||!trimmed)return
    setPending(true)
    setError('')
    try { await submit(trimmed); close() }
    catch(err){ setError(String(err)); setPending(false) }
  }
  return (
    <dialog
      ref={ref}
      className="branch-editor"
      aria-labelledby="branch-editor-title"
      aria-busy={pending}
      onCancel={e=>pending?e.preventDefault():close()}
      onClick={e=>{ if(e.target===e.currentTarget&&!pending) close() }}
    >
      <header className="branch-editor-head">
        <span className="branch-editor-icon" aria-hidden="true">
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="5.5" cy="4.5" r="2" />
            <circle cx="5.5" cy="15.5" r="2" />
            <circle cx="14.5" cy="8.5" r="2" />
            <path d="M5.5 6.5v7M5.5 12.5c4 0 9-1 9-4" />
          </svg>
        </span>
        <div className="branch-editor-heading">
          <h2 id="branch-editor-title">{retry ? T('重新生成') : T('编辑历史消息')}</h2>
          <p className="branch-editor-desc">{T('从这条提问之前创建新分支，保留原会话。发送后模型可能再次执行工具，工作目录中的文件不会回滚。')}</p>
        </div>
        <button type="button" className="branch-editor-close" aria-label={T('关闭')} title={T('关闭')} disabled={pending} onClick={close}>×</button>
      </header>
      <div className="branch-editor-body">
        <div className="branch-editor-field-head">
          <label className="branch-editor-label" htmlFor="branch-editor-input">{T('提问内容')}</label>
          <span className="branch-editor-count">{T('{n} 字', { n: Array.from(value).length })}</span>
        </div>
        <textarea
          id="branch-editor-input"
          autoFocus
          rows={8}
          value={value}
          placeholder={T('输入要发送的提问内容…')}
          disabled={pending}
          onChange={e=>{ setValue(e.target.value); if(error) setError('') }}
          onKeyDown={e=>{
            if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.nativeEvent.isComposing){
              e.preventDefault()
              void submitEdit()
            }
          }}
        />
        {prompt.hasFiles && (
          <p className="branch-editor-note">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M10.8 4.4 5.6 9.6a2 2 0 0 0 2.8 2.8l5.2-5.2a3.2 3.2 0 0 0-4.5-4.5L3.9 8a4.4 4.4 0 0 0 6.2 6.2l4.3-4.3" />
            </svg>
            <span>{T('原附件无法自动带入，本次仅发送文字。')}</span>
          </p>
        )}
        {error && <p className="branch-editor-error" role="alert">{error}</p>}
      </div>
      <footer className="branch-editor-foot">
        <span className="branch-editor-keys">{T('Ctrl + Enter 发送 · Esc 取消')}</span>
        <div className="branch-editor-actions">
          <button type="button" disabled={pending} onClick={close}>{T('取消')}</button>
          <button type="button" className="primary branch-editor-send" disabled={pending||!trimmed} onClick={()=>void submitEdit()}>
            {pending ? T('创建中…') : T('在新分支发送')}
          </button>
        </div>
      </footer>
    </dialog>
  )
}

/** 用户消息行：右侧气泡 + 低干扰操作；超长正文默认只挂载前 N 个字符 + 「展开全文 / 收起」（对齐 PI-Desktop #3162） */
export function UserRow({ item, branch }: { item: Extract<Item, { kind: 'user' }>; branch?: () => void }): React.JSX.Element {
  const [expanded, setExpanded] = useState(false)
  const preview = userTextPreview(item.text)
  return (
    <div className="row user is-history" data-message-uuid={item.uuid} data-timeline-state="history">
      <div className="message-actions user-actions">
        {branch && <button className="branch-action" onClick={branch}>{T('编辑')}</button>}
        <CopyMessage text={item.text} />
      </div>
      <div className="user-stack">
        <div className="bubble">{expanded ? item.text : preview.text}</div>
        {preview.truncated && (
          <button
            type="button"
            className="user-preview-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            {expanded ? T('收起') : T('展开全文')}
          </button>
        )}
      </div>
    </div>
  )
}

export const MessageRow = memo(function MessageRow({
  item,
  usage,
  showThinking,
  onLoadSubagents,
  branchPrompt,
  branchRetry,
  onBranch
}: {
  item: Item
  /** 本轮整轮用量（挂在这条回复下面的胶囊）：只有回合末尾的助手回复才有 */
  usage?: TurnMetrics
  /** 设置里的「显示思考过程」：关闭后已完成的思考隐藏，只在生成时保留一条实时摘录 */
  showThinking: boolean
  onLoadSubagents?: (callId: string) => void
  /** 分支入口由稳定回调 + 原始提问组成：流式更新时历史行不会拿到新的内联函数 */
  branchPrompt?: Prompt
  branchRetry?: boolean
  onBranch?: (prompt: Prompt, retry: boolean) => void
}): React.JSX.Element | null {
  const branch = branchPrompt && onBranch ? () => onBranch(branchPrompt, Boolean(branchRetry)) : undefined
  switch (item.kind) {
    case 'user':
      return <UserRow item={item} branch={branch} />
    case 'assistant': {
      const hasText = Boolean(item.text.trim())
      const streaming = Boolean(item.open)
      const hasThinking = Boolean(item.thinking.trim())
      // 关闭「显示思考过程」时，已完成的思考行整块不渲染（流式期间仍保留一条紧凑摘录）
      const thinkingVisible = hasThinking && (showThinking || streaming)
      if (!hasText && !thinkingVisible && !streaming) return null
      const uuid = (item as { uuid?: string }).uuid
      const className = ['row assistant', streaming ? 'is-streaming' : 'is-history', !hasText && 'thinking-only']
        .filter(Boolean)
        .join(' ')
      return (
        <div className={className} data-minimap-id={item.id} data-message-uuid={uuid} data-timeline-state={streaming ? 'streaming' : 'history'}>
          <div className="content">
            {thinkingVisible && (
              <ThinkingRow text={item.thinking} streaming={streaming} showThinking={showThinking} />
            )}
            {hasText ? <Markdown text={item.text} streaming={streaming} /> : item.open && <div className="text">…</div>}
            {streaming && (
              <div className="streaming-status" role="status" aria-live="polite">
                <span className="streaming-dot" aria-hidden="true" />
                {T('生成中…')}
              </div>
            )}
            {!streaming && (hasText || branch) && (
              <div className="message-actions assistant-actions">
                {branch && <button className="branch-action" onClick={branch}>{T('重新生成')}</button>}
                {hasText && <CopyMessage text={item.text} />}
              </div>
            )}
            {hasText && !streaming && usage && (
              <div className="message-meta">
                <TurnUsageCapsule metrics={usage} />
              </div>
            )}
          </div>
        </div>
      )
    }
    case 'tool':
      return <ToolCard item={item} onLoadSubagents={onLoadSubagents} />
    case 'notice':
      return (
        <div className={`row notice ${item.level}`}>
          <div className="text">{item.text}</div>
        </div>
      )
    case 'compact':
      return <CompactBoundary item={item} />
    case 'compactSummary':
      return <CompactSummaryRow item={item} />
    case 'result': return null
  }
})

function sameItemRefs(a: readonly ChatItem[], b: readonly ChatItem[]): boolean {
  if (a === b) return true
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

type TimelineRunData = Extract<ReturnType<typeof readingRows>[number], { kind: 'run' }>

/**
 * 执行组同样是纯展示：comparator 按 parts 引用与派生计数比较，
 * 流式 token 到达时只让末尾正在变化的助手行重渲染，历史 run / 历史行直接跳过。
 */
const TimelineRun = memo(function TimelineRun({
  run,
  live,
  showThinking,
  onLoadSubagents
}: {
  run: TimelineRunData
  live: boolean
  showThinking: boolean
  onLoadSubagents: (callId: string) => void
}): React.JSX.Element {
  return (
    <ExecutionRun run={run} live={live}>
      {run.parts.map((part) => (
        <MessageRow key={part.id} item={part} showThinking={showThinking} onLoadSubagents={onLoadSubagents} />
      ))}
    </ExecutionRun>
  )
}, (prev, next) =>
  prev.live === next.live &&
  prev.showThinking === next.showThinking &&
  prev.onLoadSubagents === next.onLoadSubagents &&
  prev.run.id === next.run.id &&
  prev.run.callId === next.run.callId &&
  prev.run.tools === next.run.tools &&
  prev.run.thoughts === next.run.thoughts &&
  prev.run.failed === next.run.failed &&
  prev.run.pending === next.run.pending &&
  sameItemRefs(prev.run.parts, next.run.parts)
)

const TimelineSummary = memo(TurnSummary, (prev, next) =>
  prev.item === next.item && sameItemRefs(prev.tools, next.tools)
)

const TimelineQuestionRail = memo(QuestionRail)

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

function destLabel(d: string): string {
  switch (d) {
    case 'session':
      return T('仅本次会话')
    case 'localSettings':
      return T('项目本地设置')
    case 'projectSettings':
      return T('项目设置')
    case 'userSettings':
      return T('用户全局设置')
    case 'cliArg':
      return T('本次命令行')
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

function updateToolChildResult(items: Item[], callId: string, result: string, ok: boolean, patch?: Extract<Item, { kind: 'tool' }>['patch']): Item[] {
  return items.map((it) => {
    if (it.kind !== 'tool' || !it.children) return it
    if (!it.children.some((c) => c.kind === 'tool' && c.callId === callId)) return it
    return {
      ...it,
      children: it.children.map((c) =>
        c.kind === 'tool' && c.callId === callId ? { ...c, result, ok, patch } : c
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
