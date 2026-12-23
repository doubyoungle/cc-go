/**
 * 提问导航（右侧短线）悬停预览的定位纯函数（无 React 依赖，方便无 GUI 单测）。
 *
 * - 预览卡片浮在导航短线左侧，右边缘与短线保持固定间距；
 * - 横向夹在对话面板（.chat）内，窄窗口按可用宽度收窄；
 * - 纵向以短线为中心，超出视口时向内夹紧，内容超高由 maxHeight 兜底。
 */

export interface PreviewAnchor {
  left: number
  top: number
  bottom: number
}

export interface PreviewPane {
  left: number
  right: number
}

export interface PreviewViewport {
  width: number
  height: number
}

export interface PreviewSize {
  width: number
  height: number
}

export interface QuestionPreviewPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
}

export const QUESTION_PREVIEW_WIDTH = 320
export const QUESTION_PREVIEW_GAP = 10
export const QUESTION_PREVIEW_MARGIN = 10

/** 短线左侧的可用宽度：夹在面板内、最多 320px；没有空间返回 0 */
export function questionPreviewWidth(
  anchor: Pick<PreviewAnchor, 'left'>,
  pane: PreviewPane | null,
  viewport: PreviewViewport
): number {
  const paneLeft = Math.max(0, pane?.left ?? 0) + QUESTION_PREVIEW_MARGIN
  const paneRight = Math.min(viewport.width, pane?.right ?? viewport.width) - QUESTION_PREVIEW_MARGIN
  if (paneRight <= paneLeft) return 0
  const available = Math.floor(anchor.left - QUESTION_PREVIEW_GAP - paneLeft)
  return Math.max(0, Math.min(QUESTION_PREVIEW_WIDTH, available, Math.floor(paneRight - paneLeft)))
}

/**
 * 计算预览卡片的位置与尺寸。
 * 短线滚出视口 / 左侧没有空间 / 视口没有可用高度时返回 null（调用方不显示）。
 */
export function placeQuestionPreview(
  anchor: PreviewAnchor,
  pane: PreviewPane | null,
  viewport: PreviewViewport,
  size: PreviewSize
): QuestionPreviewPlacement | null {
  if (anchor.bottom <= 0 || anchor.top >= viewport.height) return null
  const width = questionPreviewWidth(anchor, pane, viewport)
  if (width <= 0) return null
  const maxHeight = Math.floor(viewport.height - QUESTION_PREVIEW_MARGIN * 2)
  if (maxHeight <= 0) return null
  const height = Math.min(size.height, maxHeight)
  const center = anchor.top + (anchor.bottom - anchor.top) / 2
  const idealTop = Math.round(center - height / 2)
  const top = Math.max(QUESTION_PREVIEW_MARGIN, Math.min(idealTop, viewport.height - QUESTION_PREVIEW_MARGIN - height))
  return { left: Math.floor(anchor.left - QUESTION_PREVIEW_GAP - width), top, width, maxHeight }
}
