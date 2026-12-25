/**
 * P3：打开会话耗时度量（CDP 实测真实渲染）。
 * 启动 `electron . --remote-debugging-port=<port>`，在页面里：
 *   1) 遍历 IPC loadMessages 耗时（取最重前 3）
 *   2) 真实点击打开前 3 个会话，量「点击 → .thread 渲染稳定」耗时
 * 用法：npm run build && npm run perf:open（端口可用 CC_PERF_PORT 覆盖，默认 9377）
 * 说明：手动性能度量脚本，不在 npm test 链里。
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.CC_PERF_PORT || 9377)
const exe = path.join(
  ROOT,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
)

if (!fs.existsSync(path.join(ROOT, 'out', 'main', 'index.js'))) {
  console.error('先运行 npm run build 生成 out/')
  process.exit(1)
}

const child = spawn(exe, ['.', `--remote-debugging-port=${PORT}`], {
  cwd: ROOT,
  stdio: ['ignore', 'pipe', 'pipe']
})
let errBuf = ''
child.stderr.on('data', (d) => (errBuf += d.toString()))

let page = null
for (let i = 0; i < 60; i++) {
  await sleep(500)
  try {
    const r = await fetch(`http://127.0.0.1:${PORT}/json/list`)
    const list = await r.json()
    const found = list.find((t) => t.type === 'page' && /index\.html/.test(t.url))
    if (found) {
      page = found
      break
    }
  } catch {
    /* 还没起来 */
  }
}
if (!page) {
  console.error('无法连接渲染进程（CDP 无 page 目标）')
  if (errBuf) console.error(errBuf.split(/\r?\n/).filter(Boolean).slice(0, 3).join('\n'))
  child.kill()
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
// 刚打开页面时可能还在导航，等一会儿再 evaluate
await sleep(1200)
let seq = 0
const waiting = new Map()
ws.addEventListener('message', (ev) => {
  const msg = JSON.parse(ev.data)
  if (msg.id && waiting.has(msg.id)) {
    waiting.get(msg.id)(msg)
    waiting.delete(msg.id)
  }
})
const send = (method, params = {}) =>
  new Promise((res) => {
    const id = ++seq
    waiting.set(id, res)
    ws.send(JSON.stringify({ id, method, params }))
  })
const evaluate = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
  if (r.result?.exceptionDetails) return { error: r.result.exceptionDetails.exception?.description ?? 'exception' }
  return r.result?.result?.value
}

