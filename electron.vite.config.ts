import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import path from 'node:path'

const root = import.meta.dirname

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
    build: {
      rollupOptions: {
        input: { index: path.resolve(root, 'src/renderer/index.html') }
      }
    }
  }
})
