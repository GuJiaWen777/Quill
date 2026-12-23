import { tr, message as localized } from '../lib/i18n'
import { useEffect, useState } from 'react'
import type { AppConfig, Framework, LibraryCommand, LibraryStart, LibraryEntry, LibraryState, RestoreTarget } from '@shared/types'
import { formatError } from '../lib/errors'
import SyncSetup from '../components/SyncSetup'
import ImportLibrary from '../components/ImportLibrary'
import ConfirmDialog from '../components/ConfirmDialog'
import Modal from '../components/Modal'
import { PromptIcon } from '../components/icons'

type Tab = '本地方案' | '版本历史' | 'GitHub 同步'
type Confirmation = { label: string; message: string; command: LibraryCommand }

const api = window.quill.library
const syncLabel = {
  get offline() { return tr("仅本地") }, get unknown() { return tr("远端待检查") }, get empty() { return tr("尚无版本") }, get synced() { return tr("已保存版本与远端一致") },
  get unpublished() { return tr("首次推送待完成") }, get ahead() { return tr("有版本待推送") }, get behind() { return tr("远端有新版本") }, get diverged() { return tr("历史已分叉") }
}
const tabs: Tab[] = ['本地方案', '版本历史', 'GitHub 同步']
function toggle(keys: string[], key: string) {
  return keys.includes(key) ? keys.filter(k => k !== key) : [...keys, key]
}

