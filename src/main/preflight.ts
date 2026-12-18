/** 预检：CLI 版本、登录状态、settings.json、网关连通性、模型列表 */
import { app } from 'electron'
import type { PreflightSnapshot } from '../shared/types'
import {
  listModels,
  probeGateway,
  readAuthStatus,
  readCliSnapshot,
  readSettings,
  resolveClaudeHome
} from './config'

export async function buildPreflight(): Promise<PreflightSnapshot> {
  const auth = await readAuthStatus()
  const claudeHome = await resolveClaudeHome(auth)
  const settings = await readSettings(claudeHome)
  const probe = await probeGateway(settings)
  const { catalog, ...gateway } = probe
  const cli = await readCliSnapshot()
  const models = await listModels(settings, catalog)
  return {
    at: new Date().toISOString(),
    claudeHome,
    settings,
    auth,
    gateway,
    cli,
    models,
    appVersion: app.getVersion(),
    userData: app.getPath('userData')
  }
}
