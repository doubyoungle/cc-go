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

// M5.7：输入建议自检需要 promptHistory —— 先备份 settings.json 并写入两条历史，退出前还原
const settingsFile = path.join(
  process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming'),
  'cc-desktop',
  'settings.json'
)
const seededHistory = ['M5.7 建议自检：请总结当前仓库结构', 'M5.7 建议自检：另一个候选']
let settingsBackup = null
try {
  if (fs.existsSync(settingsFile)) {
    settingsBackup = fs.readFileSync(settingsFile, 'utf8')
    const obj = JSON.parse(settingsBackup)
    obj.promptHistory = seededHistory
    fs.writeFileSync(settingsFile, JSON.stringify(obj, null, 2))
  } else {
    fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
    fs.writeFileSync(settingsFile, JSON.stringify({ promptHistory: seededHistory }, null, 2))
  }
} catch {
  /* 设置文件不可写时跳过；建议相关断言会失败并给出提示 */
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
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await sleep(150);
    out.settingsClosedByEsc = !document.querySelector('.settings-dialog');
  }
  // Ctrl+, 打开再关
  key(',', { ctrlKey: true });
  await sleep(250);
  out.settingsOpenByShortcut = !!document.querySelector('.settings-dialog');
  key(',', { ctrlKey: true });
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
  const thread = document.querySelector('.thread');
  out.threadMaxWidth = thread ? getComputedStyle(thread).maxWidth : null;
  const clickSession = async (i) => {
    const el = document.querySelectorAll('.session-main')[i];
    if (!el) return false;
    el.click();
    for (let k = 0; k < 40 && !document.querySelector('.row'); k++) await sleep(150);
    await sleep(400);
    return true;
  };
  if (document.querySelector('.session-main')) {
    await clickSession(0);
    // 代码块 / KaTeX 断言依赖具体会话内容：当前会话没有代码块时，换到含代码块的会话
    for (let i = 1; i < 12 && !document.querySelector('.code-block'); i++) {
      if (!(await clickSession(i))) break;
    }
  }
  if (thread) {
    const r = thread.getBoundingClientRect();
    const parent = thread.parentElement;
    const pLeft = parent.getBoundingClientRect().left;
    out.threadWidth = Math.round(r.width);
    out.threadLeftGap = Math.round(r.left - pLeft);
    // 用 clientWidth 排除滚动条占位（scrollbar-gutter），测的是内容区居中
    out.threadRightGap = Math.round(pLeft + parent.clientWidth - r.right);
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
  const permChip = document.querySelector('.composer-permission-chip');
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

  const permChip2 = document.querySelector('.composer-permission-chip');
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

  const sl = document.querySelector('.composer-statusline');
  m57.statusline = sl
    ? {
        ring: !!sl.querySelector('.context-inspector-ring'),
        percent: (sl.querySelector('.context-inspector-ring-value') || {}).textContent || null,
        text: sl.textContent.trim(),
        hasCtx: /上下文/.test(sl.textContent),
        hasRate: /生成速度/.test(sl.textContent)
      }
    : null;
  const slBtn = sl ? sl.querySelector('.context-inspector-trigger') : null;
  if (slBtn) {
    slBtn.click();
    await sleep(300);
  }
  m57.usagePopover = {
    open: !!document.querySelector('.context-inspector-popover'),
    text: (document.querySelector('.context-inspector-popover') || {}).textContent || ''
  };
  document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
  await sleep(250);
  m57.usagePopoverClosed = !document.querySelector('.context-inspector-popover');

  // 输入建议（promptHistory 由自检脚本预置，跑完还原）
  const typeInto = async (value) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, value);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await sleep(220);
  };
  const press = async (k) => {
    ta.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    await sleep(220);
  };
  ta.focus();
  await sleep(200);
  m57.placeholderSuggestion = {
    visible: !!document.querySelector('.composer-placeholder-suggestion'),
    text: (document.querySelector('.composer-suggestion-text') || {}).textContent || '',
    hint: (document.querySelector('.composer-suggestion-hint') || {}).textContent || '',
    position: (document.querySelector('.composer-suggestion-position') || {}).textContent || ''
  };
  await press('ArrowDown');
  m57.placeholderCycled = (document.querySelector('.composer-suggestion-position') || {}).textContent || '';
  await typeInto('M5.7');
  m57.ghost = {
    visible: !!document.querySelector('.composer-ghost'),
    typed: (document.querySelector('.composer-ghost-typed') || {}).textContent || '',
    rest: (document.querySelector('.composer-ghost-rest') || {}).textContent || ''
  };
  ta.setSelectionRange(ta.value.length, ta.value.length);
  await press('ArrowRight');
  m57.afterArrowRight = ta.value;
  await typeInto('');
  await typeInto('M5.7');
  await press('Tab');
  m57.afterTab = ta.value;
  await typeInto('');
  await typeInto('M5.7');
  await press('Escape');
  m57.afterEsc = { value: ta.value, ghost: !!document.querySelector('.composer-ghost') };
  await typeInto('');
  await typeInto('M5.7');
  m57.afterEscRetype = { value: ta.value, ghost: !!document.querySelector('.composer-ghost') };
  await typeInto('');
  out.m57 = m57;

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
  check('标题栏按钮包含 诊断/主题/设置', (parsed.titleBtns || []).length === 3 && (parsed.titleBtns || []).some((t) => t.startsWith('设置')), JSON.stringify(parsed.titleBtns))
  check('Ctrl+B 折叠/展开侧栏', String(parsed.collapsedClass).includes('sidebar-collapsed') && parsed.sidebarDisplay === 'none' && !String(parsed.restoredClass).includes('sidebar-collapsed'))
  check('侧栏项目/会话可展开', parsed.projectCount > 0 && parsed.sessionCount > 0, `${parsed.projectCount} 项目 / ${parsed.sessionCount} 会话`)
  check('会话右键菜单与 Esc 关闭', parsed.menuOpen && parsed.menuClosed && (parsed.menuItems || []).includes('从此处分叉'), JSON.stringify(parsed.menuItems))
  check('项目右键菜单项与 PI-Desktop 一致（打开文件夹/编辑项目/置顶/归档/复制/危险操作）', parsed.projectMenuOpen === true && JSON.stringify(parsed.projectMenuItems) === JSON.stringify(['打开文件夹', '编辑项目', '置顶项目', '归档项目', '复制', '危险操作']) && parsed.projectMenuClosed === true, JSON.stringify(parsed.projectMenuItems))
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
  check('Ctrl+D 开关诊断中心', parsed.diagOpenByShortcut === true && parsed.diagToggledOff === true)
  check('Ctrl+K 聚焦输入框', parsed.focusedTag === 'TEXTAREA', String(parsed.focusedTag))
  check('设置浮窗：左导航 7 个分类 + role=dialog + Esc 关闭', parsed.hasSettingsBtn === true && parsed.settingsOpen === true && parsed.settingsRole === 'dialog' && JSON.stringify(parsed.settingsTabs) === JSON.stringify(['通用', '对话', '侧栏与项目', '快捷键', '模型与供应商', '路径与数据', '关于']) && parsed.settingsClosedByEsc === true, JSON.stringify(parsed.settingsTabs))
  check('设置开关即时生效并持久化（通用 tab 的关闭到托盘）', parsed.settingsToggle && parsed.settingsToggle.before !== parsed.settingsToggle.after && parsed.settingsToggle.restored === parsed.settingsToggle.before, JSON.stringify(parsed.settingsToggle))
  check('设置内容：快捷键表 + 关于页版本信息', (parsed.settingsShortcuts || 0) >= 6 && /CC Desktop/.test(parsed.settingsAbout || '') && /Electron/.test(parsed.settingsAbout || ''), JSON.stringify({ shortcuts: parsed.settingsShortcuts, about: (parsed.settingsAbout || '').slice(0, 80) }))
  check('Ctrl+, 开关设置浮窗', parsed.settingsOpenByShortcut === true && parsed.settingsToggledOff === true)
  check('通知开关可切换并持久化', parsed.notifToggle && parsed.notifToggle.before !== parsed.notifToggle.after && parsed.notifToggle.persisted === (parsed.notifToggle.after === 'true') && parsed.notifRestored === (parsed.notifToggle.before === 'true'), JSON.stringify(parsed.notifToggle))
  check('关闭到托盘开关可切换并持久化', parsed.trayToggle && parsed.trayToggle.before !== parsed.trayToggle.after && parsed.trayToggle.persisted === (parsed.trayToggle.after === 'true') && parsed.trayRestored === (parsed.trayToggle.before === 'true'), JSON.stringify(parsed.trayToggle))
  check('消息行启用 content-visibility', parsed.contentVisibility === 'auto', String(parsed.contentVisibility))
  check('对话区：无右栏/无工具栏/无消息标签', parsed.noChatToolbar === true && parsed.noSidePanel === true && parsed.layoutChildren === 2 && parsed.rows && parsed.rows.tag === 0, JSON.stringify({ noToolbar: parsed.noChatToolbar, noSide: parsed.noSidePanel, layout: parsed.layoutChildren, rows: parsed.rows }))
  check('对话流限宽 820px 且居中', parsed.threadMaxWidth === '820px' && parsed.threadWidth <= 820 && Math.abs(parsed.threadLeftGap - parsed.threadRightGap) <= 2, `${parsed.threadWidth}px / gaps ${parsed.threadLeftGap}:${parsed.threadRightGap}`)
  check('输入壳限宽 768px、无原生下拉 + 发送按钮', parsed.composerMaxWidth === '768px' && parsed.composerWidth <= 768 && parsed.composerSelects === 0 && parsed.hasSendBtn === true, `${parsed.composerWidth}px / selects ${parsed.composerSelects}`)
  check('会话消息渲染：用户气泡右对齐 + 无标签', parsed.rows && parsed.rows.tag === 0 && parsed.rows.user + parsed.rows.assistant + parsed.rows.tool > 0 && (!parsed.bubble || (parsed.bubble.rightGap <= 4 && /^18px/.test(parsed.bubble.radius))), JSON.stringify({ rows: parsed.rows, bubble: parsed.bubble }))
  check('工具卡片单行摘要（圆角 12px、头部 ≤ 40px）', !parsed.toolCard || (parsed.toolCard.radius === '12px' && parsed.toolCard.headHeight !== null && parsed.toolCard.headHeight <= 40), JSON.stringify(parsed.toolCard))
  const md = parsed.md || {}
  check('助手消息渲染 Markdown（.md 块、无源码围栏/标题泄漏）', md.blocks > 0 && md.rawFence === false && md.rawHeading === false && md.paras + md.headings > 0, JSON.stringify({ blocks: md.blocks, paras: md.paras, headings: md.headings, rawFence: md.rawFence, rawHeading: md.rawHeading }))
  check('Markdown 结构：列表 + 代码块 + hljs 高亮 + 代码头', md.lists > 0 && md.codeBlocks > 0 && md.hljs > 0 && typeof md.codeHead === 'string' && md.codeHead.length > 0, JSON.stringify({ lists: md.lists, codeBlocks: md.codeBlocks, hljs: md.hljs, codeHead: md.codeHead }))
  check('用户气泡保持纯文本（不渲染 Markdown）', md.userBubbleHasMd === false)
  check('Ctrl+N 新建会话清空消息', /开始新的对话|还没有消息/.test(parsed.emptyHeadingAfterNew || ''), String(parsed.emptyHeadingAfterNew))
  const math = parsed.math || {}
  check('KaTeX 样式已生效（.katex 用 KaTeX_Main、.katex-display 为块级）', /KaTeX_Main/.test(math.katexFontFamily || '') && math.katexDisplay === 'block', JSON.stringify({ family: math.katexFontFamily, display: math.katexDisplay }))
  check('KaTeX 字体可在页面内加载（CSP / 打包路径可达）', math.katexFaces > 0 && math.katexFontsLoaded > 0, JSON.stringify({ faces: math.katexFaces, loaded: math.katexFontsLoaded }))
  const m57 = parsed.m57 || {}
  check('输入框改用 PI 风格芯片（模型+推理等级 / 权限，无原生 select）', m57.hasStage === true && m57.toolbarSelects === 0 && !!m57.modelChip && (m57.modelChip.model || '').length > 0 && /^[低中高极最]/.test(m57.modelChip.level || '') && !!m57.permChip && m57.permChip.dot === true, JSON.stringify({ chip: m57.modelChip, perm: m57.permChip, selects: m57.toolbarSelects }))
  check('模型+推理等级面板：筛选框 + 分组列表 + 勾选 + 点击外部关闭', !!m57.modelMenu && m57.modelMenu.open === true && m57.modelMenu.search === true && (m57.modelMenu.groups || []).length >= 1 && m57.modelMenu.options >= 1 && m57.modelMenu.checked === 1 && m57.modelMenuClosed === true, JSON.stringify(m57.modelMenu))
  check('模型面板：点选模型后保持打开（Esc 关闭），点外部再关闭', !!m57.modelPickKeepsOpen && m57.modelPickKeepsOpen.picked === true && m57.modelPickKeepsOpen.open === true && m57.modelPickKeepsOpen.checked === 1 && m57.modelMenuEscClosed === true && m57.modelMenuReopened === true && m57.modelMenuClosed === true, JSON.stringify({ pick: m57.modelPickKeepsOpen, esc: m57.modelMenuEscClosed, reopened: m57.modelMenuReopened, outside: m57.modelMenuClosed }))
  check('思考强度滑块 5 档（低/中/高/极高/最高）', !!m57.modelMenu && m57.modelMenu.reasoningLabel === '思考强度' && JSON.stringify(m57.modelMenu.ticks) === JSON.stringify(['低', '中', '高', '极高', '最高']) && !!m57.modelMenu.range && m57.modelMenu.range.label === '思考强度' && Number(m57.modelMenu.range.max) >= 2 && !!m57.modelMenu.activeTick, JSON.stringify({ ticks: m57.modelMenu && m57.modelMenu.ticks, range: m57.modelMenu && m57.modelMenu.range, active: m57.modelMenu && m57.modelMenu.activeTick }))
  check('权限芯片菜单：6 种模式 + 当前项勾选 + 关闭', !!m57.permMenu && m57.permMenu.open === true && (m57.permMenu.options || []).length === 6 && m57.permMenu.checked === 1 && m57.permMenuClosed === true, JSON.stringify(m57.permMenu))
  check('输入框下方状态行：上下文环 + 上下文 tokens + 生成速度', !!m57.statusline && m57.statusline.ring === true && m57.statusline.hasCtx === true && m57.statusline.hasRate === true && /上下文/.test(m57.statusline.text) && /生成速度/.test(m57.statusline.text), JSON.stringify(m57.statusline))
  check('状态行点击展开用量详情（输入/输出/缓存/速度/耗时/轮次/费用）', !!m57.usagePopover && m57.usagePopover.open === true && /上下文窗口/.test(m57.usagePopover.text) && /输入/.test(m57.usagePopover.text) && /输出/.test(m57.usagePopover.text) && /缓存/.test(m57.usagePopover.text) && /生成速度/.test(m57.usagePopover.text) && /耗时/.test(m57.usagePopover.text) && m57.usagePopoverClosed === true, (m57.usagePopover && m57.usagePopover.text || '').slice(0, 80))
  check('空输入显示占位建议（Tab 接受 · Esc 忽略 + 候选序号，↓ 切换）', !!m57.placeholderSuggestion && m57.placeholderSuggestion.visible === true && (m57.placeholderSuggestion.text || '').includes('M5.7 建议自检') && /Tab 接受/.test(m57.placeholderSuggestion.hint || '') && (m57.placeholderSuggestion.position || '').includes('1/2') && (m57.placeholderCycled || '').includes('2/2'), JSON.stringify({ p: m57.placeholderSuggestion, cycled: m57.placeholderCycled }))
  check('输入中显示幽灵补全（已输入 + 补全后缀）', !!m57.ghost && m57.ghost.visible === true && m57.ghost.typed === 'M5.7' && /建议自检/.test(m57.ghost.rest || ''), JSON.stringify(m57.ghost))
  check('→ 与 Tab 均采纳输入建议', (m57.afterArrowRight || '').startsWith('M5.7 建议自检：') && m57.afterArrowRight.length > 12 && m57.afterArrowRight === m57.afterTab, JSON.stringify({ right: m57.afterArrowRight, tab: m57.afterTab }))
  check('Esc 忽略建议、重新输入后恢复', !!m57.afterEsc && m57.afterEsc.value === 'M5.7' && m57.afterEsc.ghost === false && !!m57.afterEscRetype && m57.afterEscRetype.ghost === true, JSON.stringify({ esc: m57.afterEsc, retype: m57.afterEscRetype }))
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
// 还原自检前备份的 settings.json（去掉预置的 promptHistory）
try {
  if (settingsBackup !== null) fs.writeFileSync(settingsFile, settingsBackup)
} catch {
  /* 忽略还原失败 */
}
process.exit(failed === 0 && suspicious.length === 0 ? 0 : 1)