export default function LibraryView({ config, start }: { config: AppConfig; start: LibraryStart }): React.ReactElement {
  const [state, setState] = useState<LibraryState>()
  const [tab, setTab] = useState<Tab>(start === 'sync' ? 'GitHub 同步' : '本地方案')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [dirty, setDirty] = useState<'library' | 'files'>()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [importing, setImporting] = useState(start === 'import')
  const [imported, setImported] = useState('')
  const [changesOnly, setChangesOnly] = useState(false)
  const [create, setCreate] = useState<'create' | 'copy'>()
  const [name, setName] = useState('')
  const [remote, setRemote] = useState('')
  const [branches, setBranches] = useState<string[]>([])
  const [branch, setBranch] = useState('')
  const [version, setVersion] = useState('')
  const [confirmation, setConfirmation] = useState<Confirmation>()
  const head = state?.history[0]?.id ?? ''
  const framework = (id: string) => config.frameworks.find(f => f.id === id)?.name ?? id

  async function run(command: LibraryCommand) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    setConfirmation(undefined)
    try {
      const data = await api.run({ ...command, active: state?.active, head })
      setState(data)
      setDirty(undefined)
      setNotice(localized(data.message))
      const switched = state?.active !== data.active
      if (state && !switched && command.op === 'status') {
        // Refresh live data without resetting a draft selection or note.
        const manual = selected.filter(k => !state.saved[k] && data.live[k])
        const retained = Object.keys(data.saved).filter(k => !state.saved[k] || selected.includes(k))
        setSelected([...new Set([...manual, ...retained])])
      } else if (switched || ['save', 'auto', 'pull', 'keepAndPull', 'restore'].includes(command.op)) {
        setSelected(Object.keys(data.saved))
        setNote('')
        setSearch('')
      }
      if (switched || ['connect', 'disconnect', 'pull', 'keepAndPull'].includes(command.op)) {
        setRemote(data.remote)
        setBranches(data.branches ?? [])
        setBranch(data.branches?.includes(data.active) ? data.active : data.branches?.[0] ?? data.active)
      }
      if (switched) {
        setCreate(undefined)
        setName('')
        setChangesOnly(false)
        if (state) setTab(command.op === 'switch' && command.name === imported ? '版本历史' : '本地方案')
        setImported('')
      }
      if (command.op === 'importApply') { setImporting(false); setImported(command.name) }
      if (command.op === 'push' && !branches.includes(data.active)) setBranches([...branches, data.active])
      if (command.op === 'version') setVersion(command.id)
      if (command.op === 'pull' || command.op === 'keepAndPull') setTab('版本历史')
      if (data.result) {
        setVersion('')
        const { installed, failed } = data.result
        setNotice(tr("已恢复 {0} 项，失败 {1} 项。{2}", installed.length, failed.length, localized(data.message)))
        setError(failed.map(f => f.key + ' ' + formatError(f.error)).join('\n'))
      }
    } catch (e) {
      setError(formatError(e))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void run({ op: 'status' })
    const stopLibrary = api.onChanged(() => setDirty('library'))
    const stopFiles = window.quill.skills.onChanged(() => setDirty(prev => prev ?? 'files'))
    return () => { stopLibrary(); stopFiles() }
  }, [])

  const keys = state ? [...new Set([...Object.keys(state.live), ...Object.keys(state.saved)])] : []
  const blocked = new Set(state?.blocked.map(item => item.key))
  const chosen = new Set(selected)
  function rowStatus(k: string) {
    const local = state?.live[k]
    const saved = state?.saved[k]
    return blocked.has(k) ? '已跳过' : !local ? '本机缺失' : !saved ? '未收录'
      : local.hash !== saved.hash || JSON.stringify(local.binding) !== JSON.stringify(saved.binding) ? '有变化' : '已保存'
  }
  const changed = keys.filter(k => rowStatus(k) === '有变化' || chosen.has(k) !== !!state?.saved[k])
  const missing = keys.filter(k => rowStatus(k) === '本机缺失').length
  const visible = (changesOnly ? changed : keys).filter(k => k.toLowerCase().includes(search.trim().toLowerCase()))
  const connected = !!state?.remote && remote.trim() === state.remote
  const active = state?.active ?? ''
  const requiresPull = state?.sync === 'behind' || state?.sync === 'diverged'
  const feedback = <>
    {error && <p className="library-error" role="alert">{error}</p>}
    {notice && <p className="library-hint" role="status">{notice}</p>}
  </>

  return <div className="page-shell library">
    <header className="command-header flex flex-wrap items-center gap-2">
      <div className="segmented mr-auto">
        {tabs.map(t => <button key={t} disabled={busy} aria-pressed={tab === t}
          className={tab === t ? 'segmented-active' : 'segmented-item'} onClick={() => setTab(t)}>{tr(t)}</button>)}
      </div>
      {state && <>
        <select className="input" disabled={busy} aria-label={tr("当前方案")} value={active}
          onChange={e => run({ op: 'switch', name: e.target.value })}>
          {state.profiles.map(n => <option key={n} value={n}>{n === '默认' ? tr('默认') : n}</option>)}
        </select>
        <button className="btn-secondary" disabled={busy} onClick={() => { setError(''); setCreate('create') }}>
          <PromptIcon name="plus" />{tr("新建方案")}
        </button>
      </>}
      <button className="icon-btn" title={tr("刷新版本库")} disabled={busy} onClick={() => run({ op: 'status' })}>
        <PromptIcon name="refresh" />
      </button>
    </header>
    <div className="content-scroll text-sm">
      {busy && <p className="library-hint" role="status">{tr("正在处理版本库…")}</p>}
      {dirty && <p className="library-hint">{dirty === 'library' ? tr("后台已更新版本库") : tr("本机文件可能已变动")}{tr("，请刷新后核对。")}</p>}
      {state?.error && <p className="library-error">{tr("自动收录失败 ·")} {formatError(state.error)}</p>}
      {!create && !version && !importing && feedback}
      {state && <fieldset disabled={busy} className="min-w-0 space-y-4">
        {imported && <div className="flex flex-wrap items-center gap-3">
          <span>{tr('3 · 导入完成，当前仍在「{0}」',active)}</span>
          <button className="btn-secondary" onClick={() => run({ op: 'switch', name: imported })}>{tr("切换到「")}{imported}{tr("」查看历史")}</button>
        </div>}
        <section className="library-summary" aria-label={tr("方案状态")} data-conflict={state.sync === 'diverged'}>
          <span>{dirty ? tr("本机状态待刷新") : changed.length ? tr("本地未保存") + " " + changed.length + " " + tr("项") : head ? tr("已收录项无待保存修改") : tr("尚未保存")}</span>
          {missing > 0 && <span>{tr("本机缺失")} {missing} {tr("项")}</span>}
          <strong>{syncLabel[state.sync]}</strong>
          {state.remote && <small>{state.account} · {state.remote} · {state.checkedAt ? tr("上次核对") + " " + new Date(state.checkedAt).toLocaleString() : tr("尚未核对")}</small>}
          {tab !== 'GitHub 同步' && <button className="btn-ghost ml-auto" onClick={() => setTab('GitHub 同步')}>{state.remote ? tr("查看同步") : tr("配置同步")}</button>}
        </section>
        {tab === '本地方案' && <>
          <section className="library-intro">
            <div>
              <h2>{active === '默认' ? tr('默认') : active} <span className="tag">{Object.keys(state.saved).length} {tr("个已保存副本")}</span></h2>
              <p>{tr("勾选副本后保存到本机，无需 Git 或登录。取消勾选只影响下一版。")}</p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button className="btn-secondary" onClick={() => { setError(''); setImporting(true) }}>{tr("导入仓库")}</button>
              <button className="btn-secondary" disabled={!head} onClick={() => { setError(''); setCreate('copy') }}>{tr("复制方案")}</button>
            </div>
          </section>
          <div className="flex items-center gap-3">
            <input type="search" className="input min-w-0 flex-1" placeholder={tr("搜索 Skill 或框架 ID")} aria-label={tr("筛选版本库")}
              value={search} onChange={e => setSearch(e.target.value)} />
            <button className="btn-secondary" aria-pressed={changesOnly} onClick={() => setChangesOnly(!changesOnly)}>
              {changesOnly ? tr("显示全部") : tr("只看未保存")}
            </button>
            <button className="btn-secondary" disabled={!visible.length} onClick={() => setSelected(
              visible.every(k => selected.includes(k)) ? selected.filter(k => !visible.includes(k)) : [...new Set([...selected, ...visible])]
            )}>{visible.length > 0 && visible.every(k => selected.includes(k)) ? tr("取消全选") : tr("全选当前列表")}</button>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={state.auto} disabled={!state.auto && !selected.length}
                onChange={e => e.target.checked ? setConfirmation({
                  command: { op: 'auto', keys: selected, enabled: true }, label: tr("开启自动收录"),
                  message: tr("立即保存当前选择。Quill 运行时每分钟检查本方案的内容变化，并收录新发现的副本。已排除的副本会跳过，不会自动上传。")
                }) : run({ op: 'auto', keys: [], enabled: false })} />
              {tr("自动收录")}
            </label>
          </div>
          <div className="list-card">
            {visible.map(k => {
              const local = state.live[k]
              const saved = state.saved[k]
              const item = local ?? saved
              const status = rowStatus(k)
              return <label key={k} className="row-item cursor-pointer">
                <input type="checkbox" checked={selected.includes(k)} aria-label={tr("收录 {0}", k)}
                  onChange={() => setSelected(toggle(selected, k))} />
                <span className="row-title flex-1">{item.dirName}</span>
                <span className="truncate text-xs text-[var(--text-2)]">{framework(item.frameworkId)}</span>
                <span className={status === '有变化' ? 'text-[var(--accent)]' : 'text-[var(--text-2)]'}>{tr(status)}</span>
              </label>
            })}
            {!visible.length && <p className="p-6 text-center text-[var(--text-2)]">{keys.length ? tr("没有匹配的副本") : tr("暂无可收录的 Skill，可先安装或从 GitHub 拉取方案。")}</p>}
          </div>
          {!!state.blocked.length && <details className="library-note">
            <summary>{tr("已跳过")} {state.blocked.length} {tr("个副本")}</summary>
            {state.blocked.map(item => <p key={item.key}>{item.key} · {formatError(item.error)}</p>)}
          </details>}
          <p className="library-note break-all">{tr("本地 Git 版本库 ·")} {state.path}</p>
        </>}
        {tab === '版本历史' && <>
          <section className="library-intro">
            <div><h2>{active === '默认' ? tr('默认') : active} {tr("· 版本历史")}</h2><p>{tr("显示最近 100 个版本。可恢复全部缺失项，或将指定副本回滚到历史版本。")}</p></div>
          </section>
          <div className="list-card">
            {state.history.map((v, i) => <div className="row-item" key={v.id}>
              <div className="min-w-0 flex-1">
                <div className="row-title">{v.message} {i === 0 && <span className="tag">{tr("最新")}</span>}</div>
                <p className="library-note">{new Date(v.time).toLocaleString()} · {v.id.slice(0, 8)}</p>
              </div>
              <button className="btn-secondary" onClick={() => run({ op: 'version', id: v.id })}>{tr("预览恢复")}</button>
            </div>)}
            {!head && <p className="p-6 text-center">{tr("保存本地方案或拉取远端版本后，这里会显示历史记录。")}</p>}
          </div>
        </>}
        {tab === 'GitHub 同步' && <>
          <SyncSetup login={manager => run({ op: 'login', manager })} />
          <div className="library-box space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <label className="mr-auto" htmlFor="repo">{tr("已有的私有仓库")}</label>
              <button className="btn-ghost" onClick={() => api.setup('new').catch(e => setError(formatError(e)))}>{tr("前往 GitHub 新建仓库")}</button>
            </div>
            <p className="library-note">{tr("2 · 粘贴 GitHub 仓库网址或填写 owner/repository。新建时请选择 Private。")}</p>
            <div className="flex gap-2">
              <input id="repo" className="input min-w-0 flex-1" value={remote} placeholder="owner/repository"
                onChange={e => setRemote(e.target.value)} />
              <button className="btn-secondary" disabled={!remote.trim()} onClick={() => run({ op: 'connect', remote })}>{tr("检查连接")}</button>
              {state.remote && <button className="btn-ghost" onClick={() => run({ op: 'disconnect' })}>{tr("断开")}</button>}
            </div>
            <p className="library-note">{tr("每次同步前重新验证私有状态。只推送已保存的 Skill、来源与历史。请先检查文件中是否有凭据或个人资料。")}</p>
          </div>
          {requiresPull && <p className="library-hint">{state.sync === 'diverged'
            ? tr("两台设备都保存了新版本。请先保存本机改动，再选择「保留副本后拉取」，两份历史都可查看。")
            : tr("请先拉取当前方案，再到版本历史预览。拉取后本机文件保持原样。")}</p>}
          <div className="library-box">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0"><h3>{tr("3 · 推送本地方案")}</h3><p className="library-note truncate">{tr("分支 quill/")}{active} · {head ? head.slice(0, 8) : tr("尚未保存")}</p></div>
              <button className="btn-primary" disabled={!head || !connected || requiresPull} onClick={() => setConfirmation({
                label: tr("确认推送"), command: { op: 'push', remote },
                message: tr("将已保存的 {0} 个副本和本方案完整历史推送到 {1} 的 quill/{2}。以前保存后移除的文件仍可能存在于历史中。", Object.keys(state.saved).length, remote, active)
              })}>{tr("推送已保存版本")}</button>
            </div>
          </div>
          <div className="library-box space-y-3">
            <h3>{tr("或从另一台设备恢复")}</h3>
            <p className="library-note">{tr("检查连接后选择远端方案。拉取只更新本地版本库，再从版本历史选择恢复目标。")}</p>
            <div className="flex gap-2">
              <select className="input min-w-0 flex-1" aria-label={tr("远端方案")} value={branch} onChange={e => setBranch(e.target.value)}>
                {[...new Set([active, ...branches])].map(n => <option key={n} value={n}>{n === '默认' ? tr('默认') : n}</option>)}
              </select>
              {branch === active && head && <button className="btn-secondary" disabled={!connected} onClick={() => setConfirmation({
                label: tr("保留并拉取"), command: { op: 'keepAndPull', remote, name: branch },
                message: tr("将当前已保存的历史另存为独立方案，再将此方案切换到远端版本。适用于两台设备的历史已经分叉时。本机安装文件保持不变。")
              })}>{tr("保留副本后拉取")}</button>}
              <button className="btn-secondary" disabled={!connected || (branch === active && state.sync === 'diverged')} onClick={() => run({ op: 'pull', remote, name: branch })}>{tr("拉取方案")}</button>
            </div>
          </div>
        </>}
      </fieldset>}
    </div>
    {state && tab === '本地方案' && <div className="flex gap-2 border-t border-[var(--border)] py-3">
      <input className="input min-w-0 flex-1" placeholder={tr("版本说明（选填）")} aria-label={tr("版本说明")} maxLength={96}
        value={note} onChange={e => setNote(e.target.value)} disabled={busy} />
      <button className="btn-primary" disabled={busy || !selected.length} onClick={() => run({ op: 'save', keys: selected, message: note })}>
        {tr('保存版本（{0}）', selected.length)}
      </button>
    </div>}
    {importing && state && <ImportLibrary frameworks={config.frameworks} busy={busy} error={error}
      profiles={state.profiles} preview={state.migration} run={run}
      close={() => { if (!busy) { setImporting(false); setError('') } }} />}
    {create && <Modal open title={create === 'copy' ? tr("复制方案") : tr("新建方案")} panelClassName="max-w-md"
      onClose={() => { if (!busy) { setCreate(undefined); setError('') } }}>
      <form className="space-y-3" onSubmit={e => { e.preventDefault(); void run({ op: create, name }) }}>
        {error && <p className="library-error" role="alert">{error}</p>}
        <input autoFocus className="input w-full" aria-label={tr("方案名称")} placeholder={tr("例如 工作电脑")} value={name} onChange={e => setName(e.target.value)} />
        <p className="library-note">{create === 'copy' ? tr("复制已保存的版本和历史。") : tr("新方案从空清单开始。")}{tr("切换方案不会改变已安装的文件。")}</p>
        <button className="btn-primary" disabled={!name.trim() || busy}>{tr("创建并切换")}</button>
      </form>
    </Modal>}
    {version && state?.preview && <Recovery entries={state.preview} state={state} frameworks={config.frameworks} busy={busy}
      error={error} close={() => { if (!busy) { setVersion(''); setError('') } }}
      confirm={targets => setConfirmation({ command: { op: 'restore', targets, id: version }, label: tr("确认恢复"),
        message: tr("恢复 {0} 个副本，其中 {1} 个将先归档再覆盖。请仅恢复可信方案，恢复后暂停自动收录。", targets.length, targets.filter(t => t.expected).length) })} />}
    {confirmation && <ConfirmDialog message={confirmation.message} confirmLabel={confirmation.label}
      onCancel={() => setConfirmation(undefined)} onConfirm={() => run(confirmation.command)} />}
  </div>
}

