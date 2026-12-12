import { useEffect, useState } from 'react'
import type { AppConfig, DesktopStatus } from '@shared/types'
import TopNav, { type ViewId } from './components/TopNav'
import ArchiveView from './views/ArchiveView'
import SkillsView from './views/SkillsView'
import PromptsView from './views/PromptsView'
import SettingsView from './views/SettingsView'
import { useTheme } from './lib/useTheme'

export default function App(): React.ReactElement {
  const [view, setView] = useState<ViewId>('skills')
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [platform, setPlatform] = useState('all')
  const [config, setConfig] = useState<AppConfig | null>(null)

  const [desktop, setDesktop] = useState<DesktopStatus>()
  useEffect(() => {
    const api = window.aibench.desktop
    if (!api) return
    let revision = 0
    const refresh = (): void => {
      const id = ++revision
      void api.status().then((s) => { if (id === revision) setDesktop(s) })
    }
    const stop = api.onChanged(refresh)
    refresh()
    return () => { revision++; stop() }
  }, [])

  useTheme()

  useEffect(() => {
    window.aibench.config.get().then(setConfig)
  }, [])

  const reloadConfig = async (): Promise<void> => {
    const next = await window.aibench.config.get()
    if (!next.frameworks.some((f) => f.id === platform)) setPlatform('all')
    setConfig(next)
  }

  if (!config) {
    return (
      <div className="flex h-screen items-center justify-center text-sm text-slate-500">
        加载中…
      </div>
    )
  }

  return (
    <div className="app-shell">
      <TopNav desktop={desktop} current={view} onChange={setView} frameworks={config.frameworks}
        platform={platform} onPlatform={setPlatform} counts={counts} />
      <main className="app-main">
        {view === 'skills' && <SkillsView config={config} platform={platform} onCounts={setCounts} />}
        {view === 'archive' && <ArchiveView config={config} />}
        {view === 'prompts' && <PromptsView />}
        {view === 'settings' && <SettingsView desktop={desktop} config={config} onSaved={reloadConfig} />}
      </main>
    </div>
  )
}
