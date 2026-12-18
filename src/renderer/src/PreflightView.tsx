/** 环境预检视图（M5 UI 精简后从主界面的右侧面板移到诊断中心的「预检」页） */
import type { PreflightSnapshot } from '../../shared/types'

export function PreflightView({ p }: { p: PreflightSnapshot }): React.JSX.Element {
  return (
    <dl className="kv">
      <dt>设置文件</dt>
      <dd className="mono" title={p.settings.configPath}>
        {p.settings.error ?? (p.settings.exists ? p.settings.configPath : '（未找到 settings.json）')}
      </dd>
      <dt>默认模型</dt>
      <dd className="mono">{p.settings.model ?? '（未设置）'}</dd>
      <dt>供应商</dt>
      <dd className="mono">{p.settings.baseUrl ?? '官方 Anthropic 端点'}</dd>
      <dt>模型列表</dt>
      <dd>
        {p.models.length} 项（{p.settings.modelPicker.length} 来自 modelPicker）
      </dd>
      <dt>认证</dt>
      <dd>
        {p.auth.loggedIn === undefined
          ? p.auth.error ?? '未知'
          : `${p.auth.loggedIn ? '已登录' : '未登录'} · ${p.auth.authMethod ?? '?'} · ${p.auth.apiProvider ?? '?'}`}
      </dd>
      <dt>CLI 版本</dt>
      <dd className="mono">
        系统 {p.cli.systemVersion ?? '?'} · SDK 自带 {p.cli.bundledCliVersion ?? '?'}
      </dd>
      <dt>Claude 目录</dt>
      <dd className="mono">{p.claudeHome}</dd>
    </dl>
  )
}
