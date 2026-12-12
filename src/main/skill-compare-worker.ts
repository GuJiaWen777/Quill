import { parentPort, workerData } from 'node:worker_threads'
import { diffSkillDirs, hashSkillDir } from './skill-files'

export type CompareJob =
  | { type: 'hash'; dirs: string[] }
  | { type: 'diff'; dirs: [string, string] }

const job = workerData as CompareJob
parentPort?.postMessage(
  job.type === 'hash' ? job.dirs.map(hashSkillDir) : diffSkillDirs(...job.dirs)
)
