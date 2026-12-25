/**
 * 会话层级（fork / 分支）纯逻辑的无 GUI 测试：
 * src/renderer/src/sessionTree.ts —— 侧栏树形排序（buildSessionTree / storedParentMap /
 * storedParentTitles）与顶部分支导航链接合并（mergeBranchLinks）。
 *
 * 用法：node scripts/test-session-tree.mjs
 */
import { build } from 'esbuild'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(ROOT, 'out', 'test')
fs.mkdirSync(outDir, { recursive: true })
const outFile = path.join(outDir, 'sessionTree.mjs')

await build({
  entryPoints: [path.join(ROOT, 'src', 'renderer', 'src', 'sessionTree.ts')],
  outfile: outFile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  logLevel: 'silent'
})

const {
  parentIdOf,
  buildSessionTree,
  storedParentMap,
  storedParentTitles,
  mergeBranchLinks
} = await import(pathToFileURL(outFile).href)

const s = (id, extra = {}) => ({ sessionId: id, title: `会话${id}`, lastModified: 0, ...extra })
const ids = (rows) => rows.map((r) => `${r.session.sessionId}:${r.depth}`).join('|')

let failed = 0
const check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ✓' : '  ✗'} ${name}${ok || !extra ? '' : `  — ${extra}`}`)
  if (!ok) failed++
}

// ---------------- 1. 平铺：无父会话时保持输入顺序 ----------------
const flat = [s('a'), s('b'), s('c')]
const flatRows = buildSessionTree(flat)
check(
  '平铺无父会话：保持输入顺序，depth 全 0、forked false、无 parentTitle',
  ids(flatRows) === 'a:0|b:0|c:0' && flatRows.every((r) => r.forked === false && r.parentTitle === undefined),
  JSON.stringify(flatRows)
)

// ---------------- 2. 父子 / 孙辈顺序（深度优先、子树紧跟父） ----------------
const hier = [
  s('r'),
  s('u'),
  s('c1', { parentSessionId: 'r' }),
  s('c2', { parentSessionId: 'r' }),
  s('g', { parentSessionId: 'c1' })
]
const hierRows = buildSessionTree(hier)
check(
  '父子 / 孙辈：根按输入顺序，子紧跟父且保留输入顺序，孙辈 depth=2',
  ids(hierRows) === 'r:0|c1:1|g:2|c2:1|u:0',
  ids(hierRows)
)
check(
  '父子 / 孙辈：parentTitle 指向直接父标题，嵌套项 forked=true、根为 false',
  hierRows[0].forked === false &&
    hierRows[1].forked === true &&
    hierRows[2].forked === true &&
    hierRows[3].forked === true &&
    hierRows[4].forked === false &&
    hierRows[1].parentTitle === '会话r' &&
    hierRows[2].parentTitle === '会话c1' &&
    hierRows[3].parentTitle === '会话r' &&
    hierRows[0].parentTitle === undefined &&
    hierRows[4].parentTitle === undefined,
  JSON.stringify(hierRows.map((r) => [r.session.sessionId, r.parentTitle]))
)

// 子先出现、父后出现：仍归到父下并排在父后
const childFirst = [s('c', { parentSessionId: 'p' }), s('p')]
const childFirstRows = buildSessionTree(childFirst)
check('子先父后：输出父在前、子紧跟其后', ids(childFirstRows) === 'p:0|c:1', ids(childFirstRows))

// ---------------- 3. 父不在可见集：根 + forked + titleOf 兜底 ----------------
const missing = [s('x', { parentSessionId: 'gone' }), s('y')]
const missingRows = buildSessionTree(missing, { titleOf: (id) => (id === 'gone' ? '外部父会话' : undefined) })
check(
  '父不在可见集：作为根（depth 0）但 forked=true，parentTitle 由 titleOf 提供',
  ids(missingRows) === 'x:0|y:0' && missingRows[0].forked === true && missingRows[0].parentTitle === '外部父会话' && missingRows[1].forked === false,
  JSON.stringify(missingRows)
)
const missingNoTitle = buildSessionTree(missing)
check(
  '父不在可见集且无 titleOf：parentTitle 缺省，仍标记 forked',
  missingNoTitle[0].parentTitle === undefined && missingNoTitle[0].forked === true,
  JSON.stringify(missingNoTitle[0])
)

