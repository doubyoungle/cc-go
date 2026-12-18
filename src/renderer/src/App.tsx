import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AgentEvent,
  PermissionRequestPayload,
  PreflightSnapshot
} from '../../shared/types'

type Item =
  | { kind: 'user'; id: number; text: string }
  | { kind: 'assistant'; id: number; text: string; thinking: string; open: boolean }
  | { kind: 'tool'; id: number; callId: string; name: string; input: unknown; result?: string; ok?: boolean }
  | { kind: 'notice'; id: number; level: 'info' | 'warn' | 'error'; text: string }
  | { kind: 'result'; id: number; text: string; isError: boolean }

let seq = 0
const nextId = (): number => ++seq

export function App(): React.JSX.Element {
  const [preflight, setPreflight] = useState<PreflightSnapshot | null>(null)
  const [preflightError, setPreflightError] = useState<string | null>(null)
  const [cwd, setCwd] = useState<string>('')
  const [model, setModel] = useState<string>('')
  const [items, setItems] = useState<Item[]>([])
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [sessionId, setSessionId] = useState<string>('')
  const [initModel, setInitModel] = useState<string>('')
  const [permission, setPermission] = useState<PermissionRequestPayload | null>(null)
  const [stderrCount, setStderrCount] = useState(0)
  const startedRef = useRef(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  const pushNotice = useCallback((level: 'info' | 'warn' | 'error', text: string) => {
    setItems((prev) => [...prev, { kind: 'notice', id: nextId(), level, text }])
  }, [])

  const loadPreflight = useCallback(async () => {
    try {
      const p = await window.cc.getPreflight()
      setPreflight(p)
      setPreflightError(null)
      setModel((cur) => cur || p.settings.model || p.models[0]?.model || '')
    } catch (err) {
      setPreflightError((err as Error).message)
    }
  }, [])

  const applyEvent = useCallback(
    (ev: AgentEvent) => {
      switch (ev.type) {
        case 'init':
          setSessionId(ev.sessionId)
          setInitModel(ev.model ?? '')
          return
        case 'text-delta':
          setItems((prev) => appendDelta(prev, 'text', ev.text))
          return
        case 'thinking-delta':
          setItems((prev) => appendDelta(prev, 'thinking', ev.text))
          return
        case 'tool-use':
          setItems((prev) => [
            ...closeAssistant(prev),
            { kind: 'tool', id: nextId(), callId: ev.id, name: ev.name, input: ev.input }
          ])
          return
        case 'tool-result':
          setItems((prev) => {
            const idx = prev.findIndex((it) => it.kind === 'tool' && it.callId === ev.id)
            if (idx < 0) return prev
            const target = prev[idx] as Extract<Item, { kind: 'tool' }>
            const updated: Item = { ...target, result: ev.preview, ok: ev.ok }
            return [...prev.slice(0, idx), updated, ...prev.slice(idx + 1)]
          })
          return
        case 'notice':
          pushNotice(ev.level, ev.text)
          return
        case 'stderr':
          if (ev.text.trim()) setStderrCount((n) => n + 1)
          return
        case 'result':
          setItems((prev) => [
            ...closeAssistant(prev),
            {
              kind: 'result',
              id: nextId(),
              isError: ev.isError,
              text: formatResult(ev)
            }
          ])
          setBusy(false)
          return
        case 'closed':
          startedRef.current = false
          setBusy(false)
          return
      }
    },
    [pushNotice]
  )

  useEffect(() => {
    void loadPreflight()
    const offEvent = window.cc.onAgentEvent(applyEvent)
    const offPermission = window.cc.onPermissionRequest((req) => setPermission(req))
    return () => {
      offEvent()
      offPermission()
    }
  }, [applyEvent, loadPreflight])

  useEffect(() => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [items])

  const pickDirectory = async (): Promise<void> => {
    const dir = await window.cc.pickDirectory()
    if (dir) setCwd(dir)
  }

  const startNewSession = async (): Promise<void> => {
    if (!cwd) {
      pushNotice('warn', '先选择一个工作目录。')
      return
    }
    await window.cc.stopAgent()
    setItems([])
    setSessionId('')
    setInitModel('')
    const res = await window.cc.startAgent({
      cwd,
      model: model || undefined,
      permissionMode: 'default'
    })
    if (!res.ok) {
      pushNotice('error', res.error ?? '启动会话失败')
      return
    }
    startedRef.current = true
    pushNotice('info', `已启动会话：${cwd}`)
  }

  const send = async (): Promise<void> => {
    const text = input.trim()
    if (!text || busy) return
    if (!startedRef.current) {
      await startNewSession()
      if (!startedRef.current) return
    }
    setInput('')
    setItems((prev) => [
      ...closeAssistant(prev),
      { kind: 'user', id: nextId(), text }
    ])
    setBusy(true)
    const res = await window.cc.sendPrompt(text)
    if (!res.ok) {
      setBusy(false)
      pushNotice('error', res.error ?? '发送失败')
    }
  }

  const answerPermission = async (decision: 'allow' | 'allow-always' | 'deny'): Promise<void> => {
    const req = permission
    setPermission(null)
    if (!req) return
    await window.cc.answerPermission(req.id, decision)
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">&gt;_</span>
          <span className="name">CC Desktop</span>
          <span className="version">0.1.0 · M0</span>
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
          <select value={model} onChange={(e) => setModel(e.target.value)} disabled={!preflight}>
            {(preflight?.models ?? []).map((m) => (
              <option key={m.model} value={m.model}>
                {m.label ? `${m.label} · ${m.model}` : m.model}
              </option>
            ))}
            {!preflight?.models?.length && <option value="">（来自 settings.json）</option>}
          </select>
        </label>
        <button onClick={() => void loadPreflight()}>重跑预检</button>
        <button onClick={() => void startNewSession()} disabled={!cwd}>
          新会话
        </button>
      </header>

      <main className="layout">
        <section className="chat">
          <div className="messages" ref={scrollRef}>
            {items.length === 0 && (
              <div className="empty">
                <h1>从 Claude Code 的配置跑起</h1>
                <p>
                  模型与供应商直接来自 <code>~/.claude/settings.json</code>；会话写到{' '}
                  <code>~/.claude/projects</code>，与终端 <code>claude</code> 共用。
                </p>
                <p>选一个工作目录，点「新会话」，然后开始说话。</p>
              </div>
            )}
            {items.map((it) => (
              <MessageRow key={it.id} item={it} />
            ))}
          </div>

          <footer className="composer">
            <textarea
              value={input}
              placeholder={busy ? '正在回复… 可点击「中断」停止' : '输入消息，Enter 发送，Shift+Enter 换行'}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              rows={3}
            />
            <div className="composer-side">
              {busy ? (
                <button className="danger" onClick={() => void window.cc.interrupt()}>
                  中断
                </button>
              ) : (
                <button className="primary" onClick={() => void send()} disabled={!input.trim()}>
                  发送
                </button>
              )}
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
            <dt>stderr</dt>
            <dd>{stderrCount} 行（已折叠）</dd>
          </dl>
        </aside>
      </main>

      {permission && (
        <div className="modal-backdrop">
          <div className="modal">
            <h2>需要授权：{permission.toolName}</h2>
            <pre className="mono">{JSON.stringify(permission.input, null, 2)}</pre>
            <div className="modal-actions">
              <button className="primary" onClick={() => void answerPermission('allow')}>
                允许一次
              </button>
              <button
                onClick={() => void answerPermission('allow-always')}
                disabled={!permission.hasSuggestions}
                title={permission.hasSuggestions ? '把规则写入 Claude Code 的权限设置' : '该请求没有可持久化的建议'}
              >
                总是允许
              </button>
              <button className="danger" onClick={() => void answerPermission('deny')}>
                拒绝
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function MessageRow({ item }: { item: Item }): React.JSX.Element {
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
      return (
        <div className="row tool">
          <div className="tag">工具</div>
          <div className="content">
            <details open={item.result === undefined}>
              <summary>
                <code>{item.name}</code>
                {item.ok === false && <span className="bad"> · 失败</span>}
              </summary>
              <div className="pre">{JSON.stringify(item.input, null, 2)}</div>
              {item.result !== undefined && <div className="pre result">{item.result}</div>}
            </details>
          </div>
        </div>
      )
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

function appendDelta(items: Item[], field: 'text' | 'thinking', chunk: string): Item[] {
  const last = items[items.length - 1]
  if (last && last.kind === 'assistant' && last.open) {
    const merged: Item =
      field === 'text'
        ? { ...last, text: last.text + chunk }
        : { ...last, thinking: last.thinking + chunk }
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