const EXPR = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // 等首屏就绪（.titlebar + .composer textarea，最多 12 秒）
  for (let i = 0; i < 80 && !(document.querySelector('.titlebar') && document.querySelector('.composer textarea')); i++) await sleep(150);
  await sleep(300);
  for (let i = 0; i < 80 && !document.querySelector('.project-head'); i++) await sleep(150);

  // 展开所有项目（点 aria-expanded !== 'true' 的 .project-head）
  for (const h of [...document.querySelectorAll('.project-head')]) {
    if (h.getAttribute('aria-expanded') !== 'true') {
      h.click();
      await sleep(120);
    }
  }

  // --- IPC 计时：loadMessages 遍历（最多 300 个会话）---
  const list = await window.cc.listSessions({ limit: 300 });
  const all = list.projects.flatMap((p) => p.sessions || []).slice(0, 300);
  const ipc = [];
  for (const s of all) {
    const t0 = performance.now();
    const items = (await window.cc.loadMessages({ sessionId: s.sessionId, dir: s.cwd })) || [];
    ipc.push({
      id: s.sessionId.slice(0, 8),
      items: items.length,
      ipcMs: Math.round(performance.now() - t0),
      fileSize: s.fileSize || 0
    });
  }
  const ipcTop3 = [...ipc].sort((a, b) => b.ipcMs - a.ipcMs).slice(0, 3);
  // 点击候选：只用 items > 0 的（0 项会话没有可测的渲染），仍按 ipcMs 降序取前 3
  const clickCandidates = [...ipc]
    .filter((r) => r.items > 0)
    .sort((a, b) => b.ipcMs - a.ipcMs)
    .slice(0, 3);

  // --- 点击打开计时：真实点击 → .thread 渲染稳定 ---
  const open = [];
  const clicked = new Set();
  for (const t of clickCandidates) {
    if (clicked.has(t.id)) continue;
    // 跳过当前已激活的会话行（点它是 no-op，不会触发切换）
    const row = [...document.querySelectorAll('.session-main')].find((el) => {
      const title = el.getAttribute('title') || '';
      const last = title.split('\\n').pop() || '';
      if (!last.includes(t.id)) return false;
      return !(el.closest('.session')?.classList.contains('active'));
    });
    if (!row) {
      open.push({ id: t.id, items: t.items, ipcMs: t.ipcMs, missing: true });
      continue;
    }
    clicked.add(t.id);
    row.scrollIntoView({ block: 'center' });
    await sleep(200);
    const before = document.querySelectorAll('.thread > *').length;
    const t0 = performance.now();
    row.click();
    let n = before;
    let prev = before;
    let stable = 0;
    let lastChangeAt = null;
    let settledBy = 'timeout';
    for (;;) {
      await sleep(25);
      n = document.querySelectorAll('.thread > *').length;
      if (n !== prev) {
        prev = n;
        lastChangeAt = performance.now();
        stable = 0;
      } else if (n > 1) {
        stable++;
        if (stable >= 8) {
          settledBy = 'rows';
          break;
        }
      }
      if (performance.now() - t0 >= 3500) break;
    }
    const endAt = performance.now();
    const openMs = Math.round((lastChangeAt ?? endAt) - t0);
    open.push({
      id: t.id,
      items: t.items,
      ipcMs: t.ipcMs,
      openMs,
      rows: n,
      rowNodes: document.querySelectorAll('.thread .row').length,
      domNodes: document.querySelectorAll('*').length,
      settledBy
    });
  }

  return JSON.stringify({ sessions: all.length, ipcTop3, open });
})()`

let report = await evaluate(EXPR)
// 页面还在导航 / 执行上下文被销毁时重试
for (let attempt = 0; attempt < 4 && (report === undefined || (report && report.error)); attempt++) {
  await sleep(1000)
  report = await evaluate(EXPR)
}

let parsed = null
try {
  parsed = JSON.parse(report)
} catch {
  /* 保持 null */
}

if (!parsed || parsed.error) {
  console.error('度量失败：', parsed?.error ?? report ?? '无返回')
  ws.close()
  child.kill()
  await sleep(300)
  process.exit(1)
}

const mb = (n) => (n / 1048576).toFixed(2)
const pad = (v, w) => String(v).padEnd(w)

console.log(`会话数：${parsed.sessions}`)
console.log('')
console.log('IPC loadMessages Top3（按耗时降序）')
console.log(`  ${pad('id', 10)}${pad('items', 8)}${pad('ipcMs', 9)}fileSize(MB)`)
for (const r of parsed.ipcTop3) {
  console.log(`  ${pad(r.id, 10)}${pad(r.items, 8)}${pad(r.ipcMs, 9)}${mb(r.fileSize)}`)
}
console.log('')
console.log('点击打开（真实点击 → .thread 渲染稳定，候选仅 items > 0）')
console.log(
  `  ${pad('id', 10)}${pad('items', 8)}${pad('openMs', 9)}${pad('rows', 8)}${pad('rowNodes', 10)}${pad('domNodes', 10)}settledBy`
)
for (const r of parsed.open) {
  if (r.missing) {
    console.log(`  ${pad(r.id, 10)}${pad(r.items, 8)}未在侧栏找到可点击行（可能未展开 / 不在前 300 个会话内 / 当前已激活）`)
    continue
  }
  console.log(
    `  ${pad(r.id, 10)}${pad(r.items, 8)}${pad(r.openMs, 9)}${pad(r.rows, 8)}${pad(r.rowNodes, 10)}${pad(r.domNodes, 10)}${r.settledBy}`
  )
}
if (!parsed.open.length) console.log('  （没有 items > 0 的候选会话）')
console.log('')
const opened = parsed.open.find((r) => !r.missing)
if (opened) {
  console.log(
    `打开最重会话 ${opened.id}：点击→渲染 ${opened.openMs}ms（IPC ${opened.ipcMs}ms，rows ${opened.rows}，settledBy ${opened.settledBy}）`
  )
}

ws.close()
child.kill()
await sleep(300)
process.exit(0)
