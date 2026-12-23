import type { GithubSource } from './github-url'
import type {
  AppConfig,
  ArchiveRecord,
  BackupCreateResult,
  BackupInfo,
  BackupPreview,
  CreateSkillInput,
  GithubPreview,
  LibraryCommand,
  SyncTools,
  SetupLink,
  LibraryState,
  UpstreamCheck,
  UpstreamResult,
  HealthReport,
  InstallResult,
  PromptCategory,
  PromptItem,
  PromptRevision,
  RestoreOptions,
  RestoreResult,
  SkillCopy,
  SkillDetail,
  SkillDiff,
  SkillItem,
  DesktopApi,
  UpdateSkillInput
} from './types'

export interface FileFilter {
  name: string
  extensions: string[]
}

type DesktopRequest<K extends keyof DesktopApi> = {
  args: Parameters<DesktopApi[K]>
  result: Awaited<ReturnType<DesktopApi[K]>>
}

/** Requests accepted by the Tauri command dispatcher. */
export interface IpcContract {
  'library:environment': { args: []; result: SyncTools }
  'library:setup': { args: [target: SetupLink]; result: void }
  'library:run': { args: [command: LibraryCommand]; result: LibraryState }
  'desktop:storage': DesktopRequest<'storage'>
  'desktop:action': DesktopRequest<'action'>
  'desktop:status': DesktopRequest<'status'>
  'desktop:set': DesktopRequest<'set'>
  'desktop:openBackups': DesktopRequest<'openBackups'>
  'desktop:check': DesktopRequest<'check'>
  'desktop:releases': DesktopRequest<'releases'>
  'prompts:previewImport': DesktopRequest<'preview'>
  'prompts:import': DesktopRequest<'importRows'>

  'config:get': { args: []; result: AppConfig }
  'config:update': { args: [partial: Partial<AppConfig>]; result: AppConfig }

  'skills:list': { args: [frameworkId: string]; result: SkillItem[] }
  'skills:openFolder': { args: [frameworkId: string, dirName: string]; result: void }
  'skills:get': { args: [frameworkId: string, dirName: string]; result: SkillDetail | null }
  'skills:installFromPath': {
    args: [sourcePath: string, frameworkIds: string[], overwrite?: boolean]
    result: InstallResult
  }
  'skills:installFromZip': {
    args: [zipPath: string, frameworkIds: string[], overwrite?: boolean]
    result: InstallResult
  }
  'skills:create': { args: [input: CreateSkillInput]; result: SkillDetail }
  'skills:repair': { args: [frameworkId: string, dirName: string, digest: string]; result: SkillDetail }
  'skills:setPlatformReview': { args: [dirName: string, reviewId: string, confirmed: boolean]; result: void }
  'skills:setIndependent': { args: [dirName: string, enabled: boolean]; result: void }
  'skills:update': { args: [input: UpdateSkillInput]; result: SkillDetail }
  'skills:remove': { args: [frameworkId: string, dirName: string]; result: void }
  'skills:copies': { args: [dirName: string]; result: SkillCopy[] }
  'skills:diff': { args: [dirName: string, a: string, b: string]; result: SkillDiff }
  'skills:preview': {
    args: [frameworkId: string, dirName: string, file: string, digest: string]
    result: string
  }
  'skills:sync': {
    args: [source: string, dirName: string, targets: string[]]
    result: InstallResult
  }
  'updates:bind': { args: [frameworkId: string, dirName: string, source: GithubSource | null]; result: void }
  'updates:check': { args: [sessionId: string]; result: UpstreamCheck[] }
  'updates:preview': { args: [sessionId: string, token: string, path: string, digest: string]; result: string }
  'updates:apply': { args: [sessionId: string, tokens: string[]]; result: UpstreamResult }
  'updates:discard': { args: [sessionId: string]; result: void }
  'marketplace:inspectGithub': { args: [source: GithubSource]; result: GithubPreview }
  'marketplace:installGithub': {
    args: [sessionId: string, dirNames: string[], frameworkIds: string[], overwrite?: boolean]
    result: InstallResult
  }
  'marketplace:cancelGithub': { args: [sessionId: string]; result: void }

  'archive:list': { args: []; result: ArchiveRecord[] }
  'archive:restore': {
    args: [id: string, frameworkIds: string[], overwrite?: boolean]
    result: InstallResult
  }
  'archive:deletePermanent': { args: [id: string]; result: void }

  'prompts:favorite': { args: [id: string, value: boolean]; result: void }
  'prompts:used': { args: [id: string]; result: void }
  'prompts:list': { args: [query?: string, tag?: string]; result: PromptItem[] }
  'prompts:create': { args: [title: string, body: string, tags: string[]]; result: PromptItem }
  'prompts:update': {
    args: [id: string, title: string, body: string, tags: string[]]
    result: PromptItem
  }
  'prompts:delete': { args: [id: string]; result: void }
  'prompts:listRevisions': { args: [id: string]; result: PromptRevision[] }
  'prompts:restoreRevision': { args: [promptId: string, revisionId: number]; result: PromptItem }
  'prompts:listCategories': { args: []; result: PromptCategory[] }
  'prompts:createCategory': { args: [name: string]; result: PromptCategory[] }
  'prompts:renameCategory': {
    args: [oldName: string, newName: string]
    result: PromptCategory[]
  }
  'prompts:deleteCategory': { args: [name: string]; result: PromptCategory[] }
  'prompts:exportOne': { args: [id: string]; result: string }
  'prompts:exportAll': { args: []; result: string[] }

  'backup:info': { args: []; result: BackupInfo }
  'backup:create': {
    args: [options?: { includeSkills?: boolean }]
    result: BackupCreateResult | null
  }
  'backup:pick': { args: []; result: string | null }
  'backup:inspect': { args: [filePath: string]; result: BackupPreview }
  'backup:restore': {
    args: [filePath: string, options?: Partial<RestoreOptions>]
    result: RestoreResult
  }

  'health:check': { args: []; result: HealthReport }
  'health:fix': { args: [issueId: string]; result: HealthReport }

  'app:relaunch': { args: []; result: void }

  'quick:show': { args: []; result: void }
  'quick:hide': { args: []; result: void }

  'shell:pickFile': { args: [filters?: FileFilter[]]; result: string | null }
  'shell:pickDirectory': { args: []; result: string | null }
}
