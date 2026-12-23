import { tr, locale } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { SkillItem } from '@shared/types'
import PlatformReview from './PlatformReview'
import { copyStatus } from '../lib/copy-status'
import { showError } from '../lib/errors'
import { ChevronRightIcon, PromptIcon } from './icons'

type Comparison = { status: string; reviewId?: string }

interface Props {
  skills: SkillItem[]
  roots: string[]
  search: string
  strict: boolean
  differences: boolean
  reset: () => void
  edit: (skill: SkillItem) => void
  compare: (left: SkillItem, right: SkillItem) => void
}

function groupSkills(skills: SkillItem[]): SkillItem[][] {
  const groups = new Map<string, SkillItem[]>()
  for (const skill of skills) {
    const group = groups.get(skill.dirName)
    if (group) group.push(skill)
    else groups.set(skill.dirName, [skill])
  }
  return [...groups.values()].sort(([a], [b]) => a.dirName.localeCompare(b.dirName, locale()))
}

export default function SkillLibrary({ skills, roots, search, differences, strict, reset, edit, compare }: Props): React.ReactElement {
  const groups = useMemo(() => groupSkills(skills), [skills])
  const [states, setStates] = useState(new Map<string, Comparison>())
  const [includeConfirmed, setIncludeConfirmed] = useState(false)
  useEffect(() => { if (!differences) setIncludeConfirmed(false) }, [differences])
  const [expanded, setExpanded] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const next = new Map<string, Comparison>()
    const pending = groups.filter((group) => {
      const [first] = group
      if (first.independent) next.set(first.dirName, { status: '独立版本' })
      else if (group.length === 1) next.set(first.dirName, { status: first.linked ? '链接' : '单平台' })
      else if (new Set(group.map((s) => s.realPath ?? s.path)).size === 1) next.set(first.dirName, { status: '同一来源' })
      else return true
      return false
    })
    setStates(new Map(next))
    // Limit disk work. Only independent copies need a full directory comparison.
    const check = async (): Promise<void> => {
      while (pending.length && !cancelled) {
        const group = pending.shift()!
        const { dirName } = group[0]
        try {
          const copies = await window.quill.skills.copies(dirName)
          next.set(dirName, {
            status: copyStatus(copies),
            reviewId: copies.find(c => c.exists)?.platformReviewId
          })
        } catch {
          next.set(dirName, { status: '未能比较' })
        }
        if (!cancelled) setStates(new Map(next))
      }
    }
    void check()
    void check()
    return () => { cancelled = true }
  }, [groups])

  const q = search.toLowerCase().trim()
  const matches = groups.filter(group => group.some(s =>
    (!roots.length || roots.includes(s.frameworkId)) &&
    (!q || [s.dirName, s.meta.name, s.meta.description, s.frameworkName].some(v => v.toLowerCase().includes(q)))
  ))
  const confirmedCount = differences
    ? matches.filter(([s]) => states.get(s.dirName)?.status === '已确认平台适配').length : 0
  const reviewFilter = confirmedCount > 0 && (
    <label className="flex items-center gap-2 py-2 text-sm">
      <input type="checkbox" checked={includeConfirmed} onChange={e => setIncludeConfirmed(e.target.checked)} />
      {tr('包含已确认平台适配（{0}）', confirmedCount)}
    </label>
  )
  const visible = differences ? matches.filter(([s]) => {
    const status = states.get(s.dirName)?.status
    return status === '有差异' || status === '疑似平台适配' ||
      (strict && status === '仅换行') || (includeConfirmed && status === '已确认平台适配')
  }) : matches
  if (!visible.length) {
    const checking = differences && states.size < groups.length
    return (
      <div className="empty-state">
        <p className="empty-state-title">{checking ? tr("正在比较副本…") : confirmedCount ? tr("没有待核对的差异") : differences ? tr("未找到有差异的副本") : q ? tr("没有匹配的 Skill") : tr("暂无 Skill")}</p>
        {reviewFilter}
        {differences && [...states.values()].some(v => v.status === '未能比较') && <span>{tr("部分副本未能比较，请取消筛选查看。")}</span>}
        {q || differences ? <button className="btn-secondary" onClick={reset}>{tr("清除筛选")}</button> : <span>{tr("从 GitHub、ZIP 或本地文件夹安装 Skill")}</span>}
      </div>
    )
  }
  return (
    <>
      {reviewFilter}
      <div className="list-card skill-list">
        <div className="skill-columns">
          <span>{tr("名称 ·")} {visible.length}</span><span>{tr("安装位置")}</span><span>{tr("副本状态")}</span>
        </div>
        {visible.map((group) => {
          const first = group.find((s) => roots.includes(s.frameworkId)) ?? group[0]
          const { dirName } = first
          const open = expanded === dirName
          const { status = '比较中…', reviewId } = states.get(dirName) ?? {}
          const issue = group.find(s => s.parseError)
          const locations = group.map((s) => s.frameworkName).join(' · ')
          return (
            <div className="skill-entry" key={dirName}>
              <button type="button" className="row-item skill-columns" aria-expanded={open}
                onClick={() => setExpanded(open ? null : dirName)}>
                <span className="flex items-center gap-3 min-w-0">
                  <PromptIcon name="file" className="h-4 w-4 shrink-0 text-[var(--text-2)]" />
                  <span className="min-w-0">
                    <span className="row-title" title={dirName}>{first.meta.name || dirName}</span>
                    {first.meta.description && <span className="row-desc">{first.meta.description}</span>}
                    {issue && <span className="skill-warning block truncate" title={issue.parseError}>{tr("SKILL.md 解析失败 ·")} {issue.parseError}</span>}
                  </span>
                </span>
                <span className="row-meta truncate" title={locations}>{locations}</span>
                <span className="skill-state" data-status={status} title={status === '仅换行' ? tr("只有文本的 CRLF / LF 不同") : status === '疑似平台适配' ? tr("平台配置文件清单不同，展开后可比较并确认适配") : tr(status)}>{tr(status)}<ChevronRightIcon /></span>
              </button>
              {open && <div className="skill-locations">
                {reviewId && !issue && <PlatformReview dirName={dirName} reviewId={reviewId}
                  confirmed={status === '已确认平台适配'} />}
                {group.map((item) => (
                  <div key={item.frameworkId} className="skill-location">
                    <div className="min-w-0 flex-1">
                      <strong>{item.frameworkName}{item.linked && " " + tr("· 链接（只读）")}</strong>
                      <div className="row-desc" title={item.path}>{item.path}</div>
                      {item.parseError && <div className="skill-warning text-xs">{item.parseError}</div>}
                      {item.linked && <div className="row-desc" title={item.realPath}>{tr("指向")} {item.realPath?.replace(/^\\\\\?\\/, '')}</div>}
                    </div>
                    {item !== first && (item.realPath ?? item.path) !== (first.realPath ?? first.path) && (
                      <button className="btn-ghost" onClick={() => compare(first, item)}>{tr('与 {0} 比较', first.frameworkName)}</button>
                    )}
                    <button className="icon-btn" title={tr("打开所在目录")}
                      onClick={() => void window.quill.skills.openFolder(item.frameworkId, dirName).catch((err) => showError(err))}>
                      <PromptIcon name="folder" />
                    </button>
                    <button className="btn-secondary" onClick={() => edit(item)}>{item.linked ? tr("查看") : tr("编辑")}</button>
                  </div>
                ))}
              </div>}
            </div>
          )
        })}
      </div>
    </>
  )
}
