import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { SkillFileDiff } from '../shared/types'

const MAX_PREVIEW_BYTES = 2 * 1024 * 1024

export function listSkillFiles(root: string, limit = Infinity): string[] {
  const files: string[] = []
  function visit(dir: string): void {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (files.length >= limit) return
      const file = path.join(dir, entry.name)
      if (entry.isDirectory()) visit(file)
      else if (entry.isFile()) files.push(path.relative(root, file))
    }
  }
  visit(root)
  return files.sort()
}

interface FileInfo {
  digest: string
  size: number
  binary: boolean
}

// Reuse one read buffer across the directory, even for files too large to preview.
function* inspectFiles(dir: string): Generator<[string, FileInfo]> {
  const buffer = Buffer.allocUnsafe(128 * 1024)
  for (const relative of listSkillFiles(dir)) {
    const hash = crypto.createHash('sha256')
    let size = 0
    let binary = false
    const fd = fs.openSync(path.join(dir, relative), 'r')
    try {
      let count: number
      while ((count = fs.readSync(fd, buffer)) > 0) {
        const chunk = buffer.subarray(0, count)
        hash.update(chunk)
        if (chunk.includes(0)) binary = true
        size += count
      }
    } finally {
      fs.closeSync(fd)
    }
    yield [relative, { digest: hash.digest('hex'), size, binary }]
  }
}

export function hashSkillDir(dir: string): string {
  const hash = crypto.createHash('sha256')
  for (const [relative, file] of inspectFiles(dir)) {
    // Delimit paths so a filename and its contents cannot run together.
    hash.update(relative).update('\0').update(file.digest)
  }
  return hash.digest('hex')
}

export function diffSkillDirs(aDir: string, bDir: string): SkillFileDiff[] {
  const a = new Map(inspectFiles(aDir))
  const b = new Map(inspectFiles(bDir))
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort()
  return paths.map((relative) => {
    const left = a.get(relative)
    const right = b.get(relative)
    const aSize = left?.size ?? 0
    const bSize = right?.size ?? 0
    return {
      path: relative,
      status: !left ? 'onlyB' : !right ? 'onlyA' : left.digest === right.digest ? 'same' : 'modified',
      previewable: !left?.binary && !right?.binary && Math.max(aSize, bSize) <= MAX_PREVIEW_BYTES,
      aDigest: left?.digest ?? null,
      bDigest: right?.digest ?? null,
      aSize,
      bSize
    }
  })
}

// The selected relative path comes from IPC. Only read regular files inside
// this Skill, and never display a newer version under an old comparison.
export async function readSkillPreview(dir: string, relative: string, digest: string): Promise<string> {
  const root = await fs.promises.realpath(dir)
  const file = await fs.promises.realpath(path.resolve(root, relative))
  const local = path.relative(root, file)
  if (!local || local === '..' || local.startsWith(`..${path.sep}`) || path.isAbsolute(local)) {
    throw new Error('INVALID_DIR_NAME')
  }
  const stat = await fs.promises.stat(file)
  if (!stat.isFile() || stat.size > MAX_PREVIEW_BYTES) throw new Error('SKILL_FILE_CHANGED')
  const bytes = await fs.promises.readFile(file)
  if (crypto.createHash('sha256').update(bytes).digest('hex') !== digest) {
    throw new Error('SKILL_FILE_CHANGED')
  }
  return bytes.toString('utf8')
}
