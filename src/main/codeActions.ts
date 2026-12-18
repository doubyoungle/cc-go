import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { stat, writeFile } from 'node:fs/promises'
import path from 'node:path'

const extensions = new Map(Object.entries({
  javascript: 'js', typescript: 'ts', python: 'py', rust: 'rs', ruby: 'rb', bash: 'sh', shell: 'sh',
  powershell: 'ps1', pwsh: 'ps1', markdown: 'md', plaintext: 'txt', text: 'txt', csharp: 'cs',
  'c++': 'cpp', 'c#': 'cs', kotlin: 'kt', dockerfile: 'dockerfile', batch: 'bat', objectivec: 'm'
}))

export function registerCodeActions(): void {
  ipcMain.handle('code:save', async (event, language: string, code: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return false
    const lang = language.toLowerCase()
    const ext = extensions.get(lang) ?? (/^(js|jsx|ts|tsx|java|py|go|c|h|cpp|hpp|cs|php|lua|rs|swift|html|css|scss|vue|sh|ps1|json|jsonc|yaml|yml|toml|xml|ini|md|sql|diff|csv|rb|dart|zig|asm|v|sv)$/.test(lang) ? lang : 'txt')
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: '保存代码', defaultPath: 'snippet.' + ext,
      filters: [{ name: lang || '文本', extensions: [ext] }, { name: '所有文件', extensions: ['*'] }]
    })
    if (canceled || !filePath) return false
    await writeFile(filePath, code, 'utf8')
    return true
  })

  ipcMain.handle('code:open', async (_event, file: string, editor: string) => {
    // A history entry is untrusted. Never pass a command line or executable to the OS.
    if (typeof file !== 'string' || !/^[a-z]:[\\/]/i.test(file) || /[:\0]/.test(file.slice(2))) {
      return { ok: false, error: '需要本机的绝对文件路径' }
    }
    const target = path.normalize(file)
    try {
      if (!(await stat(target)).isFile()) return { ok: false, error: '目标不是文件' }
      if (editor === 'vscode') {
        await shell.openExternal('vscode://file/' + target.replaceAll('\\', '/').split('/').map((part,i) => i ? encodeURIComponent(part) : part).join('/'))
      } else {
        // Shell associations for scripts may execute them. Only open known document types directly.
        if (!/\.(txt|md|json|jsonc|ini|log|yaml|yml|toml|css|scss|cpp|hpp|c|h|rs|go|java|tsx|jsx|vue|sql|diff|patch)$/i.test(target)) {
          return { ok: false, error: '该类型可能被系统直接执行，请选择 VS Code 打开' }
        }
        const error = await shell.openPath(target)
        if (error) return { ok: false, error }
      }
      return { ok: true }
    } catch (err) {
      return { ok: false, error: (err as NodeJS.ErrnoException).code === 'ENOENT' ? '本机找不到该文件，历史差异仍可查看' : '无法打开文件，请检查编辑器和文件权限' }
    }
  })
}
