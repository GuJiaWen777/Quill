import { tr } from '../lib/i18n'
import { useMemo, useState } from 'react'
import type { TextDiffLine } from '@shared/text-diff'

const PAGE_SIZE = 500
const CONTEXT = 4

type Row = TextDiffLine | { type: 'gap'; count: number }

function collapseContext(lines: TextDiffLine[]): Row[] {
  const rows: Row[] = []
  let i = 0
  while (i < lines.length) {
    if (lines[i].type !== 'same') {
      rows.push(lines[i++])
      continue
    }
    const start = i
    while (i < lines.length && lines[i].type === 'same') i += 1
    const left = start === 0 ? start : start + CONTEXT
    const right = i === lines.length ? i : i - CONTEXT
    if (right - left > 1) {
      rows.push(...lines.slice(start, left), { type: 'gap', count: right - left }, ...lines.slice(right, i))
    } else {
      rows.push(...lines.slice(start, i))
    }
  }
  return rows
}

interface Props {
  lines: TextDiffLine[]
  emptyLabel?: string
}

export default function LineDiff({ lines, emptyLabel = tr("没有差异") }: Props): React.ReactElement {
  const [expanded, setExpanded] = useState(false)
  const [page, setPage] = useState(0)
  const compact = useMemo(() => {
    if (lines.length <= 60 || !lines.some((line) => line.type !== 'same')) return lines
    return collapseContext(lines)
  }, [lines])
  const rows = expanded ? lines : compact
  const pages = Math.ceil(rows.length / PAGE_SIZE)
  if (lines.length === 0) {
    return <p className="p-3 text-sm text-slate-500">{emptyLabel}</p>
  }

  return (
    <div className="font-mono text-xs leading-5">
      {(compact.length < lines.length || pages > 1) && (
        <div className="flex items-center gap-2 px-2 py-1 text-slate-500">
          {compact.length < lines.length && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => {
                setExpanded(!expanded)
                setPage(0)
              }}
            >
              {expanded ? tr("折叠未改动行") : tr("展开未改动行")}
            </button>
          )}
          {pages > 1 && (
            <>
              <button type="button" className="btn-ghost" disabled={!page} onClick={() => setPage(page - 1)}>
                {tr("上一页")}
              </button>
              <span>{page + 1} / {pages}</span>
              <button type="button" className="btn-ghost" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>
                {tr("下一页")}
              </button>
            </>
          )}
        </div>
      )}
      {rows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((line, index) => line.type === 'gap' ? (
        <div key={index} className="bg-slate-100 px-2 text-slate-500 dark:bg-slate-900">
          {tr("⋯ 已折叠")} {line.count} {tr("行未改动内容")}
        </div>
      ) : (
        <div
          key={index}
          className={
            line.type === 'add'
              ? 'whitespace-pre-wrap break-all bg-emerald-50 px-2 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
              : line.type === 'del'
                ? 'whitespace-pre-wrap break-all bg-rose-50 px-2 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200'
                : 'whitespace-pre-wrap break-all px-2 text-slate-600 dark:text-slate-300'
          }
        >
          <span className="select-none pr-2 opacity-60">
            {line.type === 'add' ? '+' : line.type === 'del' ? '-' : ' '}
          </span>
          {line.text || ' '}
        </div>
      ))}
    </div>
  )
}
