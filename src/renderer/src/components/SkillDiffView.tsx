import { tr } from '../lib/i18n'
import { useEffect, useMemo, useState } from 'react'
import type { SkillDiff, SkillFileDiff, SkillFileStatus } from '@shared/types'
import { diffLines, type TextDiffLine } from '@shared/text-diff'
import { formatError } from '../lib/errors'
import Modal from './Modal'
import LineDiff from './LineDiff'

const STATUS_LABEL: Record<SkillFileStatus, string> = {
  get same() { return tr("一致") },
  get modified() { return tr("已修改") },
  get onlyA() { return tr("仅当前") },
  get onlyB() { return tr("仅目标") }
}

const STATUS_CLASS: Record<SkillFileStatus, string> = {
  same: 'text-slate-500',
  modified: 'text-amber-600 dark:text-amber-300',
  onlyA: 'text-rose-600 dark:text-rose-300',
  onlyB: 'text-emerald-600 dark:text-emerald-300'
}

interface Props {
  diff: SkillDiff
  upstream?: { sessionId: string; token: string }
  onClose: () => void
}

export default function SkillDiffView({ diff, upstream, onClose }: Props): React.ReactElement {
  const changes = useMemo(() => diff.files.filter((file) => file.status !== 'same'), [diff])
  const [showAll, setShowAll] = useState(diff.identical)
  const files = showAll ? diff.files : changes
  const [selected, setSelected] = useState<SkillFileDiff | undefined>(files[0])

  return (
    <Modal
      open
      title={tr("差异 — {0}", diff.dirName)}
      onClose={onClose}
      panelClassName="max-w-6xl"
      footer={
        <button type="button" className="btn-primary" onClick={onClose}>
          {tr("关闭")}
        </button>
      }
    >
      <div className="grid h-[60vh] min-h-[320px] gap-4 md:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-1 overflow-y-auto">
          <div className="meta-line px-2">{tr("当前：")}{diff.a.frameworkName}</div>
          <div className="meta-line px-2 pb-2">{tr("目标：")}{diff.b.frameworkName}</div>
          {changes.length > 0 && changes.length < diff.files.length && (
            <label className="flex items-center gap-2 px-2 pb-2 text-xs">
              <input
                type="checkbox"
                checked={!showAll}
                onChange={() => {
                  if (selected?.status === 'same') setSelected(changes[0])
                  setShowAll(!showAll)
                }}
              />
              {tr('只看差异（{0} / {1}）', changes.length, diff.files.length)}
            </label>
          )}
          {files.map((file) => (
            <button
              key={file.path}
              type="button"
              className={selected === file ? 'side-filter-active' : 'side-filter'}
              title={file.path}
              onClick={() => setSelected(file)}
            >
              <span className="truncate font-mono text-xs">{file.path}</span>
              <span className={`shrink-0 text-xs font-semibold ${STATUS_CLASS[file.status]}`}>
                {file.lineEndingsOnly ? tr("仅换行") : STATUS_LABEL[file.status]}
              </span>
            </button>
          ))}
        </aside>
        <div
          key={selected?.path}
          className="min-h-0 overflow-auto rounded-xl border border-slate-300 dark:border-slate-800"
        >
          {selected ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 px-3 py-2 text-xs dark:border-slate-800">
                <span className="truncate font-mono">{selected.path}</span>
                <span className="text-slate-500">
                  {selected.aSize} B → {selected.bSize} B
                </span>
              </div>
              {selected.lineEndingsOnly && <p className="library-hint">{tr("仅换行格式不同。统一 CRLF 与 LF 后，文本完全一致。")}</p>}
              <FilePreview diff={diff} file={selected} upstream={upstream} />
            </>
          ) : (
            <p className="p-3 text-sm text-slate-500">{tr("没有可比较的文件")}</p>
          )}
        </div>
      </div>
    </Modal>
  )
}

function FilePreview({ diff, file, upstream }: Pick<Props, 'diff' | 'upstream'> & { file: SkillFileDiff }): React.ReactElement {
  const [lines, setLines] = useState<TextDiffLine[] | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!file.previewable) return
    let cancelled = false
    const read = (id: string, digest: string | null): Promise<string> =>
      digest ? window.quill.skills.preview(id, diff.dirName, file.path, digest) : Promise.resolve('')
    const left = read(diff.a.frameworkId, file.aDigest)
    const right = file.status === 'same' ? left
      : upstream && file.bDigest
        ? window.quill.updates.preview(upstream.sessionId, upstream.token, file.path, file.bDigest)
        : read(diff.b.frameworkId, file.bDigest)
    Promise.all([left, right])
      .then(([before, after]) => {
        if (!cancelled) setLines(diffLines(before, after))
      })
      .catch((reason) => {
        if (!cancelled) setError(formatError(reason, tr("读取文件失败")))
      })
    return () => {
      cancelled = true
    }
  }, [diff, file, upstream])

  if (lines) return <LineDiff lines={lines} emptyLabel={tr("空文件")} />
  let message = error || tr("正在读取文件…")
  if (!file.previewable) message = tr("二进制或超过 2 MiB 的文件，仅显示比较结果。")
  return <p className="p-3 text-sm text-slate-500">{message}</p>
}
