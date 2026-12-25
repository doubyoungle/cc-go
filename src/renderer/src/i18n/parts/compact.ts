/**
 * 英文文案：CompactRows.tsx / SessionToolbar.tsx / App.tsx / exportHtml.tsx 的上下文压缩文案
 * （key = 中文原文，与源码里 T('…') 的文案逐字一致）。
 */
export const EN: Record<string, string> = {
  // ---- 压缩操作按钮 / 提示 ----
  '压缩上下文': 'Compact context',
  '先停止正在运行的会话再压缩上下文': 'Stop the running session before compacting context',
  '正在切换会话…': 'Switching sessions…',

  // ---- CompactRows.tsx：压缩边界行 ----
  '上下文已压缩': 'Context compacted',
  '手动': 'Manual',
  '{before} → {after} tokens': '{before} → {after} tokens',
  '压缩前 {n} tokens': '{n} tokens before compaction',
  '释放 {n} tokens': 'Freed {n} tokens',
  '{seconds} 秒': '{seconds} s',

  // ---- CompactRows.tsx：压缩摘要 ----
  '压缩摘要': 'Compaction summary',
  '{n} 字': '{n} chars',
  '展开摘要': 'Show summary',
  '收起摘要': 'Hide summary'
}
