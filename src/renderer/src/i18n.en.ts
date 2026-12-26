/**
 * 英文字典：key = 中文原文（与源码里 T('…') 的文案逐字一致）。
 * 没有条目的中文文案会在英文界面下原样显示（回退中文）。
 *
 * 约定：新增/修改界面文案时，同步在这里补英文；
 * `npm run test:i18n` 会检查 T('…') 用到的 key 是否都在这里。
 */
import { EN as EN_APP } from './i18n/parts/app'
import { EN as EN_COMPOSER } from './i18n/parts/composer'
import { EN as EN_DIAGNOSTICS } from './i18n/parts/diagnostics'
import { EN as EN_PROJECTS } from './i18n/parts/projects'
import { EN as EN_TURNS } from './i18n/parts/turns'
import { EN as EN_DIALOGS } from './i18n/parts/dialogs'
import { EN as EN_MISC } from './i18n/parts/misc'
import { EN as EN_BULK } from './i18n/parts/bulk'
import { EN as EN_COMPACT } from './i18n/parts/compact'

/** 标题栏 + 设置窗口的英文（其他区域的英文在 ./i18n/parts/*.ts，按文件分组） */
const BASE: Record<string, string> = {
  // ---- 标题栏 ----
  '收起侧栏 (Ctrl+B)': 'Collapse sidebar (Ctrl+B)',
  '展开侧栏 (Ctrl+B)': 'Expand sidebar (Ctrl+B)',
  '切换侧栏': 'Toggle sidebar',
  '关闭侧栏': 'Close sidebar',
  '新会话 (Ctrl+N)': 'New session (Ctrl+N)',
  '新会话': 'New session',
  '会话内查找 (Ctrl+F)': 'Find in conversation (Ctrl+F)',
  '会话内查找': 'Find in conversation',
  '诊断中心 (Ctrl+D)': 'Diagnostics (Ctrl+D)',
  '诊断中心': 'Diagnostics',
  '主题：{theme}（点击切换）': 'Theme: {theme} (click to switch)',
  '切换主题': 'Switch theme',
  '设置 (Ctrl+,)': 'Settings (Ctrl+,)',
  '设置': 'Settings',
  '最小化': 'Minimize',
  '还原': 'Restore',
  '最大化': 'Maximize',
  '关闭': 'Close',
  '跟随系统': 'Follow system',
  '深色': 'Dark',
  '浅色': 'Light',
  '简体中文': '简体中文',
  // ---- 设置浮窗：分类与快捷键 ----
  '通用': 'General',
  '新建会话': 'New session',
  '对话': 'Chat',
  '侧栏与项目': 'Sidebar & projects',
  '快捷键': 'Shortcuts',
  '模型与供应商': 'Models & providers',
  '路径与数据': 'Paths & data',
  '关于': 'About',
  '设置分类': 'Settings sections',
  '关闭设置': 'Close settings',
  '关闭 (Esc)': 'Close (Esc)',
  '折叠 / 展开侧栏': 'Collapse / expand sidebar',
  '全局搜索': 'Global search',
  '快速切换最近会话': 'Quick switch recent sessions',
  '聚焦输入框': 'Focus composer',
  '中断当前回合': 'Interrupt current turn',
  '发送消息（可在「对话」里改成 Ctrl + Enter）': 'Send message (switch to Ctrl + Enter in Chat)',
  '输入框内换行': 'New line in composer',
  '关闭弹窗 / 取消右键菜单': 'Close dialog / dismiss context menu',

  // ---- 设置浮窗：通用 ----
  '主题': 'Theme',
  '跟随系统，或固定为深色 / 浅色。': 'Follow the system, or pin to dark / light.',
  '界面语言': 'Language',
  '仅影响本应用界面，不改变 Claude Code 的输出。': "Only affects this app's interface, not Claude Code output.",
  '回合结束通知': 'Notify when a turn finishes',
  '回合完成或出错时，如果窗口不在前台，发一条系统通知。': 'Send a system notification when a turn finishes or fails while the window is in the background.',
  '关闭窗口时最小化到托盘': 'Minimize to tray on close',
  '开启后点关闭按钮只是隐藏窗口，从托盘菜单退出。': 'When on, the close button only hides the window; quit from the tray menu.',
  '自动更新': 'Automatic updates',
  '启动时自动检查更新': 'Check for updates on startup',
  '启动后自动检查一次新版本，发现后由你决定是否下载。': 'Check once after launch; you decide whether to download.',

  // ---- 设置浮窗：对话 ----
  '发送键': 'Send key',
  '选择 Enter 发送（Shift+Enter 换行），或 Ctrl+Enter 发送（Enter 换行）。': 'Choose Enter to send (Shift+Enter for a new line), or Ctrl+Enter to send (Enter for a new line).',
  'Enter 发送': 'Enter to send',
  'Ctrl + Enter 发送': 'Ctrl + Enter to send',
  '显示思考过程': 'Show thinking',
  '关闭后已完成的思考记录会隐藏，只在生成时保留一条实时摘录。': 'When off, finished reasoning is hidden and only a live excerpt stays while generating.',
  '输入框里输入 / 唤起斜杠命令，@ 联想工作目录里的文件；模型、思考强度与权限在输入壳下方切换。': 'Type / to open slash commands and @ to reference files in the working directory; switch model, thinking effort and permissions below the composer.',

  // ---- 设置浮窗：侧栏与项目 ----
  '置顶 / 归档 / 别名': 'Pinned / archived / aliases',
  '项目右键菜单里设置，存在本应用设置中（不动 ~/.claude）。': 'Set from the project context menu; stored in this app\'s settings (~/.claude is untouched).',
  '置顶 {pinned} · 归档 {archived} · 别名 {aliases}': 'Pinned {pinned} · Archived {archived} · Aliases {aliases}',

  // ---- 设置浮窗：模型与供应商 ----
  '下面这些全部来自 ~/.claude/settings.json 与 Claude Code CLI，本应用只读展示、不保存副本；要改请编辑该文件或在终端里运行 claude。': 'Everything below comes from ~/.claude/settings.json and the Claude Code CLI; this app only reads it and keeps no copy — edit that file or run claude in a terminal to change it.',
  '设置文件': 'Settings file',
  '默认模型': 'Default model',
  '供应商': 'Provider',
  '（未设置，使用 Anthropic 官方端点）': '(not set — using the official Anthropic endpoint)',
  '认证': 'Authentication',
  '已登录 · {method}': 'Signed in · {method}',
  '未知方式': 'unknown',
  '未登录': 'Not signed in',
  ' · 有 token': ' · token present',
  '模型列表': 'Models',
  '{count} 项（{picker} 项来自 modelPicker）': '{count} models ({picker} from modelPicker)',
  'CLI 版本': 'CLI version',
  '系统 {system} · SDK 自带 {bundled}': 'System {system} · bundled with SDK {bundled}',
  '当前会话能力': 'Current session capabilities',
  'MCP 服务器': 'MCP servers',
  '{name}（{status}）': '{name} ({status})',
  '（无）': '(none)',
  '子代理': 'Subagents',
  '技能': 'Skills',
  '开始一次对话后，这里会显示该会话可用的 MCP 服务器、子代理和技能。': 'Start a conversation and the MCP servers, subagents and skills available to this session will show up here.',

  // ---- 设置浮窗：路径与数据 ----
  '应用设置文件': 'App settings file',
  '主题、通知、置顶 / 归档 / 别名等项目显示设置都存在这里。': 'Theme, notifications, pinned / archived projects, aliases and other display settings live here.',
  '打开目录': 'Open folder',
  'Claude 配置目录': 'Claude config folder',
  '会话、设置与认证都在这里，由 Claude Code 管理。': 'Sessions, settings and credentials live here, managed by Claude Code.',
  '诊断缓冲': 'Diagnostics buffer',
  '最近事件 / stderr / API 错误只存在内存里；删除项目时 ~/.claude.json 的备份在 backups 目录。': 'Recent events / stderr / API errors are kept in memory only; ~/.claude.json backups from project deletion live in the backups folder.',
  '清空诊断缓冲': 'Clear diagnostics buffer',
  '删除整个项目后的会话备份': 'Session backups after deleting a project',
  '清理空项目登记请使用上方「恢复项目登记」。删除整个项目前会把 ~/.claude/projects/<项目> 整个目录复制到这里（保留最近 10 份 / 30 天）；把子目录拷回原处即可恢复对话。': 'Use "Restore project registry" above to clean empty registrations. Before deleting a project, ~/.claude/projects/<project> is copied here (10 most recent kept / 30 days); copy a folder back to restore its conversations.',
  // ---- 设置浮窗：路径与数据 → 已删除的会话（单会话备份恢复） ----
  '已删除的会话': 'Deleted sessions',
  '删除单个会话前会自动把记录备份到这里（保留最近 20 份 / 30 天）。在下面点「恢复」就能把对话放回侧栏。': 'Before a single session is deleted, its record is backed up here (20 most recent kept / 30 days). Click "Restore" below to put the conversation back in the sidebar.',
  '刷新': 'Refresh',
  '打开备份目录': 'Open backup folder',
  '正在读取备份…': 'Reading backups…',
  '暂无可恢复的备份。': 'No backups to restore.',
  '会话 {id}': 'Session {id}',
  '删除于 {when}': 'Deleted {when}',
  '已在会话列表里': 'already in the session list',
  '这条对话已经在会话列表里': 'This conversation is already in the session list',
  '恢复到 {dir}': 'Restore to {dir}',
  '备份里认不出原项目目录，只能手动复制': 'The original project folder cannot be determined from this backup; copy it manually',
  '恢复中…': 'Restoring…',
  '恢复失败': 'Restore failed',
  '把「{name}」恢复到会话列表？': 'Restore "{name}" to the session list?',
  '会把它复制回 ~/.claude/projects/{dir}，备份保留不删。': 'It will be copied back to ~/.claude/projects/{dir}; the backup is kept.',
  '已恢复「{name}」，回到侧栏即可看到这条对话。': 'Restored "{name}" — the conversation is back in the sidebar.',

  // ---- 设置浮窗：关于 / 自动更新 ----
  '应用': 'App',
  '平台': 'Platform',
  'CC Go 把 Claude Code CLI（官方 Agent SDK）包成桌面 App：配置、认证、模型与供应商、会话全部直接复用 ~/.claude，不另存模型库。': 'CC Go wraps the Claude Code CLI (official Agent SDK) as a desktop app: config, auth, models, providers and sessions all reuse ~/.claude directly, with no separate model store.',
  '打开 GitHub 仓库': 'Open GitHub repository',
  '更新状态': 'Update status',
  '尚未检查': 'Not checked yet',
  '正在检查更新…': 'Checking for updates…',
  '发现新版本 {version}': 'New version {version} is available',
  '已是最新版本': 'You are up to date',
  '正在下载… {percent}%': 'Downloading… {percent}%',
  '已下载 {version}，重启应用即可安装': 'Downloaded {version} — restart the app to install',
  '检查更新失败：{message}': 'Update check failed: {message}',
  '开发模式不检查更新': 'Updates are disabled in development builds',
  '下载更新': 'Download update',
  '重启并安装': 'Restart and install',
  '检查更新': 'Check for updates'
}

/** 各区域的英文字典，合并后对外导出为 EN（后面的分区可覆盖 BASE 的同名 key） */
export const EN: Record<string, string> = Object.assign(
  {},
  BASE,
  {
    '新建并行窗口': 'New parallel window',
    '其他窗口待审批': 'Approval in another window',
    '其他窗口执行中': 'Running in another window',
    '其他窗口已连接': 'Connected in another window',
    '近期写入': 'Recently updated',
    '切到执行窗口': 'Focus agent window',
    '在新窗口打开': 'Open in new window'
  },
  EN_APP,
  EN_COMPOSER,
  EN_DIAGNOSTICS,
  EN_PROJECTS,
  EN_TURNS,
  EN_DIALOGS,
  EN_MISC,
  EN_BULK,
  EN_COMPACT
)
