export type ThemeMode = 'system' | 'light' | 'dark'

export interface Framework {
  platformIds?: string[]
  platformId?: string
  id: string
  name: string
  path: string
  builtIn: boolean
}

export interface AppConfig {
  frameworks: Framework[]
  disabledPlatforms?: string[]
  activeRoots?: Framework[]
  platformDefaults?: Framework[]
  detectedPlatforms?: string[]
  archivePath: string
  exportPath: string
  theme: ThemeMode
}

export interface SkillMeta {
  name: string
  description: string
}

export interface SkillItem {
  github?: import('./github-url').GithubSource
  linked?: boolean
  realPath?: string
  dirName: string
  frameworkId: string
  frameworkName: string
  path: string
  meta: SkillMeta
  modifiedAt: string
  parseError?: string
  repairDigest?: string
  independent?: boolean
}

export interface SkillDetail extends SkillItem {
  body: string
}

export interface SkillCopy {
  linked?: boolean
  frameworkId: string
  frameworkName: string
  path: string
  exists: boolean
  modifiedAt: string | null
  contentHash: string | null
  normalizedHash?: string
  platformFiles?: string[]
  platformReviewId?: string
  platformConfirmed?: boolean
}

export type SkillFileStatus = 'same' | 'modified' | 'onlyA' | 'onlyB'

export interface SkillFileDiff {
  path: string
  lineEndingsOnly?: boolean
  status: SkillFileStatus
  previewable: boolean
  aDigest: string | null
  bDigest: string | null
  aSize: number
  bSize: number
}

export interface SkillDiff {
  dirName: string
  a: { frameworkId: string; frameworkName: string }
  b: { frameworkId: string; frameworkName: string }
  identical: boolean
  files: SkillFileDiff[]
}

export interface ArchiveRecord {
  id: string
  dirName: string
  removedFrom: string
  originalPath: string
  removedAt: string
  archivePath: string
  meta: SkillMeta
}

export interface PromptItem {
  favorite?: boolean
  lastUsed?: string
  id: string
  title: string
  body: string
  tags: string[]
  createdAt: string
  updatedAt: string
}

export interface PromptCategory {
  name: string
  promptCount: number
}

export interface PromptRevision {
  id: number
  promptId: string
  title: string
  body: string
  tags: string[]
  createdAt: string
}

export interface BackupCounts {
  prompts: number
  categories: number
  revisions: number
  archivedSkills: number
  skills: number
}

export interface BackupFrameworkRef {
  id: string
  name: string
  path: string
}

export interface BackupSkillRef {
  frameworkId: string
  dirName: string
}

export interface BackupManifest {
  format: 'quill-backup' | 'aibench-backup'
  version: number
  createdAt: string
  appVersion: string
  includeSkills: boolean
  frameworks: BackupFrameworkRef[]
  skills: BackupSkillRef[]
  counts: BackupCounts
}

export interface BackupInfo {
  dataDir: string
  configPath: string
  dbPath: string
  archivePath: string
}

export interface BackupPreview {
  path: string
  size: number
  manifest: BackupManifest
  hasConfig: boolean
  hasArchive: boolean
}

export interface BackupCreateResult {
  path: string
  size: number
  manifest: BackupManifest
}

export interface RestoreOptions {
  restoreConfig: boolean
  restoreSkills: boolean
  overwriteSkills: boolean
}

export type RestoreSkipReason = 'FRAMEWORK_NOT_FOUND' | 'TARGET_EXISTS' | 'MISSING_IN_BACKUP'

export interface RestoreSkip {
  frameworkId: string
  dirName: string
  reason: RestoreSkipReason
}

export interface RestoreResult {
  manifest: BackupManifest
  safetyBackupPath: string
  archiveRestored: boolean
  skillsInstalled: string[]
  skillsSkipped: RestoreSkip[]
}

export type HealthSeverity = 'error' | 'warning' | 'info'

export interface HealthIssue {
  id: string
  severity: HealthSeverity
  code: string
  title: string
  detail: string
  fixable: boolean
}

export interface HealthReport {
  checkedAt: string
  issues: HealthIssue[]
  summary: { errors: number; warnings: number; infos: number; total: number }
}

export interface InstallConflict {
  dirName: string
  targetPath: string
}

export interface InstallResult {
  installed: string[]
  conflicts: InstallConflict[]
}

export interface UpstreamCheck {
  frameworkId: string
  dirName: string
  status: 'current' | 'available' | 'local' | 'conflict' | 'failed'
  token?: string
  diff?: SkillDiff
  error?: string
}

export interface UpstreamResult {
  updates: Record<string, string>
  installed: string[]
  failed: { token: string; error: string }[]
}

export interface GithubSkillFile {
  path: string
  size: number
  /** Executable or source file the user should review before installing. */
  isScript: boolean
}