function Recovery({ entries, state, frameworks, busy, error, close, confirm }: {
  entries: Record<string, LibraryEntry>
  state: LibraryState
  frameworks: Framework[]
  busy: boolean
  error: string
  close: () => void
  confirm: (targets: RestoreTarget[]) => void
}): React.ReactElement {
  const [mapping, setMapping] = useState<Record<string, string>>({})
  const rows = Object.entries(entries).map(([key, e]) => {
    const frameworkId = mapping[key] ?? frameworks.find(f => f.id === e.frameworkId)?.id ?? ''
    const dest = `${frameworkId}:${e.dirName}`
    const live = state.live[dest]
    const status = !frameworkId ? '选择目录' : state.blocked.some(b => b.key === dest) ? '不可写'
      : !live ? '缺失' : live.hash !== e.hash || JSON.stringify(live.binding) !== JSON.stringify(e.binding) ? '有差异' : '一致'
    return { key, frameworkId, dest, live, status, e }
  })
  const [selected, setSelected] = useState<string[]>(() => rows.filter(r => r.status === '缺失').map(r => r.key))
  const chosen = rows.filter(r => selected.includes(r.key))
  const duplicate = new Set(chosen.map(r => r.dest.toLowerCase())).size !== chosen.length
  return <Modal open title={tr("预览恢复")} onClose={close} panelClassName="max-w-3xl" footer={<>
    <button className="btn-secondary mr-auto" disabled={busy}
      onClick={() => setSelected(rows.filter(r => r.status === '缺失').map(r => r.key))}>{tr("只选缺失项")}</button>
    <button className="btn-secondary" disabled={busy} onClick={close}>{tr("取消")}</button>
    <button className="btn-primary" disabled={busy || !chosen.length || duplicate}
      onClick={() => confirm(chosen.map(r => ({ key: r.key, frameworkId: r.frameworkId, expected: r.live?.hash ?? null })))}>
      {tr('恢复所选（{0}）', chosen.length)}
    </button>
  </>}>
    <p className="library-note mb-3">{tr("默认补齐缺失项。有差异的副本需要手动勾选。目标目录取自本机设置。")}</p>
    {error && <p role="alert" className="library-error">{error}</p>}
    {duplicate && <p role="alert" className="library-error">{tr("多个副本指向同一目录，请调整目标。")}</p>}
    {rows.map(({ key, frameworkId, status, e }) => <div className="row-item" key={key}>
      <input type="checkbox" aria-label={tr("恢复 {0}", key)} checked={selected.includes(key)}
        disabled={busy || !['缺失', '有差异'].includes(status)} onChange={() => setSelected(toggle(selected, key))} />
      <div className="min-w-0 flex-1"><div className="row-title">{e.dirName}</div>
        <div className="library-note truncate">{e.frameworkId} · {e.hash.slice(0, 8)}{e.origin?.linkedTo && " " + tr("· 原共享入口，恢复为副本")}</div>
      </div>
      <select aria-label={tr("目标 {0}", key)} className="input" value={frameworkId} disabled={busy}
        title={frameworks.find(f => f.id === frameworkId)?.path} onChange={ev => {
          setMapping({ ...mapping, [key]: ev.target.value })
          setSelected(selected.filter(k => k !== key))
        }}>
        <option value="">{tr("选择目标")}</option>
        {frameworks.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
      </select>
      <span className="w-16 text-right text-xs">{tr(status)}</span>
    </div>)}
  </Modal>
}
