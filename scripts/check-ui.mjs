/**
 * M4：GUI 自检（CDP 实测真实渲染）。
 * 启动 `electron . --remote-debugging-port=<port>`，读取渲染进程 DOM 并模拟交互，验证：
 * 标题栏/窗口控制、侧栏折叠、会话菜单、主题切换与持久化、快捷键、诊断中心、侧栏底栏、通知/托盘开关。
 * 用法：npm run build && npm run check:ui
 */
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.CC_UI_DEBUG_PORT || 9333)
const exeFromEnv = process.env.CC_UI_EXE || ''
const exe =
  exeFromEnv ||
  path.join(ROOT, 'node_modules', 'electron', 'dist', process.platform === 'win32' ? 'electron.exe' : 'electron')

if (!exeFromEnv && !fs.existsSync(path.join(ROOT, 'out', 'main', 'index.js'))) {
  console.error('先运行 npm run build 生成 out/')
  process.exit(1)
}

// CC_UI_EXE 指向打包后的 cc-desktop.exe 时，直接用该可执行文件启动（启动参数不带 '.'）
const appArgs = exeFromEnv ? [`--remote-debugging-port=${PORT}`] : ['.', `--remote-debugging-port=${PORT}`]
const child = spawn(exe, appArgs, { cwd: exeFromEnv ? path.dirname(exeFromEnv) : ROOT, stdio: ['ignore', 'pipe', 'pipe'] })
let errBuf = ''
let outBuf = ''
child.stderr.on('data', (d) => (errBuf += d.toString()))
child.stdout.on('data', (d) => (outBuf += d.toString()))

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
  child.kill()
  process.exit(1)
}

