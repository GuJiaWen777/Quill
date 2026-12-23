import { tr } from '../lib/i18n'
import { useState } from 'react'
import type { AppConfig, Framework } from '@shared/types'

interface Props {
  config: AppConfig
  onChange: (config: AppConfig) => void
}

const owner = (f: Framework) => f.platformId ?? f.id
const pathKey = (s: string) => s.trim().replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
const leaf = (s: string) => s.split(/[\\/]/).filter(Boolean).slice(-2).join('/')

export default function PlatformSettings({ config, onChange }: Props): React.ReactElement {
  const [open, setOpen] = useState('')
  const [name, setName] = useState('')
  const [path, setPath] = useState('')
  const [drag, setDrag] = useState('')
  const defaults = config.platformDefaults ?? []
  const detected = new Set(config.detectedPlatforms)
  const existing = new Set(config.frameworks.map(f => f.id))
  // Offer new presets without silently enabling them in an upgraded profile.
  const missing = defaults.filter(f => !existing.has(owner(f)) && !existing.has(f.id))
  const rows = [...config.frameworks, ...missing]
  const disabled = new Set([...(config.disabledPlatforms ?? []), ...missing.map(owner)])
  const platforms = rows.filter(f => !f.platformId)
  const save = (frameworks = rows) => onChange({
    ...config, frameworks, disabledPlatforms: [...disabled].filter(id => frameworks.some(f => f.id === id))
  })
  function toggle(id: string) {
    if (disabled.has(id)) disabled.delete(id)
    else disabled.add(id)
    save()
  }
  function reorder(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= platforms.length) return
    const order = platforms.map(f => f.id)
    order.splice(to, 0, ...order.splice(from, 1))
    save(order.flatMap(id => rows.filter(f => owner(f) === id)))
  }
  function reset() {
    if (!confirm(tr("恢复内置平台的顺序和推荐启用状态？保留自定义平台、所有已配置的路径和文件。保存设置后生效。"))) return
    const ids = defaults.filter(f => !f.platformId).map(f => f.id)
    for (const f of platforms) {
      if (!f.builtIn) continue
      if (detected.has(f.id)) disabled.delete(f.id)
      else disabled.add(f.id)
    }
    const order = [...platforms].sort((a, b) => {
      const rank = (f: Framework) => f.builtIn && ids.includes(f.id) ? ids.indexOf(f.id) : ids.length
      return rank(a) - rank(b)
    })
    save(order.flatMap(p => rows.filter(f => owner(f) === p.id)))
  }
  function duplicate(value: string, skip?: string) {
    if (platforms.some(f => f.id !== skip && f.name.toLowerCase() === value.toLowerCase())) {
      alert(tr("平台名称已存在。"))
      return true
    }
    return false
  }
  function rename(p: Framework) {
    const next = prompt(tr("平台名称"), p.name)?.trim()
    if (!next || duplicate(next, p.id)) return
    save(rows.map(f => owner(f) !== p.id ? f : { ...f, name: next + (f.platformId ? ' · ' + leaf(f.path) : '') }))
  }
  function add() {
    if (!name.trim() || !path.trim() || duplicate(name.trim())) return
    const id = 'custom-' + crypto.randomUUID()
    save([...rows, { id, name: name.trim(), path: path.trim(), builtIn: false }])
    setOpen(id)
    setName('')
    setPath('')
  }
  async function browse(p: Framework, root?: Framework) {
    const dir = await window.quill.shell.pickDirectory()
    if (!dir) return
    if (rows.some(f => owner(f) === p.id && f.id !== root?.id && pathKey(f.path) === pathKey(dir))) {
      alert(tr("该平台已包含此目录。"))
      return
    }
    if (root) {
      if (pathKey(dir) === pathKey(root.path)) return
      if (!confirm(tr("更换扫描目录会解除原目录的上游绑定。磁盘文件会保留，确定继续？"))) return
      save(rows.map(f => f.id === root.id ? { ...f, path: dir, name: f.platformId ? p.name + ' · ' + leaf(dir) : p.name } : f))
    } else {
      save([...rows, { id: 'root-' + crypto.randomUUID(), name: p.name + ' · ' + leaf(dir), path: dir, platformId: p.id, builtIn: false }])
    }
  }
  function remove(f: Framework) {
    if (!confirm(tr("移除「") + f.name + tr("」的配置和对应来源绑定？磁盘文件会保留。"))) return
    save(rows.filter(x => x.id !== f.id && x.platformId !== f.id))
  }

  return (
    <section className="card space-y-3" aria-label={tr("平台管理")}>
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{tr("平台与目录")}</h3>
        <span className="tag">{platforms.filter(f => !disabled.has(f.id)).length} {tr("个已启用")}</span>
        <button className="btn-ghost ml-auto" onClick={reset}>{tr("恢复默认设置")}</button>
      </div>
      <p className="library-note">{tr("拖动排序，展开管理目录。停用后隐藏平台并停止扫描专属目录，共享目录仍由其他已启用平台使用。保存设置后生效。")}</p>
      <div className="divide-y divide-slate-200 dark:divide-slate-700">
        {platforms.map((p, index) => {
          const roots = rows.filter(f => owner(f) === p.id)
          const expanded = open === p.id
          const shared = (f: Framework) => platforms.filter(x => x.id !== p.id &&
            rows.some(r => owner(r) === x.id && pathKey(r.path) === pathKey(f.path)))
          return (
            <div key={p.id} data-platform={p.id} className={drag === p.id ? 'bg-violet-500/10' : ''}>
              <div className="flex items-center gap-2 py-2">
                <button className="icon-btn cursor-grab touch-none" aria-label={tr("排序") + " " + p.name} title={tr("拖动排序，或按 ↑ ↓")}
                  onKeyDown={e => {
                    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                    e.preventDefault()
                    reorder(index, index + (e.key === 'ArrowUp' ? -1 : 1))
                  }}
                  onPointerDown={e => {
                    if (e.button !== 0) return
                    e.currentTarget.setPointerCapture(e.pointerId)
                    setDrag(p.id)
                  }}
                  onLostPointerCapture={() => setDrag('')}
                  onPointerUp={e => {
                    if (drag !== p.id) return
                    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-platform]')
                    reorder(index, platforms.findIndex(f => f.id === target?.dataset.platform))
                    setDrag('')
                  }}>
                  <svg width="16" height="18" viewBox="0 0 16 18" fill="currentColor" aria-hidden>
                    {[4, 9, 14].map(y => <g key={y}><circle cx="5" cy={y} r="1.4" /><circle cx="11" cy={y} r="1.4" /></g>)}
                  </svg>
                </button>
                <button className="flex flex-1 flex-wrap items-center gap-2 text-left text-sm" aria-expanded={expanded}
                  onClick={() => setOpen(expanded ? '' : p.id)}>
                  <span aria-hidden>{expanded ? '▾' : '▸'}</span>
                  <strong>{p.name}</strong>
                  <span className="library-note">{roots.length === 1 ? tr('1 个目录') : tr('{0} 个目录', roots.length)}</span>
                  {roots.some(f => shared(f).length) && <span className="tag">{tr("共享")}</span>}
                  {!p.builtIn ? <span className="tag">{tr("自定义")}</span> : detected.has(p.id) && <span className="tag">{tr("检测到目录")}</span>}
                </button>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" role="switch" aria-label={tr("启用") + " " + p.name} checked={!disabled.has(p.id)} onChange={() => toggle(p.id)} />
                  {disabled.has(p.id) ? tr("已停用") : tr("已启用")}
                </label>
              </div>
              {expanded && <div className="space-y-2 pb-3 pl-9">
                {roots.map(f => (
                  <div key={f.id}>
                    <div className="flex items-center gap-2">
                      <input className="input min-w-0 flex-1 font-mono text-xs" aria-label={f.name + " " + tr("目录")} value={f.path} readOnly />
                      <button className="btn-secondary" onClick={() => void browse(p, f)}>{tr("浏览")}</button>
                      {f.platformId && <button className="btn-ghost" onClick={() => remove(f)}>{tr("移除")}</button>}
                    </div>
                    {!!shared(f).length && <p className="library-note mt-1">{tr('与 {0} 共用，扫描一次。修改或删除文件会影响共用此目录的平台。', shared(f).map(x => x.name).join(' / '))}</p>}
                  </div>
                ))}
                <div className="flex gap-2">
                  <button className="btn-ghost" onClick={() => void browse(p)}>{tr("添加目录")}</button>
                  {!p.builtIn && <>
                    <button className="btn-ghost" onClick={() => rename(p)}>{tr("重命名")}</button>
                    <button className="btn-ghost" onClick={() => remove(p)}>{tr("移除平台")}</button>
                  </>}
                </div>
              </div>}
            </div>
          )
        })}
      </div>
      <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3 dark:border-slate-700">
        <input className="input max-w-[160px]" placeholder={tr("自定义平台名称")} aria-label={tr("自定义平台名称")} value={name} onChange={e => setName(e.target.value)} />
        <input className="input min-w-[170px] flex-1 font-mono text-xs" placeholder={tr("Skill 目录的绝对路径")} aria-label={tr("自定义平台目录")} value={path} onChange={e => setPath(e.target.value)} />
        <button className="btn-secondary" onClick={async () => setPath(await window.quill.shell.pickDirectory() || path)}>{tr("浏览")}</button>
        <button className="btn-secondary" onClick={add} disabled={!name.trim() || !path.trim()}>{tr("添加平台")}</button>
      </div>
    </section>
  )
}
