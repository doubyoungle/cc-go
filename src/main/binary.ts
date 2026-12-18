/**
 * 解析 Agent SDK 自带 claude 原生二进制（claude.exe）的**真实磁盘路径**。
 *
 * 背景：打包成 asar 后，SDK 内部用 require.resolve 拿到的是
 * `<resources>/app.asar/node_modules/@anthropic-ai/claude-agent-sdk-win32-x64/claude.exe`
 * 这个虚拟路径（文件“存在”但无法被 spawn），于是报
 * “Claude Code native binary ... exists but failed to launch”。
 * electron-builder 的 asarUnpack 已把该二进制解到 `app.asar.unpacked`，
 * 这里优先指回真实文件，通过 options.pathToClaudeCodeExecutable 传给 SDK。
 */
import { existsSync } from 'node:fs'
import path from 'node:path'

/** SDK 原生二进制的包名 / 文件名（目前只打包 Windows x64） */
function nativeBinary(): { pkg: string; file: string } | undefined {
  if (process.platform === 'win32' && process.arch === 'x64') {
    return { pkg: 'claude-agent-sdk-win32-x64', file: 'claude.exe' }
  }
  return undefined
}

/**
 * @param appPath       `app.getAppPath()`（开发 = 仓库根目录，打包 = `.../app.asar`）
 * @param resourcesPath `process.resourcesPath`（打包 = `.../resources`）
 * @returns 真实存在的可执行文件路径；找不到则返回 undefined，让 SDK 走默认解析
 */
export function resolveClaudeExecutable(appPath: string, resourcesPath: string): string | undefined {
  // 调试 / 自带 CLI 覆盖
  const override = (process.env.CC_DESKTOP_CLAUDE_PATH ?? '').trim()
  if (override && existsSync(override)) return override

  const bin = nativeBinary()
  if (!bin) return undefined

  const rel = ['node_modules', '@anthropic-ai', bin.pkg, bin.file]
  const candidates = [
    // 打包后：asarUnpack 出来的真实文件
    path.join(resourcesPath, 'app.asar.unpacked', ...rel),
    // 开发：工作区 node_modules
    path.join(appPath, 'node_modules', ...rel)
  ]
  return candidates.find((p) => existsSync(p))
}
