/**
 * SQLite 正文搜索可选 FTS5 trigram 倒排索引自测（无 GUI，合成临时数据）：
 * 覆盖真实 FTS MATCH 命中、MATCH 特殊字符安全转义、instr 复核、
 * 中文短词回退、首次 v1→v2 迁移只重建一次、无 FTS 环境回退与恢复、
 * 增量追加 / 替换 / 删除同步。
 *
 * 用法：node scripts/test-fts.mjs
 */
import { build } from 'esbuild'
import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'search-fts-index.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'main', 'searchIndex.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const line = (obj) => `${JSON.stringify(obj)}\n`
const fakeHomeMain = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-fts-main-'))
const fakeHomeMigrate = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-fts-migrate-'))
const fakeHomeNoFts = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-search-fts-nofts-'))
const dbPath = (home) => path.join(home, '.claude', 'cc-go', 'search-index.sqlite')

const mainProj = path.join(fakeHomeMain, '.claude', 'projects', 'C--fts-main')
const migrateProj = path.join(fakeHomeMigrate, '.claude', 'projects', 'C--fts-migrate')
const noFtsProj = path.join(fakeHomeNoFts, '.claude', 'projects', 'C--fts-nofts')
for (const p of [mainProj, migrateProj, noFtsProj]) fs.mkdirSync(p, { recursive: true })

const prevHome = process.env.HOME
const prevProfile = process.env.USERPROFILE
const setHome = (home) => {
  process.env.HOME = home
  process.env.USERPROFILE = home
}

const escapePhrase = (needle) => `"${needle.replace(/"/g, '""')}"`

function directAll(home, sql, ...params) {
  const db = new DatabaseSync(dbPath(home))
  try {
    return db.prepare(sql).all(...params)
  } finally {
    db.close()
  }
}

function directRun(home, sql, ...params) {
  const db = new DatabaseSync(dbPath(home))
  try {
    db.prepare(sql).run(...params)
  } finally {
    db.close()
  }
}

function directFtsMatch(home, needle) {
  return directAll(
    home,
    'SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?',
    escapePhrase(needle)
  )
}

const checks = []
const check = (name, ok, extra = '') => checks.push([name, !!ok, extra])

const sMain = 'aaaaaaaa-0000-4000-8000-000000000001'
const fileMain = path.join(mainProj, `${sMain}.jsonl`)
fs.writeFileSync(
  fileMain,
  [
    line({
      type: 'user',
      uuid: 'u-1',
      timestamp: 't-1',
      message: {
        content: 'Hello UNIQUEFTS needle 中文测试词 foo(bar) alpha"beta console.log("x") NOT col:val'
      }
    }),
    line({
      type: 'assistant',
      uuid: 'a-1',
      timestamp: 't-2',
      message: { content: [{ type: 'text', text: 'second 测试词 你好与你好世界' }] }
    })
  ].join('')
)

let mod

