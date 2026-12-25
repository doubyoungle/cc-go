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

// 产物完整性：此前编辑工具两次把构建/源文件写成 NUL 字节，导致样式或页面空白；这里先挡一道
if (!exeFromEnv) {
  const genDir = path.join(ROOT, 'out', 'renderer')
  const assetsDir = path.join(genDir, 'assets')
  // 只扫文本产物；字体（woff2/woff/ttf）、图片等二进制文件天然含 NUL 字节
  const textExt = /\.(html|css|js|mjs|cjs|json|map|svg)$/
  const generated = [
    path.join(genDir, 'index.html'),
    ...(fs.existsSync(assetsDir)
      ? fs
          .readdirSync(assetsDir)
          .filter((f) => textExt.test(f))
          .map((f) => path.join(assetsDir, f))
      : [])
  ]
  for (const f of generated) {
    if (fs.readFileSync(f).includes(0)) {
      console.error(`构建产物损坏（含 NUL 字节）：${f} —— 请重新运行 npm run build`)
      process.exit(1)
    }
  }
}

// CC_UI_EXE 指向打包后的 cc-go.exe 时，直接用该可执行文件启动（启动参数不带 '.'）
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

  // --- 项目右键菜单（1:1 对齐 PI-Desktop 的 project.openActions）---
  const pRow = document.querySelector('.project-row');
  if (pRow) {
    const openProjectMenu = async () => {
      pRow.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 200, clientY: 200 }));
      await sleep(150);
      return document.querySelector('.project-menu');
    };
    const pm = await openProjectMenu();
    out.projectMenuOpen = !!pm;
    out.projectMenuItems = pm ? [...pm.querySelectorAll(':scope > button, :scope > .menu-group > button')].map((b) => b.textContent.replace('›', '').trim()) : [];
    const triggers = pm ? [...pm.querySelectorAll('.menu-group > button')] : [];
    const copyBtn = triggers.find((b) => b.textContent.includes('复制'));
    if (copyBtn) { copyBtn.click(); await sleep(100); }
    out.projectSubCopy = pm ? [...pm.querySelectorAll('.submenu button')].map((b) => b.textContent.trim()) : [];
    const dangerBtn = triggers.find((b) => b.textContent.includes('危险操作'));
    if (dangerBtn) { dangerBtn.dispatchEvent(new MouseEvent('mouseenter', { bubbles: true })); dangerBtn.click(); await sleep(100); }
    out.projectSubDanger = pm ? [...pm.querySelectorAll('.submenu button')].map((b) => b.textContent.trim()) : [];
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(100);
    out.projectMenuClosed = !document.querySelector('.project-menu');

    // 危险操作 ▸ 删除项目 → 确认对话框（只验证内容，不点确认）
    const pm2 = await openProjectMenu();
    const db = pm2 && [...pm2.querySelectorAll('.menu-group > button')].find((b) => b.textContent.includes('危险操作'));
    if (db) { db.click(); await sleep(100); }
    const delItem = pm2 && [...pm2.querySelectorAll('.submenu button')].find((b) => b.textContent.includes('删除项目'));
    if (delItem) { delItem.click(); await sleep(250); }
    const dlg = document.querySelector('.project-delete-dialog');
    out.projectDeleteDialog = dlg ? dlg.textContent.replace(/\\s+/g, ' ').trim() : null;
    out.projectDeleteButtons = dlg ? [...dlg.querySelectorAll('.modal-actions button')].map((b) => b.textContent.trim()) : [];
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(150);
    out.projectDeleteDialogClosed = !document.querySelector('.project-delete-dialog');

    // 编辑项目对话框
    const pm3 = await openProjectMenu();
    const editBtn = pm3 && [...pm3.querySelectorAll('button')].find((b) => b.textContent.trim() === '编辑项目');
    if (editBtn) { editBtn.click(); await sleep(250); }
    const edlg = document.querySelector('.project-edit-dialog');
    out.projectEditDialog = edlg
      ? {
          title: edlg.querySelector('h2')?.textContent ?? '',
          path: edlg.querySelector('.pd-path')?.textContent ?? '',
          value: edlg.querySelector('input')?.value ?? '',
          buttons: [...edlg.querySelectorAll('.modal-actions button')].map((b) => b.textContent.trim())
        }
      : null;
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(150);
    out.projectEditDialogClosed = !document.querySelector('.project-edit-dialog');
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
      bg: getComputedStyle(document.body).backgroundColor,
      windowBorder: getComputedStyle(document.documentElement).getPropertyValue('--window-border').trim()
    });
  }
  out.themeCycle = seen;
  // 恢复到原始主题
  await window.cc.setSettings({ theme: before.theme });
  await sleep(150);
  out.themeRestored = (await window.cc.getSettings()).theme;

  // --- 窗口边框（M5.4）：无边框窗口的分隔线 ---
  const wb = document.querySelector('.window-border');
  if (wb) {
    const r = wb.getBoundingClientRect();
    const cs = getComputedStyle(wb);
    out.windowBorder = {
      width: cs.borderTopWidth,
      style: cs.borderTopStyle,
      color: cs.borderTopColor,
      pointerEvents: cs.pointerEvents,
      zIndex: cs.zIndex,
      covers:
        Math.abs(r.left) < 1 &&
        Math.abs(r.top) < 1 &&
        Math.round(r.width) === window.innerWidth &&
        Math.round(r.height) === window.innerHeight
    };
  }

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
  const preTab = diag ? [...diag.querySelectorAll('.diag-tabs button')].find((b) => b.textContent.trim().startsWith('预检')) : null;
  if (preTab) {
    preTab.click();
    await sleep(300);
  }
  out.diagPreflightKv = (document.querySelector('.diag-preflight .kv')?.textContent || '').trim().slice(0, 160);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(120);
  out.diagClosedByEsc = !document.querySelector('.modal-diag');

  // --- 快捷键 Ctrl+D 打开诊断、Ctrl+L 聚焦输入 ---
  key('d', { ctrlKey: true });
  await sleep(250);
  out.diagOpenByShortcut = !!document.querySelector('.modal-diag');
  // 当前版本：弹窗打开时全局快捷键让位给浮层（Esc 关闭），所以再按 Ctrl+D 不会关闭
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(120);
  out.diagToggledOff = !document.querySelector('.modal-diag');
  key('l', { ctrlKey: true });
  await sleep(80);
  out.focusedTag = document.activeElement?.tagName ?? null;
  out.focusedIsComposer = document.activeElement?.classList?.contains('composer-textarea') ?? document.activeElement?.tagName === 'TEXTAREA';
  // --- 设置浮窗（M5.6）---
  const setBtn = [...document.querySelectorAll('.titlebar-right .title-nav-btn')]
    .find((b) => (b.getAttribute('aria-label') || '') === '设置');
  out.hasSettingsBtn = !!setBtn;
  if (setBtn) {
    setBtn.click();
    await sleep(300);
    const sd = document.querySelector('.settings-dialog');
    out.settingsOpen = !!sd;
    out.settingsRole = sd?.getAttribute('role') ?? null;
    out.settingsTabs = sd ? [...sd.querySelectorAll('.settings-nav-item')].map((b) => b.textContent.trim()) : [];
    const traySwitch = sd?.querySelector('.switch[aria-label="关闭窗口时最小化到托盘"]');
    const trayBefore = (await window.cc.getSettings()).minimizeToTray;
    if (traySwitch) { traySwitch.click(); await sleep(200); }
    const trayAfter = (await window.cc.getSettings()).minimizeToTray;
    if (traySwitch) { traySwitch.click(); await sleep(200); }
    out.settingsToggle = { before: trayBefore, after: trayAfter, restored: (await window.cc.getSettings()).minimizeToTray };
    if (sd) {
      const r = sd.getBoundingClientRect();
      out.settingsSize = [Math.round(r.width), Math.round(r.height)];
    }
    const scTab = sd ? [...sd.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.trim() === '快捷键') : null;
    if (scTab) { scTab.click(); await sleep(120); }
    out.settingsShortcuts = sd ? sd.querySelectorAll('.set-table kbd').length : 0;
    const aboutTab = sd ? [...sd.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.trim() === '关于') : null;
    if (aboutTab) { aboutTab.click(); await sleep(150); }
    out.settingsAbout = (sd?.querySelector('.settings-content')?.textContent || '').replace(/\\s+/g, ' ').slice(0, 160);
    const dataTab = sd ? [...sd.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.trim() === '路径与数据') : null;
    if (dataTab) { dataTab.click(); await sleep(600); }
    const dsRoot = sd?.querySelector('.deleted-sessions');
    out.deletedSessionsOpen = !!dsRoot;
    out.deletedSessionsLabel = dsRoot?.querySelector('.set-label')?.textContent?.trim() ?? null;
    out.deletedSessionsButtons = dsRoot ? [...dsRoot.querySelectorAll('.set-actions button')].map((b) => b.textContent.trim()) : [];
    out.deletedSessionRows = dsRoot ? dsRoot.querySelectorAll('.deleted-row').length : 0;
    out.deletedSessionsText = dsRoot ? (dsRoot.textContent || '').slice(0, 300) : '';
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(150);
    out.settingsClosedByEsc = !document.querySelector('.settings-dialog');
  }
  // Ctrl+, 打开设置浮窗（弹窗打开时全局快捷键让位给浮层，用 Esc 关闭）
  key(',', { ctrlKey: true });
  await sleep(250);
  out.settingsOpenByShortcut = !!document.querySelector('.settings-dialog');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await sleep(150);
  out.settingsToggledOff = !document.querySelector('.settings-dialog');
  // 兜底：无论设置浮窗是否开着，确保关干净，避免影响后续断言
  if (document.querySelector('.settings-dialog')) {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(100);
  }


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

  // --- 布局与对话流（M5 重排）：无右栏/无工具栏、限宽居中、消息气泡 ---
  out.noChatToolbar = !document.querySelector('.chat-toolbar');
  out.noSidePanel = !document.querySelector('.side');
  out.layoutChildren = document.querySelectorAll('main.layout > *').length;
  const stack = document.querySelector('.composer-stack');
  out.composerMaxWidth = stack ? getComputedStyle(stack).maxWidth : null;
  out.composerWidth = stack ? Math.round(stack.getBoundingClientRect().width) : null;
  out.composerSelects = document.querySelectorAll('.composer-toolbar select').length;
  out.hasSendBtn = !!document.querySelector('.send-btn');
  const clickSessionEl = async (el) => {
    if (!el) return false;
    el.click();
    for (let k = 0; k < 40 && !document.querySelector('.row'); k++) await sleep(150);
    await sleep(400);
    return true;
  };
  const clickSession = async (i) => clickSessionEl(document.querySelectorAll('.session-main')[i]);
  // 代码块 / KaTeX 断言依赖具体会话内容：当前已展开项目里没有 .code-block 时，
  // 再逐个展开其它项目继续找（总预算 25s，避免拖慢 check:ui）
  const codeScanDeadline = Date.now() + 25000;
  const scannedSessionEls = new Set();
  const hasCodeBlock = () => !!document.querySelector('.code-block');
  const trySessions = async (els) => {
    for (const el of els) {
      if (hasCodeBlock()) return true;
      if (Date.now() > codeScanDeadline) return false;
      if (!el || scannedSessionEls.has(el)) continue;
      scannedSessionEls.add(el);
      if (!(await clickSessionEl(el))) continue;
      if (hasCodeBlock()) return true;
    }
    return hasCodeBlock();
  };
  let codeBlockFound = hasCodeBlock();
  const firstSessionEls = [...document.querySelectorAll('.session-main')].slice(0, 12);
  if (firstSessionEls.length) {
    // 先按旧行为从第 0 个开始扫（最多 12 个已展开会话）
    if (!codeBlockFound) codeBlockFound = await trySessions(firstSessionEls);
  }
  if (!codeBlockFound) {
    const heads = [...document.querySelectorAll('.project-head')];
    for (const h of heads) {
      if (codeBlockFound || Date.now() > codeScanDeadline) break;
      if (h.getAttribute('aria-expanded') === 'true') continue;
      h.click();
      await sleep(250);
      const els = [...(h.closest('.project')?.querySelectorAll('.session-main') || [])];
      codeBlockFound = await trySessions(els);
    }
  }
  out.codeBlockFound = codeBlockFound;
  const thread = document.querySelector('.thread');
  out.threadMaxWidth = thread ? getComputedStyle(thread).maxWidth : null;
  const threadParent = thread ? thread.parentElement : null;
  if (thread && threadParent) {
    const r = thread.getBoundingClientRect();
    const pLeft = threadParent.getBoundingClientRect().left;
    out.threadWidth = Math.round(r.width);
    out.threadLeftGap = Math.round(r.left - pLeft);
    // 用 clientWidth 排除滚动条占位（scrollbar-gutter），测的是内容区居中
    out.threadRightGap = Math.round(pLeft + threadParent.clientWidth - r.right);
  }
  out.rows = {
    user: document.querySelectorAll('.row.user').length,
    assistant: document.querySelectorAll('.row.assistant').length,
    tool: document.querySelectorAll('.row.tool').length,
    notice: document.querySelectorAll('.row.notice').length,
    result: document.querySelectorAll('.row.result').length,
    tag: document.querySelectorAll('.row .tag').length
  };
  const bubble = document.querySelector('.row.user .bubble');
  out.bubble = bubble
    ? (() => {
        const br = bubble.getBoundingClientRect();
        const rowR = bubble.closest('.row').getBoundingClientRect();
        const cs = getComputedStyle(bubble);
        return { rightGap: Math.round(rowR.right - br.right), radius: cs.borderTopLeftRadius, bg: cs.backgroundColor };
      })()
    : null;
  const card = document.querySelector('.tool-card');
  out.toolCard = card
    ? (() => {
        const hr = card.querySelector('.tool-head');
        const r = card.getBoundingClientRect();
        return {
          width: Math.round(r.width),
          headHeight: hr ? Math.round(hr.getBoundingClientRect().height) : null,
          radius: getComputedStyle(card).borderTopLeftRadius
        };
      })()
    : null;
  // --- Markdown 渲染（M5.1）：助手消息应产出真实 HTML，而不是纯文本 ---
  const mdEl = document.querySelector('.md');
  out.md = {
    blocks: document.querySelectorAll('.md').length,
    headings: document.querySelectorAll('.md h1, .md h2, .md h3, .md h4').length,
    paras: document.querySelectorAll('.md p').length,
    lists: document.querySelectorAll('.md ul, .md ol').length,
    tables: document.querySelectorAll('.md table').length,
    links: document.querySelectorAll('.md a').length,
    strong: document.querySelectorAll('.md strong').length,
    inlineCode: document.querySelectorAll('.md :not(pre) > code').length,
    codeBlocks: document.querySelectorAll('.code-block').length,
    hljs: document.querySelectorAll('.code-block code[class*="hljs"]').length,
    codeHead: document.querySelector('.code-block .code-head')?.textContent?.trim() ?? null,
    rawFence: (mdEl?.textContent || '').includes(String.fromCharCode(96, 96, 96)),
    rawHeading: (mdEl?.textContent || '').includes('## '),
    mdOverflowX: mdEl ? Math.round(mdEl.getBoundingClientRect().width) : null,
    userBubbleHasMd: !!document.querySelector('.row.user .bubble .md')
  };

  // --- KaTeX 数学公式：样式生效 + 字体可从当前页面加载（CSP / asar 路径可达）---
  let katexFontsLoaded = 0;
  try {
    katexFontsLoaded = (await document.fonts.load('1em "KaTeX_Main"')).length;
  } catch {
    katexFontsLoaded = 0;
  }
  const probeK = document.createElement('span');
  probeK.className = 'katex';
  probeK.style.cssText = 'position:absolute;visibility:hidden;left:-9999px';
  probeK.textContent = 'x';
  const probeD = document.createElement('span');
  probeD.className = 'katex-display';
  probeD.style.cssText = 'position:absolute;visibility:hidden;left:-9999px';
  document.body.appendChild(probeK);
  document.body.appendChild(probeD);
  out.math = {
    katexFaces: [...document.fonts].filter((f) => /KaTeX/.test(f.family)).length,
    katexFontsLoaded,
    katexFontFamily: getComputedStyle(probeK).fontFamily,
    katexDisplay: getComputedStyle(probeD).display,
    rendered: document.querySelectorAll('.md .katex').length
  };
  probeK.remove();
  probeD.remove();

  // --- 性能样式：离屏消息跳过渲染 ---
  const msg = document.querySelector('.messages');
  out.messagesChildren = msg ? msg.children.length : 0;
  const threadChild = document.querySelector('.thread > *');
  out.contentVisibility = threadChild ? getComputedStyle(threadChild).contentVisibility : null;

  // --- M5.7 输入框（PI 风格）：模型+推理等级芯片 / 权限芯片 / 状态行 / 输入建议 ---
  const stb = document.querySelector('.session-toolbar');
  const stbRect = stb ? stb.getBoundingClientRect() : null;
  const msgBox = document.querySelector('.messages');
  out.sessionToolbar = stb ? {
    role: stb.getAttribute('role'),
    ariaLabel: stb.getAttribute('aria-label'),
    buttons: [...stb.querySelectorAll('.session-toolbar-btn')].map((b) => b.getAttribute('title')),
    mode: (stb.querySelector('.composer-permission-label') || {}).textContent || '',
    inChat: stb.closest('.chat') === document.querySelector('.chat'),
    aboveMessages: !!stbRect && !!msgBox && stbRect.bottom <= msgBox.getBoundingClientRect().top + 1
  } : null;
  const ta = document.querySelector('.composer textarea');
  const m57 = {
    hasStage: !!document.querySelector('.composer-input-stage'),
    toolbarSelects: document.querySelectorAll('.composer-toolbar select').length
  };
  const modelChip = document.querySelector('.composer-model-thinking-chip');
  m57.modelChip = modelChip
    ? {
        model: (modelChip.querySelector('.composer-model-thinking-model') || {}).textContent || '',
        level: (modelChip.querySelector('.composer-model-thinking-level') || {}).textContent || '',
        expanded: modelChip.getAttribute('aria-expanded')
      }
    : null;
  const permChip = document.querySelector('.composer-toolbar .composer-permission-chip');
  m57.permChip = permChip
    ? {
        label: (permChip.querySelector('.composer-permission-label') || {}).textContent || '',
        expanded: permChip.getAttribute('aria-expanded'),
        dot: !!permChip.querySelector('.composer-perm-dot')
      }
    : null;

  if (modelChip) {
    modelChip.click();
    await sleep(300);
  }
  m57.modelMenu = {
    open: !!document.querySelector('.composer-model-thinking-menu'),
    search: !!document.querySelector('.composer-model-search input'),
    groups: Array.prototype.map.call(document.querySelectorAll('.composer-model-group-label'), function (e) {
      return e.textContent.trim();
    }),
    options: document.querySelectorAll('.composer-model-option').length,
    checked: document.querySelectorAll('.composer-model-option[aria-checked="true"]').length,
    reasoningLabel: (document.querySelector('.composer-model-reasoning-label') || {}).textContent || null,
    ticks: Array.prototype.map.call(document.querySelectorAll('.composer-thinking-tick'), function (e) {
      return e.textContent.trim();
    }),
    activeTick: (document.querySelector('.composer-thinking-tick.active') || {}).textContent || null,
    range: (function () {
      const r = document.querySelector('.composer-thinking-range');
      return r ? { min: r.min, max: r.max, label: r.getAttribute('aria-label') } : null;
    })()
  };
  const activeOpt = document.querySelector('.composer-model-option[aria-checked="true"]');
  if (activeOpt) {
    activeOpt.click();
    await sleep(300);
  }
  m57.modelPickKeepsOpen = {
    picked: !!activeOpt,
    open: !!document.querySelector('.composer-model-thinking-menu'),
    checked: document.querySelectorAll('.composer-model-option[aria-checked="true"]').length
  };
  document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  await sleep(250);
  m57.modelMenuEscClosed = !document.querySelector('.composer-model-thinking-menu');
  const modelChipReopen = document.querySelector('.composer-model-thinking-chip');
  if (modelChipReopen) {
    modelChipReopen.click();
    await sleep(300);
  }
  m57.modelMenuReopened = !!document.querySelector('.composer-model-thinking-menu');
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await sleep(250);
  m57.modelMenuClosed = !document.querySelector('.composer-model-thinking-menu');

  const permChip2 = document.querySelector('.composer-toolbar .composer-permission-chip');
  if (permChip2) {
    permChip2.click();
    await sleep(300);
  }
  m57.permMenu = {
    open: !!document.querySelector('.composer-permission-menu'),
    options: Array.prototype.map.call(document.querySelectorAll('.composer-permission-option'), function (e) {
      const l = e.querySelector('.composer-permission-option-label');
      return l ? l.textContent.trim() : '';
    }),
    checked: document.querySelectorAll('.composer-permission-option[aria-checked="true"]').length
  };
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await sleep(250);
  m57.permMenuClosed = !document.querySelector('.composer-permission-menu');

  // 打开历史会话后状态行会恢复「上一次用量」（见 sessions:usage / sessionUsage.ts）；
  // 没用量数据的会话仍应隐藏。Ctrl+N 新会话后再断言一次「无数据即隐藏」。
  m57.statusline = !!document.querySelector('.composer-statusline');
  m57.contextRing = document.querySelector('.context-inspector-ring-value')?.textContent?.trim() ?? null;
  m57.contextText = document.querySelector('.statusline-text')?.textContent?.trim() ?? null;

  // 输入建议改由 Claude Code 自带的 prompt_suggestion 提供（不再用本地历史提词）。
  // 自检不触发真实回合，这里断言「没有建议时不显示占位建议 / 幽灵补全」。
  ta.focus();
  await sleep(200);
  m57.noLocalSuggestion = {
    placeholderSuggestion: !!document.querySelector('.composer-placeholder-suggestion'),
    ghost: !!document.querySelector('.composer-ghost'),
    placeholder: ta.getAttribute('placeholder') || ''
  };
  out.m57 = m57;

  // --- v0.1.10 三个新交互：用量悬停展开 / 思考尾部摘录 / 状态行三档统计 / 「显示思考过程」开关 ---
  const m58 = { scanned: { capsule: -1, thinking: -1, trigger: -1 }, hover: null, thinking: null, thinkingSwitch: null, scopes: null };
  const sessionEls58 = () => [...document.querySelectorAll('.session-main')];
  const openSession58 = async (i) => {
    const el = sessionEls58()[i];
    if (!el) return false;
    if (el.closest('.session')?.classList.contains('active') && document.querySelector('.thread')) return true;
    el.click();
    const t0 = Date.now();
    for (let k = 0; k < 60 && Date.now() - t0 < 8000; k++) {
      if (document.querySelector('.session.active .session-main') === el && document.querySelector('.thread')) break;
      await sleep(120);
    }
    for (let k = 0; k < 50 && !document.querySelector('.row'); k++) await sleep(150);
    await sleep(450);
    return true;
  };
  const cur58 = sessionEls58().indexOf(document.querySelector('.session.active .session-main'));
  if (cur58 >= 0) {
    if (document.querySelector('.turn-usage-capsule')) m58.scanned.capsule = cur58;
    if (document.querySelector('details.thinking')) m58.scanned.thinking = cur58;
    if (document.querySelector('.context-inspector-trigger')) m58.scanned.trigger = cur58;
  }
  if (m58.scanned.capsule < 0 || m58.scanned.thinking < 0 || m58.scanned.trigger < 0) {
    const total58 = Math.min(sessionEls58().length, 20);
    for (let i = 0; i < total58; i++) {
      if (i === cur58) continue;
      if (!(await openSession58(i))) continue;
      if (m58.scanned.capsule < 0 && document.querySelector('.turn-usage-capsule')) m58.scanned.capsule = i;
      if (m58.scanned.thinking < 0 && document.querySelector('details.thinking')) m58.scanned.thinking = i;
      if (m58.scanned.trigger < 0 && document.querySelector('.context-inspector-trigger')) m58.scanned.trigger = i;
      if (m58.scanned.capsule >= 0 && m58.scanned.thinking >= 0 && m58.scanned.trigger >= 0) break;
    }
  }

  // A) 用量胶囊悬停展开时序（React 的 onPointerEnter/Leave 由 pointerover/pointerout 合成）
  if (m58.scanned.capsule >= 0) {
    await openSession58(m58.scanned.capsule);
    const cap58 = document.querySelector('.turn-usage-capsule');
    if (cap58) {
      cap58.scrollIntoView({ block: 'center' });
      await sleep(350);
      const over58 = (el) => el.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }));
      const out58 = (el) => el.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }));
      const pop58 = () => !!document.querySelector('.turn-usage-popover');
      const h = {};
      let capNow = document.querySelector('.turn-usage-capsule');
      const tIn = performance.now();
      over58(capNow);
      await sleep(60);
      h.elapsed60 = Math.round(performance.now() - tIn);
      h.at60 = pop58();
      await sleep(140);
      h.elapsed200 = Math.round(performance.now() - tIn);
      h.at200 = pop58();
      const tOut = performance.now();
      out58(capNow);
      await sleep(70);
      h.leaveElapsed70 = Math.round(performance.now() - tOut);
      h.leave70 = pop58();
      await sleep(190);
      h.leaveElapsed260 = Math.round(performance.now() - tOut);
      h.leave260 = pop58();
      capNow = document.querySelector('.turn-usage-capsule');
      capNow.click();
      out58(capNow);
      await sleep(250);
      h.pinnedOpen = pop58();
      h.pinned = document.querySelector('.turn-usage-popover')?.getAttribute('data-pinned') ?? null;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(150);
      h.escClosed = !pop58();
      if (pop58()) {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await sleep(150);
        h.escClosed = !pop58();
      }
      m58.hover = h;
    }
  }

  // B) 思考行尾部摘录
  if (m58.scanned.thinking >= 0) {
    await openSession58(m58.scanned.thinking);
    const th58 = document.querySelector('details.thinking');
    if (th58) {
      const sum58 = th58.querySelector('summary');
      const ex58 = sum58 ? sum58.querySelector('.thinking-excerpt') : null;
      const lb58 = sum58 ? sum58.querySelector('.thinking-label') : null;
      m58.thinking = {
        total: document.querySelectorAll('details.thinking').length,
        hasSummary: !!sum58,
        hasExcerpt: !!ex58,
        excerptLen: ex58 ? ex58.textContent.trim().length : 0,
        label: lb58 ? lb58.textContent.trim() : ''
      };
    }
  }

  // D) 「显示思考过程」开关联动（在 B 的思考会话里做，开关必须复原）
  if (m58.scanned.thinking >= 0) {
    await openSession58(m58.scanned.thinking);
    const initCount58 = document.querySelectorAll('details.thinking').length;
    if (initCount58 > 0) {
      key(',', { ctrlKey: true });
      await sleep(350);
      const sd58 = document.querySelector('.settings-dialog');
      const chatTab58 = sd58 ? [...sd58.querySelectorAll('.settings-nav-item')].find((b) => b.textContent.trim() === '对话') : null;
      if (chatTab58) { chatTab58.click(); await sleep(200); }
      const sw58 = () => {
        const rows58 = [...document.querySelectorAll('.settings-dialog .set-row')];
        const r58 = rows58.find((x) => (x.querySelector('.set-label')?.textContent || '').trim() === '显示思考过程');
        return r58 ? r58.querySelector('.switch') : null;
      };
      const d = { initialCount: initCount58, dialogOpen: !!document.querySelector('.settings-dialog') };
      const swA = sw58();
      d.initialChecked = swA ? swA.getAttribute('aria-checked') : null;
      if (swA) swA.click();
      await sleep(500);
      d.afterOffChecked = sw58() ? sw58().getAttribute('aria-checked') : null;
      d.afterOffCount = document.querySelectorAll('details.thinking').length;
      const swB = sw58();
      if (swB) swB.click();
      await sleep(500);
      d.afterOnChecked = sw58() ? sw58().getAttribute('aria-checked') : null;
      d.afterOnCount = document.querySelectorAll('details.thinking').length;
      // 兜底复原：点击没把开关切回去时用设置接口写回原值
      try {
        const st58 = await window.cc.getSettings();
        if (d.initialChecked === 'true' && st58.showThinking !== true) {
          await window.cc.setSettings({ showThinking: true });
          await sleep(400);
          d.afterOnCount = document.querySelectorAll('details.thinking').length;
        }
      } catch { /* 忽略 */ }
      d.restored = (await window.cc.getSettings()).showThinking;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await sleep(180);
      d.closed = !document.querySelector('.settings-dialog');
      if (document.querySelector('.settings-dialog')) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        await sleep(120);
        d.closed = !document.querySelector('.settings-dialog');
      }
      m58.thinkingSwitch = d;
    }
  }

  // C) 状态行三档统计
  if (m58.scanned.trigger >= 0) {
    await openSession58(m58.scanned.trigger);
    const trig58 = document.querySelector('.context-inspector-trigger');
    if (trig58) {
      trig58.click();
      await sleep(700);
      const s = { present: true };
      const pop58c = () => !!document.querySelector('.context-inspector-popover');
      const tabs58 = () => [...document.querySelectorAll('.usage-scope-tab')];
      const heading58 = () => (document.querySelector('.context-inspector-heading-value')?.textContent || '').trim();
      const kpi58 = () => ({
        names: [...document.querySelectorAll('.context-inspector-kpis > div')].map((d) => (d.querySelector('span')?.textContent || '').trim()),
        rows: [...document.querySelectorAll('.context-inspector-kpis > div')].map((d) => (d.textContent || '').replace(/\s+/g, ' ').trim()),
        empty: !!document.querySelector('.usage-scope-empty')
      });
      s.open = pop58c();
      s.tabs = tabs58().map((t) => t.textContent.trim());
      s.defaultActive = (tabs58().find((t) => t.getAttribute('data-active') === 'true') || {}).textContent?.trim() ?? null;
      s.headingOpen = heading58();
      s.turn = kpi58();
      const clickTab58 = async (label, ms) => {
        const t = tabs58().find((x) => x.textContent.trim() === label);
        if (!t) return false;
        t.click();
        await sleep(ms);
        return true;
      };
      s.clickedSession = await clickTab58('全会话', 600);
      s.session = kpi58();
      s.headingSession = heading58();
      s.clickedLastRequest = await clickTab58('最近请求', 300);
      s.lastRequest = kpi58();
      s.headingLastRequest = heading58();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await sleep(180);
      s.closed = !pop58c();
      if (pop58c()) {
        document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
        await sleep(150);
        s.closed = !pop58c();
      }
      m58.scopes = s;
    }
  }
  out.m58 = m58;

  // --- 批量管理（m59，只读）：进入 → 全选 → 取消全选 → 取消选择 → 单点项目勾选/取消 → 退出。绝不点归档/恢复/删除 ---
  const m59 = { pressedTrueSelector: '.project-head[aria-pressed="true"], .session-main[aria-pressed="true"]' };
  try {
    const headActions59 = document.querySelector('.sidebar-head-actions');
    const bulkToggle59 = headActions59
      ? [...headActions59.querySelectorAll('button')].find((b) => b.textContent.trim() === '批量')
      : null;
    m59.bulkToggleFound = !!bulkToggle59;
    if (bulkToggle59) { bulkToggle59.click(); await sleep(250); }
    m59.bulkModeEntered = !!document.querySelector('.bulk-bar');
    if (!m59.bulkModeEntered) {
      m59.skipped = true;
      m59.reason = bulkToggle59 ? '点击「批量」后未出现 .bulk-bar（侧栏可能没有项目）' : '找不到 .sidebar-head-actions 里的「批量」按钮（侧栏可能折叠）';
    } else {
      // 初始状态
      m59.initialCount = (document.querySelector('.bulk-count')?.textContent || '').trim();
      m59.hasBulkBar = true;
      m59.projectKebab = document.querySelectorAll('.project-kebab').length;
      m59.sessionKebab = document.querySelectorAll('.session-kebab').length;
      // 勾选框出现情况
      m59.checks = document.querySelectorAll('.bulk-check').length;
      m59.projectChecks = document.querySelectorAll('.project-head .bulk-check').length;
      m59.sessionChecks = document.querySelectorAll('.session-main .bulk-check').length;
      const actions59 = () => document.querySelector('.bulk-actions');
      const actionBtn59 = (label) => {
        const a = actions59();
        return a ? [...a.querySelectorAll('button')].find((b) => b.textContent.trim() === label) : null;
      };
      // 全选
      const selAll59 = actionBtn59('全选');
      m59.selectAllClicked = !!selAll59;
      if (selAll59) { selAll59.click(); await sleep(250); }
      m59.selectAllCount = (document.querySelector('.bulk-count')?.textContent || '').trim();
      m59.selectAllSplit = (document.querySelector('.bulk-split')?.textContent || '').trim();
      m59.selectedRows = document.querySelectorAll('.project-row.selected, .session.selected').length;
      m59.pressedTrue = document.querySelectorAll(m59.pressedTrueSelector).length;
      m59.selectAllBtnText = ((actionBtn59('取消全选') || actionBtn59('全选'))?.textContent || '').trim();
      // 点「取消全选」应切换回空选择（按 allSelected 切换，而不是再次全选）
      const toggleClear59 = actionBtn59('取消全选');
      m59.toggleClearClicked = !!toggleClear59;
      if (toggleClear59) { toggleClear59.click(); await sleep(250); }
      m59.countAfterToggleClear = (document.querySelector('.bulk-count')?.textContent || '').trim();
      m59.splitAfterToggleClear = document.querySelectorAll('.bulk-split').length;
      m59.selectedRowsAfterToggleClear = document.querySelectorAll('.project-row.selected, .session.selected').length;
      m59.pressedTrueAfterToggleClear = document.querySelectorAll(m59.pressedTrueSelector).length;
      m59.toggleBtnTextAfter = ((actionBtn59('全选') || actionBtn59('取消全选'))?.textContent || '').trim();
      // 取消选择（此时已为空选择：按钮可能 disabled，点击无效果，保持兼容）
      const clear59 = actionBtn59('取消选择');
      m59.clearClicked = !!clear59;
      if (clear59) { clear59.click(); await sleep(250); }
      m59.countAfterClear = (document.querySelector('.bulk-count')?.textContent || '').trim();
      // 单点第一个项目行 → 取消
      const head59 = () => document.querySelector('.project-head');
      m59.hasFirstProject = !!head59();
      if (head59()) {
        m59.firstProjectCheckBefore = (head59().querySelector('.bulk-check')?.textContent || '').trim();
        head59().click();
        await sleep(250);
        const row59 = head59()?.closest('.project-row');
        m59.firstProjectSelected = !!row59 && row59.classList.contains('selected');
        m59.firstProjectPressed = head59()?.getAttribute('aria-pressed') ?? null;
        m59.firstProjectCheck = (row59?.querySelector('.bulk-check')?.textContent || '').trim();
        head59().click();
        await sleep(250);
        const row59b = head59()?.closest('.project-row');
        m59.firstProjectDeselected = !!row59b && !row59b.classList.contains('selected');
        m59.firstProjectPressedAfter = head59()?.getAttribute('aria-pressed') ?? null;
        m59.firstProjectCheckAfter = (row59b?.querySelector('.bulk-check')?.textContent || '').trim();
      }
      // 退出批量
      const exit59 = actionBtn59('退出批量') || (headActions59
        ? [...headActions59.querySelectorAll('button')].find((b) => b.textContent.trim() === '完成')
        : null);
      m59.exitBtnFound = !!exit59;
      if (exit59) { exit59.click(); await sleep(250); }
      m59.bulkModeExited = !document.querySelector('.bulk-bar');
      m59.kebabBack = document.querySelectorAll('.project-kebab').length > 0;
    }
  } catch (e) {
    m59.error = (e && e.message) || String(e);
  }
  out.m59 = m59;

  // --- 上下文压缩展示（m60，只读 + 只点摘要折叠按钮） ---
  const m60 = { skipped: false };
  try {
    const els60 = () => [...document.querySelectorAll('.session-main')];
    const open60 = async (el) => {
      if (!el) return false;
      if (el.closest('.session')?.classList.contains('active') && document.querySelector('.thread')) return true;
      el.click();
      const t0 = Date.now();
      for (let k = 0; k < 60 && Date.now() - t0 < 8000; k++) {
        if (document.querySelector('.session.active .session-main') === el && document.querySelector('.thread')) break;
        await sleep(120);
      }
      for (let k = 0; k < 50 && !document.querySelector('.row'); k++) await sleep(150);
      await sleep(450);
      return true;
    };
    // 当前已打开的会话先看
    let found = !!document.querySelector('.compact-summary-toggle, .row.compact');
    let scanned = 0;
    const list = els60();
    if (!found) {
      const total = Math.min(list.length, 30);
      for (let i = 0; i < total; i++) {
        scanned = i + 1;
        if (!(await open60(els60()[i]))) continue;
        if (document.querySelector('.compact-summary-toggle, .row.compact')) { found = true; break; }
      }
    }
    m60.found = found;
    m60.scanned = scanned;
    if (!found) {
      m60.skipped = true;
      m60.reason = '前 ' + scanned + ' 个会话里没有找到压缩记录（.row.compact / .compact-summary-toggle）';
    } else {
      const boundaryEl = document.querySelector('.row.compact');
      m60.boundaryText = (boundaryEl?.textContent || '').replace(/\\s+/g, ' ').trim();
      const toggle = () => document.querySelector('.compact-summary-toggle');
      const t = toggle();
      m60.hasToggle = !!t;
      if (t) {
        m60.title = (t.querySelector('.compact-summary-title')?.textContent || '').trim();
        m60.meta = (t.querySelector('.compact-summary-meta')?.textContent || '').trim();
        m60.actionBefore = (t.querySelector('.compact-summary-action')?.textContent || '').trim();
        m60.expandedBefore = t.getAttribute('aria-expanded');
        m60.bodyBefore = !!document.querySelector('.compact-summary-body');
        t.click();
        await sleep(450);
        const t2 = toggle();
        m60.expandedAfter = t2?.getAttribute('aria-expanded') ?? null;
        m60.actionAfter = (t2?.querySelector('.compact-summary-action')?.textContent || '').trim();
        const body = document.querySelector('.compact-summary-body');
        m60.bodyAfter = !!body;
        m60.bodyLen = body ? body.textContent.trim().length : 0;
        m60.bodyHasMd = !!body?.querySelector('p, li, h1, h2, h3, h4, strong, code');
        t2?.click();
        await sleep(350);
        const t3 = toggle();
        m60.expandedAgain = t3?.getAttribute('aria-expanded') ?? null;
        m60.bodyAgain = !!document.querySelector('.compact-summary-body');
      }
    }
  } catch (e) {
    m60.error = (e && e.message) || String(e);
  }
  out.m60 = m60;

  // --- 分叉会话层级（m61，只读侧栏 + 打开一个分叉会话看来源导航） ---
  const m61 = { skipped: false };
  try {
    const findFork61 = () => document.querySelector('.session.fork-child');
    if (!findFork61()) {
      for (const head of [...document.querySelectorAll('.project-head[aria-expanded="false"]')]) {
        head.click();
        await sleep(150);
        if (findFork61()) break;
      }
    }
    const firstFork = findFork61();
    m61.found = !!firstFork;
    if (!firstFork) {
      m61.skipped = true;
      m61.reason = '当前可见项目里没有 fork 会话（.session.fork-child）';
    } else {
      const main = firstFork.querySelector('.session-main');
      const mark = firstFork.querySelector('.session-fork-mark');
      m61.depthVar = firstFork.style.getPropertyValue('--fork-depth');
      m61.marginLeft = parseFloat(getComputedStyle(firstFork).marginLeft || '0');
      m61.hasMark = !!mark;
      m61.markText = (mark?.textContent || '').trim();
      m61.mainTitle = main?.getAttribute('title') || '';
      let prev = firstFork.previousElementSibling;
      while (prev && prev.classList.contains('session') && prev.classList.contains('fork-child')) prev = prev.previousElementSibling;
      m61.prevIsSession = !!prev && prev.classList.contains('session');
      m61.prevTitle = m61.prevIsSession ? (prev.querySelector('.session-title')?.textContent || '').trim() : '';
      m61.parentTitleMatch = /分叉自「(.+?)」/.exec(m61.mainTitle)?.[1] ?? null;
      if (main) {
        main.click();
        const t0 = Date.now();
        for (let k = 0; k < 60 && Date.now() - t0 < 8000; k++) {
          if (document.querySelector('.session.fork-child.active') && document.querySelector('.thread')) break;
          await sleep(120);
        }
      }
      await sleep(300);
      m61.opened = !!document.querySelector('.session.fork-child.active');
      m61.branchNav = [...document.querySelectorAll('.branch-nav button')].map((b) => (b.textContent || '').trim());
      m61.hasSourceLink = m61.branchNav.some((t) => t.includes('来源'));
    }
  } catch (e) {
    m61.error = (e && e.message) || String(e);
  }
  out.m61 = m61;

  // --- 会话运行中 Esc 快捷键（Ctrl+N 新会话在已有 cwd 时清空 items）---
  key('n', { ctrlKey: true });
  await sleep(200);
  out.emptyHeadingAfterNew = document.querySelector('.empty h1')?.textContent ?? null;
  out.statuslineAfterNew = !!document.querySelector('.composer-statusline');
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
const skip = (name, reason = '') => checks.push({ name, ok: true, skipped: true, extra: reason })
if (parsed && !parsed.error) {
  check('标题栏 46px 且为拖拽区', parsed.hasTitlebar && parsed.titlebarHeight === '46px' && parsed.appRegion === 'drag', `${parsed.titlebarHeight}/${parsed.appRegion}`)
  check('窗口控制 3 按钮', parsed.windowBtns === 3, String(parsed.windowBtns))
  check('标题栏按钮包含 会话内查找/诊断/主题/设置', (parsed.titleBtns || []).length === 4 && ['查找', '诊断', '主题', '设置'].every((k) => (parsed.titleBtns || []).some((t) => String(t).includes(k))), JSON.stringify(parsed.titleBtns))
  check('Ctrl+B 折叠/展开侧栏', String(parsed.collapsedClass).includes('sidebar-collapsed') && parsed.sidebarDisplay === 'none' && !String(parsed.restoredClass).includes('sidebar-collapsed'))
  check('侧栏项目/会话可展开', parsed.projectCount > 0 && parsed.sessionCount > 0, `${parsed.projectCount} 项目 / ${parsed.sessionCount} 会话`)
  check('会话右键菜单与 Esc 关闭', parsed.menuOpen && parsed.menuClosed && (parsed.menuItems || []).includes('从此处分叉'), JSON.stringify(parsed.menuItems))
  check('项目右键菜单项（记录文件夹/打开文件夹/编辑项目/置顶/归档/复制/危险操作）', parsed.projectMenuOpen === true && JSON.stringify(parsed.projectMenuItems) === JSON.stringify(['打开项目会话记录文件夹', '打开文件夹', '编辑项目', '置顶项目', '归档项目', '复制', '危险操作']) && parsed.projectMenuClosed === true, JSON.stringify(parsed.projectMenuItems))
  check('项目菜单二级子菜单：复制 ▸ 名称/路径、危险操作 ▸ 删除项目', JSON.stringify(parsed.projectSubCopy) === JSON.stringify(['复制项目名称', '复制项目路径']) && JSON.stringify(parsed.projectSubDanger) === JSON.stringify(['删除项目']), JSON.stringify({ copy: parsed.projectSubCopy, danger: parsed.projectSubDanger }))
  check('删除项目确认对话框（PI 文案 + 不删磁盘文件夹 + Esc 关闭）', typeof parsed.projectDeleteDialog === 'string' && /删除项目/.test(parsed.projectDeleteDialog) && /此操作无法撤销/.test(parsed.projectDeleteDialog) && /个会话及其对话记录将被永久删除/.test(parsed.projectDeleteDialog) && /磁盘上的文件夹不会被删除/.test(parsed.projectDeleteDialog) && JSON.stringify(parsed.projectDeleteButtons) === JSON.stringify(['取消', '删除项目']) && parsed.projectDeleteDialogClosed === true, JSON.stringify({ buttons: parsed.projectDeleteButtons, dialog: (parsed.projectDeleteDialog || '').slice(0, 60) }))
  check('编辑项目对话框（显示名称 + 项目文件夹 + 保存更改）', !!parsed.projectEditDialog && parsed.projectEditDialog.title === '编辑项目' && parsed.projectEditDialog.path.length > 0 && parsed.projectEditDialog.value.length > 0 && JSON.stringify(parsed.projectEditDialog.buttons) === JSON.stringify(['取消', '保存更改']) && parsed.projectEditDialogClosed === true, JSON.stringify(parsed.projectEditDialog))
  const cycle = parsed.themeCycle || []
  const order = ['auto', 'dark', 'light']
  const startIdx = order.indexOf((parsed.settingsBefore || {}).theme)
  const expect = [1, 2, 3].map((k) => order[(startIdx + k) % 3])
  check('主题三轮循环 auto→dark→light→auto', cycle.length === 3 && cycle[0].setting === expect[0] && cycle[1].setting === expect[1] && cycle[2].setting === expect[2], JSON.stringify(cycle.map((c) => `${c.setting}:${c.dataTheme}`)))
  check('浅色主题切换了背景色', cycle.length === 3 && cycle[1].bg !== cycle[0].bg, `${cycle[0]?.bg} -> ${cycle[1]?.bg}`)
  check('窗口边框分隔线（1px 实线、覆盖整个视口、不吃事件、置顶）', !!parsed.windowBorder && parseFloat(parsed.windowBorder.width) > 0 && parseFloat(parsed.windowBorder.width) <= 1.5 && parsed.windowBorder.style === 'solid' && parsed.windowBorder.color !== 'rgba(0, 0, 0, 0)' && parsed.windowBorder.pointerEvents === 'none' && Number(parsed.windowBorder.zIndex) >= 200 && parsed.windowBorder.covers === true, JSON.stringify(parsed.windowBorder))
  check('窗口边框颜色随主题变化（深 / 浅两套）', cycle.length === 3 && !!cycle[0].windowBorder && !!cycle[1].windowBorder && cycle[0].windowBorder !== cycle[1].windowBorder, JSON.stringify((cycle || []).map((c) => c.windowBorder)))
  check('主题设置可持久化读回', parsed.themeRestored === (parsed.settingsBefore || {}).theme, `${parsed.themeRestored}`)
  check('侧栏底栏含 诊断/主题/通知/关闭到托盘/版本', parsed.hasFoot && (parsed.footButtons || []).length === 4 && /^v\d/.test(parsed.version || ''), `${JSON.stringify(parsed.footButtons)} ${parsed.version}`)
  check('诊断中心可打开、列 4 个 tab 与 4 个动作', parsed.diagOpen && parsed.diagRole === 'dialog' && (parsed.diagTabs || []).length === 4 && (parsed.diagActions || []).length === 4, JSON.stringify(parsed.diagTabs))
  check('诊断中心「预检」页展示环境预检', (parsed.diagTabs || []).some((t) => t.startsWith('预检')) && /设置文件/.test(parsed.diagPreflightKv || ''), (parsed.diagPreflightKv || '').slice(0, 60))
  check('诊断快照含 Electron/设置路径', /Electron/.test(parsed.diagKv || '') && /settings\.json/.test(parsed.diagKv || ''), (parsed.diagKv || '').slice(0, 80))
  check('诊断中心 Esc 关闭', parsed.diagClosedByEsc === true)
  check('Ctrl+D 打开诊断中心（Esc 关闭）', parsed.diagOpenByShortcut === true && parsed.diagToggledOff === true)
  check('Ctrl+L 聚焦输入框', parsed.focusedTag === 'TEXTAREA', String(parsed.focusedTag))
  check('设置浮窗：左导航 7 个分类 + role=dialog + Esc 关闭', parsed.hasSettingsBtn === true && parsed.settingsOpen === true && parsed.settingsRole === 'dialog' && JSON.stringify(parsed.settingsTabs) === JSON.stringify(['通用', '对话', '侧栏与项目', '快捷键', '模型与供应商', '路径与数据', '关于']) && parsed.settingsClosedByEsc === true, JSON.stringify(parsed.settingsTabs))
  check('设置开关即时生效并持久化（通用 tab 的关闭到托盘）', parsed.settingsToggle && parsed.settingsToggle.before !== parsed.settingsToggle.after && parsed.settingsToggle.restored === parsed.settingsToggle.before, JSON.stringify(parsed.settingsToggle))
  check('设置内容：快捷键表 + 关于页版本信息', (parsed.settingsShortcuts || 0) >= 6 && /CC Go/.test(parsed.settingsAbout || '') && /Electron/.test(parsed.settingsAbout || ''), JSON.stringify({ shortcuts: parsed.settingsShortcuts, about: (parsed.settingsAbout || '').slice(0, 80) }))
  check('设置 → 路径与数据：「已删除的会话」恢复入口（刷新 / 打开备份目录 + 列表或空态）', parsed.deletedSessionsOpen === true && parsed.deletedSessionsLabel === '已删除的会话' && JSON.stringify(parsed.deletedSessionsButtons || []) === JSON.stringify(['刷新', '打开备份目录']) && ((parsed.deletedSessionRows || 0) > 0 ? /删除于|已在会话列表里/.test(parsed.deletedSessionsText || '') : /暂无可恢复的备份。|正在读取备份…/.test(parsed.deletedSessionsText || '')), JSON.stringify({ label: parsed.deletedSessionsLabel, buttons: parsed.deletedSessionsButtons, rows: parsed.deletedSessionRows, text: (parsed.deletedSessionsText || '').slice(0, 80) }))
  check('Ctrl+, 打开设置浮窗（Esc 关闭）', parsed.settingsOpenByShortcut === true && parsed.settingsToggledOff === true)
  check('通知开关可切换并持久化', parsed.notifToggle && parsed.notifToggle.before !== parsed.notifToggle.after && parsed.notifToggle.persisted === (parsed.notifToggle.after === 'true') && parsed.notifRestored === (parsed.notifToggle.before === 'true'), JSON.stringify(parsed.notifToggle))
  check('关闭到托盘开关可切换并持久化', parsed.trayToggle && parsed.trayToggle.before !== parsed.trayToggle.after && parsed.trayToggle.persisted === (parsed.trayToggle.after === 'true') && parsed.trayRestored === (parsed.trayToggle.before === 'true'), JSON.stringify(parsed.trayToggle))
  check('消息行启用 content-visibility', parsed.contentVisibility === 'auto', String(parsed.contentVisibility))
  check('对话区：无右栏/无工具栏/无消息标签', parsed.noChatToolbar === true && parsed.noSidePanel === true && parsed.layoutChildren === 2 && parsed.rows && parsed.rows.tag === 0, JSON.stringify({ noToolbar: parsed.noChatToolbar, noSide: parsed.noSidePanel, layout: parsed.layoutChildren, rows: parsed.rows }))
  check('对话流限宽 760px（PI-Desktop 内容列宽）且居中', parsed.threadMaxWidth === '760px' && parsed.threadWidth <= 760 && Math.abs(parsed.threadLeftGap - parsed.threadRightGap) <= 2, `${parsed.threadWidth}px / gaps ${parsed.threadLeftGap}:${parsed.threadRightGap}`)
  check('输入壳限宽 768px、无原生下拉 + 发送按钮', parsed.composerMaxWidth === '768px' && parsed.composerWidth <= 768 && parsed.composerSelects === 0 && parsed.hasSendBtn === true, `${parsed.composerWidth}px / selects ${parsed.composerSelects}`)
  check('会话消息渲染：用户气泡右对齐 + 无标签', parsed.rows && parsed.rows.tag === 0 && parsed.rows.user + parsed.rows.assistant + parsed.rows.tool > 0 && (!parsed.bubble || (parsed.bubble.rightGap <= 4 && /^18px/.test(parsed.bubble.radius))), JSON.stringify({ rows: parsed.rows, bubble: parsed.bubble }))
  check('工具卡片单行摘要（圆角 12px、头部 ≤ 40px）', !parsed.toolCard || (parsed.toolCard.radius === '12px' && parsed.toolCard.headHeight !== null && parsed.toolCard.headHeight <= 40), JSON.stringify(parsed.toolCard))
  const md = parsed.md || {}
  check('助手消息渲染 Markdown（.md 块、无源码围栏/标题泄漏）', md.blocks > 0 && md.rawFence === false && md.rawHeading === false && md.paras + md.headings > 0, JSON.stringify({ blocks: md.blocks, paras: md.paras, headings: md.headings, rawFence: md.rawFence, rawHeading: md.rawHeading }))
  if (parsed.codeBlockFound === true) {
    check('Markdown 结构：列表 + 代码块 + hljs 高亮 + 代码头', md.lists > 0 && md.codeBlocks > 0 && md.hljs > 0 && typeof md.codeHead === 'string' && md.codeHead.length > 0, JSON.stringify({ lists: md.lists, codeBlocks: md.codeBlocks, hljs: md.hljs, codeHead: md.codeHead }))
  } else {
    skip('Markdown 结构：列表 + 代码块 + hljs 高亮 + 代码头', '本机没有带代码块的会话')
  }
  check('用户气泡保持纯文本（不渲染 Markdown）', md.userBubbleHasMd === false)
  check('Ctrl+N 新建会话清空消息', /开始新的对话|还没有消息/.test(parsed.emptyHeadingAfterNew || ''), String(parsed.emptyHeadingAfterNew))
  const stbInfo = parsed.sessionToolbar || {}
  check(
    '会话顶栏快捷操作：权限模式 + 9 个图标按钮、位于消息区上方',
    stbInfo.role === 'toolbar' &&
      stbInfo.ariaLabel === '会话快捷操作' &&
      JSON.stringify(stbInfo.buttons) === JSON.stringify(['导出 HTML', '置顶会话', '打开会话记录文件', '重命名会话', '从此处分叉', '归档会话', '压缩上下文', '设置 (Ctrl+,)', '删除会话']) &&
      String(stbInfo.mode || '').length > 0 &&
      stbInfo.inChat === true &&
      stbInfo.aboveMessages === true,
    JSON.stringify(stbInfo)
  )
  const math = parsed.math || {}
  check('KaTeX 样式已生效（.katex 用 KaTeX_Main、.katex-display 为块级）', /KaTeX_Main/.test(math.katexFontFamily || '') && math.katexDisplay === 'block', JSON.stringify({ family: math.katexFontFamily, display: math.katexDisplay }))
  check('KaTeX 字体可在页面内加载（CSP / 打包路径可达）', math.katexFaces > 0 && math.katexFontsLoaded > 0, JSON.stringify({ faces: math.katexFaces, loaded: math.katexFontsLoaded }))
  const m57 = parsed.m57 || {}
  check('输入框改用 PI 风格芯片（模型+推理等级 / 权限，无原生 select）', m57.hasStage === true && m57.toolbarSelects === 0 && !!m57.modelChip && (m57.modelChip.model || '').length > 0 && /^[低中高极最]/.test(m57.modelChip.level || '') && !!m57.permChip && m57.permChip.dot === true, JSON.stringify({ chip: m57.modelChip, perm: m57.permChip, selects: m57.toolbarSelects }))
  check('模型+推理等级面板：筛选框 + 分组列表 + 勾选 + 点击外部关闭', !!m57.modelMenu && m57.modelMenu.open === true && m57.modelMenu.search === true && (m57.modelMenu.groups || []).length >= 1 && m57.modelMenu.options >= 1 && m57.modelMenu.checked === 1 && m57.modelMenuClosed === true, JSON.stringify(m57.modelMenu))
  check('模型面板：点选模型后保持打开（Esc 关闭），点外部再关闭', !!m57.modelPickKeepsOpen && m57.modelPickKeepsOpen.picked === true && m57.modelPickKeepsOpen.open === true && m57.modelPickKeepsOpen.checked === 1 && m57.modelMenuEscClosed === true && m57.modelMenuReopened === true && m57.modelMenuClosed === true, JSON.stringify({ pick: m57.modelPickKeepsOpen, esc: m57.modelMenuEscClosed, reopened: m57.modelMenuReopened, outside: m57.modelMenuClosed }))
  check('思考强度滑块 5 档（低/中/高/极高/最高）', !!m57.modelMenu && m57.modelMenu.reasoningLabel === '思考强度' && JSON.stringify(m57.modelMenu.ticks) === JSON.stringify(['低', '中', '高', '极高', '最高']) && !!m57.modelMenu.range && m57.modelMenu.range.label === '思考强度' && Number(m57.modelMenu.range.max) >= 2 && !!m57.modelMenu.activeTick, JSON.stringify({ ticks: m57.modelMenu && m57.modelMenu.ticks, range: m57.modelMenu && m57.modelMenu.range, active: m57.modelMenu && m57.modelMenu.activeTick }))
  check('权限芯片菜单：6 种模式 + 当前项勾选 + 关闭', !!m57.permMenu && m57.permMenu.open === true && (m57.permMenu.options || []).length === 6 && m57.permMenu.checked === 1 && m57.permMenuClosed === true, JSON.stringify(m57.permMenu))
  check('打开历史会话：状态行恢复上次用量（有数据才显示、占比不超过 100%）', m57.statusline === false || (typeof m57.contextText === 'string' && /tokens/.test(m57.contextText) && (m57.contextRing === '—' || /^\d{1,3}%$/.test(m57.contextRing))), JSON.stringify({ statusline: m57.statusline, ring: m57.contextRing, text: m57.contextText }))
  check('新会话（无用量数据）隐藏状态行', parsed.statuslineAfterNew === false, JSON.stringify(parsed.statuslineAfterNew))
  check('输入建议改由 Claude Code 自带提示：无本地历史提词（无事件时无占位建议 / 幽灵补全）', !!m57.noLocalSuggestion && m57.noLocalSuggestion.placeholderSuggestion === false && m57.noLocalSuggestion.ghost === false && (m57.noLocalSuggestion.placeholder || '').length > 0, JSON.stringify(m57.noLocalSuggestion))
  check('运行中占位文案已去过渡态（源码层）', (() => { try { const appSrc = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'src', 'App.tsx'), 'utf8'); const partSrc = fs.readFileSync(path.join(ROOT, 'scripts', '..', 'src', 'renderer', 'src', 'i18n', 'parts', 'app.ts'), 'utf8'); return !/正在测量/.test(appSrc) && !/正在测量/.test(partSrc) && /runtimeHintParts\s*\(/.test(appSrc) } catch { return false } })())
  const m58 = parsed.m58 || {}
  if (!m58.hover) {
    skip('悬停用量胶囊：进入 100ms 后展开、离开 140ms 宽限后收起', '历史会话没有 .turn-usage-capsule')
    skip('用量浮层：点击钉住后移开仍展开、Esc 收起', '历史会话没有 .turn-usage-capsule')
  } else {
    const h = m58.hover
    check('悬停用量胶囊：进入 100ms 后展开、离开 140ms 宽限后收起', h.at60 === false && h.at200 === true && h.leave70 === true && h.leave260 === false, JSON.stringify(h))
    check('用量浮层：点击钉住后移开仍展开、Esc 收起', h.pinnedOpen === true && h.pinned === 'true' && h.escClosed === true, JSON.stringify({ pinnedOpen: h.pinnedOpen, pinned: h.pinned, escClosed: h.escClosed }))
  }
  if (!m58.thinking) {
    skip('思考行尾部摘录：summary 含 .thinking-excerpt 且有字 + 「思考 · N 字」标签', '历史会话没有 details.thinking')
  } else {
    const t = m58.thinking
    check('思考行尾部摘录：summary 含 .thinking-excerpt 且有字 + 「思考 · N 字」标签', t.hasSummary === true && t.hasExcerpt === true && t.excerptLen > 0 && /^思考 · \d+ 字$/.test(t.label || ''), JSON.stringify(t))
  }
  if (!m58.scopes) {
    skip('状态行三档统计：最近请求 / 本轮 / 全会话，默认选中本轮', '历史会话没有 .context-inspector-trigger')
    skip('状态行三档统计：全会话不回填耗时/生成速度，最近请求有上下文占用，切换不改上下文容量', '历史会话没有 .context-inspector-trigger')
  } else {
    const s = m58.scopes
    const sessionNames = (s.session && s.session.names) || []
    const lastRequestNames = (s.lastRequest && s.lastRequest.names) || []
    check('状态行三档统计：最近请求 / 本轮 / 全会话，默认选中本轮', s.present === true && s.open === true && JSON.stringify(s.tabs) === JSON.stringify(['最近请求', '本轮', '全会话']) && s.defaultActive === '本轮', JSON.stringify({ tabs: s.tabs, active: s.defaultActive }))
    check('状态行三档统计：全会话不回填耗时/生成速度，最近请求有上下文占用，切换不改上下文容量', sessionNames.length > 0 && !sessionNames.some((n) => n === '耗时' || n === '生成速度') && lastRequestNames.includes('上下文占用') && s.headingOpen.length > 0 && s.headingOpen === s.headingSession && s.headingOpen === s.headingLastRequest && s.closed === true, JSON.stringify({ session: sessionNames, lastRequest: lastRequestNames, heading: [s.headingOpen, s.headingSession, s.headingLastRequest], closed: s.closed }))
  }
  if (!m58.thinkingSwitch) {
    skip('「显示思考过程」开关：关闭隐藏已完成思考行，切回恢复', '当前会话没有已完成的 details.thinking（初始数量为 0）')
  } else {
    const d = m58.thinkingSwitch
    check('「显示思考过程」开关：关闭隐藏已完成思考行，切回恢复', d.initialCount > 0 && d.initialChecked === 'true' && d.afterOffChecked === 'false' && d.afterOffCount === 0 && d.afterOnChecked === 'true' && d.afterOnCount === d.initialCount && d.restored === true && d.closed === true, JSON.stringify(d))
  }
  check('应用设置不再保存本地提词 promptHistory', (() => { try { const f = path.join(process.env.APPDATA || '', 'cc-go', 'settings.json'); if (!fs.existsSync(f)) return true; return !Object.prototype.hasOwnProperty.call(JSON.parse(fs.readFileSync(f, 'utf8')), 'promptHistory') } catch { return true } })())
  const m59 = parsed.m59 || {}
  const m59Names = [
    '批量管理：进入后出现操作条、行首出现勾选框（kebab 隐藏）',
    '批量管理：全选后计数/分项正确，全选按钮变「取消全选」',
    '批量管理：点「取消全选」回到「已选 0 项」、无分项且按钮变回「全选」',
    '批量管理：取消选择回到「已选 0 项」',
    '批量管理：点项目行切换选中态（☐ → ☑，aria-pressed 同步）',
    '批量管理：退出后操作条消失、kebab 恢复'
  ]
  if (!parsed.m59 || m59.skipped) {
    const reason59 = m59.reason || '报告缺少 m59（未进入批量管理）'
    for (const n of m59Names) skip(n, reason59)
  } else {
    check(m59Names[0], m59.bulkModeEntered === true && m59.checks > 0 && m59.projectKebab === 0 && m59.sessionKebab === 0, JSON.stringify({ entered: m59.bulkModeEntered, checks: m59.checks, projectChecks: m59.projectChecks, sessionChecks: m59.sessionChecks, projectKebab: m59.projectKebab, sessionKebab: m59.sessionKebab, initialCount: m59.initialCount }))
    const nm59 = /^已选 (\d+) 项$/.exec(m59.selectAllCount || '')
    check(m59Names[1], !!nm59 && Number(nm59[1]) > 0 && /项目/.test(m59.selectAllSplit || '') && /会话/.test(m59.selectAllSplit || '') && m59.selectedRows === m59.checks && m59.selectAllBtnText === '取消全选', JSON.stringify({ count: m59.selectAllCount, split: m59.selectAllSplit, selectedRows: m59.selectedRows, checks: m59.checks, pressedTrue: m59.pressedTrue, pressedTrueSelector: m59.pressedTrueSelector, btn: m59.selectAllBtnText }))
    check(m59Names[2], m59.toggleClearClicked === true && m59.countAfterToggleClear === '已选 0 项' && m59.splitAfterToggleClear === 0 && m59.selectedRowsAfterToggleClear === 0 && m59.pressedTrueAfterToggleClear === 0 && m59.toggleBtnTextAfter === '全选', JSON.stringify({ clicked: m59.toggleClearClicked, count: m59.countAfterToggleClear, split: m59.splitAfterToggleClear, selectedRows: m59.selectedRowsAfterToggleClear, pressedTrue: m59.pressedTrueAfterToggleClear, btn: m59.toggleBtnTextAfter }))
    check(m59Names[3], m59.countAfterClear === '已选 0 项', JSON.stringify({ countAfterClear: m59.countAfterClear }))
    check(m59Names[4], m59.hasFirstProject === true && m59.firstProjectCheckBefore === '☐' && m59.firstProjectSelected === true && m59.firstProjectPressed === 'true' && m59.firstProjectCheck === '☑' && m59.firstProjectDeselected === true && m59.firstProjectPressedAfter === 'false' && m59.firstProjectCheckAfter === '☐', JSON.stringify({ before: m59.firstProjectCheckBefore, selected: m59.firstProjectSelected, pressed: m59.firstProjectPressed, check: m59.firstProjectCheck, deselected: m59.firstProjectDeselected, pressedAfter: m59.firstProjectPressedAfter, checkAfter: m59.firstProjectCheckAfter }))
    check(m59Names[5], m59.bulkModeExited === true && m59.kebabBack === true, JSON.stringify({ bulkModeExited: m59.bulkModeExited, kebabBack: m59.kebabBack, exitBtnFound: m59.exitBtnFound }))
  }
  const m60 = parsed.m60 || {}
  const m60Names = [
    '压缩边界行：上下文已压缩 + 手动/自动 + N → M tokens + 释放 + 耗时',
    '压缩摘要默认折叠：aria-expanded=false、显示「展开摘要」、正文未挂载',
    '压缩摘要点开：aria-expanded=true、显示「收起摘要」、正文非空且渲染 Markdown',
    '压缩摘要再点收起：正文卸载、aria-expanded 回到 false'
  ]
  if (!parsed.m60 || m60.skipped) {
    const reason60 = m60.reason || m60.error || '报告缺少 m60（未找到压缩记录）'
    for (const n of m60Names) skip(n, reason60)
  } else {
    // 名称/文案与数值都按通用正则断言（别写死 387,736 这一组数字：换台机器/换条会话数据就会变）
    check(m60Names[0], !m60.error && /上下文已压缩/.test(m60.boundaryText || '') && /(手动|自动)/.test(m60.boundaryText || '') && /[\d,]+ → [\d,]+ tokens/.test(m60.boundaryText || '') && /释放 [\d,]+ tokens/.test(m60.boundaryText || '') && /\d+(\.\d+)? 秒/.test(m60.boundaryText || ''), JSON.stringify({ boundary: m60.boundaryText, error: m60.error }))
    check(m60Names[1], !m60.error && m60.hasToggle === true && m60.title === '压缩摘要' && /^\d+ 字$/.test(m60.meta || '') && m60.expandedBefore === 'false' && m60.actionBefore === '展开摘要' && m60.bodyBefore === false, JSON.stringify({ title: m60.title, meta: m60.meta, expanded: m60.expandedBefore, action: m60.actionBefore, body: m60.bodyBefore, error: m60.error }))
    check(m60Names[2], !m60.error && m60.expandedAfter === 'true' && m60.actionAfter === '收起摘要' && m60.bodyAfter === true && m60.bodyLen > 0 && m60.bodyHasMd === true, JSON.stringify({ expanded: m60.expandedAfter, action: m60.actionAfter, body: m60.bodyAfter, len: m60.bodyLen, md: m60.bodyHasMd, error: m60.error }))
    check(m60Names[3], !m60.error && m60.expandedAgain === 'false' && m60.bodyAgain === false, JSON.stringify({ expanded: m60.expandedAgain, body: m60.bodyAgain, error: m60.error }))
  }
  const m61 = parsed.m61 || {}
  const m61Names = [
    '分叉会话在侧栏缩进（.fork-child + --fork-depth + ↳ 标记 + 提示含「分叉自」）',
    '分叉会话紧跟父会话（前一个同级根会话标题与「分叉自」一致）',
    '打开分叉会话：聊天区顶部有「← 来源」导航'
  ]
  if (!parsed.m61 || m61.skipped) {
    const reason61 = m61.reason || m61.error || '报告缺少 m61（当前数据没有 fork 会话）'
    for (const n of m61Names) skip(n, reason61)
  } else {
    check(m61Names[0], !m61.error && m61.found === true && /^\d+$/.test(m61.depthVar || '') && Number(m61.depthVar) >= 1 && m61.marginLeft > 0 && m61.hasMark === true && m61.mainTitle.includes('分叉'), JSON.stringify({ depth: m61.depthVar, marginLeft: m61.marginLeft, mark: m61.markText, title: m61.mainTitle.slice(0, 80), error: m61.error }))
    check(m61Names[1], !m61.error && m61.prevIsSession === true && !!m61.parentTitleMatch && m61.prevTitle.includes(m61.parentTitleMatch), JSON.stringify({ depth: m61.depthVar, prev: m61.prevTitle, parent: m61.parentTitleMatch, error: m61.error }))
    check(m61Names[2], !m61.error && m61.opened === true && m61.hasSourceLink === true, JSON.stringify({ opened: m61.opened, nav: m61.branchNav, error: m61.error }))
  }
} else {
  check('DOM 自检可执行', false, JSON.stringify(parsed))
}

const stderrLines = errBuf.split(/\r?\n/).filter(Boolean)
const suspicious = stderrLines.filter((l) => /uncaught|TypeError|ReferenceError|SyntaxError|Unable to load preload|Error invoking remote method/i.test(l))

let failed = 0
for (const c of checks) {
  if (c.skipped) {
    console.log(`  – 跳过 ${c.name}${c.extra ? ` — ${c.extra}` : ''}`)
    continue
  }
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
