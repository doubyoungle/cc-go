import {useState} from 'react'
import type {RegistryPreview,ProjectScan} from '../../shared/types'
import {T} from './i18n'

export function ProjectData(){
  const [scan,setScan]=useState<ProjectScan>()
  const [keys,setKeys]=useState<string[]>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [backup,setBackup]=useState('')
  const [names,setNames]=useState<string[]>()
  const [name,setName]=useState('')
  const [snapshot,setSnapshot]=useState<RegistryPreview>()
  const [selected,setSelected]=useState<string[]>([])
  const [restored,setRestored]=useState('')
  async function preview(chosen?:string){
    setBusy(true)
    setError('')
    setSnapshot(undefined)
    setSelected([])
    try{
      const options=await window.cc.registryBackups()
      setNames(options)
      const file=chosen??options[0]
      setName(file??'')
      if(file) setSnapshot(await window.cc.previewRegistry(file))
    }catch(err){setError(String(err))}
    finally{setBusy(false)}
  }
  async function restore(){
    if(!snapshot||busy||!selected.length||!window.confirm(
      T('将先备份当前登记表，再恢复以下项目及原有信任和 MCP 配置。确认恢复？')+'\n\n'+selected.join('\n')
    )) return
    setBusy(true)
    setError('')
    try{
      const path=await window.cc.restoreRegistry(selected,snapshot.version,name)
      setRestored(T('已恢复 {count} 项。恢复前备份位于 {path}',{count:selected.length,path}))
      setBackup('')
      setScan(undefined)
      setKeys([])
      await preview(name)
    }catch(err){setError(String(err));setSnapshot(undefined)}
    finally{setBusy(false)}
  }
  async function refresh(clean=false){
    if(busy) return
    if(clean && (!scan || !keys.length || !window.confirm(
      T('将先备份 ~/.claude.json，再移除以下 {count} 项登记及其信任和 MCP 配置。保留源码、会话目录和记忆。',{count:keys.length})+'\n\n'+keys.join('\n')
    ))) return
    setBusy(true)
    setError('')
    try{
      if(clean && scan){
        setBackup(await window.cc.cleanProjects(keys,scan.version))
        setRestored('')
        setNames(undefined)
      }
      setKeys([])
      setScan(await window.cc.scanProjects())
    }catch(err){setError(String(err));setScan(undefined);setKeys([])}
    finally{setBusy(false)}
  }
  const rows=scan?.rows??[]
  const empty=rows.filter(r=>!r.files)
  return <section className="project-data">
    <div className="set-row">
      <div><div className="set-label">{T('项目数据管理')}</div>
        <div className="set-desc">{T('仅清理没有会话文件的登记。清理前自动备份 ~/.claude.json，保留项目文件和记忆。')}</div></div>
      <button disabled={busy} onClick={()=>void refresh()}>{busy?T('处理中…'):T('扫描项目数据')}</button>
    </div>
    {scan && <>
      <p>{T('登记 {total} · 仅登记 {registry} · 有目录无会话 {dirOnly} · 有会话 {withSessions}',{
        total:rows.length,
        registry:empty.filter(r=>!r.folder).length,
        dirOnly:empty.filter(r=>r.folder).length,
        withSessions:rows.length-empty.length
      })}</p>
      <div className="data-list">{[...empty,...rows.filter(r=>r.files)].map(r=>
        <label key={r.key}>
          <input type="checkbox" disabled={busy||!!r.files} checked={keys.includes(r.key)}
            onChange={e=>setKeys(e.target.checked?[...keys,r.key]:keys.filter(k=>k!==r.key))}/>
          <span>{r.key}<small>{r.files?T('{count} 个会话文件',{count:r.files}):r.folder?T('有目录无会话'):T('仅登记')} · {r.trusted?T('已信任'):T('未信任')} · {r.mcp?T('有 MCP 配置'):T('无 MCP 配置')} · {T('记忆文件 {count}',{count:r.memory})}</small></span>
        </label>)}</div>
      <button disabled={busy||!keys.length} onClick={()=>void refresh(true)}>{T('备份并清理所选登记（{count}）',{count:keys.length})}</button>
    </>}
    {backup && <p>{T('清理成功，备份位于 {path}。需要撤销时，点击下方「查看登记备份」。',{path:backup})}</p>}
    <div className="set-row">
      <div><div className="set-label">{T('恢复项目登记')}</div>
        <div className="set-desc">{T('清理「仅登记」和「有目录无会话」后，在这里选择备份。只列出当前缺少的项目，保留已有登记和其他配置。')}</div>
      </div>
      <button disabled={busy} onClick={()=>void preview()}>{T('查看登记备份')}</button>
    </div>
    {names && (names.length===0 ? <p>{T('暂无登记备份。')}</p> : <>
      <select aria-label={T('选择登记备份')} disabled={busy} value={name} onChange={e=>void preview(e.target.value)}>
        {names.map((n,i)=><option key={n} value={n}>{new Date(Number(n.split('-')[2].slice(0,13))).toLocaleString()} · {T('备份 {index}',{index:names.length-i})}</option>)}
      </select>
      {snapshot && <>
        <p>{T('可恢复 {count} 项 · 恢复时会一并找回原有信任和 MCP 配置。',{count:snapshot.rows.length})}</p>
        {!!snapshot.rows.length && <>
          <label><input type="checkbox" disabled={busy} checked={selected.length===snapshot.rows.length}
            onChange={e=>setSelected(e.target.checked?snapshot.rows.map(r=>r.key):[])}/> {T('全选可恢复项')}</label>
          <div className="data-list">{snapshot.rows.map(r=>
            <label key={r.key}><input type="checkbox" disabled={busy} checked={selected.includes(r.key)}
              onChange={e=>setSelected(e.target.checked?[...selected,r.key]:selected.filter(k=>k!==r.key))}/>
              <span>{r.key}<small>{r.trusted?T('已信任'):T('未信任')} · {r.mcp?T('有 MCP 配置'):T('无 MCP 配置')}</small></span>
            </label>)}</div>
          <button disabled={busy||!selected.length} onClick={()=>void restore()}>{T('恢复所选登记（{count}）',{count:selected.length})}</button>
        </>}
      </>}
    </>)}
    {restored && <p role="status">{restored}{T('。如需在侧栏查看，打开「排序 → 显示空项目」。')}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
