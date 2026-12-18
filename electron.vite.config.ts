import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import type { Plugin } from 'vite'
import path from 'node:path'

const root = import.meta.dirname

/**
 * KaTeX 自带 woff2 / woff / ttf 三套字体（60 个文件、约 1.07 MB），Electron（Chromium）只需要 woff2。
 * 构建时把 @font-face 里的 woff / ttf 兜底项去掉，只留 woff2（19 个文件、约 256 kB）。
 */
function katexWoff2Only(): Plugin {
  return {
    name: 'katex-woff2-only',
    enforce: 'pre',
    transform(code, id) {
      if (!/[\\/]katex[\\/]dist[\\/][^\\/]*\.css$/.test(id)) return null
      return code
        .replace(/,\s*url\([^)]*\)\s*format\(\s*["']?woff["']?\s*\)/g, '')
        .replace(/,\s*url\([^)]*\)\s*format\(\s*["']?truetype["']?\s*\)/g, '')
    }
  }
}

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: path.resolve(root, 'src/main/index.ts') }
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    build: {
      rollupOptions: {
        input: { index: path.resolve(root, 'src/preload/index.ts') }
      }
    }
  },
  renderer: {
    root: path.resolve(root, 'src/renderer'),
    plugins: [katexWoff2Only()],
    // dev server 固定绑 IPv4 回环：Node 24 下 localhost 优先解析成 ::1，而 Electron 走 IPv4 会 ERR_CONNECTION_REFUSED
    server: { host: '127.0.0.1' },
    build: {
      rollupOptions: {
        input: { index: path.resolve(root, 'src/renderer/index.html') }
      }
    }
  }
})
