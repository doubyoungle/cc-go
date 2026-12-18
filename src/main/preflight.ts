/** 预检：CLI 版本、登录状态、settings.json、模型列表 */
import { app } from 'electron'
import type { PreflightSnapshot } from '../shared/types'
import {
  listModels,
  readAuthStatus,
  readCliSnapshot,
  readSettings,
  resolveClaudeHome
} from './config'

export async function buildPreflight(): Promise<PreflightSnapshot> {
  const auth = await readAuthStatus()
  const claudeHome = await resolveClaudeHome()
  const settings = await readSettings(claudeHome)
  const cli = await readCliSnapshot()
  const models = listModels(settings)
  return {
    at: new Date().toISOString(),
    claudeHome,
    settings,
    auth,
    cli,
    models,
    appVersion: app.getVersion(),
    userData: app.getPath('userData')
  }
}
