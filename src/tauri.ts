import { tr, message, setLocale, canLeaveSettings } from './renderer/src/lib/i18n'
import { invoke as call } from '@tauri-apps/api/core'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { listen } from '@tauri-apps/api/event'
import type { QuillApi } from '@shared/types'
import type { IpcContract } from '@shared/ipc'
import { parseGithubUrl } from '@shared/github-url'

async function invoke<C extends keyof IpcContract>(
  channel: C, ...args: IpcContract[C]['args']
): Promise<IpcContract[C]['result']> {
  const value = await call<IpcContract[C]['result']>('request', { channel, args })
  if (value && (channel.startsWith('skills:') || channel === 'config:get' || channel === 'config:update')) {
    const translate = (item: unknown) => {
      if (!item || typeof item !== 'object') return
      const row = item as Record<string, unknown>
      if (typeof row.parseError === 'string') row.parseError = message(row.parseError)
      if (typeof row.frameworkName === 'string' && row.frameworkName.endsWith(' · 共享')) row.frameworkName = message(row.frameworkName)
      if (Array.isArray(row.platformIds) && typeof row.name === 'string' && row.name.endsWith(' · 共享')) row.name = message(row.name)
    }
    if (Array.isArray(value)) value.forEach(translate)
    else {
      translate(value)
      if (typeof value === 'object' && 'activeRoots' in value && Array.isArray(value.activeRoots)) value.activeRoots.forEach(translate)
    }
  }
  return value
}

// Tauri broadcasts invalidations without values. Read current state on receipt.
function subscribe(event: 'skills:changed' | 'library:changed' | 'theme:changed' | 'desktop:changed', callback: () => void) {
  const off = listen(event, callback)
  return () => void off.then((stop) => stop())
}

const media = matchMedia('(prefers-color-scheme: dark)')
async function isDark() {
  const { theme } = await invoke('config:get')
  return theme === 'system' ? media.matches : theme === 'dark'
}

// Forward WebView2 paths only for the duration of the current drop.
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

function subscribeSkills(callback: () => void): () => void {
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

const api: QuillApi = {
  library: {
    environment: () => invoke('library:environment'),
    setup: target => invoke('library:setup', target),
    run: command => invoke('library:run', command),
    onChanged: callback => subscribe('library:changed', callback)
  },
  desktop: {
    status: () => invoke('desktop:status'),
    action: action => invoke('desktop:action', action),
    storage: () => invoke('desktop:storage'),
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
    repair: (id, dir, digest) => invoke('skills:repair', id, dir, digest),
    setPlatformReview: (dir, review, confirmed) => invoke('skills:setPlatformReview', dir, review, confirmed),
    setIndependent: (dir, enabled) => invoke('skills:setIndependent', dir, enabled),
    update: (input) => invoke('skills:update', input),
    remove: (frameworkId, dirName) => invoke('skills:remove', frameworkId, dirName),
    copies: (dirName) => invoke('skills:copies', dirName),
    diff: (dirName, a, b) => invoke('skills:diff', dirName, a, b),
    preview: (id, dirName, file, digest) => invoke('skills:preview', id, dirName, file, digest),
    sync: (source, dirName, targets) => invoke('skills:sync', source, dirName, targets),
    onChanged: subscribeSkills
  },
  updates: {
    bind: async (id, name, url) => invoke('updates:bind', id, name, url === null ? null : parseGithubUrl(url)),
    check: (sessionId) => invoke('updates:check', sessionId),
    preview: (sessionId, token, path, digest) => invoke('updates:preview', sessionId, token, path, digest),
    apply: (sessionId, tokens) => invoke('updates:apply', sessionId, tokens),
    discard: (sessionId) => invoke('updates:discard', sessionId)
  },
  marketplace: {
    inspectGithub: async (url) => invoke('marketplace:inspectGithub', parseGithubUrl(url)),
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
    hide: () => invoke('quick:hide')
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

const initial = await api.desktop.status()
setLocale(initial.locale)
if (currentWindow.label === 'main') {
  function mayClose() {
    return canLeaveSettings() && (!document.querySelector('[role="dialog"] textarea') ||
      confirm(tr("编辑窗口仍然打开，未保存的修改将丢失。确定关闭吗？")))
  }
  void listen('desktop:quit-requested', () => { if (mayClose()) void api.desktop.action('quit') })
  void currentWindow.onCloseRequested(async event => {
    if (!mayClose()) { event.preventDefault(); return }
    const action = (await api.desktop.status()).closeAction
    if (action === 'exit' || (action === 'ask' && confirm(tr("退出 Quill？选择取消将关闭主窗口，保留托盘和快捷键。")))) {
      event.preventDefault()
      await api.desktop.action('quit')
    }
  })
}

window.quill = api
await import('./renderer/src/main')
