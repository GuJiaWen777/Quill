import { useEffect, useMemo, useState } from 'react'
import type { SkillItem } from '@shared/types'
import { showError } from '../lib/errors'
import { ChevronRightIcon, PromptIcon } from './icons'

interface Props {
  skills: SkillItem[]
  roots: string[]
  search: string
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
  return [...groups.values()].sort(([a], [b]) => a.dirName.localeCompare(b.dirName, 'zh-CN'))
}

export default function SkillLibrary({ skills, roots, search, differences, reset, edit, compare }: Props): React.ReactElement {
  const groups = useMemo(() => groupSkills(skills), [skills])
  const [states, setStates] = useState(new Map<string, string>())
  const [expanded, setExpanded] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const next = new Map<string, string>()
    const pending = groups.filter((group) => {
      const [first] = group
      if (group.length === 1) next.set(first.dirName, first.linked ? '链接' : '单平台')
      else if (new Set(group.map((s) => s.realPath ?? s.path)).size === 1) next.set(first.dirName, '同一来源')
      else return true
      return false
    })
    setStates(new Map(next))
    // Limit disk work. Only independent copies need a full directory comparison.
    const check = async (): Promise<void> => {
      while (pending.length && !cancelled) {
        const [{ dirName }] = pending.shift()!
        try {
          const copies = await window.aibench.skills.copies(dirName)
          const hashes = copies.filter((c) => c.exists).map((c) => c.contentHash)
          next.set(dirName, hashes.length < 2 || hashes.includes(null) ? '未能比较'
            : new Set(hashes).size > 1 ? '有差异' : '一致')
        } catch {
          next.set(dirName, '未能比较')
        }
        if (!cancelled) setStates(new Map(next))
      }
    }
    void check()
    void check()
    return () => { cancelled = true }
  }, [groups])

  const q = search.toLowerCase().trim()
  const visible = groups.filter((group) =>
    (!differences || states.get(group[0].dirName) === '有差异') &&
    group.some((s) => (!roots.length || roots.includes(s.frameworkId)) &&
      (!q || [s.dirName, s.meta.name, s.meta.description, s.frameworkName].some((v) => v.toLowerCase().includes(q))))
  )
  if (!visible.length) {
    const checking = differences && states.size < groups.length
    return (
      <div className="empty-state">
        <p className="empty-state-title">{checking ? '正在比较副本…' : differences ? '未找到有差异的副本' : q ? '没有匹配的 Skill' : '暂无 Skill'}</p>
        {differences && [...states.values()].includes('未能比较') && <span>部分副本未能比较，请取消筛选查看。</span>}
        {q || differences ? <button className="btn-secondary" onClick={reset}>清除筛选</button> : <span>从 GitHub、ZIP 或本地文件夹安装 Skill</span>}
      </div>
    )
  }
  return (
    <div className="list-card skill-list">
      <div className="skill-columns">
        <span>名称 · {visible.length}</span><span>安装位置</span><span>副本状态</span>
      </div>
      {visible.map((group) => {
        const first = group.find((s) => roots.includes(s.frameworkId)) ?? group[0]
        const { dirName } = first
        const open = expanded === dirName
        const status = states.get(dirName) ?? '比较中…'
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
                  {group.some((s) => s.parseError) && <span className="skill-warning">SKILL.md 解析失败</span>}
                </span>
              </span>
              <span className="row-meta truncate" title={locations}>{locations}</span>
              <span className="skill-state" data-status={status}>{status}<ChevronRightIcon /></span>
            </button>
            {open && <div className="skill-locations">
              {group.map((item) => (
                <div key={item.frameworkId} className="skill-location">
                  <div className="min-w-0 flex-1">
                    <strong>{item.frameworkName}{item.linked && ' · 链接（只读）'}</strong>
                    <div className="row-desc" title={item.path}>{item.path}</div>
                    {item.linked && <div className="row-desc" title={item.realPath}>指向 {item.realPath?.replace(/^\\\\\?\\/, '')}</div>}
                  </div>
                  {item !== first && (item.realPath ?? item.path) !== (first.realPath ?? first.path) && (
                    <button className="btn-ghost" onClick={() => compare(first, item)}>与 {first.frameworkName} 比较</button>
                  )}
                  <button className="icon-btn" title="打开所在目录"
                    onClick={() => void window.aibench.skills.openFolder(item.frameworkId, dirName).catch((err) => showError(err))}>
                    <PromptIcon name="folder" />
                  </button>
                  <button className="btn-secondary" onClick={() => edit(item)}>{item.linked ? '查看' : '编辑'}</button>
                </div>
              ))}
            </div>}
          </div>
        )
      })}
    </div>
  )
}
