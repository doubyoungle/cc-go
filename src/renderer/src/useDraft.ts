import { useCallback, useRef, useState } from 'react'
import type { AttachmentPayload } from '../../shared/types'

export interface UiAttachment extends AttachmentPayload { key: string }

const prefix = 'cc-go.draft:' + (typeof window !== 'undefined' && typeof window.cc?.windowSlot === 'number' && window.cc.windowSlot ? 'window:' + window.cc.windowSlot + ':' : '')
export function discardDraft(key: string): void {
  try { localStorage.removeItem(prefix + key) } catch { /* storage unavailable */ }
}

// Bind updates to the originating session even if the user switches during an async send.
// Binary attachments stay in memory only.
export function useDraft(key: string) {
  const texts = useRef(new Map<string, string>())
  const files = useRef(new Map<string, UiAttachment[]>())
  const [, refresh] = useState(0)
  if (!texts.current.has(key)) {
    let value = ''
    try { value = localStorage.getItem(prefix + key) || '' } catch { /* memory only */ }
    texts.current.set(key, value)
  }
  const input = texts.current.get(key) || ''
  const attachments = files.current.get(key) || []
  const setInput = useCallback((update: React.SetStateAction<string>) => {
    const text = typeof update === 'function' ? update(texts.current.get(key) || '') : update
    texts.current.set(key, text)
    try {
      if (text) localStorage.setItem(prefix + key, text)
      else discardDraft(key)
    } catch { /* memory only */ }
    refresh(n => n+1)
  }, [key])
  const setAttachments = useCallback((update: React.SetStateAction<UiAttachment[]>) => {
    const value = typeof update === 'function' ? update(files.current.get(key) || []) : update
    if (value.length) files.current.set(key, value)
    else files.current.delete(key)
    refresh(n => n+1)
  }, [key])
  function clearSent(): void {
    if (texts.current.get(key) === input) setInput('')
    setAttachments(prev => prev.filter(f => !attachments.includes(f)))
  }
  return { input, setInput, attachments, setAttachments, clearSent }
}