// ---------------- 4. storedParents 回退 & 转录父优先 ----------------
const storedParents = new Map([['c', 'p'], ['other', 'p']])
const storedRows = buildSessionTree([s('p'), s('c'), s('u')], { storedParents })
check(
  'storedParents 回退：没有 parentSessionId 的会话也能挂到父下',
  ids(storedRows) === 'p:0|c:1|u:0' && storedRows[1].forked === true && storedRows[1].parentTitle === '会话p',
  ids(storedRows)
)
const bothParents = buildSessionTree(
  [s('pA'), s('pB'), s('c', { parentSessionId: 'pA' })],
  { storedParents: new Map([['c', 'pB']]) }
)
check(
  '转录的 parentSessionId 优先于 storedParents',
  ids(bothParents) === 'pA:0|c:1|pB:0' && bothParents[1].parentTitle === '会话pA',
  ids(bothParents)
)
check(
  'parentIdOf：排除空值 / 自引用；无效转录父回退 stored',
  parentIdOf(s('a')) === undefined &&
    parentIdOf(s('a', { parentSessionId: 'a' })) === undefined &&
    parentIdOf(s('a', { parentSessionId: 'a' }), new Map([['a', 'p']])) === 'p' &&
    parentIdOf(s('a', { parentSessionId: 't' }), new Map([['a', 'p']])) === 't',
  JSON.stringify([
    parentIdOf(s('a')),
    parentIdOf(s('a', { parentSessionId: 'a' })),
    parentIdOf(s('a', { parentSessionId: 'a' }), new Map([['a', 'p']])),
    parentIdOf(s('a', { parentSessionId: 't' }), new Map([['a', 'p']]))
  ])
)

// ---------------- 5. rootIds（置顶会话）不嵌套，保持根顺序 ----------------
const rootIds = new Set(['c'])
const pinnedTree = buildSessionTree(
  [s('c', { parentSessionId: 'p' }), s('p'), s('u')],
  { rootIds }
)
check(
  'rootIds：置顶的子会话强制作为根（不嵌套），仍保留 forked / parentTitle',
  ids(pinnedTree) === 'c:0|p:0|u:0' && pinnedTree[0].forked === true && pinnedTree[0].parentTitle === '会话p',
  JSON.stringify(pinnedTree)
)
const pinnedParentTree = buildSessionTree(
  [s('p'), s('c', { parentSessionId: 'p' })],
  { rootIds: new Set(['p']) }
)
check(
  'rootIds：置顶父会话仍可正常挂着子会话（子嵌套在父下）',
  ids(pinnedParentTree) === 'p:0|c:1',
  ids(pinnedParentTree)
)

// ---------------- 6. 环 / 自引用 / 重复 id 保护 ----------------
const cyclic = buildSessionTree([
  s('a', { parentSessionId: 'b' }),
  s('b', { parentSessionId: 'a' }),
  s('self', { parentSessionId: 'self' })
])
const cycIds = cyclic.map((r) => r.session.sessionId).sort().join(',')
check(
  '环保护：每个会话只输出一次、不死循环，成环项作为根走进树',
  cyclic.length === 3 &&
    cycIds === 'a,b,self' &&
    cyclic.some((r) => r.session.sessionId === 'a' && r.depth === 0) &&
    cyclic.some((r) => r.session.sessionId === 'b' && r.depth === 1) &&
    cyclic.some((r) => r.session.sessionId === 'self' && r.depth === 0 && r.forked === false),
  ids(cyclic)
)
const dup = buildSessionTree([s('a', { title: '第一次' }), s('a', { title: '重复' }), s('b')])
check(
  '重复 sessionId：只输出第一次出现的会话',
  dup.length === 2 && dup[0].session.title === '第一次' && dup[1].session.sessionId === 'b',
  JSON.stringify(dup.map((r) => [r.session.sessionId, r.session.title]))
)

