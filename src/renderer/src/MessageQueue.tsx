import { useMemo, useRef, useState } from 'react'
import type { OutgoingMessage } from '../../shared/types'
import { T } from './i18n'

type Entry = OutgoingMessage & { cwd: string; branchTarget?:string|null; id: number; error?: string }
interface QueueState {
  active?: Entry
  waiting: Entry[]
  paused: boolean
  stopping: boolean
  editing?: number
}

const empty = (): QueueState => ({ waiting:[], paused:false, stopping:false })

// Synchronous reservation prevents rapid Enter presses or overlapping IPC callbacks
// from handing two prompts to the SDK before the first result.
export function useMessageQueue() {
  const [state, setState] = useState<QueueState>(empty)
  const ref = useRef(state)
  const actions = useMemo(() => {
    let sequence = 0
    function change(patch: Partial<QueueState>): void {
      ref.current = { ...ref.current, ...patch }
      setState(ref.current)
    }
    function replace(waiting: Entry[]): void {
      change({ waiting, paused: waiting.length ? ref.current.paused : false,
        editing: waiting.some(i => i.id === ref.current.editing) ? ref.current.editing : undefined })
    }
    return {
      enqueue(message: OutgoingMessage & { cwd:string; branchTarget?:string|null }) {
        replace([...ref.current.waiting, { ...message, id: ++sequence }])
      },
      take() {
        const {active, waiting, paused, editing} = ref.current
        if (active || paused || editing || !waiting.length) return
        const next = { ...waiting[0], error:undefined }
        change({ active:next, waiting:waiting.slice(1), stopping:false })
        return next
      },
      owns(id: number) { return ref.current.active?.id === id },
      fail(id: number, error: string) {
        const { active, waiting } = ref.current
        if (active?.id === id) change({active:undefined, waiting:[{ ...active,error }, ...waiting], paused:true, stopping:false})
      },
      finish(failed: boolean) {
        const { active, paused, waiting, stopping } = ref.current
        if (active) change({active:undefined, stopping:false, paused:waiting.length > 0 && (paused || failed || stopping)})
        return stopping
      },
      interrupt() {
        if (!ref.current.active || ref.current.stopping) return false
        change({ stopping:true, paused:true })
        return true
      },
      stopFailed() { change({stopping:false}) },
      isStopping() { return ref.current.stopping },
      hasActive() { return !!ref.current.active },
      leave() {
        const {active,waiting} = ref.current
        const pending = [active && T('停止正在执行的任务'), waiting.length && T('清除 {n} 条等待消息', { n: waiting.length })]
          .filter(Boolean).join(T('并'))
        if ((active || waiting.length) && !window.confirm(T('{pending}，继续切换？', { pending }))) return false
        ref.current = empty()
        setState(ref.current)
        return true
      },
      pause(paused:boolean) { change({paused}) },
      edit(editing?:number) { change({editing}) },
      save(id:number, text:string) {
        change({editing:undefined, waiting:ref.current.waiting.map(m=>m.id===id ? {...m,text} : m)})
      },
      remove(id:number) { replace(ref.current.waiting.filter(m=>m.id!==id)) },
      clear() { replace([]) },
      move(id:number, to:number) {
        const list = [...ref.current.waiting]
        const from = list.findIndex(m=>m.id===id)
        if (from < 0 || to < 0 || to >= list.length) return
        list.splice(to,0,list.splice(from,1)[0])
        replace(list)
      }
    }
  },[])
  return { state, actions }
}

export function MessageQueue({ state, actions }: ReturnType<typeof useMessageQueue>): React.JSX.Element | null {
  const {active,waiting,paused,editing,stopping} = state
  const [text,setText] = useState('')
  const [folded,setFolded] = useState(false)
  const drag = useRef<number | null>(null)
  if (!active && !waiting.length) return null
  const preview = (m:Entry) => m.text || m.attachments?.map(a=>a.name).join('、')
  return <section className="prompt-queue" aria-label={T('消息队列')}>
    {active && <div className="queue-active">
      <strong>{stopping ? T('中断中') : T('执行中')}</strong><span>{preview(active)}</span>
    </div>}
    {waiting.length > 0 && <>
      <div className="queue-head">
        <button aria-expanded={!folded} onClick={()=>setFolded(!folded)}>{folded?'▸':'▾'} {T('等待 {n} 条', { n: waiting.length })}</button>
        {editing ? <small>{T('编辑时暂停发送')}</small> :
          <button className="queue-pause" onClick={()=>actions.pause(!paused)}>{paused ? T('继续队列') : T('暂停队列')}</button>}
        <button onClick={()=>{if (window.confirm(T('清空全部等待消息及其附件？'))) actions.clear()}}>{T('清空')}</button>
      </div>
      {!folded && <div className="queue-list">{waiting.map((m,i)=>
        <div className="queue-entry" key={m.id} onDragOver={e=>{if(drag.current!==null)e.preventDefault()}}
          onDrop={e=>{ if(drag.current!==null){e.preventDefault();actions.move(drag.current,i);drag.current=null} }}>
          <div className="queue-line">
            <span className="queue-grip" draggable title={T('拖动排序')}
              onDragStart={e=>{drag.current=m.id;e.dataTransfer.setData('text/plain',String(m.id));e.dataTransfer.effectAllowed='move'}}
              onDragEnd={()=>{drag.current=null}}>⠿</span>
            <span className="queue-text" title={preview(m)}>{i+1}. {preview(m)}</span>
            <button title={T('上移')} disabled={!i} onClick={()=>actions.move(m.id,i-1)}>↑</button>
            <button title={T('下移')} disabled={i===waiting.length-1} onClick={()=>actions.move(m.id,i+1)}>↓</button>
            <button disabled={!!editing} onClick={()=>{setText(m.text);actions.edit(m.id)}}>{T('编辑')}</button>
            <button title={T('移除等待消息')} onClick={()=>actions.remove(m.id)}>×</button>
          </div>
          {!!m.attachments?.length && <small>{T('附件 · {names}', { names: m.attachments.map(a=>a.name).join('、') })}</small>}
          {m.error && <div className="bad">{T('发送失败 · {error}', { error: m.error })}</div>}
          {editing===m.id && <div className="queue-edit">
            <textarea autoFocus value={text} onChange={e=>setText(e.target.value)}
              onKeyDown={e=>{if(e.key==='Escape')actions.edit()}} />
            <button onClick={()=>actions.edit()}>{T('取消')}</button>
            <button disabled={!text.trim()&&!m.attachments?.length} onClick={()=>actions.save(m.id,text.trim())}>{T('保存')}</button>
          </div>}
        </div>
      )}</div>}
    </>}
  </section>
}
