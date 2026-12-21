import type { AppSettings } from '../../shared/types'
import { T } from './i18n'

const orders = [
  ['recent', '最近更新'],
  ['asc', '名称 A → Z'],
  ['desc', '名称 Z → A']
] as const

interface Props {
  settings: AppSettings
  onChange: (patch: Partial<AppSettings>) => Promise<void>
}

export function ProjectViewMenu({ settings, onChange }: Props): React.JSX.Element {
  const { showArchived, showEmptyProjects, projectSort } = settings
  return (
    <>
      <button
        className="project-view-trigger"
        popoverTarget="project-view"
        title={T('项目排序与显示')}
        aria-label={T('项目排序与显示')}
        data-active={showArchived || showEmptyProjects || projectSort !== 'recent'}
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M2 4h8M2 8h6M2 12h4M12 3v10m-3-3 3 3 3-3" />
        </svg>
        {T('排序')}
      </button>
      <div id="project-view" popover="auto" aria-label={T('项目排序与显示')}>
        <fieldset>
          <legend>{T('项目排序')}</legend>
          {orders.map(([value, label]) => (
            <label key={value}>
              <input type="radio" name="project-sort" value={value} checked={projectSort === value}
                onChange={() => void onChange({ projectSort: value })} />
              {T(label)}
            </label>
          ))}
        </fieldset>
        <fieldset>
          <legend>{T('显示选项')}</legend>
          <label>
            <input type="checkbox" checked={showEmptyProjects}
              onChange={() => void onChange({ showEmptyProjects: !showEmptyProjects })} />
            {T('显示空项目')}
          </label>
          <label>
            <input type="checkbox" checked={showArchived}
              onChange={() => void onChange({ showArchived: !showArchived })} />
            {T('显示已归档')}
          </label>
          <label>
            <input type="checkbox" checked={settings.compactSessions}
              onChange={() => void onChange({ compactSessions: !settings.compactSessions })} />
            {T('紧凑会话列表')}
          </label>
        </fieldset>
      </div>
    </>
  )
}
