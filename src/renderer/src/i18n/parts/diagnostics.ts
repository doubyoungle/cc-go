/**
 * 英文文案：Diagnostics.tsx（key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- 浮窗外壳与状态 ----
  '诊断中心': 'Diagnostics',
  '关闭 (Esc)': 'Close (Esc)',
  '关闭': 'Close',
  '读取中…': 'Loading…',
  '暂无诊断数据': 'No diagnostics data yet',
  '读取诊断信息失败：{message}': 'Failed to read diagnostics: {message}',
  '已复制{label}': 'Copied {label}',
  '复制{label}失败（剪贴板不可用）': 'Failed to copy {label} (clipboard unavailable)',
  '已清空缓冲': 'Buffer cleared',

  // ---- 环境信息 ----
  '版本': 'Version',
  '平台': 'Platform',
  'claude 目录': 'claude folder',
  '（未知）': '(unknown)',
  '设置文件': 'Settings file',
  '会话': 'Session',
  '（尚未创建）': '(not created yet)',

  // ---- 操作按钮 ----
  '诊断报告': 'diagnostic report',
  '复制诊断报告': 'Copy diagnostic report',
  '终端续聊命令': 'resume command',
  '复制终端续聊命令': 'Copy resume command',
  '还没有会话': 'No session yet',
  '刷新中…': 'Refreshing…',
  '刷新': 'Refresh',
  '清空缓冲': 'Clear buffer',

  // ---- 标签页与列表 ----
  '最近事件（{n}）': 'Recent events ({n})',
  'stderr（{n}）': 'stderr ({n})',
  'API 错误（{n}）': 'API errors ({n})',
  '预检': 'Preflight',
  '暂无记录': 'No records yet',

  // ---- 预检 ----
  '预检失败：{message}': 'Preflight failed: {message}',
  '尚未预检': 'No preflight yet',
  '重跑预检': 'Re-run preflight',

  // ---- 复制的诊断报告 ----
  '## CC Go 诊断报告': '## CC Go Diagnostics Report',
  '时间: {at}': 'Time: {at}',
  '版本: CC Go {appVersion} · Electron {electron} · Chrome {chrome} · Node {node}':
    'Version: CC Go {appVersion} · Electron {electron} · Chrome {chrome} · Node {node}',
  '平台: {platform}': 'Platform: {platform}',
  'claude 目录: {path}': 'claude folder: {path}',
  '(未知)': '(unknown)',
  '应用设置文件: {path}': 'App settings file: {path}',
  '会话: {id}': 'Session: {id}',
  '(尚未创建)': '(not created yet)',
  '### 最近 API 错误（{n}）': '### Recent API errors ({n})',
  '### stderr（{n}）': '### stderr ({n})',
  '### 最近事件（{n}）': '### Recent events ({n})'
}
