import { tr } from '../lib/i18n'
import { useRef, useState } from 'react'
import type { DesktopApi, ImportRow } from '@shared/types'
import Modal from './Modal'
import { formatError } from '../lib/errors'
import { promptPreview } from '../lib/prompt-choices'

export default function PromptImport({ api, onImported }: {
  api: DesktopApi
  onImported: () => void
}): React.ReactElement {
  const input = useRef<HTMLInputElement>(null)
  const [open, setOpen] = useState(false)
  const [rows, setRows] = useState<ImportRow[]>([])
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [done, setDone] = useState(false)
  const preview = async (files: File[]): Promise<void> => {
    if (!files.length) return
    setBusy(true)
    setRows([])
    setMessage('')
    try {
      if (files.length > 1000 || files.reduce((n, file) => n + file.size, 0) > 10 * 1024 * 1024) {
        throw new Error(tr("请选择不超过 1000 个文件，合计不超过 10 MiB。"))
      }
      const items = []
      for (const file of files) items.push({name: file.name, content: await file.text()})
      setRows(await api.preview(items))
    } catch (err) {
      setMessage(formatError(err))
    } finally {
      setBusy(false)
    }
  }
  const confirm = async (): Promise<void> => {
    setBusy(true)
    try {
      const result = await api.importRows(rows)
      setMessage(tr("已导入") + " " + result.added + " " + tr("条，跳过重复") + " " + result.skipped + " " + tr("条。"))
      setDone(true)
      onImported()
    } catch (err) {
      setMessage(formatError(err))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button className="btn-secondary" onClick={() => {
        setOpen(true)
        setRows([])
        setMessage('')
        setDone(false)
      }}>{tr("导入")}</button>
      {open && <Modal open title={tr("批量导入 Prompt")} onClose={() => { if (!busy) setOpen(false) }}
        footer={done ? <button className="btn-primary" onClick={() => setOpen(false)}>{tr("完成")}</button> : (
          <>
            <button className="btn-secondary" disabled={busy} onClick={() => input.current?.click()}>{tr("选择文件")}</button>
            <button className="btn-primary" disabled={busy || !rows.length} onClick={() => void confirm()}>
              {busy ? tr("正在处理…") : rows.length ? tr("导入") + " " + rows.length + " " + tr("条") : tr("确认导入")}
            </button>
          </>
        )}>
        {!done && <>
          <input ref={input} type="file" multiple hidden accept=".md,.markdown,.json" onChange={(e) => {
            void preview(Array.from(e.target.files ?? []))
            e.target.value = ''
          }} />
          <p>{tr("可多选 Markdown 或 JSON 文件，每批最多 1000 条、10 MiB。")}</p>
          <p className="mt-2 text-[var(--text-2)]">{tr("每个 Markdown 文件导入一条。JSON 对象或数组需包含 title 和 body，可选 tags 数组。")}</p>
          <p className="my-3">{tr("标题和正文都相同的条目会跳过，已有内容不会被覆盖。")}</p>
          {!!rows.length && <div className="list-card">{rows.map((row, i) => (
            <div className="row-item" key={i}>
              <div className="min-w-0"><strong className="row-title">{row.title}</strong>
                <span className="row-desc">{promptPreview(row.body)}</span>
              </div>
            </div>
          ))}</div>}
        </>}
        {message && <p role="status">{message}</p>}
      </Modal>}
    </>
  )
}
