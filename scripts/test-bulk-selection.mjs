/**
 * 批量管理纯逻辑的无 GUI 测试（不需要 Electron）：
 * src/renderer/src/bulkSelection.ts —— 选择状态切换 / 全选 / 归档与删除计划。
 *
 * 用法：node scripts/test-bulk-selection.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'bulkSelection.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'bulkSelection.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const {
  EMPTY_SELECTION,
  projectKey,
  isProjectSelected,
  isSessionSelected,
  toggleProject,
  toggleSession,
  clearSelection,
  selectionCount,
  selectAll,
  toggleSelectAll,
  planBulkArchive,
  planBulkDelete
} = await import(pathToFileURL(outFile).href)

// ---------------- 1. 切换选中态（且不修改入参） ----------------
const sel0 = EMPTY_SELECTION
const afterProject = toggleProject(sel0, 'c:\\work\\a')
const afterBoth = toggleSession(afterProject, 's1')
const untoggledProject = toggleProject(afterBoth, 'c:\\work\\a')
const untoggledSession = toggleSession(afterBoth, 's1')

// ---------------- 2. 查询与计数 ----------------
const selTwo = toggleSession(toggleProject(EMPTY_SELECTION, 'c:\\work\\a'), 's1')
const selTwoCount = selectionCount(selTwo)

// ---------------- 3. projectKey / clearSelection ----------------
const keyRaw = projectKey('C:\\Work\\Foo\\')
const cleared = clearSelection()

// ---------------- 4. 全选 ----------------
const candidates = [
  {
    key: 'c:\\work\\a',
    cwd: 'C:\\Work\\A',
    sessions: [
      { sessionId: 'a1', cwd: 'C:\\Work\\A' },
      { sessionId: 'a2', cwd: 'C:\\Work\\A', archived: true }
    ]
  },
  {
    key: 'c:\\work\\b',
    cwd: 'C:\\Work\\B',
    sessions: [
      { sessionId: 'b1', cwd: '', archived: false },
      { sessionId: 'b2', cwd: 'C:\\Work\\B' }
    ]
  }
]
const all = selectAll(candidates)
const allCount = selectionCount(all)

// ---------------- 5. 归档计划：状态分组 + dir 回退 ----------------
const archivePlan = planBulkArchive(
  // 选 A（未归档项目）与 B（已归档项目）+ a1 / a2 / b1 三个会话
  {
    projects: ['c:\\work\\a', 'c:\\work\\b'],
    sessions: ['a1', 'a2', 'b1', 'b2']
  },
  candidates,
  ['c:\\work\\b']
)

// ---------------- 6. 计划忽略 candidates 里找不到的已选项 ----------------
const orphanSel = {
  projects: ['c:\\work\\hidden', 'c:\\work\\a'],
  sessions: ['ghost', 'a1']
}
const orphanArchive = planBulkArchive(orphanSel, candidates, [])
const orphanDelete = planBulkDelete(orphanSel, candidates)

// ---------------- 7. 删除计划：已选项目下的会话说不再重复列出 ----------------
const deletePlan = planBulkDelete(
  {
    // 选 A 项目 + a1 / a2（属于 A，不该出现在 sessions 里）；B 项目的 b1 / b2 照常出现
    projects: ['c:\\work\\a'],
    sessions: ['a1', 'a2', 'b1', 'b2']
  },
  candidates
)

// ---------------- 8. 去重 ----------------
const toggleTwice = toggleSession(toggleSession(EMPTY_SELECTION, 'x'), 'x')
const dupCandidates = [
  { key: 'c:\\work\\a', cwd: 'C:\\Work\\A', sessions: [{ sessionId: 'a1', cwd: 'C:\\Work\\A' }] },
  { key: 'c:\\work\\a', cwd: 'C:\\Work\\A', sessions: [{ sessionId: 'a1', cwd: 'C:\\Work\\A' }] }
]
const dupSelectAll = selectAll(dupCandidates)
const dupArchive = planBulkArchive({ projects: ['c:\\work\\a'], sessions: ['a1'] }, dupCandidates, [])
const dupDelete = planBulkDelete({ projects: ['c:\\work\\a'], sessions: ['a1'] }, dupCandidates)

// ---------------- 9. toggleSelectAll：「取消全选」真的清空 ----------------
const toggledFromAll = toggleSelectAll(candidates, true)
const toggledFromNone = toggleSelectAll(candidates, false)
const toggledFromEmpty = toggleSelectAll([], false)
const toggledFromEmptyAll = toggleSelectAll([], true)

const isEmpty = (s) => s.projects.length === 0 && s.sessions.length === 0

const checks = [
  // 1
  ['toggleProject 选中项目', isProjectSelected(afterProject, 'c:\\work\\a') && afterProject.projects.length === 1 && afterProject.projects[0] === 'c:\\work\\a', JSON.stringify(afterProject)],
  ['toggleSession 选中会话', isSessionSelected(afterBoth, 's1') && afterBoth.sessions.length === 1 && afterBoth.sessions[0] === 's1', JSON.stringify(afterBoth)],
  ['toggleProject / toggleSession 不修改入参（EMPTY_SELECTION 仍为空）', isEmpty(EMPTY_SELECTION), JSON.stringify(EMPTY_SELECTION)],
  ['toggleProject / toggleSession 返回新对象', afterProject !== EMPTY_SELECTION && afterBoth !== afterProject, ''],
  ['再次 toggleProject 取消选中（保留会话）', !isProjectSelected(untoggledProject, 'c:\\work\\a') && untoggledProject.projects.length === 0 && untoggledProject.sessions.join() === 's1', JSON.stringify(untoggledProject)],
  ['再次 toggleSession 取消选中（保留项目）', !isSessionSelected(untoggledSession, 's1') && untoggledSession.sessions.length === 0 && untoggledSession.projects.join() === 'c:\\work\\a', JSON.stringify(untoggledSession)],
  // 2
  ['isProjectSelected / isSessionSelected 未选中 → false', !isProjectSelected(EMPTY_SELECTION, 'c:\\work\\a') && !isSessionSelected(EMPTY_SELECTION, 's1') && !isProjectSelected(afterBoth, 'c:\\work\\z'), ''],
  ['selectionCount = 项目数 + 会话总数', selectionCount(EMPTY_SELECTION) === 0 && selTwoCount === 2 && selectionCount(afterBoth) === 2, `${selTwoCount}`],
  // 3
  ['projectKey 小写化（保留分隔符）', keyRaw === 'c:\\work\\foo\\' && keyRaw === 'C:\\Work\\Foo\\'.toLowerCase(), JSON.stringify(keyRaw)],
  ['clearSelection() 返回空且是独立新对象', isEmpty(cleared) && cleared !== EMPTY_SELECTION && clearSelection() !== cleared, JSON.stringify(cleared)],
  // 4
  ['selectAll 选中全部项目 + 全部会话（2 + 4）', all.projects.length === 2 && all.sessions.length === 4 && allCount === 6, JSON.stringify(all)],
  ['selectAll 内容正确且按候选顺序', all.projects.join('|') === 'c:\\work\\a|c:\\work\\b' && all.sessions.join('|') === 'a1|a2|b1|b2', JSON.stringify(all)],
  // 5
  ['planBulkArchive：未归档项目 → archiveProjects，已归档项目 → unarchiveProjects', archivePlan.archiveProjects.length === 1 && archivePlan.archiveProjects[0].key === 'c:\\work\\a' && archivePlan.archiveProjects[0].cwd === 'C:\\Work\\A' && archivePlan.unarchiveProjects.length === 1 && archivePlan.unarchiveProjects[0].key === 'c:\\work\\b' && archivePlan.unarchiveProjects[0].cwd === 'C:\\Work\\B', JSON.stringify(archivePlan)],
  ['planBulkArchive：未归档会话 → archiveSessions，archived 会话 → unarchiveSessions', archivePlan.archiveSessions.map((r) => r.sessionId).join('|') === 'a1|b1|b2' && archivePlan.unarchiveSessions.map((r) => r.sessionId).join('|') === 'a2', JSON.stringify(archivePlan)],
  ['planBulkArchive：dir 用会话 cwd，cwd 为空时回退项目 cwd', archivePlan.archiveSessions.every((r) => r.sessionId === 'b1' ? r.dir === 'C:\\Work\\B' : r.dir.length > 0) && archivePlan.archiveSessions.find((r) => r.sessionId === 'a1').dir === 'C:\\Work\\A' && archivePlan.archiveSessions.find((r) => r.sessionId === 'b1').dir === 'C:\\Work\\B', JSON.stringify(archivePlan.archiveSessions)],
  ['planBulkArchive：不修改入参选择', isEmpty(EMPTY_SELECTION), JSON.stringify(EMPTY_SELECTION)],
  // 6
  ['planBulkArchive 忽略候选里找不到的已选项', orphanArchive.archiveProjects.length === 1 && orphanArchive.archiveProjects[0].key === 'c:\\work\\a' && orphanArchive.unarchiveProjects.length === 0 && orphanArchive.archiveSessions.length === 1 && orphanArchive.archiveSessions[0].sessionId === 'a1' && orphanArchive.unarchiveSessions.length === 0, JSON.stringify(orphanArchive)],
  ['planBulkDelete 忽略候选里找不到的已选项', orphanDelete.projects.length === 1 && orphanDelete.projects[0].key === 'c:\\work\\a' && orphanDelete.sessions.length === 0, JSON.stringify(orphanDelete)],
  // 7
  ['planBulkDelete：已选项目下的已选会话不重复出现', deletePlan.sessions.find((r) => r.sessionId === 'a1') === undefined && deletePlan.sessions.find((r) => r.sessionId === 'a2') === undefined, JSON.stringify(deletePlan)],
  ['planBulkDelete：其它项目的已选会话照常出现（含 dir 回退）', deletePlan.sessions.map((r) => r.sessionId).join('|') === 'b1|b2' && deletePlan.sessions.find((r) => r.sessionId === 'b1').dir === 'C:\\Work\\B' && deletePlan.sessions.find((r) => r.sessionId === 'b2').dir === 'C:\\Work\\B', JSON.stringify(deletePlan)],
  ['planBulkDelete：已选项目进 projects（cwd 用候选原值）', deletePlan.projects.length === 1 && deletePlan.projects[0].key === 'c:\\work\\a' && deletePlan.projects[0].cwd === 'C:\\Work\\A', JSON.stringify(deletePlan.projects)],
  // 8
  ['toggleSession 重复调用等价于切换（两次同一 id 回到空）', isEmpty(toggleTwice), JSON.stringify(toggleTwice)],
  ['selectAll 对重复项目 key / 会话 id 去重', dupSelectAll.projects.length === 1 && dupSelectAll.sessions.length === 1, JSON.stringify(dupSelectAll)],
  ['planBulkArchive 对重复候选去重', dupArchive.archiveProjects.length === 1 && dupArchive.archiveSessions.length === 1 && dupArchive.unarchiveProjects.length === 0 && dupArchive.unarchiveSessions.length === 0, JSON.stringify(dupArchive)],
  ['planBulkDelete 对重复候选去重', dupDelete.projects.length === 1 && dupDelete.sessions.length === 0, JSON.stringify(dupDelete)],
  // 9
  ['toggleSelectAll：已全选 → 清空选择（新对象）', isEmpty(toggledFromAll) && toggledFromAll !== EMPTY_SELECTION, JSON.stringify(toggledFromAll)],
  ['toggleSelectAll：未全选 → 选中全部候选', toggledFromNone.projects.length === 2 && toggledFromNone.sessions.length === 4 && toggledFromNone.projects.join('|') === 'c:\\work\\a|c:\\work\\b' && toggledFromNone.sessions.join('|') === 'a1|a2|b1|b2', JSON.stringify(toggledFromNone)],
  ['toggleSelectAll：空候选 → 空选择（无论 allSelected 真假）', isEmpty(toggledFromEmpty) && isEmpty(toggledFromEmptyAll), `${JSON.stringify(toggledFromEmpty)} / ${JSON.stringify(toggledFromEmptyAll)}`]
]

let failed = 0
for (const [name, ok, extra] of checks) {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : ` — ${extra}`}`)
  if (!ok) failed++
}

fs.rmSync(outFile, { force: true })
console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST BULK SELECTION OK' : `TEST BULK SELECTION FAILED (${failed}/${checks.length})`)
process.exit(failed === 0 ? 0 : 1)
