import { tr, locale } from '../lib/i18n'
import { useCallback, useEffect, useState } from 'react'
import type { AppConfig, ArchiveRecord } from '@shared/types'
import ConfirmDialog from '../components/ConfirmDialog'
import Modal from '../components/Modal'
import { showError } from '../lib/errors'

interface Props {
  config: AppConfig
}

export default function ArchiveView({ config }: Props): React.ReactElement {
  const [records, setRecords] = useState<ArchiveRecord[]>([])
  const [restoreTarget, setRestoreTarget] = useState<ArchiveRecord | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<ArchiveRecord | null>(null)
  const [selectedFrameworks, setSelectedFrameworks] = useState<string[]>([])

  const load = useCallback(async () => {
    try {
      setRecords(await window.quill.archive.list())
    } catch (error) {
      showError(error, tr("读取归档失败"))
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggleFramework = (id: string): void => {
    setSelectedFrameworks((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    )
  }

  const doRestore = async (overwrite = false): Promise<void> => {
    if (!restoreTarget || selectedFrameworks.length === 0) return
    try {
      const result = await window.quill.archive.restore(
        restoreTarget.id,
        selectedFrameworks,
        overwrite
      )
      if (result.conflicts.length > 0) {
        const names = result.conflicts.map((conflict) => `「${conflict.dirName}」`).join('、')
        if (confirm(tr("{0} 已存在，是否覆盖？", names))) await doRestore(true)
        return
      }
      setRestoreTarget(null)
      setSelectedFrameworks([])
      await load()
    } catch (error) {
      showError(error, tr("恢复 Skill 失败"))
    }
  }

  const doDelete = async (): Promise<void> => {
    if (!deleteTarget) return
    try {
      await window.quill.archive.deletePermanent(deleteTarget.id)
      setDeleteTarget(null)
      await load()
    } catch (error) {
      showError(error, tr("彻底删除失败"))
    }
  }

  return (
    <div className="page-shell">
      <div className="content-scroll">
        {records.length === 0 ? (
          <div className="empty-state">
            <p className="empty-state-title">{tr("归档为空")}</p>
            <p className="text-[13px]">{tr("从 Skills 列表移除的 Skill 会出现在这里")}</p>
          </div>
        ) : (
          <div className="list-card">
            {records.map((r) => (
              <div key={r.id} className="row-item row-item-top">
                <span className="row-icon" aria-hidden>
                  {(r.meta.name || r.dirName).slice(0, 1)}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="row-title">{r.meta.name || r.dirName}</div>
                  <div className="row-desc">
                    {r.dirName} {tr("· 来源")} {r.removedFrom}
                  </div>
                  <div className="mt-1 truncate text-xs text-slate-500">
                    {tr("原路径")} {r.originalPath || '—'} {tr("· 移除于")}{' '}
                    {new Date(r.removedAt).toLocaleString(locale())}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      setRestoreTarget(r)
                      setSelectedFrameworks([])
                    }}
                  >
                    {tr("恢复")}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => setDeleteTarget(r)}
                  >
                    {tr("彻底删除")}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {restoreTarget && (
        <Modal
          open
          title={tr("恢复 — {0}", restoreTarget.meta.name || restoreTarget.dirName)}
          onClose={() => setRestoreTarget(null)}
          footer={
            <button
              type="button"
              className="btn-primary"
              disabled={selectedFrameworks.length === 0}
              onClick={() => void doRestore()}
            >
              {tr("恢复到所选 Framework")}
            </button>
          }
        >
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">{tr("选择要恢复到的 Framework：")}</p>
          <div className="space-y-2">
            {config.frameworks.map((fw) => (
              <label key={fw.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedFrameworks.includes(fw.id)}
                  onChange={() => toggleFramework(fw.id)}
                />
                {fw.name}
              </label>
            ))}
          </div>
        </Modal>
      )}

      {deleteTarget && (
        <ConfirmDialog
          message={tr("确定彻底删除「{0}」吗？此操作不可恢复。", deleteTarget.meta.name || deleteTarget.dirName)}
          confirmLabel={tr("彻底删除")}
          danger
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => void doDelete()}
        />
      )}
    </div>
  )
}