// ---------------- 7. storedParentMap / storedParentTitles ----------------
const storedLinks = [
  { parent: { sessionId: 'p1', title: '父一' }, child: { sessionId: 'c1' } },
  { parent: { sessionId: 'p2', title: '父二' }, child: { sessionId: 'c1' } },
  { parent: { sessionId: 'x', title: '自引用' }, child: { sessionId: 'x' } },
  { parent: null, child: { sessionId: 'c2' } },
  { parent: { sessionId: 'p3', title: '   ' }, child: { sessionId: 'c3' } }
]
const spm = storedParentMap(storedLinks)
const spt = storedParentTitles(storedLinks)
check(
  'storedParentMap：同一 child 取第一条有效记录，过滤自链接 / 空值',
  spm.get('c1') === 'p1' && !spm.has('x') && !spm.has('c2') && spm.get('c3') === 'p3' && spm.size === 2,
  JSON.stringify([...spm.entries()])
)
check(
  'storedParentTitles：收集非空父标题，空标题忽略',
  spt.get('p1') === '父一' && spt.get('p2') === '父二' && !spt.has('p3') && !spt.has('x'),
  JSON.stringify([...spt.entries()])
)

// ---------------- 8. mergeBranchLinks：派生 + stored 合并去重 ----------------
const root = s('root', { title: '根会话', cwd: 'C:\\demo' })
const fork = s('fork', { title: '分叉1', parentSessionId: 'root', cwd: 'C:\\demo' })
const orphanFork = s('fork2', { title: '分叉2', parentSessionId: 'gone', cwd: 'C:\\demo' })
const freshStored = { sessionId: 'fresh', title: '首轮分支', lastModified: 1, cwd: 'C:\\demo' }
const links = mergeBranchLinks([root, fork, orphanFork], [
  // 重复的派生链接（stored 里标题是旧的）→ 去重且优先用 list 里的实际 summary
  { parent: s('root', { title: '旧根标题' }), child: s('fork', { title: '旧分叉标题' }) },
  // 只有 localStorage 的「首轮分支」：父在 list 里（用实际父），child 用 stored 补足
  { parent: s('root', { title: '旧根标题' }), child: freshStored },
  // 父不在 list：用 stored 的父 summary 补足，child 用 list 里的实际 summary
  { parent: s('gone', { title: '外部父会话' }), child: s('fork2', { title: '旧分叉2' }) },
  // 自链接 / 空 id 过滤
  { parent: s('root'), child: s('root') },
  { parent: s(''), child: s('') }
])
const pair = (l) => `${l.parent.sessionId}>${l.child.sessionId}`
check(
  'mergeBranchLinks：派生 + stored 去重合并（过滤自链接 / 空 id）',
  links.map(pair).join(',') === 'root>fork,root>fresh,gone>fork2',
  links.map(pair).join(',')
)
check(
  'mergeBranchLinks：实际 list summary 优先，stored 补足缺失一端',
  links[0].parent.title === '根会话' &&
    links[0].child.title === '分叉1' &&
    links[0].child.cwd === 'C:\\demo' &&
    links[1].parent.title === '根会话' &&
    links[1].child.title === '首轮分支' &&
    links[2].parent.title === '外部父会话' &&
    links[2].child.title === '分叉2',
  JSON.stringify(links.map((l) => [l.parent.title, l.child.title]))
)
check(
  'mergeBranchLinks：父不在 list 且无 stored 时不会凭空派生链接',
  mergeBranchLinks([orphanFork], []).length === 0,
  JSON.stringify(mergeBranchLinks([orphanFork], []))
)

console.log('--- 结果 ---')
console.log(failed === 0 ? 'TEST SESSION TREE OK' : `TEST SESSION TREE FAILED (${failed})`)
process.exit(failed === 0 ? 0 : 1)
