import { tr } from '../lib/i18n'
import { useEffect, useState } from 'react'
import type { DesktopStatus, Framework } from '@shared/types'
import quillIcon from '../../../../src-tauri/icons/icon.png'
import { showError } from '../lib/errors'
import { PromptIcon } from './icons'

const pageNames = () => ({ skills: 'Skills', prompts: 'Prompts', archive: tr("归档"), library: tr("版本库"), settings: tr("设置") })
export type ViewId = keyof ReturnType<typeof pageNames>

interface Props {
  desktop?: DesktopStatus
  current: ViewId
  onChange: (view: ViewId) => void
  frameworks: Framework[]
  platform: string
  counts: Record<string, number>
  onPlatform: (id: string) => void
}

function WindowButtons(): React.ReactElement {
  const controls = window.quill.windowControls
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    const update = (): void => { void controls.isMaximized().then(setMaximized) }
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [controls])
  const buttons = [
    ['minimize', tr("最小化"), controls.minimize],
    [maximized ? 'restore' : 'maximize', maximized ? tr("还原") : tr("最大化"), controls.toggleMaximize],
    ['close', tr("关闭窗口"), controls.close]
  ] as const
  return (
    <div className="caption-controls">
      {buttons.map(([icon, label, action]) => (
        <button key={icon} type="button" title={label} aria-label={label}
          onClick={() => void action().catch((err) => showError(err))}>
          <PromptIcon name={icon} />
        </button>
      ))}
    </div>
  )
}

export default function TopNav({ desktop, current, onChange, frameworks, platform, onPlatform, counts }: Props): React.ReactElement {
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem('sidebar') === 'collapsed')
  useEffect(() => {
    const reset = () => setCollapsed(false)
    window.addEventListener('quill:reset', reset)
    return () => window.removeEventListener('quill:reset', reset)
  }, [])
  const toggle = (): void => {
    localStorage.setItem('sidebar', collapsed ? 'open' : 'collapsed')
    setCollapsed(!collapsed)
  }
  const pages = pageNames()
  const navigate = (page: ViewId): React.ReactElement => (
    <button type="button" key={page} title={pages[page]} aria-label={pages[page]}
      data-testid={'nav-' + page} aria-current={current === page ? 'page' : undefined}
      onClick={() => onChange(page)}>
      <PromptIcon name={page === 'prompts' ? 'prompt' : page} />
      <span>{pages[page]}</span>
    </button>
  )
  const platforms = frameworks.filter((f) => !f.platformId)
  const active = platforms.find((f) => f.id === platform)
  return (
    <>
      <aside className="sidebar" data-collapsed={collapsed}>
        <div className="brand" data-tauri-drag-region="">
          <strong><img src={quillIcon} alt="" width="24" height="24" draggable={false} />Quill</strong>
          <button className="icon-btn" onClick={toggle} aria-expanded={!collapsed}
            title={collapsed ? tr("展开侧栏") : tr("收起侧栏")}><PromptIcon name="sidebar" /></button>
        </div>
        <nav className="nav-tabs" aria-label={tr("资源库")}>
          {navigate('skills')}
          {navigate('prompts')}
          {navigate('archive')}
          {navigate('library')}
        </nav>
        {current === 'skills' && !collapsed && (
          <div className="platforms">
            <h2>{tr("平台")}</h2>
            {[{ id: 'all', name: tr("全部平台") }, ...platforms].map((fw) => (
              <button key={fw.id} aria-pressed={platform === fw.id} onClick={() => onPlatform(fw.id)}>
                <span className="truncate">{fw.name}</span>
                <span className="platform-count">{counts[fw.id]}</span>
              </button>
            ))}
          </div>
        )}
        <div className="sidebar-end">{navigate('settings')}</div>
      </aside>
      <header className="top-nav" data-tauri-drag-region="">
        <div className="crumbs">
          {current !== 'settings' && <span>{tr("资源库")}</span>}
          <h1>{pages[current]}</h1>
          {current === 'skills' && active && <strong>{active.name}</strong>}
        </div>
        {desktop?.available && (
          <button className="btn-ghost release-notice" onClick={() => onChange('settings')}>
            {tr("新版本")} {desktop.available}
          </button>
        )}
        <button type="button" className="quick-launch" data-testid="quick-launch"
          title={tr("选择 Prompt 复制，也可单击系统托盘图标")}
          onClick={() => void window.quill.quick.show().catch((error) => showError(error, tr("打开快速复制失败")))}>
          <PromptIcon name="copy" /> {tr("快速复制")}
          <kbd>{desktop ? (desktop.registered ? desktop.shortcut.split('+').join(' ') : tr("快捷键不可用"))
            : 'Ctrl Shift Space'}</kbd>
        </button>
        <WindowButtons />
      </header>
    </>
  )
}
