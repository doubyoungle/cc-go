import { useEffect, useRef, useState } from 'react'
import type { SessionSummary } from '../../shared/types'
import { T } from './i18n'

export function ExportDialog({ session, close }: { session: SessionSummary; close: () => void }): React.JSX.Element {
  const dialog = useRef<HTMLDialogElement>(null)
  const [thoughts, setThoughts] = useState(false)
  const [tools, setTools] = useState(false)
  const [mask, setMask] = useState(true)
  const [pending, setPending] = useState(false)
  const [saved, setSaved] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    const box = dialog.current!
    box.showModal()
    return () => box.close()
  }, [])
  async function save(): Promise<void> {
    setPending(true)
    setError('')
    try {
      const { exportHtml } = await import('./exportHtml')
      const items = await window.cc.loadMessages({ sessionId: session.sessionId, dir: session.cwd })
      if (!items.length) throw new Error(T('没有读到可导出的历史消息'))
      const html = await exportHtml(session.title, items, { thoughts, tools, mask })
      const path = await window.cc.saveConversation(session.title, html)
      if (path) setSaved(path)
    } catch (err) { setError((err as Error).message) }
    finally { setPending(false) }
  }
  return (
    <dialog className="export-dialog" ref={dialog} onCancel={e => pending ? e.preventDefault() : close()}>
      <h2>{saved ? T('已导出 HTML') : T('导出离线 HTML')}</h2>
      <p>{saved || session.title}</p>
      {!saved && <>
        <p>{T('包含提问目录、用户消息、助手正文、代码高亮和公式。')}</p>
        <label><input type="checkbox" checked={thoughts} onChange={e => setThoughts(e.target.checked)} /> {T('包含思考记录')}</label>
        <label><input type="checkbox" checked={tools} onChange={e => setTools(e.target.checked)} /> {T('包含工具输入与结果预览')}</label>
        <label><input type="checkbox" checked={mask} onChange={e => setMask(e.target.checked)} /> {T('隐藏常见密钥和密码')}</label>
        <p>{T('自动隐藏可能有遗漏。分享前请检查私人信息和工具输出。')}</p>
      </>}
      {error && <p className="bad">{error}</p>}
      <footer>
        <button disabled={pending} onClick={close}>{saved ? T('完成') : T('取消')}</button>
        {!saved && <button className="primary" disabled={pending} onClick={save}>{pending ? T('正在导出…') : T('选择保存位置')}</button>}
      </footer>
    </dialog>
  )
}
