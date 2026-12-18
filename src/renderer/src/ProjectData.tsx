import {useState} from 'react'
import type {ProjectScan} from '../../shared/types'

export function ProjectData(){
  const [scan,setScan]=useState<ProjectScan>()
  const [keys,setKeys]=useState<string[]>([])
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [backup,setBackup]=useState('')
  async function refresh(clean=false){
    if(busy) return
    if(clean && (!scan || !keys.length || !window.confirm(
      '将先备份 ~/.claude.json，再移除以下 '+keys.length+' 项登记及其信任和 MCP 配置。保留源码、会话目录和记忆。\n\n'+keys.join('\n')
    ))) return
    setBusy(true)
    setError('')
    try{
      if(clean && scan) setBackup(await window.cc.cleanProjects(keys,scan.version))
      setKeys([])
      setScan(await window.cc.scanProjects())
    }catch(err){setError(String(err));setScan(undefined);setKeys([])}
    finally{setBusy(false)}
  }
  const rows=scan?.rows??[]
  const empty=rows.filter(r=>!r.files)
  return <section className="project-data">
    <div className="set-row">
      <div><div className="set-label">项目数据管理</div>
        <div className="set-desc">仅清理没有会话文件的登记。清理前自动备份 ~/.claude.json，保留项目文件和记忆。</div></div>
      <button disabled={busy} onClick={()=>void refresh()}>{busy?'处理中…':'扫描项目数据'}</button>
    </div>
    {scan && <>
      <p>登记 {rows.length} · 仅登记 {empty.filter(r=>!r.folder).length} · 有目录无会话 {empty.filter(r=>r.folder).length} · 有会话 {rows.length-empty.length}</p>
      <div className="data-list">{[...empty,...rows.filter(r=>r.files)].map(r=>
        <label key={r.key}>
          <input type="checkbox" disabled={busy||!!r.files} checked={keys.includes(r.key)}
            onChange={e=>setKeys(e.target.checked?[...keys,r.key]:keys.filter(k=>k!==r.key))}/>
          <span>{r.key}<small>{r.files?r.files+' 个会话文件':r.folder?'有目录无会话':'仅登记'} · {r.trusted?'已信任':'未信任'} · {r.mcp?'有 MCP 配置':'无 MCP 配置'} · 记忆文件 {r.memory}</small></span>
        </label>)}</div>
      <button disabled={busy||!keys.length} onClick={()=>void refresh(true)}>备份并清理所选登记（{keys.length}）</button>
    </>}
    {backup && <p>清理成功，备份位于 {backup}</p>}
    {error && <p role="alert">{error}</p>}
  </section>
}
