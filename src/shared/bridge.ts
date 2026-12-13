import type { IpcArgs, IpcChannel, IpcResult } from './ipc'
import type { AibenchApi } from './types'

// The two hosts handle themes and GitHub source parsing at different boundaries.
export type SharedChannel = Exclude<IpcChannel, 'theme:get' | 'theme:setMode' | 'marketplace:inspectGithub'>

type Invoke = <C extends SharedChannel>(channel: C, ...args: IpcArgs<C>) => Promise<IpcResult<C>>

interface Host extends Pick<AibenchApi, 'theme' | 'desktop' | 'windowControls'> {
  inspectGithub: AibenchApi['marketplace']['inspectGithub']
  getFilePath: AibenchApi['shell']['getFilePath']
  onSkillsChanged: AibenchApi['skills']['onChanged']
  onQuickOpened: AibenchApi['quick']['onOpened']
}

/** Expose only the named renderer operations. Raw IPC stays inside the host. */
export function createApi(invoke: Invoke, host: Host): AibenchApi {
  return {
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
      onChanged: host.onSkillsChanged
    },
    marketplace: {
      inspectGithub: host.inspectGithub,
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
      onOpened: host.onQuickOpened
    },
    shell: {
      pickFile: (filters) => invoke('shell:pickFile', filters),
      pickDirectory: () => invoke('shell:pickDirectory'),
      getFilePath: host.getFilePath
    },
    theme: host.theme,
    ...(host.desktop && { desktop: host.desktop }),
    ...(host.windowControls && { windowControls: host.windowControls })
  }
}
