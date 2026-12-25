/**
 * 用户消息气泡预览限长（对齐 PI-Desktop PR #3162：折叠态只挂载有限长度的正文）。
 *
 * 纯函数：不读时钟、不依赖 DOM；`limit` 以 UTF-16 单元计（与 JS 字符串长度一致），
 * 截断时不切半 surrogate pair（避免产出半个 emoji 的乱码）。
 */

/** UTF-16 单元上限（与上游一致） */
export const USER_PREVIEW_LIMIT = 1024

export interface UserTextPreview {
  /** 实际要挂载的文本（≤ limit；超长时截断且不切半 surrogate pair） */
  text: string
  /** 是否被截断（true 时才显示「展开全文」） */
  truncated: boolean
  /** 完整文本的 UTF-16 长度（用于文案/调试） */
  totalLength: number
}

export function userTextPreview(text: string, limit = USER_PREVIEW_LIMIT): UserTextPreview {
  const totalLength = text.length
  const cap = Math.max(0, Math.floor(limit))
  // 不超过上限：原样返回（不 trim、不改写换行）
  if (totalLength <= cap) {
    return { text, truncated: false, totalLength }
  }
  let end = cap
  // 第 cap 位正好落在代理对中间（高位代理在末尾）→ 少取 1 个，避免半个字符
  if (end > 0) {
    const last = text.charCodeAt(end - 1)
    if (last >= 0xd800 && last <= 0xdbff) end -= 1
  }
  return { text: text.slice(0, end), truncated: true, totalLength }
}
