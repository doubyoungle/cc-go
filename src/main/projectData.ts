import { readdir, readFile, writeFile, mkdir, rename, rm, lstat } from 'node:fs/promises'
import { randomUUID, createHash } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import { firstLineCwd, scanFileCwd, normCwd, encodeProjectDirName } from './sessions'
import type { ProjectScan, SessionRef } from '../shared/types'

const root = () => path.join(os.homedir(), '.claude', 'projects')
const registry = () => path.join(os.homedir(), '.claude.json')
async function folders() {
  return (await readdir(root(), {withFileTypes:true})).filter(d=>d.isDirectory() && !d.isSymbolicLink())
}

export async function recordPath(ref:SessionRef):Promise<string> {
  if (ref.sessionId && !/^[a-f0-9-]{36}$/i.test(ref.sessionId)) throw Error('无效的会话 ID')
  const dirs = await folders()
  const encoded = encodeProjectDirName(ref.dir || '').toLowerCase()
  dirs.sort((a,b)=>Number(b.name.toLowerCase()===encoded)-Number(a.name.toLowerCase()===encoded))
  for(const d of dirs){
    const folder=path.join(root(),d.name)
    if(ref.sessionId){
      const file=path.join(folder,ref.sessionId+'.jsonl')
      if((await lstat(file).catch(()=>null))?.isFile()) return file
    } else if(ref.dir){
      if(d.name.toLowerCase()===encoded) return folder
      for(const name of await readdir(folder)){
        if(!name.endsWith('.jsonl')) continue
        const cwd=await firstLineCwd(path.join(folder,name))
        if(cwd && normCwd(cwd)===normCwd(ref.dir)) return folder
      }
    }
  }
  throw Error('未找到对应的本地消息记录')
}

async function inspectRegistry(){
  const raw=await readFile(registry(),'utf8')
  const json=JSON.parse(raw)
  if(!json.projects || typeof json.projects!=='object'||Array.isArray(json.projects)) throw Error('未找到有效的项目登记表')
  const rows=Object.keys(json.projects).map(key=>{
    const p=json.projects[key]??{}
    return {key,files:0,folder:false,memory:0,trusted:!!p.hasTrustDialogAccepted,
      mcp:Object.keys(p.mcpServers??{}).length+Number(!!(p.enabledMcpjsonServers?.length||p.disabledMcpjsonServers?.length||p.enableAllProjectMcpServers))}
  })
  for(const d of await folders()){
    const dir=path.join(root(),d.name)
    const matches=rows.filter(r=>encodeProjectDirName(r.key).toLowerCase()===d.name.toLowerCase())
    const entries=await readdir(dir,{withFileTypes:true})
    const count=entries.some(e=>e.name==='memory')?(await readdir(path.join(dir,'memory'))).length:0
    for(const r of matches){r.folder=true;r.memory+=count}
    for(const e of entries){
      if(!e.name.toLowerCase().endsWith('.jsonl')) continue
      const file=path.join(dir,e.name)
      const cwd=e.isFile()?await firstLineCwd(file)??await scanFileCwd(file):null
      for(const r of rows) if(matches.includes(r)||(cwd&&normCwd(cwd)===normCwd(r.key))) r.files++
    }
  }
  const version=createHash('sha256').update(raw).digest('hex')
  return {raw,json,rows,version}
}

export async function scanProjects():Promise<ProjectScan>{
  const {rows,version}=await inspectRegistry()
  return {rows,version}
}

let cleaning=false
export async function cleanProjects(keys:string[],version:string,backupDir:string){
  if(cleaning) throw Error('正在清理')
  cleaning=true
  const tmp=registry()+'.'+randomUUID()+'.tmp'
  try{
    const {raw,json,rows,version:latest}=await inspectRegistry()
    if(version!==latest || !Array.isArray(keys)||!keys.length||keys.some(k=>!rows.some(r=>r.key===k&&!r.files)))
      throw Error('登记或会话已变化，请重新扫描')
    await mkdir(backupDir,{recursive:true})
    const backup=path.join(backupDir,'claude-json-'+Date.now()+'-'+randomUUID()+'.bak.json')
    await writeFile(backup,raw,{flag:'wx',mode:0o600})
    if(await readFile(backup,'utf8')!==raw) throw Error('备份校验失败')
    for(const k of keys) delete json.projects[k]
    await writeFile(tmp,JSON.stringify(json,null,2),{flag:'wx',mode:0o600})
    if(await readFile(registry(),'utf8')!==raw) throw Error('登记已变化，请重新扫描')
    await rename(tmp,registry())
    return backup
  }finally{
    cleaning=false
    await rm(tmp,{force:true}).catch(()=>{})
  }
}