export interface GithubSkillPreview {
  dirName: string
  name: string
  description: string
  relativePath: string
  body: string
  files: GithubSkillFile[]
  fileCount: number
  totalBytes: number
  scriptCount: number
  parseError?: string
}

export interface GithubPreview {
  sessionId: string
  repo: string
  ref: string
  subdir: string
  skills: GithubSkillPreview[]
  totalBytes: number
  /** True when the repo contained more skills/files than the preview cap. */
  truncated: boolean
}

export interface CreateSkillInput {
  frameworkId: string
  dirName: string
  name: string
  description: string
  body: string
}

export interface UpdateSkillInput {
  frameworkId: string
  dirName: string
  name: string
  description: string
  body: string
}

export type ImportRow = Pick<PromptItem, 'title' | 'body' | 'tags'>

export type Language = 'system' | 'en' | 'zh-CN'
export type DesktopAction = 'data' | 'install' | 'issues' | 'repository' | 'notices' | 'cache' | 'uninstall' | 'quit'
export interface StorageReport { database: number; archive: number; library: number; backups: number; cache: number }

export interface DesktopStatus {
  language: Language
  locale: Exclude<Language, 'system'>
  closeAction: 'tray' | 'exit' | 'ask'
  retention: number
  installed: boolean
  portable: boolean
  startup: 'off' | 'normal' | 'silent' | 'portable' | 'unknown' | 'other'
  shortcut: string
  registered: boolean
  autoBackup: boolean
  lastBackup: string | null
  backupError: string | null
  version: string
  autoCheck: boolean
  lastCheck: string | null
  available: string | null
  checkError: string | null
}

export interface DesktopApi {
  status: () => Promise<DesktopStatus>
  action: (action: DesktopAction) => Promise<void>
  storage: () => Promise<StorageReport>
  set: (key: 'startup' | 'shortcut' | 'autoBackup' | 'autoCheck' | 'retention' | 'language' | 'closeAction', value: string | boolean | number) => Promise<void>
  onChanged: (callback: () => void) => () => void
  openBackups: () => Promise<void>
  check: () => Promise<void>
  releases: () => Promise<void>
  preview: (files: { name: string; content: string }[]) => Promise<ImportRow[]>
  importRows: (rows: ImportRow[]) => Promise<{ added: number; skipped: number }>
}

export interface LibraryEntry {
  frameworkId: string
  dirName: string
  hash: string
  origin?: { client: string; linkedTo?: string; version?: string; commit?: string; templates: string[] }
  binding?: { source: import('./github-url').GithubSource; baseline: string }
}

export interface RestoreTarget {
  key: string
  frameworkId: string
  expected: string | null
}

export interface MigrationPreview {
  token: string
  entries: Record<string, LibraryEntry>
  groups: Record<string, string[]>
  warnings: string[]
}

export type SyncTools = { git: boolean; manager: boolean; gh: boolean }
export type SetupLink = 'git' | 'gh' | 'new'
export type LibraryStart = 'local' | 'import' | 'sync'
export type LibraryCommand = (
  | { op: 'importPreview'; path: string; personal: string }
  | { op: 'importApply'; path: string; personal: string; name: string; keys: string[]; token: string }
  | { op: 'status' | 'disconnect' }
  | { op: 'login'; manager?: boolean }
  | { op: 'saveUpdates'; updates: Record<string, string> }
  | { op: 'switch' | 'create' | 'copy'; name: string }
  | { op: 'save'; keys: string[]; message: string }
  | { op: 'auto'; enabled: boolean; keys: string[] }
  | { op: 'version'; id: string }
  | { op: 'restore'; id: string; targets: RestoreTarget[] }
  | { op: 'connect' | 'push'; remote: string }
  | { op: 'pull' | 'keepAndPull'; remote: string; name: string }
) & { active?: string; head?: string }

export interface LibraryState {
  path: string
  active: string
  profiles: string[]
  auto: boolean
  remote: string
  account: string
  checkedAt: string
  sync: 'offline' | 'unknown' | 'empty' | 'synced' | 'unpublished' | 'ahead' | 'behind' | 'diverged'
  history: { id: string; time: string; message: string }[]
  live: Record<string, LibraryEntry>
  saved: Record<string, LibraryEntry>
  blocked: { key: string; error: string }[]
  error: string
  message: string
  preview?: Record<string, LibraryEntry>
  result?: { installed: string[]; failed: { key: string; error: string }[] }
  branches?: string[]
  migration?: MigrationPreview
}

