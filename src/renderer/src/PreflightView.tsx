/** 环境预检视图（M5 UI 精简后从主界面的右侧面板移到诊断中心的「预检」页） */
import type { PreflightSnapshot } from '../../shared/types'
import { T } from './i18n'

export function PreflightView({ p }: { p: PreflightSnapshot }): React.JSX.Element {
  return (
    <dl className="kv">
      <dt>{T('设置文件')}</dt>
      <dd className="mono" title={p.settings.configPath}>
        {p.settings.error ?? (p.settings.exists ? p.settings.configPath : T('（未找到 settings.json）'))}
      </dd>
      <dt>{T('默认模型')}</dt>
      <dd className="mono">{p.settings.model ?? T('（未设置）')}</dd>
      <dt>{T('供应商')}</dt>
      <dd className="mono">{p.settings.baseUrl ?? T('官方 Anthropic 端点')}</dd>
      <dt>{T('模型列表')}</dt>
      <dd>
        {T('{count} 项（{picker} 来自 modelPicker）', {
          count: p.models.length,
          picker: p.settings.modelPicker.length
        })}
      </dd>
      <dt>{T('认证')}</dt>
      <dd>
        {p.auth.loggedIn === undefined
          ? p.auth.error ?? T('未知')
          : `${p.auth.loggedIn ? T('已登录') : T('未登录')} · ${p.auth.authMethod ?? '?'} · ${p.auth.apiProvider ?? '?'}`}
      </dd>
      <dt>{T('CLI 版本')}</dt>
      <dd className="mono">
        {T('系统 {system} · SDK 自带 {bundled}', {
          system: p.cli.systemVersion ?? '?',
          bundled: p.cli.bundledCliVersion ?? '?'
        })}
      </dd>
      <dt>{T('Claude 目录')}</dt>
      <dd className="mono">{p.claudeHome}</dd>
    </dl>
  )
}