const ws = new WebSocket(page.webSocketDebuggerUrl)
await new Promise((res) => ws.addEventListener('open', res, { once: true }))
// 打包版刚打开页面时可能还在导航，等一会儿再 evaluate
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
  const out = {};
  const key = (k, opts = {}) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, ...opts }));

  // 等 React 首屏挂载 + 会话列表首次加载（最多 12 秒）
  for (let i = 0; i < 80 && !(document.querySelector('.titlebar') && document.querySelector('.composer textarea')); i++) await sleep(150);
  await sleep(300);
  for (let i = 0; i < 80 && !document.querySelector('.project-head'); i++) await sleep(150);

  // --- 标题栏 / 窗口控制 ---
  const tb = document.querySelector('.titlebar');
  out.hasTitlebar = !!tb;
  out.titlebarHeight = tb ? getComputedStyle(tb).height : null;
  out.appRegion = tb ? getComputedStyle(tb).getPropertyValue('-webkit-app-region') : null;
  out.windowBtns = document.querySelectorAll('.window-control-btn').length;
  out.navBtns = document.querySelectorAll('.title-nav-btn').length;
  out.titleBtns = [...document.querySelectorAll('.titlebar-right .title-nav-btn')].map((b) => b.getAttribute('title'));
  out.platform = window.cc?.platform ?? null;

  // --- 侧栏折叠（快捷键 Ctrl+B）---
  key('b', { ctrlKey: true });
  await sleep(80);
  out.collapsedClass = document.querySelector('main.layout')?.className ?? null;
  out.sidebarDisplay = getComputedStyle(document.querySelector('aside.sidebar')).display;
  key('b', { ctrlKey: true });
  await sleep(80);
  out.restoredClass = document.querySelector('main.layout')?.className ?? null;

  // --- 会话菜单 ---
  const head = document.querySelector('.project-head');
  out.projectCount = document.querySelectorAll('.project-head').length;
  if (head) { head.click(); await sleep(250); }
  out.sessionCount = document.querySelectorAll('.session').length;
  const row = document.querySelector('.session');
  if (row) {
    row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 220, clientY: 220 }));
    await sleep(150);
    const menu = document.querySelector('.session-menu');
    out.menuOpen = !!menu;
    out.menuItems = menu ? [...menu.querySelectorAll('button')].map((b) => b.textContent.trim()) : [];
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(80);
    out.menuClosed = !document.querySelector('.session-menu');
  }

  // --- 主题切换 + 持久化 ---
  const before = await window.cc.getSettings();
  out.settingsBefore = before;
  const themeBtn = [...document.querySelectorAll('.titlebar-right .title-nav-btn')]
    .find((b) => (b.getAttribute('aria-label') || '').includes('主题'));
  const seen = [];
  for (let i = 0; i < 3; i++) {
    themeBtn.click();
    await sleep(150);
    seen.push({
      setting: (await window.cc.getSettings()).theme,
      dataTheme: document.documentElement.dataset.theme,
      bg: getComputedStyle(document.body).backgroundColor
    });
  }
  out.themeCycle = seen;
  // 恢复到原始主题
  await window.cc.setSettings({ theme: before.theme });
  await sleep(150);
  out.themeRestored = (await window.cc.getSettings()).theme;

  // --- 侧栏底栏 ---
  const foot = document.querySelector('.sidebar-foot');
  out.hasFoot = !!foot;
  out.footButtons = foot ? [...foot.querySelectorAll('button')].map((b) => b.textContent.trim()) : [];
  out.version = document.querySelector('.sidebar-version')?.textContent ?? null;

  // --- 诊断中心（标题栏按钮 + Esc 关闭）---
  const diagBtn = [...document.querySelectorAll('.titlebar-right .title-nav-btn')]
    .find((b) => (b.getAttribute('aria-label') || '').includes('诊断'));
  diagBtn.click();
  await sleep(400);
  const diag = document.querySelector('.modal-diag');
  out.diagOpen = !!diag;
  out.diagRole = diag?.getAttribute('role') ?? null;
  out.diagTabs = diag ? [...diag.querySelectorAll('.diag-tabs button')].map((b) => b.textContent.trim()) : [];
  out.diagActions = diag ? [...diag.querySelectorAll('.diag-actions button')].map((b) => b.textContent.trim()) : [];
  out.diagKv = diag ? (diag.querySelector('.diag-kv')?.textContent || '').replace(/\\s+/g, ' ').slice(0, 240) : null;
  out.diagEventRows = diag ? diag.querySelectorAll('.diag-entry').length : 0;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(120);
  out.diagClosedByEsc = !document.querySelector('.modal-diag');

  // --- 快捷键 Ctrl+D 打开诊断、Ctrl+K 聚焦输入 ---
  key('d', { ctrlKey: true });
  await sleep(250);
  out.diagOpenByShortcut = !!document.querySelector('.modal-diag');
  key('d', { ctrlKey: true });
  await sleep(120);
  out.diagToggledOff = !document.querySelector('.modal-diag');
  key('k', { ctrlKey: true });
  await sleep(80);
  out.focusedTag = document.activeElement?.tagName ?? null;
  out.focusedIsComposer = document.activeElement?.classList?.contains('composer-textarea') ?? document.activeElement?.tagName === 'TEXTAREA';

  // --- 通知 / 托盘开关（点击两次恢复）---
  const notifBtn = [...document.querySelectorAll('.sidebar-foot button')].find((b) => b.textContent.trim() === '通知');
  const trayBtn = [...document.querySelectorAll('.sidebar-foot button')].find((b) => b.textContent.trim() === '关闭到托盘');
  if (notifBtn) {
    const a = notifBtn.getAttribute('aria-pressed');
    notifBtn.click();
    await sleep(150);
    const b = notifBtn.getAttribute('aria-pressed');
    out.notifToggle = { before: a, after: b, persisted: (await window.cc.getSettings()).notifications };
    notifBtn.click();
    await sleep(150);
    out.notifRestored = (await window.cc.getSettings()).notifications;
  }
  if (trayBtn) {
    const a = trayBtn.getAttribute('aria-pressed');
    trayBtn.click();
    await sleep(150);
    out.trayToggle = { before: a, after: trayBtn.getAttribute('aria-pressed'), persisted: (await window.cc.getSettings()).minimizeToTray };
    trayBtn.click();
    await sleep(150);
    out.trayRestored = (await window.cc.getSettings()).minimizeToTray;
  }

  // --- 性能样式：离屏消息跳过渲染 ---
  const msg = document.querySelector('.messages');
  out.messagesChildren = msg ? msg.children.length : 0;
  out.contentVisibility = msg && msg.firstElementChild ? getComputedStyle(msg.firstElementChild).contentVisibility : null;

  // --- 会话运行中 Esc 快捷键（Ctrl+N 新会话在已有 cwd 时清空 items）---
  key('n', { ctrlKey: true });
  await sleep(200);
  out.emptyHeadingAfterNew = document.querySelector('.empty h1')?.textContent ?? null;
  return JSON.stringify(out);
})()`

let report = await evaluate(EXPR)
// 页面还在导航 / 执行上下文被销毁时重试
for (let attempt = 0; attempt < 4 && (report === undefined || (report && report.error)); attempt++) {
  await sleep(1000)
  report = await evaluate(EXPR)
}

console.log('REPORT', report)

let parsed = null
try {
  parsed = JSON.parse(report)
} catch {
  /* 保持 null */
}

const checks = []
const check = (name, cond, extra = '') => checks.push({ name, ok: !!cond, extra })
if (parsed && !parsed.error) {
  check('标题栏 46px 且为拖拽区', parsed.hasTitlebar && parsed.titlebarHeight === '46px' && parsed.appRegion === 'drag', `${parsed.titlebarHeight}/${parsed.appRegion}`)
  check('窗口控制 3 按钮', parsed.windowBtns === 3, String(parsed.windowBtns))
  check('标题栏按钮包含 诊断/主题', (parsed.titleBtns || []).length === 2, JSON.stringify(parsed.titleBtns))
  check('Ctrl+B 折叠/展开侧栏', String(parsed.collapsedClass).includes('sidebar-collapsed') && parsed.sidebarDisplay === 'none' && !String(parsed.restoredClass).includes('sidebar-collapsed'))
  check('侧栏项目/会话可展开', parsed.projectCount > 0 && parsed.sessionCount > 0, `${parsed.projectCount} 项目 / ${parsed.sessionCount} 会话`)
  check('会话右键菜单与 Esc 关闭', parsed.menuOpen && parsed.menuClosed && (parsed.menuItems || []).includes('从此处分叉'), JSON.stringify(parsed.menuItems))
  const cycle = parsed.themeCycle || []
  const order = ['auto', 'dark', 'light']
  const startIdx = order.indexOf((parsed.settingsBefore || {}).theme)
  const expect = [1, 2, 3].map((k) => order[(startIdx + k) % 3])
  check('主题三轮循环 auto→dark→light→auto', cycle.length === 3 && cycle[0].setting === expect[0] && cycle[1].setting === expect[1] && cycle[2].setting === expect[2], JSON.stringify(cycle.map((c) => `${c.setting}:${c.dataTheme}`)))
  check('浅色主题切换了背景色', cycle.length === 3 && cycle[1].bg !== cycle[0].bg, `${cycle[0]?.bg} -> ${cycle[1]?.bg}`)
  check('主题设置可持久化读回', parsed.themeRestored === (parsed.settingsBefore || {}).theme, `${parsed.themeRestored}`)
  check('侧栏底栏含 诊断/主题/通知/关闭到托盘/版本', parsed.hasFoot && (parsed.footButtons || []).length === 4 && /^v\d/.test(parsed.version || ''), `${JSON.stringify(parsed.footButtons)} ${parsed.version}`)
  check('诊断中心可打开、列 3 个 tab 与 4 个动作', parsed.diagOpen && parsed.diagRole === 'dialog' && (parsed.diagTabs || []).length === 3 && (parsed.diagActions || []).length === 4, JSON.stringify(parsed.diagTabs))
  check('诊断快照含 Electron/设置路径', /Electron/.test(parsed.diagKv || '') && /settings\.json/.test(parsed.diagKv || ''), (parsed.diagKv || '').slice(0, 80))
  check('诊断中心 Esc 关闭', parsed.diagClosedByEsc === true)
  check('Ctrl+D 开关诊断中心', parsed.diagOpenByShortcut === true && parsed.diagToggledOff === true)
  check('Ctrl+K 聚焦输入框', parsed.focusedTag === 'TEXTAREA', String(parsed.focusedTag))
  check('通知开关可切换并持久化', parsed.notifToggle && parsed.notifToggle.before !== parsed.notifToggle.after && parsed.notifToggle.persisted === (parsed.notifToggle.after === 'true') && parsed.notifRestored === true, JSON.stringify(parsed.notifToggle))
  check('关闭到托盘开关可切换并持久化', parsed.trayToggle && parsed.trayToggle.before !== parsed.trayToggle.after && parsed.trayToggle.persisted === (parsed.trayToggle.after === 'true') && parsed.trayRestored === false, JSON.stringify(parsed.trayToggle))
  check('消息行启用 content-visibility', parsed.contentVisibility === 'auto', String(parsed.contentVisibility))
  check('Ctrl+N 新建会话清空消息', /从 Claude Code/.test(parsed.emptyHeadingAfterNew || ''), String(parsed.emptyHeadingAfterNew))
} else {
  check('DOM 自检可执行', false, JSON.stringify(parsed))
}

const stderrLines = errBuf.split(/\r?\n/).filter(Boolean)
const suspicious = stderrLines.filter((l) => /uncaught|TypeError|ReferenceError|SyntaxError|Unable to load preload|Error invoking remote method/i.test(l))

let failed = 0
for (const c of checks) {
  console.log(`${c.ok ? '  ✓' : '  ✗'} ${c.name}${c.extra && !c.ok ? ` — ${c.extra}` : ''}`)
  if (!c.ok) failed++
}
console.log(`--- 结果 ---`)
console.log(`stderr ${stderrLines.length} 行（可疑 ${suspicious.length}）${suspicious.length ? ': ' + suspicious.slice(0, 3).join(' | ') : ''}`)
console.log(failed === 0 && suspicious.length === 0 ? 'CHECK UI OK' : `CHECK UI FAILED (${failed})`)

ws.close()
child.kill()
await sleep(500)
process.exit(failed === 0 && suspicious.length === 0 ? 0 : 1)
