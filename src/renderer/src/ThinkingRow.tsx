/**
 * 思考行（对齐 PI-Desktop PR #2773 的 ThinkingRow）。
 *
 * - 显示思考开启：可展开的 details，标题胶囊里显示「思考 · N 字」+ 当前尾部实时摘录；
 *   展开仍是原来的全文面板（foldMessages 的 details.thinking 折叠逻辑不变）。
 * - 显示思考关闭：流式期间只留一条紧凑状态（尾部摘录），已完成的推理就地隐藏。
 */
import { memo } from 'react'
import { T } from './i18n'
import { useThinkingExcerpt } from './useThinkingExcerpt'
import './thinking.css'

export const ThinkingRow = memo(function ThinkingRow({
  text,
  streaming,
  showThinking
}: {
  /** 完整思考文本（流式期间随 delta 增长） */
  text: string
  /** 这条思考还在流式输出（对应的助手消息仍未 settle） */
  streaming: boolean
  /** 设置里的「显示思考过程」 */
  showThinking: boolean
}): React.JSX.Element | null {
  const { excerpt, commit } = useThinkingExcerpt(text, !streaming)

  // 关闭显示思考：活跃摘录降级为紧凑状态；已完成的思考就地隐藏
  if (!showThinking) {
    if (!streaming) return null
    return (
      <div className="thinking-compact" role="status" aria-live="polite">
        <span className="thinking-compact-dot" aria-hidden="true" />
        {excerpt ? (
          <span className="thinking-excerpt" data-active="true" key={commit}>
            {excerpt}
          </span>
        ) : (
          <span className="thinking-excerpt">{T('思考中…')}</span>
        )}
      </div>
    )
  }

  return (
    <details className="thinking" data-streaming={streaming}>
      <summary>
        <span className="thinking-label">{T('思考 · {count} 字', { count: text.length })}</span>
        {excerpt && (
          <span className="thinking-excerpt" data-active={streaming} key={commit}>
            {excerpt}
          </span>
        )}
      </summary>
      <div className="pre">{text}</div>
    </details>
  )
})
