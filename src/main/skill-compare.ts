import fs from 'fs'
import path from 'path'
import type { InstallConflict, InstallResult, SkillCopy, SkillDiff, SkillFileDiff } from '../shared/types'
import { getConfig, getFramework } from './config'
import { copyDir, resolveSkillDir } from './skill-utils'
import { readSkillPreview } from './skill-files'
import createCompareWorker from './skill-compare-worker?nodeWorker'
import type { CompareJob } from './skill-compare-worker'

function runCompare(job: CompareJob & { type: 'hash' }): Promise<string[]>
function runCompare(job: CompareJob & { type: 'diff' }): Promise<SkillFileDiff[]>
function runCompare(job: CompareJob): Promise<string[] | SkillFileDiff[]> {
  return new Promise((resolve, reject) => {
    const worker = createCompareWorker({ workerData: job })
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', (code) => {
      if (code !== 0) reject(new Error(`COMPARE_WORKER_EXIT_${code}`))
    })
  })
}

export async function listSkillCopies(dirName: string): Promise<SkillCopy[]> {
  const copies = getConfig().frameworks.map((framework): SkillCopy => {
    const dir = resolveSkillDir(framework.path, dirName)
    const skillFile = path.join(dir, 'SKILL.md')
    const exists = fs.existsSync(skillFile)
    return {
      frameworkId: framework.id,
      frameworkName: framework.name,
      path: dir,
      exists,
      modifiedAt: exists ? fs.statSync(skillFile).mtime.toISOString() : null,
      contentHash: null
    }
  })
  const installed = copies.filter((copy) => copy.exists)
  if (installed.length > 1) {
    const hashes = await runCompare({ type: 'hash', dirs: installed.map((copy) => copy.path) })
    installed.forEach((copy, index) => {
      copy.contentHash = hashes[index]
    })
  }
  return copies
}

export function previewSkillFile(
  id: string,
  dirName: string,
  file: string,
  digest: string
): Promise<string> {
  const framework = getFramework(id)
  if (!framework) throw new Error('FRAMEWORK_NOT_FOUND')
  const dir = resolveSkillDir(framework.path, dirName)
  if (!fs.existsSync(path.join(dir, 'SKILL.md'))) throw new Error('SKILL_NOT_FOUND')
  return readSkillPreview(dir, file, digest)
}

export async function diffSkillCopies(dirName: string, aId: string, bId: string): Promise<SkillDiff> {
  const aFramework = getFramework(aId)
  const bFramework = getFramework(bId)
  if (!aFramework || !bFramework) throw new Error('FRAMEWORK_NOT_FOUND')

  const aDir = resolveSkillDir(aFramework.path, dirName)
  const bDir = resolveSkillDir(bFramework.path, dirName)
  if (!fs.existsSync(path.join(aDir, 'SKILL.md'))) throw new Error('SKILL_NOT_FOUND')
  if (!fs.existsSync(path.join(bDir, 'SKILL.md'))) throw new Error('SKILL_NOT_FOUND')

  const files = await runCompare({ type: 'diff', dirs: [aDir, bDir] })
  return {
    dirName,
    a: { frameworkId: aFramework.id, frameworkName: aFramework.name },
    b: { frameworkId: bFramework.id, frameworkName: bFramework.name },
    identical: files.every((file) => file.status === 'same'),
    files
  }
}

export function syncSkillCopies(
  sourceId: string,
  dirName: string,
  targetIds: string[]
): InstallResult {
  const sourceFramework = getFramework(sourceId)
  if (!sourceFramework) throw new Error('FRAMEWORK_NOT_FOUND')
  const sourceDir = resolveSkillDir(sourceFramework.path, dirName)
  if (!fs.existsSync(path.join(sourceDir, 'SKILL.md'))) throw new Error('SKILL_NOT_FOUND')

  const installed: string[] = []
  const conflicts: InstallConflict[] = []
  for (const targetId of targetIds) {
    if (targetId === sourceId) continue
    const targetFramework = getFramework(targetId)
    if (!targetFramework) throw new Error('FRAMEWORK_NOT_FOUND')
    fs.mkdirSync(targetFramework.path, { recursive: true })
    const target = resolveSkillDir(targetFramework.path, dirName)
    copyDir(sourceDir, target, true)
    installed.push(`${targetId}:${dirName}`)
  }
  return { installed, conflicts }
}
