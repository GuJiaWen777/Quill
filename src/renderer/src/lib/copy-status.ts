import type { SkillCopy } from '@shared/types'

export function copyStatus(copies: SkillCopy[]) {
  const existing = copies.filter(c => c.exists)
  if (existing.length < 2 || existing.some(c => !c.contentHash)) return '未能比较'
  if (new Set(existing.map(c => c.contentHash)).size === 1) return '一致'
  if (new Set(existing.map(c => c.normalizedHash ?? c.contentHash)).size === 1) return '仅换行'
  if (new Set(existing.map(c => JSON.stringify(c.platformFiles ?? []))).size > 1) {
    return existing.every(c => c.platformConfirmed) ? '已确认平台适配' : '疑似平台适配'
  }
  return '有差异'
}
