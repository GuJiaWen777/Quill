import { tr, message } from '../lib/i18n'
import { useEffect, useState } from 'react'
import type { Framework, LibraryCommand, MigrationPreview } from '@shared/types'
import Modal from './Modal'
import { formatError } from '../lib/errors'

interface Props {
  frameworks: Framework[]
  profiles: string[]
  preview?: MigrationPreview
  error: string
  busy: boolean
  run: (command: LibraryCommand) => Promise<void>
  close: () => void
}

export default function ImportLibrary({ frameworks, profiles, preview, error, busy, run, close }: Props) {
  const [path, setPath] = useState('')
  const [personal, setPersonal] = useState(frameworks.find(f => f.id === 'codex-local')?.id ?? frameworks[0]?.id ?? '')
  const [name, setName] = useState(() => {
    let n = 1
    while (profiles.includes(n === 1 ? tr("导入方案") : tr("导入方案-") + n)) n++
    return n === 1 ? tr("导入方案") : tr("导入方案-") + n
  })
  const [selected, setSelected] = useState<string[]>([])
  const [pending, setPending] = useState(false)
  const [plan, setPlan] = useState<MigrationPreview>()
  const [filter, setFilter] = useState('')
  const [chooseError, setChooseError] = useState('')
  useEffect(() => {
    if (!pending || busy) return
    setPending(false)
    if (!error && preview) {
      setPlan(preview)
      setSelected(Object.keys(preview.entries))
    }
  }, [pending, busy, preview, error])

  async function choose() {
    try {
      const folder = await window.quill.shell.pickDirectory()
      if (folder) { setPath(folder); setPlan(undefined) }
      setChooseError('')
    } catch (reason) { setChooseError(formatError(reason)) }
  }

  const entries = Object.entries(plan?.entries ?? {})
  const duplicates = profiles.some(p => p.toLowerCase() === name.trim().toLowerCase())
  const framework = (id: string) => frameworks.find(f => f.id === id)?.name ?? id + tr("（待映射）")
  const visible = entries.filter(([k]) => k.toLowerCase().includes(filter.trim().toLowerCase()))
  return <Modal open title={tr("从已有仓库导入")} panelClassName="max-w-4xl" onClose={close} footer={<>
    <span className="library-note mr-auto">{tr("仅新建本地方案，不修改来源、当前安装或远端仓库。")}</span>
    <button className="btn-secondary" disabled={busy} onClick={close}>{tr("取消")}</button>
    {plan && <button className="btn-secondary" disabled={busy} onClick={() => {
      setPending(true)
      void run({op:'importPreview', path:path.trim(), personal})
    }}>{tr("重新校验")}</button>}
    {plan ? <button className="btn-primary" disabled={busy || duplicates || !name.trim() || !selected.length}
      onClick={() => run({ op: 'importApply', path: path.trim(), personal, token: plan.token, keys: selected, name: name.trim() })}>
      {busy ? tr("正在复核并导入…") : tr("导入所选（{0}）", selected.length)}
    </button> : <button className="btn-primary" disabled={busy || !path.trim() || !personal} onClick={() => {
      setPending(true)
      void run({ op: 'importPreview', path: path.trim(), personal })
    }}>{busy ? tr("正在校验…") : tr("校验并预览")}</button>}
  </>}>
    <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
      <div className="library-summary">
        <strong>{plan ? tr("2 · 确认副本和目标") : tr("1 · 选择来源")}</strong>
        <span>{plan ? tr("导入后可切换方案，再预览恢复到本机。") : tr("下一步将校验内容，可逐项选择。")}</span>
      </div>
      {!frameworks.length && <p className="library-error">{tr("请先在设置中添加至少一个 Skill 目录。")}</p>}
      <div className="flex gap-2">
        <input aria-label={tr("本地仓库目录")} className="input min-w-0 flex-1" placeholder={tr("选择本地仓库根目录")}
          value={path} onChange={e => { setPath(e.target.value); setPlan(undefined) }} />
        <button className="btn-secondary" onClick={choose}>{tr("选择目录")}</button>
      </div>
      <p className="library-note">{tr("支持 Skill 目录集合、skills/ 源码目录，以及 manifests/external.json 格式 2 的仓库。固定 Git 版本只核对本机对应副本。不会执行仓库脚本。")}</p>
      <div className="flex items-center gap-3">
        <label htmlFor="import-root">{tr("默认目标框架")}</label>
        <select className="input" id="import-root" value={personal} onChange={e => { setPersonal(e.target.value); setPlan(undefined) }}>
          {frameworks.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
        </select>
        <label className="ml-auto" htmlFor="import-name">{tr("新方案名称")}</label>
        <input id="import-name" className="input min-w-0 max-w-[200px]" value={name} onChange={e => setName(e.target.value)} />
      </div>
      <p className="library-note break-all">{tr("普通目录的恢复位置 ·")} {frameworks.find(f => f.id === personal)?.path || tr("待设置")}{tr("。带清单的入口沿用各自的框架。")}</p>
      {(error || chooseError || duplicates) && <p role="alert" className="library-error">{chooseError || error || tr("该名称已存在，请更换方案名称。")}</p>}
      {plan && <>
        <div className="library-hint" role="status">
          {tr("已核对")} {new Set(entries.map(([, e]) => e.dirName)).size} {tr("个 Skill ·")} {entries.length} {tr("个入口 ·")} {entries.filter(([, e]) => e.binding).length} {tr("个 GitHub 来源")}
        </div>
        {plan.warnings.map(w => <p key={w} className="library-error">{message(w)}</p>)}
        <p className="library-note">{tr("已选")} {selected.length} {tr("项，其中")} {entries.filter(([k, e]) => selected.includes(k) && !frameworks.some(f => f.id === e.frameworkId)).length} {tr("项待映射。共享入口保留来源记录，恢复时写入独立副本。待映射的框架可在恢复时选择本机目录。")}</p>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input min-w-0 flex-1" aria-label={tr("筛选导入项")} placeholder={tr("筛选目录或框架 ID")}
            value={filter} onChange={e => setFilter(e.target.value)} />
          <select className="input" aria-label={tr("按清单选择")} value="" onChange={e => setSelected(plan.groups[e.target.value] ?? [])}>
            <option disabled value="">{tr("按清单选择")}</option>
            {Object.entries(plan.groups).map(([key, items]) => <option key={key} value={key}>{key}（{items.length}）</option>)}
          </select>
          <button className="btn-secondary" onClick={() => setSelected(Object.keys(plan.entries))}>{tr("全选")}</button>
          <button className="btn-secondary" onClick={() => setSelected([])}>{tr("清空")}</button>
        </div>
        <div className="list-card max-h-[36vh] overflow-y-auto">
          {!visible.length && <p className="p-4">{tr("没有匹配项，请调整筛选条件。")}</p>}
          {visible.map(([key, item]) => <label key={key} className="row-item cursor-pointer">
            <input type="checkbox" aria-label={tr("导入 {0}", key)} checked={selected.includes(key)}
              onChange={e => setSelected(e.target.checked ? [...selected, key] : selected.filter(k => k !== key))} />
            <span className="min-w-0 flex-1">
              <span className="row-title">{item.dirName}</span>
              <span className="library-note">{item.binding ? `${item.binding.source.owner}/${item.binding.source.repo}` : tr("本地快照")}
                {item.origin?.linkedTo && " " + tr("· 共享自 {0}", item.origin.linkedTo)}</span>
            </span>
            <span className="library-note">{item.origin?.version ?? item.origin?.commit?.slice(0, 8) ?? item.hash.slice(0, 8)}</span>
            <span>{framework(item.frameworkId)}</span>
          </label>)}
        </div>
      </>}
    </fieldset>
  </Modal>
}
