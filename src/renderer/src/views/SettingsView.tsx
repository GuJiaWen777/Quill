import { useState } from 'react'
import type { AppConfig, DesktopStatus, ThemeMode } from '@shared/types'
import PlatformSettings from '../components/PlatformSettings'
import DesktopSettings from '../components/DesktopSettings'
import BackupRestoreSection from '../components/BackupRestoreSection'
import HealthSection from '../components/HealthSection'
import { showError } from '../lib/errors'

interface Props {
  desktop?: DesktopStatus
  config: AppConfig
  onSaved: () => Promise<void>
}

export default function SettingsView({ desktop, config, onSaved }: Props): React.ReactElement {
  const [draft, setDraft] = useState<AppConfig>(config)
  const save = async (): Promise<void> => {
    try {
      setDraft(await window.quill.config.update(draft))
      await onSaved()
      alert('设置已保存')
    } catch (error) {
      showError(error, '保存设置失败')
    }
  }

  const setTheme = async (theme: ThemeMode): Promise<void> => {
    setDraft((current) => ({ ...current, theme }))
    const isDark = await window.quill.theme.setMode(theme)
    document.documentElement.classList.toggle('dark', isDark)
    await onSaved()
  }

  const handleRestored = async (): Promise<void> => {
    // A restore may replace config.json; drop any stale draft so saving the
    // form later cannot overwrite the restored settings.
    setDraft(await window.quill.config.get())
    await onSaved()
  }

  const pickPath = async (key: 'archivePath' | 'exportPath'): Promise<void> => {
    const dir = await window.quill.shell.pickDirectory()
    if (dir) setDraft({ ...draft, [key]: dir })
  }

  return (
    <div className="page-shell">
      <div className="content-scroll">
        <div className="max-w-5xl space-y-4">
          {desktop && <DesktopSettings status={desktop} api={window.quill.desktop} />}
          <section className="card space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="font-semibold text-slate-950 dark:text-white">外观</h3>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  主题切换会立即生效，不需要等待保存设置。
                </p>
              </div>
              <div className="segmented">
                {[
                  { value: 'system', label: '跟随系统' },
                  { value: 'light', label: '浅色' },
                  { value: 'dark', label: '深色' }
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={`theme-${option.value}`}
                    className={
                      draft.theme === option.value
                        ? 'segmented-item segmented-active'
                        : 'segmented-item'
                    }
                    onClick={() => void setTheme(option.value as ThemeMode)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </section>

          <PlatformSettings config={draft} onChange={setDraft} />

          <section className="card space-y-4">
            <div>
              <h3 className="font-semibold text-slate-950 dark:text-white">数据目录</h3>
              <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                指定归档与 Prompt 导出位置。
              </p>
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                归档目录
              </span>
              <div className="mt-1 flex gap-2">
                <input className="input font-mono text-xs" value={draft.archivePath} readOnly />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={() => void pickPath('archivePath')}
                >
                  浏览
                </button>
              </div>
            </div>
            <div>
              <span className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                Prompt 导出目录
              </span>
              <div className="mt-1 flex gap-2">
                <input className="input font-mono text-xs" value={draft.exportPath} readOnly />
                <button
                  type="button"
                  className="btn-secondary shrink-0"
                  onClick={() => void pickPath('exportPath')}
                >
                  浏览
                </button>
              </div>
            </div>
          </section>

          <BackupRestoreSection onRestored={handleRestored} />

          <HealthSection />

          <div className="flex justify-end">
            <button type="button" className="btn-primary" onClick={() => void save()}>
              保存设置
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
