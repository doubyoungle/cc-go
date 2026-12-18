import {build} from 'esbuild'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import {pathToFileURL} from 'node:url'

const home=fs.mkdtempSync(path.join(os.tmpdir(),'ccgo-data-'))
process.env.USERPROFILE=process.env.HOME=home
assert.equal(os.homedir(),home)
const file=path.join(home,'.claude.json')
const backups=path.join(home,'backups')
const root=path.join(home,'.claude','projects')
const dir=path.join(root,'demo')
fs.mkdirSync(path.join(dir,'memory'),{recursive:true})
fs.writeFileSync(path.join(dir,'memory','MEMORY.md'),'retain')
const raw=JSON.stringify({other:true,projects:{empty:{},demo:{hasTrustDialogAccepted:true},live:{}}})
fs.writeFileSync(file,raw)
fs.mkdirSync(path.join(root,'live'))
fs.writeFileSync(path.join(root,'live','a.jsonl'),'{}')
const out=path.resolve('out/test/projectData.mjs')
await build({entryPoints:['src/main/projectData.ts'],bundle:true,platform:'node',format:'esm',outfile:out,packages:'external'})
const {cleanProjects,scanProjects,previewRegistry,restoreRegistry}=await import(pathToFileURL(out))
const {version}=await scanProjects()
await assert.rejects(cleanProjects(['live'],version,backups))
await assert.rejects(cleanProjects(['empty'],version,file))
fs.writeFileSync(path.join(dir,'new.jsonl'),'{}')
await assert.rejects(cleanProjects(['demo'],version,backups))
assert.equal(fs.readFileSync(file,'utf8'),raw)
const saved=await cleanProjects(['empty'],version,backups)
assert.equal(fs.readFileSync(saved,'utf8'),raw)
assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file)).projects),['demo','live'])
assert.equal(fs.readFileSync(path.join(dir,'memory','MEMORY.md'),'utf8'),'retain')
await assert.rejects(cleanProjects(['empty'],version,backups))
const name=path.basename(saved)
const preview=await previewRegistry(backups,name)
assert.deepEqual(preview.rows.map(r=>r.key),['empty'])
await assert.rejects(restoreRegistry(['live'],preview.version,backups,name))
const current=JSON.parse(fs.readFileSync(file))
current.other='updated'
current.projects.demo.hasTrustDialogAccepted=false
fs.writeFileSync(file,JSON.stringify(current))
await assert.rejects(restoreRegistry(['empty'],preview.version,backups,name))
const fresh=await previewRegistry(backups,name)
const before=await restoreRegistry(['empty'],fresh.version,backups,name)
assert.deepEqual(JSON.parse(fs.readFileSync(before)),current)
current.projects.empty={}
assert.deepEqual(JSON.parse(fs.readFileSync(file)),current)
assert.equal((await previewRegistry(backups,name)).rows.length,0)
console.log('Isolated registration backup, cleanup, restore and guards passed')
