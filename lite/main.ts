import { invoke as call } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import type { AibenchApi } from '@shared/types'
import type { IpcArgs, IpcChannel, IpcEventArgs, IpcEvent, IpcResult } from '@shared/ipc'
import { parseGithubUrl } from '../src/main/github-url'

function invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResult<C>> {
  return call('request', { channel, args })
}

function subscribe<E extends IpcEvent>(event: E, callback: (...args: IpcEventArgs<E>) => void) {
  const off = listen<IpcEventArgs<E>>(event, ({ payload }) => callback(...(payload ?? [])))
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
function desktopCall<T>(channel: string, ...args: unknown[]): Promise<T> {
  return call('request', { channel, args })
}

const api: AibenchApi = {
  desktop: {
    status: () => desktopCall('desktop:status'),
    set: (key, value) => desktopCall('desktop:set', key, value),
    onChanged: (callback) => {
      const off = listen('desktop:changed', callback)
      return () => void off.then((stop) => stop())
    },
    openBackups: () => desktopCall('desktop:openBackups'),
    check: () => desktopCall('desktop:check'),
    releases: () => desktopCall('desktop:releases'),
    preview: (files) => desktopCall('prompts:previewImport', files),
    importRows: (rows) => desktopCall('prompts:import', rows)
  },
  windowControls: {
    minimize: () => currentWindow.minimize(),
    toggleMaximize: () => currentWindow.toggleMaximize(),
    isMaximized: () => currentWindow.isMaximized(),
    close: () => currentWindow.close()
  },
  config: {
    get: () => invoke('config:get'),
    update: (partial) => invoke('config:update', partial)
  },
  skills: {
    openFolder: (id, dir) => invoke('skills:openFolder', id, dir),
    list: (frameworkId) => invoke('skills:list', frameworkId),
    get: (frameworkId, dirName) => invoke('skills:get', frameworkId, dirName),
    installFromPath: (sourcePath, frameworkIds, overwrite) =>
      invoke('skills:installFromPath', sourcePath, frameworkIds, overwrite),
    installFromZip: (zipPath, frameworkIds, overwrite) =>
      invoke('skills:installFromZip', zipPath, frameworkIds, overwrite),
    create: (input) => invoke('skills:create', input),
    update: (input) => invoke('skills:update', input),
    remove: (frameworkId, dirName) => invoke('skills:remove', frameworkId, dirName),
    copies: (dirName) => invoke('skills:copies', dirName),
    diff: (dirName, a, b) => invoke('skills:diff', dirName, a, b),
    preview: (id, dirName, file, digest) => invoke('skills:preview', id, dirName, file, digest),
    sync: (source, dirName, targets) => invoke('skills:sync', source, dirName, targets),
    onChanged: (callback) => {
      let timer: number | undefined
      const off = subscribe('skills:changed', () => {
        window.clearTimeout(timer)
        timer = window.setTimeout(callback, 200)
      })
      return () => {
        off()
        window.clearTimeout(timer)
      }
    }
  },
  marketplace: {
    inspectGithub: async (url) => call('request', { channel: 'marketplace:inspectGithub', args: [parseGithubUrl(url)] }),
    installGithub: (sessionId, dirNames, frameworkIds, overwrite) =>
      invoke('marketplace:installGithub', sessionId, dirNames, frameworkIds, overwrite),
    cancelGithub: (sessionId) => invoke('marketplace:cancelGithub', sessionId)
  },
  archive: {
    list: () => invoke('archive:list'),
    restore: (id, frameworkIds, overwrite) =>
      invoke('archive:restore', id, frameworkIds, overwrite),
    deletePermanent: (id) => invoke('archive:deletePermanent', id)
  },
  prompts: {
    favorite: (id, value) => invoke('prompts:favorite', id, value),
    used: (id) => invoke('prompts:used', id),
    list: (query, tag) => invoke('prompts:list', query, tag),
    create: (title, body, tags) => invoke('prompts:create', title, body, tags),
    update: (id, title, body, tags) => invoke('prompts:update', id, title, body, tags),
    delete: (id) => invoke('prompts:delete', id),
    listRevisions: (id) => invoke('prompts:listRevisions', id),
    restoreRevision: (promptId, revisionId) =>
      invoke('prompts:restoreRevision', promptId, revisionId),
    listCategories: () => invoke('prompts:listCategories'),
    createCategory: (name) => invoke('prompts:createCategory', name),
    renameCategory: (oldName, newName) => invoke('prompts:renameCategory', oldName, newName),
    deleteCategory: (name) => invoke('prompts:deleteCategory', name),
    exportOne: (id) => invoke('prompts:exportOne', id),
    exportAll: () => invoke('prompts:exportAll')
  },
  backup: {
    info: () => invoke('backup:info'),
    create: (options) => invoke('backup:create', options),
    pick: () => invoke('backup:pick'),
    inspect: (path) => invoke('backup:inspect', path),
    restore: (path, options) => invoke('backup:restore', path, options)
  },
  health: {
    check: () => invoke('health:check'),
    fix: (issueId) => invoke('health:fix', issueId)
  },
  app: {
    relaunch: () => invoke('app:relaunch')
  },
  quick: {
    show: () => invoke('quick:show'),
    hide: () => invoke('quick:hide'),
    onOpened: (callback) => subscribe('quick:opened', callback)
  },
  shell: {
    pickFile: (filters) => invoke('shell:pickFile', filters),
    pickDirectory: () => invoke('shell:pickDirectory'),
    getFilePath: (file) => dropped.get(file) ?? ''
  },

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
}

if (getCurrentWindow().label === 'main') {
  void getCurrentWindow().onCloseRequested((event) => {
    if (document.querySelector('[role="dialog"] textarea') && !confirm('编辑窗口仍然打开，未保存的修改将丢失。确定关闭吗？')) {
      event.preventDefault()
    }
  })
}

window.aibench = api
await import('../src/renderer/src/main')
