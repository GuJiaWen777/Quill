import path from 'node:path'
import chokidar, { type FSWatcher } from 'chokidar'
import { BrowserWindow } from 'electron'
import { listFrameworkPaths } from './skill-service'

let watcher: FSWatcher | null = null
let notifyTimer: NodeJS.Timeout | null = null

const NOTIFY_DELAY_MS = 250

function sendSkillsChanged(): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('skills:changed')
  }
}

export function startSkillWatcher(): void {
  stopSkillWatcher()
  const paths = listFrameworkPaths().filter(Boolean)
  if (paths.length === 0) return
  watcher = chokidar.watch(paths, {
    ignoreInitial: true,
    // Framework roots themselves often live under .agents, .claude, etc.
    // Only <root>/<skill>/SKILL.md contributes to the list.
    depth: 1,
    ignored: (file, stat) => !!stat?.isFile() && path.basename(file).toLowerCase() !== 'skill.md'
  })
  watcher
    .on('add', notifySkillsChanged)
    .on('change', notifySkillsChanged)
    .on('unlink', notifySkillsChanged)
    .on('unlinkDir', notifySkillsChanged)
}

function stopSkillWatcher(): void {
  if (notifyTimer) {
    clearTimeout(notifyTimer)
    notifyTimer = null
  }
  watcher?.close()
  watcher = null
}

export function restartSkillWatcher(): void {
  startSkillWatcher()
}

export function notifySkillsChanged(): void {
  // A single save can arrive through IPC and several filesystem events.
  if (notifyTimer) clearTimeout(notifyTimer)
  notifyTimer = setTimeout(() => {
    notifyTimer = null
    sendSkillsChanged()
  }, NOTIFY_DELAY_MS)
}
