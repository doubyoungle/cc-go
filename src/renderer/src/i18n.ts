/**
 * 轻量界面 i18n。
 *
 * - 以「中文原文」为 key：T('设置') → 英文里查 i18n.en.ts；找不到就回退中文原文；
 * - 支持 {name} 占位符：T('发现新版本 {version}', { version });
 * - 语言来自应用设置 settings.language（默认 zh-CN），App 在每次渲染前调用 setLocale()。
 */
import type { Locale } from '../../shared/types'
import { EN } from './i18n.en'

let locale: Locale = 'zh-CN'

/** 设置当前语言（同时同步 <html lang>，方便系统对话框 / 屏读器） */
export function setLocale(next: Locale): void {
  locale = next === 'en-US' ? 'en-US' : 'zh-CN'
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale === 'en-US' ? 'en' : 'zh-CN'
  }
}

export function getLocale(): Locale {
  return locale
}

/** 翻译一条界面文案；params 用来替换 {name} 占位符 */
export function T(text: string, params?: Record<string, string | number>): string {
  let out = locale === 'en-US' ? (EN[text] ?? text) : text
  if (params) {
    for (const [key, value] of Object.entries(params)) {
      out = out.split(`{${key}}`).join(String(value))
    }
  }
  return out
}
