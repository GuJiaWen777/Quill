import { tr, message as localized } from '../lib/i18n'
import { useEffect, useRef, useState } from 'react'
import type { LibraryState, SkillItem, UpstreamCheck } from '@shared/types'
import { formatError } from '../lib/errors'
import ConfirmDialog from './ConfirmDialog'
import Modal from './Modal'
import SkillDiffView from './SkillDiffView'

interface Props {
  openSync: () => void
  skills: SkillItem[]
  refresh: () => Promise<void>
  onClose: () => void
}

const labels = {
  get current() { return tr("已一致") },
  get available() { return tr("可更新") },
  get local() { return tr("本地有修改") },
  get conflict() { return tr("两边都有修改") },
  get failed() { return tr("检查失败") }
}

function key(item: Pick<SkillItem, 'frameworkId' | 'dirName'>): string {
  return `${item.frameworkId}:${item.dirName}`
}

function urlOf({ github: s }: SkillItem): string {
  if (!s) return ''
  const base = `https://github.com/${s.owner}/${s.repo}`
  return s.ref === 'HEAD' && !s.subdir ? base : `${base}/tree/${s.ref}${s.subdir ? '/' + s.subdir : ''}`
}

export default function SkillUpdates({ skills, refresh, onClose, openSync }: Props): React.ReactElement {
  const api = window.quill.updates
  const session = useRef('')
  const [busy, setBusy] = useState<'check' | 'save' | 'apply' | null>(null)
  const [followUp, setFollowUp] = useState<{ snapshot: LibraryState; updates?: Record<string, string> }>()
  const [pushDialog, setPushDialog] = useState(false)
  const [pushing, setPushing] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<SkillItem>()
  const [url, setUrl] = useState('')
  const [rows, setRows] = useState<UpstreamCheck[]>([])
  const [selected, setSelected] = useState<string[]>([])
  const [preview, setPreview] = useState<UpstreamCheck>()
  const [confirming, setConfirming] = useState(false)

  function discard() {
    if (session.current) void api.discard(session.current).catch(() => {})
    session.current = ''
  }
  useEffect(() => discard, [])

  function reset() {
    discard()
    setFollowUp(undefined)
    setSaveError('')
    setSelected([])
    setRows([])
    setMessage('')
    setError('')
  }

  async function bind(item: SkillItem, value: string | null) {
    setBusy('save')
    setError('')
    try {
      await api.bind(item.frameworkId, item.dirName, value)
      reset()
      setEditing(undefined)
      await refresh()
      setMessage(value ? tr("来源已保存。检查更新后可查看与本地的差异。") : tr("已解除绑定，本地文件保持不变。"))
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(null)
    }
  }

  async function check() {
    reset()
    setBusy('check')
    const id = crypto.randomUUID()
    session.current = id
    try {
      const results = await api.check(id)
      if (session.current !== id) {
        void api.discard(id).catch(() => {})
        return
      }
      setRows(results)
      const count = (status: UpstreamCheck['status']) => results.filter(r => r.status === status).length
      setMessage(tr("可更新 {0} · 已一致 {1} · 本地有修改 {2} · 失败 {3}", count('available'), count('current'), count('local') + count('conflict'), count('failed')))
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(null)
    }
  }

  async function apply() {
    setConfirming(false)
    setBusy('apply')
    try {
      const result = await api.apply(session.current, selected)
      reset()
      setMessage(tr("已更新 {0} 项，失败 {1} 项。旧版本可从归档恢复。", result.installed.length, result.failed.length))
      setError(result.failed.map(({ token, error }) => {
        const row = rows.find(r => r.token === token)
        return `${row ? key(row) : ''} ${formatError(error)}`
      }).join('\n'))
      await refresh()
      if (result.installed.length) {
        try {
          const snapshot = await window.quill.library.run({ op: 'status' })
          setFollowUp({ snapshot, updates: result.updates })
        } catch (err) {
          setError(prev => [prev, tr("无法读取版本库，更新已保留在本机。") + formatError(err)].filter(Boolean).join('\n'))
        }
      }
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(null)
    }
  }

  async function saveOrPush() {
    if (!followUp || busy) return
    const { snapshot, updates } = followUp
    setBusy('save')
    setPushDialog(false)
    setPushing(!updates)
    setSaveError('')
    try {
      const { active, remote, history } = snapshot
      const guard = { active, head: history[0]?.id ?? '' }
      const saved = await window.quill.library.run(updates
        ? { op: 'saveUpdates', updates, ...guard }
        : { op: 'push', remote, ...guard })
      setFollowUp(updates ? { snapshot: saved } : undefined)
      setMessage(localized(saved.message))
    } catch (err) {
      setSaveError((updates ? tr("本机更新已保留，保存失败。") : tr("本地版本已保留，推送失败。")) + formatError(err))
    } finally {
      setPushing(false)
      setBusy(null)
    }
  }

  const snapshot = followUp?.snapshot
  const checks = new Map(rows.map(row => [key(row), row]))
  const tracked = skills.filter(s => s.github && !s.linked)
  const query = search.trim().toLowerCase()
  const rank = (s: SkillItem) => checks.get(key(s))?.status === 'available' ? 0 : s.github ? 1 : 2
  const visible = skills.filter(s =>
    [s.dirName, s.frameworkName, s.meta.name, urlOf(s)].some(value => value.toLowerCase().includes(query))
  ).sort((a, b) => rank(a) - rank(b))
  const chosen = skills.filter(s => selected.includes(checks.get(key(s))?.token ?? ''))

  return <>
    <Modal open title={tr("上游更新")} panelClassName="max-w-4xl"
      onClose={() => { if (!busy || busy === 'check') onClose() }}
      footer={<>
        <span className="meta-line mr-auto self-center">{tr("更新前会归档旧版。本地有修改的副本不会被覆盖。")}</span>
        <button className="btn-primary shrink-0" disabled={!!busy || !!editing || !selected.length || chosen.length !== selected.length}
          onClick={() => setConfirming(true)}>{busy === 'apply' ? tr("正在更新…") : tr("更新所选（{0}）", selected.length)}</button>
      </>}>
      <div className="sticky top-0 z-10 space-y-2 bg-[var(--surface)] pb-3">
        <div className="flex items-center gap-3">
          <input type="search" className="input min-w-0 flex-1" aria-label={tr("搜索来源")} placeholder={tr("搜索 Skill、平台或仓库")}
            value={search} disabled={!!editing} onChange={e => setSearch(e.target.value)} />
          <span className="meta-line">{tr("全部平台 · 已绑定")} {tracked.length} {tr("项")}</span>
          <button className="btn-secondary" disabled={!!busy || !!editing || !tracked.length} onClick={check}>
            {busy === 'check' ? tr("正在检查…") : tr("检查全部更新")}
          </button>
        </div>
        <p role="status" className="meta-line">{busy === 'check' ? tr("正在读取 GitHub 公开仓库，可关闭窗口停止检查。")
          : message || tr("从 GitHub 安装的 Skill 会自动记录来源。已有副本可手动绑定到包含 SKILL.md 的目录。")}</p>
        {followUp && snapshot && <div className="library-summary">
          <span className="mr-auto">{tr('方案「{0}」',snapshot.active)} · {followUp.updates
            ? tr("只保存本次更新成功的副本，其余沿用上一版")
            : tr("已保存") + " " + snapshot.history[0].id.slice(0, 8) + ' · ' + (snapshot.remote || tr("仅本地"))}</span>
          {followUp.updates
            ? <button className="btn-secondary" disabled={!!busy || !!editing} onClick={saveOrPush}>{tr('保存本次更新（{0}）', Object.keys(followUp.updates).length)}</button>
            : <>
              <button className="btn-secondary" disabled={!!busy || !!editing} onClick={openSync}>{tr("查看同步设置")}</button>
              {snapshot.remote && !['synced', 'diverged', 'behind'].includes(snapshot.sync) &&
                <button className="btn-primary" disabled={!!busy || !!editing} onClick={() => setPushDialog(true)}>{pushing ? tr("推送中…") : tr("推送到 GitHub")}</button>}
            </>}
        </div>}
        {saveError && <p role="alert" className="library-error">{saveError}</p>}
        {error && <p role="alert" className="whitespace-pre-line break-words text-xs text-[var(--danger)]">{error}</p>}
      </div>
      <ul className="h-[48vh] divide-y divide-[var(--border)] text-sm">
        {visible.map(item => {
          const row = checks.get(key(item))
          const token = row?.token
          const editable = !!editing && key(editing) === key(item)
          const source = item.github
          return <li key={key(item)} className="py-3">
            <div className="flex items-center gap-3">
              <input type="checkbox" aria-label={tr("选择 {0} 的 {1}", item.frameworkName, item.dirName)}
                disabled={!!busy || !!editing || item.linked || !token || row?.status !== 'available'}
                checked={!!token && selected.includes(token)}
                onChange={e => token && setSelected(e.target.checked ? [...selected, token] : selected.filter(t => t !== token))} />
              <div className="min-w-0 flex-1" title={item.path}>
                <div className="flex items-center gap-2">
                  <strong className="truncate font-medium">{item.dirName}</strong>
                  <span className="shrink-0 rounded bg-[var(--surface-2)] px-2 py-0.5 text-xs">{item.frameworkName}</span>
                </div>
                <div className="truncate text-xs text-[var(--text-2)]" title={urlOf(item)}>{source
                  ? `${source.owner}/${source.repo} @ ${source.ref}${source.subdir ? ' / ' + source.subdir : ''}`
                  : item.linked ? tr("链接目录只读") : tr("未绑定来源")}</div>
              </div>
              {row && <span className={row.status === 'available' ? 'text-[var(--accent)]' : 'meta-line'}>{labels[row.status]}</span>}
              {row?.diff && <button className="btn-secondary" disabled={!!busy || !!editing} onClick={() => setPreview(row)}>{tr("查看差异")}</button>}
              {!item.linked && !editable && <button className="btn-secondary" disabled={!!busy || !!editing}
                onClick={() => { setEditing(item); setUrl(urlOf(item)); setError('') }}>{source ? tr("管理来源") : tr("绑定来源")}</button>}
            </div>
            {row?.error && <p className="mt-1 pl-6 text-xs text-[var(--danger)]">{formatError(row.error)}</p>}
            {editable && <form className="mt-3 space-y-2 pl-6" onSubmit={e => { e.preventDefault(); void bind(item, url) }}>
              <input className="input w-full" aria-label={tr("GitHub 来源链接")} placeholder="https://github.com/owner/repo/tree/main/skills/example"
                autoFocus value={url} onChange={e => setUrl(e.target.value)} />
              <p className="meta-line">{tr("保存会将当前本地文件设为比较基准。首次检查只能判断内容是否不同，请先核对差异和脚本。")}</p>
              <div className="flex justify-end gap-2">
                {source && <button className="btn-secondary mr-auto" type="button" disabled={!!busy} onClick={() => bind(item, null)}>{tr("解除绑定")}</button>}
                <button className="btn-secondary" type="button" disabled={!!busy} onClick={() => { setEditing(undefined); setError('') }}>{tr("取消")}</button>
                <button className="btn-primary" disabled={!!busy || !url.trim()}>{tr("保存来源")}</button>
              </div>
            </form>}
          </li>
        })}
        {!visible.length && <li className="meta-line py-6 text-center">{tr("没有匹配的 Skill")}</li>}
      </ul>
    </Modal>
    {preview?.diff && preview.token && <SkillDiffView diff={preview.diff} upstream={{ sessionId: session.current, token: preview.token }}
      onClose={() => setPreview(undefined)} />}
    {pushDialog && snapshot && <ConfirmDialog confirmLabel={tr("确认推送")} onCancel={() => setPushDialog(false)} onConfirm={saveOrPush}
      message={tr("将本方案已保存的") + " " + Object.keys(snapshot.saved).length + " " + tr("个副本和完整历史（包括以前移除的文件）推送到") + " " + snapshot.remote + " " + tr("的 quill/") + snapshot.active + tr("。请确认内容适合上传。")} />}
    {confirming && <ConfirmDialog confirmLabel={tr("确认更新")} onCancel={() => setConfirming(false)} onConfirm={apply}
      message={tr("将归档并替换 {0} 个副本，包括其中的脚本。请确认已核对来源和差异。{1}{2}", chosen.length, chosen.slice(0, 5).map(s => s.frameworkName + ' / ' + s.dirName).join('、'), chosen.length > 5 ? ' ' + tr('等') : '')} />}
  </>
}