try {
  setHome(fakeHomeMain)
  mod = await import(pathToFileURL(outFile).href)
  const { refreshSqliteSearchIndex, querySqliteSearchIndex } = mod

  // 1) 构建索引：schema / FTS 表 / 同步触发器
  await refreshSqliteSearchIndex()
  const meta = directAll(
    fakeHomeMain,
    "SELECT type, name, sql FROM sqlite_master WHERE name IN ('messages_fts','messages_fts_ai','messages_fts_ad','messages_fts_au') ORDER BY name"
  )
  const ftsTable = meta.find((r) => r.name === 'messages_fts')
  const versionRow = directAll(fakeHomeMain, 'PRAGMA user_version')[0]
  check(
    '首次建库创建 FTS5 trigram 虚表与同步触发器（user_version=2）',
    Number(versionRow?.user_version) === 2 &&
      !!ftsTable &&
      /fts5/i.test(String(ftsTable.sql)) &&
      /trigram/i.test(String(ftsTable.sql)) &&
      meta.some((r) => r.name === 'messages_fts_ai' && r.type === 'trigger') &&
      meta.some((r) => r.name === 'messages_fts_ad' && r.type === 'trigger') &&
      meta.some((r) => r.name === 'messages_fts_au' && r.type === 'trigger'),
    JSON.stringify({ versionRow, meta })
  )

  // 2) 实际 FTS 命中：直接查 messages_fts MATCH 有候选，UI 搜索返回同一命中
  const ftsNeedle = directFtsMatch(fakeHomeMain, 'needle')
  const ftsZh = directFtsMatch(fakeHomeMain, '测试词')
  const ftsPunct = directFtsMatch(fakeHomeMain, 'foo(bar)')
  check(
    '实际 FTS MATCH 命中英文 / 中文三字 / 代码标点',
    ftsNeedle.length >= 1 && ftsZh.length === 2 && ftsPunct.length >= 1,
    JSON.stringify({ ftsNeedle: ftsNeedle.length, ftsZh: ftsZh.length, ftsPunct: ftsPunct.length })
  )

  const needleHits = querySqliteSearchIndex('needle')
  const zhHits = querySqliteSearchIndex('测试词')
  const phraseHits = querySqliteSearchIndex('UNIQUEFTS needle 中文测试词')
  check(
    '长查询（>=3 字符）返回 FTS 命中结果及正文/元数据',
    needleHits.length === 1 &&
      needleHits[0].sessionId === sMain &&
      needleHits[0].messageUuid === 'u-1' &&
      needleHits[0].snippet.includes('needle') &&
      zhHits.length === 1 &&
      zhHits[0].count === 2 &&
      phraseHits.length === 1 &&
      phraseHits[0].messageUuid === 'u-1',
    JSON.stringify({ needleHits, zhHits, phraseHits })
  )

  // 3) MATCH 安全转义：引号 / 括号 / 冒号 / FTS 关键字都按字面量处理
  const quoteHits = querySqliteSearchIndex('alpha"beta')
  const codeHits = querySqliteSearchIndex('console.log("x")')
  const colonHits = querySqliteSearchIndex('col:val')
  const kwHits = querySqliteSearchIndex('NOT')
  check(
    'MATCH 安全转义：双引号 / 括号 / 冒号 / NOT 关键字均不抛错且命中',
    quoteHits.length === 1 &&
      quoteHits[0].messageUuid === 'u-1' &&
      codeHits.length === 1 &&
      colonHits.length === 1 &&
      kwHits.length === 1,
    JSON.stringify({ quoteHits, codeHits, colonHits, kwHits })
  )

  // 4) 中文短词（<3 字符）走 instr 回退
  const shortZh = querySqliteSearchIndex('你好')
  const oneChar = querySqliteSearchIndex('中')
  check(
    '中文短词（<3 字符）回退 instr 扫描仍命中',
    shortZh.length === 1 &&
      shortZh[0].sessionId === sMain &&
      shortZh[0].snippet.includes('你好') &&
      oneChar.length === 1,
    JSON.stringify({ shortZh, oneChar })
  )

  // 5) 增量追加：新消息同步进 FTS
  fs.appendFileSync(
    fileMain,
    line({
      type: 'assistant',
      uuid: 'a-appended',
      timestamp: 't-3',
      message: { content: [{ type: 'text', text: 'appended APPENDEDFTS token' }] }
    })
  )
  await refreshSqliteSearchIndex()
  const appended = querySqliteSearchIndex('APPENDEDFTS')
  const appendedFts = directFtsMatch(fakeHomeMain, 'appendedfts')
  check(
    '增量追加同步写入 FTS 并可搜',
    appended.length === 1 &&
      appended[0].messageUuid === 'a-appended' &&
      appendedFts.length === 1,
    JSON.stringify({ appended, appendedFts: appendedFts.length })
  )

  // 6) 文件替换（截断重写）：旧内容从 FTS 删除，新内容写入
  fs.writeFileSync(
    fileMain,
    line({
      type: 'user',
      uuid: 'u-replaced',
      timestamp: 't-4',
      message: { content: 'REPLACEDFTS fresh body' }
    })
  )
  await refreshSqliteSearchIndex()
  const oldFts = directFtsMatch(fakeHomeMain, 'uniquefits')
  const oldSearch = querySqliteSearchIndex('UNIQUEFTS')
  const newFts = directFtsMatch(fakeHomeMain, 'replacedfts')
  const newSearch = querySqliteSearchIndex('REPLACEDFTS')
  check(
    '替换更新同步：旧 FTS 记录清理、新记录写入',
    oldFts.length === 0 &&
      oldSearch.length === 0 &&
      newFts.length === 1 &&
      newSearch.length === 1 &&
      newSearch[0].messageUuid === 'u-replaced',
    JSON.stringify({ oldFts: oldFts.length, oldSearch, newFts: newFts.length, newSearch })
  )

  // 7) 删除会话文件：messages 与 FTS 一并清理
  const beforeDelete = querySqliteSearchIndex('REPLACEDFTS')
  fs.rmSync(fileMain)
  await refreshSqliteSearchIndex()
  const afterDelete = querySqliteSearchIndex('REPLACEDFTS')
  const afterDeleteFts = directFtsMatch(fakeHomeMain, 'replacedfts')
  const remainingMessages = directAll(
    fakeHomeMain,
    'SELECT COUNT(*) AS n FROM messages WHERE session_id = ?',
    sMain
  )[0]
  check(
    '删除会话文件后搜索与 FTS 索引同步清理',
    beforeDelete.length === 1 &&
      afterDelete.length === 0 &&
      afterDeleteFts.length === 0 &&
      Number(remainingMessages?.n ?? -1) === 0,
    JSON.stringify({
      beforeDelete: beforeDelete.length,
      afterDelete,
      afterDeleteFts: afterDeleteFts.length,
      remainingMessages
    })
  )

  // 8) 首次 v1→v2 迁移：保留旧数据，只重建一次 FTS
  const migDb = dbPath(fakeHomeMigrate)
  fs.mkdirSync(path.dirname(migDb), { recursive: true })
  {
    const db = new DatabaseSync(migDb)
    try {
      db.exec(`
        CREATE TABLE files (
          path TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          size INTEGER NOT NULL DEFAULT 0,
          mtime_ms REAL NOT NULL DEFAULT 0,
          ino TEXT NOT NULL DEFAULT '',
          offset INTEGER NOT NULL DEFAULT 0,
          head_hash TEXT NOT NULL DEFAULT '',
          tail_hash TEXT NOT NULL DEFAULT ''
        );
        CREATE TABLE messages (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT NOT NULL REFERENCES files(path) ON DELETE CASCADE,
          session_id TEXT NOT NULL,
          line_start INTEGER NOT NULL,
          message_uuid TEXT,
          role TEXT NOT NULL,
          timestamp TEXT,
          body TEXT NOT NULL,
          body_lower TEXT NOT NULL,
          pending INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX idx_search_messages_file ON messages(file_path);
        CREATE INDEX idx_search_messages_session ON messages(session_id);
        PRAGMA user_version = 1;
      `)
      const fakeFile = path.join(migrateProj, 'mig-session.jsonl')
      db.prepare('INSERT INTO files(path, session_id) VALUES (?, ?)').run(fakeFile, 'mig-session')
      db.prepare(
        `INSERT INTO messages(file_path, session_id, line_start, message_uuid, role, timestamp, body, body_lower, pending)
         VALUES (?, ?, 0, ?, ?, ?, ?, ?, 0)`
      ).run(
        fakeFile,
        'mig-session',
        'mig-u',
        'user',
        't-mig',
        'MigrationNeedle body 中文测试词',
        'migrationneedle body 中文测试词'
      )
    } finally {
      db.close()
    }
  }

  setHome(fakeHomeMigrate)
  const migSearchMod = await import(pathToFileURL(outFile).href + '?migrate=1')
  const migHits = migSearchMod.querySqliteSearchIndex('MigrationNeedle')
  const migVersion = directAll(fakeHomeMigrate, 'PRAGMA user_version')[0]
  const migFtsTable = directAll(
    fakeHomeMigrate,
    "SELECT sql FROM sqlite_master WHERE name = 'messages_fts'"
  )[0]
  const migFtsHit = directFtsMatch(fakeHomeMigrate, 'migrationneedle')
  check(
    'v1→v2 首次迁移保留数据并重建 FTS（真实 MATCH 命中）',
    migVersion?.user_version === 2 &&
      /trigram/i.test(String(migFtsTable?.sql)) &&
      migHits.length === 1 &&
      migHits[0].messageUuid === 'mig-u' &&
      migFtsHit.length === 1,
    JSON.stringify({ migVersion, migFtsTable, migHits, migFtsHit: migFtsHit.length })
  )

  // 9) 不每次重建：手动删掉 FTS 索引行后再次查询，若每次 rebuild 会“复活”命中。
  //    同时证明长查询确实走 FTS 候选路径（instr 全表扫描仍能看到 messages 原文）。
  const migRow = directAll(
    fakeHomeMigrate,
    'SELECT id, body_lower FROM messages LIMIT 1'
  )[0]
  directRun(
    fakeHomeMigrate,
    "INSERT INTO messages_fts(messages_fts, rowid, body_lower) VALUES ('delete', ?, ?)",
    migRow.id,
    migRow.body_lower
  )
  const afterTamperFts = directFtsMatch(fakeHomeMigrate, 'migrationneedle')
  const afterTamperHits = migSearchMod.querySqliteSearchIndex('MigrationNeedle')
  check(
    '再次打开不重复 rebuild（查询确走 FTS 候选路径，instr 复核仍由候选触发）',
    afterTamperFts.length === 0 && afterTamperHits.length === 0,
    JSON.stringify({ afterTamperFts: afterTamperFts.length, afterTamperHits })
  )

  // 9b) instr 子串复核：人为制造一个 FTS 假阳性候选，结果必须被 instr 过滤掉
  directRun(
    fakeHomeMigrate,
    'INSERT INTO messages_fts(rowid, body_lower) VALUES (?, ?)',
    migRow.id,
    'phantomtrigram content'
  )
  const phantomCandidates = directFtsMatch(fakeHomeMigrate, 'phantom')
  const phantomHits = migSearchMod.querySqliteSearchIndex('PHANTOM')
  check(
    'FTS 候选仍经过 instr 精确子串复核（假阳性被过滤）',
    phantomCandidates.length === 1 && phantomHits.length === 0,
    JSON.stringify({ phantomCandidates: phantomCandidates.length, phantomHits })
  )

  // 10) 无 FTS 环境回退：屏蔽 fts5 建表后仍可刷新与搜索，且不留下 FTS 表
  setHome(fakeHomeNoFts)
  const sNoFts = 'bbbbbbbb-0000-4000-8000-000000000001'
  fs.writeFileSync(
    path.join(noFtsProj, `${sNoFts}.jsonl`),
    line({
      type: 'user',
      uuid: 'nofts-u',
      timestamp: 't-nofts',
      message: { content: 'NOFTS fallbackneedle 你好' }
    })
  )
  const noFtsMod = await import(pathToFileURL(outFile).href + '?nofts=1')
  const origGetBuiltin = process.getBuiltinModule
  let noFtsHit
  let noFtsShortHit
  let noFtsTables
  try {
    process.getBuiltinModule = function (id) {
      const real = origGetBuiltin.call(process, id)
      if (id !== 'node:sqlite') return real
      return {
        ...real,
        DatabaseSync: class {
          #inner
          constructor(p) {
            this.#inner = new real.DatabaseSync(p)
          }
          exec(sql) {
            if (/messages_fts|CREATE\s+VIRTUAL\s+TABLE/i.test(sql)) {
              throw new Error('fts5 unavailable in test')
            }
            return this.#inner.exec(sql)
          }
          prepare(sql) {
            if (/messages_fts/i.test(sql)) throw new Error('fts5 unavailable in test')
            return this.#inner.prepare(sql)
          }
          close() {
            return this.#inner.close()
          }
        }
      }
    }
    await noFtsMod.refreshSqliteSearchIndex()
    noFtsHit = noFtsMod.querySqliteSearchIndex('fallbackneedle')
    noFtsShortHit = noFtsMod.querySqliteSearchIndex('你好')
  } finally {
    process.getBuiltinModule = origGetBuiltin
  }
  noFtsTables = directAll(
    fakeHomeNoFts,
    "SELECT name FROM sqlite_master WHERE name = 'messages_fts'"
  )
  check(
    '无 FTS 支持时回退 instr 扫描（长词与中文短词均命中，无 FTS 虚表）',
    noFtsHit.length === 1 &&
      noFtsHit[0].messageUuid === 'nofts-u' &&
      noFtsShortHit.length === 1 &&
      noFtsTables.length === 0,
    JSON.stringify({ noFtsHit, noFtsShortHit, noFtsTables })
  )

  // 11) 同一索引库在恢复 FTS 支持后自动补齐虚表并 rebuild 一次
  const recoveredHits = noFtsMod.querySqliteSearchIndex('fallbackneedle')
  const recoveredFts = directFtsMatch(fakeHomeNoFts, 'fallbackneedle')
  const recoveredTable = directAll(
    fakeHomeNoFts,
    "SELECT sql FROM sqlite_master WHERE name = 'messages_fts'"
  )[0]
  check(
    '从无 FTS 索引库恢复后自动补建 FTS 并 rebuild',
    recoveredHits.length === 1 &&
      recoveredFts.length === 1 &&
      /trigram/i.test(String(recoveredTable?.sql)),
    JSON.stringify({ recoveredHits, recoveredFts: recoveredFts.length, recoveredTable })
  )
} finally {
  process.env.HOME = prevHome
  process.env.USERPROFILE = prevProfile
  fs.rmSync(outFile, { force: true })
  fs.rmSync(fakeHomeMain, { recursive: true, force: true })
  fs.rmSync(fakeHomeMigrate, { recursive: true, force: true })
  fs.rmSync(fakeHomeNoFts, { recursive: true, force: true })
}

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST FTS INDEX OK' : `TEST FTS INDEX FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
