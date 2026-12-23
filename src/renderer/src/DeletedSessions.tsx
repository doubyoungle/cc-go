/**
 * 设置 → 路径与数据：已删除会话的备份列表 + 一键恢复。
 *
 * 删除单个会话前，主进程会把磁盘记录备份到 <userData>/backups/deleted-sessions/；
 * 这里列出这些备份，点「恢复」把它们复制回 ~/.claude/projects/<项目>/（保留原 jsonl 与子目录）。
 */
import { useCallback, useEffect, useState } from 'react'
import type { DeletedSessionBackup } from '../../shared/types'
import { T } from './i18n'

/** <userData>/backups/deleted-sessions（按 userData 的分隔符拼，Windows 与 macOS 都对） */
function backupDirOf(userData: string | undefined): string {
  if (!userData) return ''
  const sep = userData.includes('\\') ? '\\' : '/'
  return [userData.replace(/[\\/]+$/, ''), 'backups', 'deleted-sessions'].join(sep)
}

function whenText(ms: number): string {
  return ms ? new Date(ms).toLocaleString() : '—'
}

function sizeText(bytes: number): string {
  if (!bytes) return '—'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** 列表里的会话名：标题优先，没有就用会话 ID 前 8 位 */
function nameOf(b: DeletedSessionBackup): string {
  return b.title || T('会话 {id}', { id: b.sessionId.slice(0, 8) })
}

export function DeletedSessions(props: {
  userData?: string
  onOpenPath: (target: string) => void
}): React.JSX.Element {
  const [items, setItems] = useState<DeletedSessionBackup[] | null>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [done, setDone] = useState('')
  const dir = backupDirOf(props.userData)

  const refresh = useCallback(async (): Promise<void> => {
    try {
      setItems(await window.cc.deletedSessions())
      setError('')
    } catch (err) {
      setError(String(err))
      setItems([])
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  async function restore(b: DeletedSessionBackup): Promise<void> {
    if (busy) return
    if (
      !window.confirm(
        T('把「{name}」恢复到会话列表？', { name: nameOf(b) }) +
          '\n\n' +
          T('会把它复制回 ~/.claude/projects/{dir}，备份保留不删。', { dir: b.projectDir })
      )
    )
      return
    setBusy(b.name)
    setError('')
    setDone('')
    try {
      const res = await window.cc.restoreDeletedSession(b.name)
      if (res.ok) setDone(T('已恢复「{name}」，回到侧栏即可看到这条对话。', { name: nameOf(b) }))
      else setError(res.error ?? T('恢复失败'))
    } catch (err) {
      setError(String(err))
    } finally {
      setBusy('')
      await refresh()
    }
  }

  const list = items ?? []
  return (
    <section className="deleted-sessions">
      <div className="set-row">
        <div>
          <div className="set-label">{T('已删除的会话')}</div>
          <div className="set-desc">
            {T(
              '删除单个会话前会自动把记录备份到这里（保留最近 20 份 / 30 天）。在下面点「恢复」就能把对话放回侧栏。'
            )}
          </div>
        </div>
        <div className="set-actions">
          <button disabled={!!busy} onClick={() => void refresh()}>
            {T('刷新')}
          </button>
          <button disabled={!dir} onClick={() => dir && props.onOpenPath(dir)}>
            {T('打开备份目录')}
          </button>
        </div>
      </div>

      {items === null && <p className="set-hint">{T('正在读取备份…')}</p>}
      {items !== null && list.length === 0 && <p className="set-hint">{T('暂无可恢复的备份。')}</p>}
      {list.length > 0 && (
        <div className="deleted-list">
          {list.map((b) => (
            <div key={b.name} className="deleted-row">
              <div className="deleted-info">
                <div className="deleted-title" title={b.title || b.sessionId}>
                  {nameOf(b)}
                </div>
                <div className="deleted-meta">
                  {T('删除于 {when}', { when: whenText(b.deletedAt) })} · {sizeText(b.bytes)}
                  {b.projectDir ? ` · ${b.projectDir}` : ''}
                  {b.restored ? ` · ${T('已在会话列表里')}` : ''}
                </div>
              </div>
              <button
                className="primary"
                disabled={!!busy || b.restored || !b.projectDir}
                title={
                  b.restored
                    ? T('这条对话已经在会话列表里')
                    : b.projectDir
                      ? T('恢复到 {dir}', { dir: b.projectDir })
                      : T('备份里认不出原项目目录，只能手动复制')
                }
                onClick={() => void restore(b)}
              >
                {busy === b.name ? T('恢复中…') : T('恢复')}
              </button>
            </div>
          ))}
        </div>
      )}

      {done && <p role="status">{done}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
