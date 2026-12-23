import { tr, locale, setLocale, canLeaveSettings } from './lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { AppConfig, DesktopStatus, LibraryStart } from '@shared/types'
import TopNav, { type ViewId } from './components/TopNav'
import LibraryView from './views/LibraryView'
import ArchiveView from './views/ArchiveView'
import SkillsView from './views/SkillsView'
import PromptsView from './views/PromptsView'
import SettingsView from './views/SettingsView'
import { useTheme } from './lib/useTheme'

export default function App(): React.ReactElement {
  const [view, setView] = useState<ViewId>('skills')
  const [start, setStart] = useState<LibraryStart>('local')
  const openLibrary = (goal: LibraryStart) => { setStart(goal); setView('library') }
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [platform, setPlatform] = useState('all')
  const [config, setConfig] = useState<AppConfig | null>(null)

  const [desktop, setDesktop] = useState<DesktopStatus>()
  useEffect(() => {
    const api = window.quill.desktop
    let revision = 0
    const refresh = (): void => {
      const id = ++revision
      void api.status().then((s) => { if (id === revision) { setLocale(s.locale); setDesktop(s) } })
    }
    const stop = api.onChanged(refresh)
    refresh()
    return () => { revision++; stop() }
  }, [])

  useTheme()

  useEffect(() => {
    let active = true
    void window.quill.config.get().then(c => { if (active) setConfig(c) })
    return () => { active = false }
  }, [desktop?.locale ?? locale()])

  const reloadConfig = async (): Promise<void> => {
    const next = await window.quill.config.get()
    if (next.disabledPlatforms?.includes(platform) || !next.frameworks.some((f) => f.id === platform)) setPlatform('all')
    setConfig(next)
  }

  const active = useMemo(() => config && ({
    ...config, frameworks: config.activeRoots ?? config.frameworks
  }), [config])
  if (!config || !active) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-slate-500">
        {tr("加载中…")}
      </div>
    )
  }

  return (
    <div className="app-shell">
      <TopNav desktop={desktop} current={view} onChange={next => { if (next !== view && !canLeaveSettings()) return; setStart('local'); setView(next) }} frameworks={config.frameworks.filter(f => !config.disabledPlatforms?.includes(f.id))}
        platform={platform} onPlatform={setPlatform} counts={counts} />
      <main className="app-main">
        {view === 'skills' && <SkillsView openSettings={() => setView('settings')} openLibrary={openLibrary} config={active} platform={platform} onCounts={setCounts} />}
        {view === 'library' && <LibraryView start={start} config={active} />}
        {view === 'archive' && <ArchiveView config={active} />}
        {view === 'prompts' && <PromptsView />}
        {view === 'settings' && <SettingsView desktop={desktop} config={config} onSaved={reloadConfig} />}
      </main>
    </div>
  )
}
