import { invoke as call } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import { createApi, type SharedChannel } from '@shared/bridge'
import type { DesktopApi } from '@shared/types'
import type { IpcContract } from '@shared/ipc'
import { parseGithubUrl, type GithubSource } from '@shared/github-url'

type DesktopRequest<K extends keyof DesktopApi> = {
  args: Parameters<DesktopApi[K]>
  result: Awaited<ReturnType<DesktopApi[K]>>
}

type LiteContract = Pick<IpcContract, SharedChannel> & {
  'marketplace:inspectGithub': { args: [GithubSource]; result: IpcContract['marketplace:inspectGithub']['result'] }
  'desktop:status': DesktopRequest<'status'>
  'desktop:set': DesktopRequest<'set'>
  'desktop:openBackups': DesktopRequest<'openBackups'>
  'desktop:check': DesktopRequest<'check'>
  'desktop:releases': DesktopRequest<'releases'>
  'prompts:previewImport': DesktopRequest<'preview'>
  'prompts:import': DesktopRequest<'importRows'>
}

function invoke<C extends keyof LiteContract>(
  channel: C, ...args: LiteContract[C]['args']
): Promise<LiteContract[C]['result']> {
  return call('request', { channel, args })
}

// Tauri broadcasts invalidations without values. Read current state on receipt.
function subscribe(event: 'skills:changed' | 'theme:changed' | 'desktop:changed' | 'quick:opened', callback: () => void) {
  const off = listen(event, callback)
  return () => void off.then((stop) => stop())
}

const media = matchMedia('(prefers-color-scheme: dark)')
async function isDark() {
  const { theme } = await invoke('config:get')
  return theme === 'system' ? media.matches : theme === 'dark'
}

// Native WebView2 drop events carry absolute paths. Forward only the current
// drop through the same handler the shared Skills view uses in Electron.
const dropped = new WeakMap<File, string>()
void listen<{ paths: string[] }>('tauri://drag-drop', ({ payload }) => {
  const path = payload.paths[0]
  const view = document.querySelector('.page-shell')
  if (!path || !view) return
  const file = new File([], path.split(/[\\/]/).pop() || 'skill')
  dropped.set(file, path)
  const items = new DataTransfer()
  items.items.add(file)
  view.dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: items }))
})

const currentWindow = getCurrentWindow()

const api = createApi(invoke, {
  desktop: {
    status: () => invoke('desktop:status'),
    set: (key, value) => invoke('desktop:set', key, value),
    onChanged: (callback) => subscribe('desktop:changed', callback),
    openBackups: () => invoke('desktop:openBackups'),
    check: () => invoke('desktop:check'),
    releases: () => invoke('desktop:releases'),
    preview: (files) => invoke('prompts:previewImport', files),
    importRows: (rows) => invoke('prompts:import', rows)
  },
  windowControls: {
    minimize: () => currentWindow.minimize(),
    toggleMaximize: () => currentWindow.toggleMaximize(),
    isMaximized: () => currentWindow.isMaximized(),
    close: () => currentWindow.close()
  },
  inspectGithub: async (url) => invoke('marketplace:inspectGithub', parseGithubUrl(url)),
  getFilePath: (file) => dropped.get(file) ?? '',
  onSkillsChanged: (callback) => {
    let timer: number | undefined
    const off = subscribe('skills:changed', () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(callback, 200)
    })
    return () => {
      off()
      window.clearTimeout(timer)
    }
  },
  onQuickOpened: (callback) => subscribe('quick:opened', callback),
  theme: {
    get: isDark,
    setMode: async (theme) => {
      await invoke('config:update', { theme })
      return isDark()
    },
    onChanged: (callback) => {
      const update = () => void isDark().then(callback)
      media.addEventListener('change', update)
      const stop = subscribe('theme:changed', update)
      return () => {
        media.removeEventListener('change', update)
        stop()
      }
    }
  }
})

if (currentWindow.label === 'main') {
  void currentWindow.onCloseRequested((event) => {
    if (document.querySelector('[role="dialog"] textarea') && !confirm('编辑窗口仍然打开，未保存的修改将丢失。确定关闭吗？')) {
      event.preventDefault()
    }
  })
}

window.aibench = api
await import('../src/renderer/src/main')
