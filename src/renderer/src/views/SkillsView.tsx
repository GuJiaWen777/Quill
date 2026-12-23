import { tr } from '../lib/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppConfig,
  CreateSkillInput,
  LibraryStart,
  SkillCopy,
  SkillDetail,
  SkillDiff,
  SkillItem
} from '@shared/types'
import Modal from '../components/Modal'
import ConfirmDialog from '../components/ConfirmDialog'
import GithubInstallDialog from '../components/GithubInstallDialog'
import SkillUpdates from '../components/SkillUpdates'
import SkillDiffView from '../components/SkillDiffView'
import { ChevronRightIcon, PromptIcon, SearchIcon } from '../components/icons'
import PlatformReview from '../components/PlatformReview'
import SkillLibrary from '../components/SkillLibrary'
import { copyStatus } from '../lib/copy-status'
import { showError } from '../lib/errors'

interface Props {
  openLibrary: (goal: LibraryStart) => void
  config: AppConfig
  openSettings: () => void
  platform: string
  onCounts: (counts: Record<string, number>) => void
}

export default function SkillsView({ config, platform, onCounts, openLibrary, openSettings }: Props): React.ReactElement {
  const [welcome, setWelcome] = useState(() => !localStorage.getItem('quill.welcome.done'))
  function dismiss() {
    localStorage.setItem('quill.welcome.done', '1')
    setWelcome(false)
  }
  function begin(goal: LibraryStart) {
    dismiss()
    openLibrary(goal)
  }
  const roots = config.frameworks.filter((fw) => (fw.platformIds ?? [fw.platformId ?? fw.id]).includes(platform))
  const frameworkId = roots.length === 1 ? roots[0].id : 'all'
  const [target, setTarget] = useState('')
  const [strict, setStrict] = useState(() => localStorage.getItem('quill.compare.strict') === 'true')
  const [writing, setWriting] = useState(false)
  const [differences, setDifferences] = useState(false)
  const [installOpen, setInstallOpen] = useState(false)
  const installRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!installOpen) return
    const dismiss = (event: PointerEvent): void => {
      if (!installRef.current?.contains(event.target as Node)) setInstallOpen(false)
    }
    const escape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') setInstallOpen(false)
    }
    document.addEventListener('pointerdown', dismiss)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', dismiss)
      document.removeEventListener('keydown', escape)
    }
  }, [installOpen])
  const [skills, setSkills] = useState<SkillItem[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [editSkill, setEditSkill] = useState<SkillDetail | null>(null)
  const requestId = useRef(0)
  const [copies, setCopies] = useState<SkillCopy[]>([])
  const [comparing, setComparing] = useState(false)
  const [copyError, setCopyError] = useState(false)
  const [diff, setDiff] = useState<SkillDiff | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const [updatesOpen, setUpdatesOpen] = useState(false)
  const [githubOpen, setGithubOpen] = useState(false)
  const [frameworkPrompt, setFrameworkPrompt] = useState<'create' | 'zip' | 'folder' | 'drop' | null>(null)
  const [removeTarget, setRemoveTarget] = useState<SkillItem | null>(null)
  const [dragOver, setDragOver] = useState(false)

  const listRequest = useRef(0)
  const load = useCallback(async (background = false) => {
    const id = ++listRequest.current
    if (!background) setLoading(true)
    try {
      const ids = config.frameworks.map((fw) => fw.id)
      const lists = await Promise.all(ids.map((id) => window.quill.skills.list(id)))
      if (id !== listRequest.current) return
      const all = lists.flat()
      const names = new Map<string, Set<string>>()
      config.frameworks.forEach((fw, index) => {
        for (const key of fw.platformIds ?? [fw.platformId ?? fw.id]) {
          const set = names.get(key) ?? new Set<string>()
          for (const item of lists[index]) set.add(item.dirName)
          names.set(key, set)
        }
      })
      names.set('all', new Set(all.map((s) => s.dirName)))
      onCounts(Object.fromEntries([...names].map(([key, set]) => [key, set.size])))
      setSkills(all)
    } catch (error) {
      if (id === listRequest.current) showError(error, tr("读取 Skill 列表失败"))
    } finally {
      if (id === listRequest.current) setLoading(false)
    }
  }, [config.frameworks, onCounts])

  useEffect(() => {
    void load()
    return () => { listRequest.current++ }
  }, [load])

  useEffect(() => {
    return window.quill.skills.onChanged(() => {
      void load(true)
    })
  }, [load])

  const compare = async (a: SkillItem, b: SkillItem): Promise<void> => {
    try {
      setDiff(await window.quill.skills.diff(a.dirName, a.frameworkId, b.frameworkId))
    } catch (err) {
      showError(err, tr("读取差异失败"))
    }
  }

  const closeSkill = (): void => {
    requestId.current += 1
    setEditSkill(null)
    setComparing(false)
    setCopies([])
    setDiff(null)
  }

  const refreshCopies = async (dirName: string): Promise<void> => {
    const id = ++requestId.current
    setComparing(true)
    setCopyError(false)
    try {
      const result = await window.quill.skills.copies(dirName)
      if (id === requestId.current) setCopies(result)
    } catch (error) {
      if (id !== requestId.current) return
      setCopies([])
      setCopyError(true)
      showError(error, tr("读取 Framework 副本失败"))
    } finally {
      if (id === requestId.current) setComparing(false)
    }
  }

  const openSkill = async (item: SkillItem): Promise<void> => {
    const id = ++requestId.current
    try {
      const detail = await window.quill.skills.get(item.frameworkId, item.dirName)
      if (!detail || id !== requestId.current) return
      setEditSkill(detail)
      setDiff(null)
      await refreshCopies(detail.dirName)
    } catch (error) {
      if (id === requestId.current) showError(error, tr("打开 Skill 失败"))
    }
  }

  async function repairHeader() {
    if (!editSkill?.repairDigest || writing) return
    setWriting(true)
    try {
      const fixed = await window.quill.skills.repair(editSkill.frameworkId, editSkill.dirName, editSkill.repairDigest)
      setEditSkill(fixed)
      await Promise.all([refreshCopies(fixed.dirName), load(true)])
    } catch (reason) {
      showError(reason, tr("修复失败"))
    } finally { setWriting(false) }
  }

  async function markIndependent(enabled: boolean) {
    if (!editSkill || writing) return
    setWriting(true)
    try {
      await window.quill.skills.setIndependent(editSkill.dirName, enabled)
      await load(true)
    } catch (reason) {
      showError(reason, tr("更新独立版本设置失败"))
    } finally { setWriting(false) }
  }

  const syncCopies = async (targetIds: string[]): Promise<void> => {
    if (!editSkill || targetIds.length === 0 || comparing) return
    const id = requestId.current
    setComparing(true)
    try {
      await window.quill.skills.sync(editSkill.frameworkId, editSkill.dirName, targetIds)
      if (id === requestId.current) await refreshCopies(editSkill.dirName)
    } catch (error) {
      if (id === requestId.current) setComparing(false)
      showError(error, tr("同步 Skill 失败"))
    }
  }

  const syncTo = async (copy: SkillCopy): Promise<void> => {
    if (!editSkill) return
    if (!confirm(copy.exists
      ? tr('用当前已保存版本覆盖 {0}？覆盖前会归档原副本。', copy.frameworkName)
      : tr('把当前内容复制到 {0}？', copy.frameworkName))) return
    await syncCopies([copy.frameworkId])
  }

  const openDiff = async (copy: SkillCopy): Promise<void> => {
    if (!editSkill || comparing) return
    const id = requestId.current
    setComparing(true)
    try {
      const result = await window.quill.skills.diff(
        editSkill.dirName,
        editSkill.frameworkId,
        copy.frameworkId
      )
      if (id === requestId.current) setDiff(result)
    } catch (error) {
      if (id === requestId.current) showError(error, tr("读取差异失败"))
    } finally {
      if (id === requestId.current) setComparing(false)
    }
  }

  const syncAllDiffering = async (): Promise<void> => {
    const targets = differingCopies.map((copy) => copy.frameworkId)
    if (targets.length === 0) return
    if (!confirm(tr("将当前版本同步到 {0} 个 Framework？目标副本会先归档再覆盖。", targets.length))) return
    await syncCopies(targets)
  }

  const confirmConflicts = (conflicts: { dirName: string }[]): boolean => {
    const names = conflicts.map((conflict) => `「${conflict.dirName}」`).join('、')
    return confirm(tr("{0} 已存在，是否覆盖？", names))
  }

  const installToCurrent = async (
    sourcePath: string,
    overwrite = false,
    targetFrameworkId = frameworkId
  ): Promise<void> => {
    if (targetFrameworkId === 'all') return
    try {
      const result = await window.quill.skills.installFromPath(
        sourcePath,
        [targetFrameworkId],
        overwrite
      )
      if (result.conflicts.length > 0) {
        if (confirmConflicts(result.conflicts)) {
          await installToCurrent(sourcePath, true, targetFrameworkId)
        }
      }
    } catch (error) {
      showError(error, tr("安装 Skill 失败"))
    }
  }

  const handlePickFolder = async (targetFrameworkId = frameworkId): Promise<void> => {
    if (targetFrameworkId === 'all') return
    const dir = await window.quill.shell.pickDirectory()
    if (dir) await installToCurrent(dir, false, targetFrameworkId)
  }

  const handlePickZip = async (targetFrameworkId = frameworkId): Promise<void> => {
    if (targetFrameworkId === 'all') return
    try {
      const zip = await window.quill.shell.pickFile([{ name: 'Zip', extensions: ['zip'] }])
      if (!zip) return
      const result = await window.quill.skills.installFromZip(zip, [targetFrameworkId])
      if (result.conflicts.length > 0 && confirmConflicts(result.conflicts)) {
        await window.quill.skills.installFromZip(zip, [targetFrameworkId], true)
      }
    } catch (error) {
      showError(error, tr("安装 Zip 失败"))
    }
  }

  const runFrameworkAction = (action: 'create' | 'zip' | 'folder', targetId: string): void => {
    setTarget(targetId)
    if (action === 'create') setCreateOpen(true)
    else if (action === 'zip') void handlePickZip(targetId)
    else void handlePickFolder(targetId)
  }

  /**
   * Install and create need a concrete framework directory. When the list is
   * filtered to "全部", ask which framework to write to instead of leaving the
   * primary actions permanently disabled.
   */
  const requestFrameworkAction = (action: 'create' | 'zip' | 'folder'): void => {
    if (frameworkId !== 'all') {
      runFrameworkAction(action, frameworkId)
      return
    }
    setFrameworkPrompt(action)
  }

  const chooseFramework = (targetId: string): void => {
    const action = frameworkPrompt
    setFrameworkPrompt(null)
    if (action === 'drop') void installDropped(targetId)
    else if (action) runFrameworkAction(action, targetId)
  }

  const droppedFile = useRef<{ path: string; zip: boolean } | null>(null)
  const installDropped = async (targetId: string): Promise<void> => {
    const file = droppedFile.current
    droppedFile.current = null
    if (!file) return
    try {
      if (!file.zip) return await installToCurrent(file.path, false, targetId)
      const result = await window.quill.skills.installFromZip(file.path, [targetId])
      if (result.conflicts.length && confirmConflicts(result.conflicts)) {
        await window.quill.skills.installFromZip(file.path, [targetId], true)
      }
    } catch (err) {
      showError(err, tr("安装 Skill 失败"))
    }
  }

  const onDrop = (event: React.DragEvent): void => {
    event.preventDefault()
    setDragOver(false)
    if (!config.frameworks.length) return
    const file = event.dataTransfer.files[0]
    if (!file) return
    droppedFile.current = { path: window.quill.shell.getFilePath(file), zip: file.name.toLowerCase().endsWith('.zip') }
    if (frameworkId === 'all') setFrameworkPrompt('drop')
    else void installDropped(frameworkId)
  }

  const saveSkill = async (): Promise<void> => {
    if (!editSkill || editSkill.parseError) return
    try {
      await window.quill.skills.update({
        frameworkId: editSkill.frameworkId,
        dirName: editSkill.dirName,
        name: editSkill.meta.name,
        description: editSkill.meta.description,
        body: editSkill.body
      })
      closeSkill()
    } catch (error) {
      showError(error, tr("保存 Skill 失败"))
    }
  }

  const confirmRemove = async (): Promise<void> => {
    if (!removeTarget) return
    try {
      await window.quill.skills.remove(removeTarget.frameworkId, removeTarget.dirName)
      setRemoveTarget(null)
    } catch (error) {
      showError(error, tr("移到归档失败"))
    }
  }

  const source = copies.find((copy) => copy.frameworkId === editSkill?.frameworkId)
  const otherCopies = copies.filter((copy) => copy !== source)
  const independent = !!skills.find(s => s.dirName === editSkill?.dirName)?.independent
  const status = copyStatus(copies)
  const platformHint = status === '疑似平台适配' || status === '已确认平台适配'
  const reviewId = source?.platformReviewId
  const eolOnly = (copy: SkillCopy) => source?.normalizedHash != null &&
    source.contentHash !== copy.contentHash && source.normalizedHash === copy.normalizedHash
  const isSame = (copy: SkillCopy): boolean =>
    copy.contentHash != null && (copy.contentHash === source?.contentHash || (!strict && eolOnly(copy)))
  const differingCopies = otherCopies.filter((copy) => copy.exists && !copy.linked && !isSame(copy))

  return (
    <div
      className={`page-shell ${dragOver ? 'ring-2 ring-inset ring-accent-400' : ''}`}
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      {!config.frameworks.length ? (
        <section className="card m-5 space-y-3">
          <h2 className="font-semibold">{tr("选择要管理的平台")}</h2>
          <p className="library-note">{tr("尚未启用平台。可以启用内置平台，或指定自己的 Skill 目录。")}</p>
          <button className="btn-primary" onClick={openSettings}>{tr("管理平台")}</button>
        </section>
      ) : <header className="command-header skill-tools">
        <div className="search-field">
          <SearchIcon />
          <input type="search" className="input" aria-label={tr("搜索 Skill")} placeholder={tr("搜索名称、描述或平台")}
            value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <button type="button" className="btn-secondary" aria-pressed={differences}
          onClick={() => setDifferences(!differences)}>{tr("只看差异")}</button>
        <label title={tr("默认忽略文本的 CRLF / LF 差异。勾选后按原始字节筛选和同步。")} className="flex shrink-0 items-center gap-1 text-xs">
          <input type="checkbox" checked={strict} onChange={e => {
            setStrict(e.target.checked)
            localStorage.setItem('quill.compare.strict', String(e.target.checked))
          }} />{tr("严格比较")}
        </label>
        <button type="button" className="icon-btn ml-auto" title={tr("刷新")} onClick={() => void load()}>
          <PromptIcon name="refresh" />
        </button>
        <button className="btn-secondary" onClick={() => setUpdatesOpen(true)}>{tr("上游更新")}</button>
        <div ref={installRef} className="relative">
          <button className="btn-secondary" aria-expanded={installOpen} onClick={() => setInstallOpen(!installOpen)}>
            {tr("安装")} <PromptIcon name="down" />
          </button>
          {installOpen && (
            <div className="install-options" onClick={() => setInstallOpen(false)}>
              <button onClick={() => setGithubOpen(true)}>{tr("从 GitHub 安装")}</button>
              <button onClick={() => requestFrameworkAction('zip')}>{tr("从 ZIP 安装")}</button>
              <button onClick={() => requestFrameworkAction('folder')}>{tr("从文件夹安装")}</button>
            </div>
          )}
        </div>
        <button type="button" className="btn-primary" onClick={() => requestFrameworkAction('create')}>
          <PromptIcon name="plus" />{tr("新建 Skill")}
        </button>
      </header>}
      <div className="content-scroll">
        {config.frameworks.length > 0 && welcome && !loading && <section aria-label={tr("快速开始")} className="quick-start">
          <div className="mr-auto">
            <h2 className="font-semibold">{skills.length === 1 ? tr('快速开始 · 已发现 1 个副本') : tr('快速开始 · 已发现 {0} 个副本', skills.length)}</h2>
            <p className="library-note">{skills.length ? tr("本地保存无需登录。") : tr("可先安装 Skill，或在设置中添加目录。")}{tr("随时可从「版本库」继续。")}</p>
          </div>
          <button className="btn-secondary" onClick={() => begin('local')}>{tr("本地备份")}</button>
          <button className="btn-secondary" onClick={() => begin('import')}>{tr("导入已有仓库")}</button>
          <button className="btn-secondary" onClick={() => begin('sync')}>{tr("从 GitHub 恢复")}</button>
          <button className="btn-ghost" onClick={dismiss}>{tr("跳过")}</button>
        </section>}
        {!config.frameworks.length ? null : loading ? <p role="status">{tr("正在读取 Skill…")}</p> : (
          <SkillLibrary strict={strict} skills={skills} roots={roots.map((fw) => fw.id)} search={search} differences={differences}
            reset={() => { setSearch(''); setDifferences(false) }}
            edit={(item) => void openSkill(item)} compare={(a, b) => void compare(a, b)} />
        )}
      </div>

      {editSkill && (
        <Modal
          open
          title={`${editSkill.linked ? tr("查看链接") : tr("编辑 Skill")} — ${editSkill.dirName} · ${editSkill.frameworkName}`}
          onClose={() => { if (!writing) closeSkill() }}
          footer={!editSkill.linked && (
            <>
              <button
                type="button"
                className="btn-danger" disabled={writing}
                onClick={() => {
                  setRemoveTarget(editSkill)
                  closeSkill()
                }}
              >
                {tr("移到归档")}
              </button>
              <button type="button" className="btn-primary" disabled={!!editSkill.parseError || writing} onClick={() => void saveSkill()}>
                {tr("保存")}
              </button>
            </>
          )}
        >
          <div className="space-y-3">
            {editSkill.parseError && (
              <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs leading-5 text-rose-700 dark:border-rose-800 dark:bg-rose-950/40 dark:text-rose-200">
                <p>{tr("SKILL.md 文件头解析失败 ·")} {editSkill.parseError}</p>
                {editSkill.repairDigest && !editSkill.linked ? <>
                  <p className="my-2">{tr("未加引号的字段包含冒号和空格。修复会先归档当前副本，只为出错的字段加引号，保留其他字段和正文。")}</p>
                  <button type="button" className="btn-secondary" disabled={writing || comparing} onClick={repairHeader}>{tr("一键修复")}</button>
                </> : <p>{tr("请打开所在目录，用文本编辑器修复")}{editSkill.linked ? tr("链接源的") : ''} {tr("YAML 文件头后重新打开。")}</p>}
              </div>
            )}
            <label className="block text-sm">
              name
              <input
                className="input mt-1"
                readOnly={editSkill.linked || !!editSkill.parseError || writing}
                value={editSkill.meta.name}
                onChange={(e) =>
                  setEditSkill({
                    ...editSkill,
                    meta: { ...editSkill.meta, name: e.target.value }
                  })
                }
              />
            </label>
            <label className="block text-sm">
              description
              <input
                className="input mt-1"
                readOnly={editSkill.linked || !!editSkill.parseError || writing}
                value={editSkill.meta.description}
                onChange={(e) =>
                  setEditSkill({
                    ...editSkill,
                    meta: { ...editSkill.meta, description: e.target.value }
                  })
                }
              />
            </label>
            <label className="block text-sm">
              {tr("正文")}
              <textarea
                className="textarea mt-1 min-h-[280px]"
                readOnly={editSkill.linked || !!editSkill.parseError || writing}
                value={editSkill.body}
                onChange={(e) => setEditSkill({ ...editSkill, body: e.target.value })}
              />
            </label>

            <div className="rounded-xl border border-slate-300 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                    {tr("其他 Framework 副本")}
                  </div>
                  <div className="mt-1 text-xs text-slate-500">
                    {tr("对比和同步使用磁盘上已保存的内容")}
                  </div>
                </div>
                {(independent || copies.filter(c => c.exists).length > 1) && <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={independent} disabled={writing || comparing} onChange={e => markIndependent(e.target.checked)} />
                  {tr("独立管理同名副本")}
                </label>}
                {!editSkill.linked && !editSkill.parseError && !independent && !platformHint && !comparing && source?.exists && differingCopies.length > 0 && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void syncAllDiffering()}
                  >
                    {tr("同步到全部差异副本")}
                  </button>
                )}
              </div>
              {independent ? <p className="library-note">{tr("已标记为独立版本。保留文件比较，暂停同名副本同步，取消勾选可恢复。")}</p>
                : platformHint && <>
                  <p className="library-note">{tr("已暂停批量覆盖。可逐个比较，或勾选独立管理。")}</p>
                  {reviewId && !skills.some(s => s.dirName === editSkill.dirName && s.parseError) &&
                    <PlatformReview dirName={editSkill.dirName} reviewId={reviewId}
                      confirmed={status === '已确认平台适配'} disabled={writing || comparing}
                      refresh={() => refreshCopies(editSkill.dirName)} />}
                </>}
              <div className="mt-3 space-y-2">
                {comparing ? (
                  <p className="text-sm text-slate-500" role="status">{tr("正在比较副本…")}</p>
                ) : copyError ? (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void refreshCopies(editSkill.dirName)}
                  >
                    {tr("重新比较")}
                  </button>
                ) : !source?.exists ? (
                  <p className="text-sm text-slate-500">{tr("当前 Skill 已移除，请重新打开。")}</p>
                ) : otherCopies.length === 0 ? (
                  <p className="text-sm text-slate-500">{tr("没有其他 Framework。")}</p>
                ) : (
                  otherCopies.map((copy) => {
                    const same = isSame(copy)
                    return (
                      <div
                        key={copy.frameworkId}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-950/70"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                            {copy.frameworkName}
                          </div>
                          <div
                            className={`mt-0.5 text-xs font-semibold ${
                              !copy.exists
                                ? 'text-slate-500'
                                : same
                                  ? 'text-emerald-600 dark:text-emerald-300'
                                  : 'text-amber-600 dark:text-amber-300'
                            }`}
                          >
                            {!copy.exists ? tr("未安装") : eolOnly(copy) ? (strict ? tr("仅换行 · 严格比较") : tr("仅换行 · 已忽略")) : same ? tr("内容一致") : tr("内容不同")}
                          </div>
                        </div>
                        <div className="flex shrink-0 gap-2">
                          {copy.linked && <span className="tag">{tr("链接 · 只读")}</span>}
                          {!copy.exists && !copy.linked && !editSkill.linked && !independent && !editSkill.parseError ? (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => void syncTo(copy)}
                            >
                              {tr("复制到此")}
                            </button>
                          ) : copy.exists && (!same || eolOnly(copy)) ? (
                            <>
                              <button
                                type="button"
                                className="btn-secondary"
                                onClick={() => void openDiff(copy)}
                              >
                                {tr("查看差异")}
                              </button>
                              <button
                                type="button"
                                className="btn-secondary"
                                disabled={editSkill.linked || copy.linked || !!editSkill.parseError || independent || same || writing}
                                onClick={() => void syncTo(copy)}
                              >
                                {tr("用当前版本覆盖")}
                              </button>
                            </>
                          ) : null}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}

      {updatesOpen && (
        <SkillUpdates openSync={() => openLibrary('sync')} skills={skills} refresh={() => load(true)} onClose={() => setUpdatesOpen(false)} />
      )}
      {githubOpen && (
        <GithubInstallDialog
          config={config}
          defaultFrameworkId={frameworkId}
          onClose={() => setGithubOpen(false)}
          onInstalled={() => setGithubOpen(false)}
        />
      )}

      {frameworkPrompt && (
        <Modal
          open
          title={tr("选择目标平台")}
          onClose={() => setFrameworkPrompt(null)}
          panelClassName="max-w-md"
        >
          <p className="mb-3 text-sm text-slate-500 dark:text-slate-400">
            {tr("安装和新建 Skill 需要写入一个具体的 Framework 目录。")}
          </p>
          <div className="list-card">
            {(roots.length ? roots : config.frameworks).map((framework) => (
              <button
                key={framework.id}
                type="button"
                className="row-item"
                title={framework.path}
                onClick={() => chooseFramework(framework.id)}
              >
                <span className="row-icon" aria-hidden>
                  {framework.name.slice(0, 1)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="row-title">{framework.name}</span>
                  <span className="row-desc font-mono">{framework.path}</span>
                </span>
                <ChevronRightIcon />
              </button>
            ))}
          </div>
        </Modal>
      )}

      {diff && <SkillDiffView diff={diff} onClose={() => setDiff(null)} />}

      {createOpen && (
        <CreateSkillModal
          frameworkId={target}
          onClose={() => setCreateOpen(false)}
          onCreated={() => setCreateOpen(false)}
        />
      )}

      {removeTarget && (
        <ConfirmDialog
          message={tr("确定将「{0}」移到归档吗？", removeTarget.meta.name || removeTarget.dirName)}
          confirmLabel={tr("移到归档")}
          onCancel={() => setRemoveTarget(null)}
          onConfirm={() => void confirmRemove()}
        />
      )}
    </div>
  )
}

function CreateSkillModal({
  frameworkId,
  onClose,
  onCreated
}: {
  frameworkId: string
  onClose: () => void
  onCreated: () => void
}): React.ReactElement {
  const [form, setForm] = useState<CreateSkillInput>({
    frameworkId,
    dirName: '',
    name: '',
    description: '',
    body: ''
  })

  const submit = async (): Promise<void> => {
    try {
      await window.quill.skills.create({ ...form, frameworkId })
      onCreated()
    } catch (err) {
      alert(err instanceof Error ? err.message : tr("创建失败"))
    }
  }

  return (
    <Modal
      open
      title={tr("新建 Skill")}
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary" onClick={() => void submit()}>
          {tr("创建")}
        </button>
      }
    >
      <div className="space-y-3">
        <label className="block text-sm">
          {tr("目录名（小写、连字符）")}
          <input
            className="input mt-1"
            value={form.dirName}
            onChange={(e) => setForm({ ...form, dirName: e.target.value })}
            placeholder="code-review"
          />
        </label>
        <label className="block text-sm">
          name
          <input
            className="input mt-1"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          description
          <input
            className="input mt-1"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
          />
        </label>
        <label className="block text-sm">
          {tr("正文（可选）")}
          <textarea
            className="textarea mt-1"
            value={form.body}
            onChange={(e) => setForm({ ...form, body: e.target.value })}
          />
        </label>
      </div>
    </Modal>
  )
}