export interface QuillApi {
  library: {
    environment: () => Promise<SyncTools>
    setup: (target: SetupLink) => Promise<void>
    run: (command: LibraryCommand) => Promise<LibraryState>
    onChanged: (callback: () => void) => () => void
  }
  desktop: DesktopApi
  windowControls: {
    minimize: () => Promise<void>
    toggleMaximize: () => Promise<void>
    isMaximized: () => Promise<boolean>
    close: () => Promise<void>
  }
  config: {
    get: () => Promise<AppConfig>
    update: (partial: Partial<AppConfig>) => Promise<AppConfig>
  }
  skills: {
    openFolder: (frameworkId: string, dirName: string) => Promise<void>
    list: (frameworkId: string) => Promise<SkillItem[]>
    get: (frameworkId: string, dirName: string) => Promise<SkillDetail | null>
    installFromPath: (
      sourcePath: string,
      frameworkIds: string[],
      overwrite?: boolean
    ) => Promise<InstallResult>
    installFromZip: (
      zipPath: string,
      frameworkIds: string[],
      overwrite?: boolean
    ) => Promise<InstallResult>
    create: (input: CreateSkillInput) => Promise<SkillDetail>
    repair: (frameworkId: string, dirName: string, digest: string) => Promise<SkillDetail>
    setIndependent: (dirName: string, enabled: boolean) => Promise<void>
    setPlatformReview: (dirName: string, reviewId: string, confirmed: boolean) => Promise<void>
    update: (input: UpdateSkillInput) => Promise<SkillDetail>
    remove: (frameworkId: string, dirName: string) => Promise<void>
    copies: (dirName: string) => Promise<SkillCopy[]>
    diff: (dirName: string, a: string, b: string) => Promise<SkillDiff>
    preview: (frameworkId: string, dirName: string, file: string, digest: string) => Promise<string>
    sync: (source: string, dirName: string, targets: string[]) => Promise<InstallResult>
    onChanged: (callback: () => void) => () => void
  }
  archive: {
    list: () => Promise<ArchiveRecord[]>
    restore: (id: string, frameworkIds: string[], overwrite?: boolean) => Promise<InstallResult>
    deletePermanent: (id: string) => Promise<void>
  }
  prompts: {
    favorite: (id: string, value: boolean) => Promise<void>
    used: (id: string) => Promise<void>
    list: (query?: string, tag?: string) => Promise<PromptItem[]>
    create: (title: string, body: string, tags: string[]) => Promise<PromptItem>
    update: (
      id: string,
      title: string,
      body: string,
      tags: string[]
    ) => Promise<PromptItem>
    delete: (id: string) => Promise<void>
    listRevisions: (id: string) => Promise<PromptRevision[]>
    restoreRevision: (promptId: string, revisionId: number) => Promise<PromptItem>
    listCategories: () => Promise<PromptCategory[]>
    createCategory: (name: string) => Promise<PromptCategory[]>
    renameCategory: (oldName: string, newName: string) => Promise<PromptCategory[]>
    deleteCategory: (name: string) => Promise<PromptCategory[]>
    exportOne: (id: string) => Promise<string>
    exportAll: () => Promise<string[]>
  }
  updates: {
    bind: (frameworkId: string, dirName: string, url: string | null) => Promise<void>
    check: (sessionId: string) => Promise<UpstreamCheck[]>
    preview: (sessionId: string, token: string, path: string, digest: string) => Promise<string>
    apply: (sessionId: string, tokens: string[]) => Promise<UpstreamResult>
    discard: (sessionId: string) => Promise<void>
  }
  marketplace: {
    inspectGithub: (url: string) => Promise<GithubPreview>
    installGithub: (
      sessionId: string,
      dirNames: string[],
      frameworkIds: string[],
      overwrite?: boolean
    ) => Promise<InstallResult>
    cancelGithub: (sessionId: string) => Promise<void>
  }
  backup: {
    info: () => Promise<BackupInfo>
    create: (options: { includeSkills: boolean }) => Promise<BackupCreateResult | null>
    pick: () => Promise<string | null>
    inspect: (path: string) => Promise<BackupPreview>
    restore: (path: string, options: RestoreOptions) => Promise<RestoreResult>
  }
  health: {
    check: () => Promise<HealthReport>
    fix: (issueId: string) => Promise<HealthReport>
  }
  app: {
    relaunch: () => Promise<void>
  }
  quick: {
    show: () => Promise<void>
    hide: () => Promise<void>
  }
  shell: {
    pickFile: (filters?: { name: string; extensions: string[] }[]) => Promise<string | null>
    pickDirectory: () => Promise<string | null>
    getFilePath: (file: File) => string
  }
  theme: {
    get: () => Promise<boolean>
    setMode: (mode: ThemeMode) => Promise<boolean>
    onChanged: (callback: (isDark: boolean) => void) => () => void
  }
}

declare global {
  interface Window {
    quill: QuillApi
  }
}

export {}
