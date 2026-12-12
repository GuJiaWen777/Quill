import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { extractPlaceholders } from '@shared/prompt-placeholders'
import { normalizePromptTags } from '@shared/prompt-tags'
import type { PromptCategory, PromptItem } from '@shared/types'
import ConfirmDialog from '../components/ConfirmDialog'
import Modal from '../components/Modal'
import PromptImport from '../components/PromptImport'
import PlaceholderDialog from '../components/PlaceholderDialog'
import RevisionHistory from '../components/RevisionHistory'
import { examples, promptPreview, searchChoices, type PromptChoice } from '../lib/prompt-choices'
import { PromptIcon, SearchIcon } from '../components/icons'
import { showError } from '../lib/errors'

type CopyTarget = { prompt: PromptChoice; placeholders: string[] }

function formatUpdatedAt(value: string): string {
  return new Date(value).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  })
}

export default function PromptsView(): React.ReactElement {
  const [prompts, setPrompts] = useState<PromptItem[]>([])
  const [categories, setCategories] = useState<PromptCategory[]>([])
  const [search, setSearch] = useState('')
  const [source, setSource] = useState<'mine' | 'favorites' | 'recent' | 'examples' | null>(null)
  const [activeCategory, setActiveCategory] = useState('')
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading')
  const [draft, setDraft] = useState<PromptItem | null>(null)
  const [baseline, setBaseline] = useState('')
  const [tagInput, setTagInput] = useState('')
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [manageCategoriesOpen, setManageCategoriesOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [copyTarget, setCopyTarget] = useState<CopyTarget | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const copyTimer = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
    }
  }, [])

  const loadList = useCallback(async () => {
    const [list, nextCategories] = await Promise.all([
      window.aibench.prompts.list(),
      window.aibench.prompts.listCategories()
    ])
    setPrompts(list)
    setCategories(nextCategories)
    setStatus('ready')
  }, [])

  const refresh = useCallback(() => {
    setStatus('loading')
    void loadList().catch(() => setStatus('error'))
  }, [loadList])

  useEffect(refresh, [refresh])

  useEffect(() => {
    const onFocus = (): void => {
      void window.aibench.prompts.list().then(setPrompts).catch(console.error)
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [])

  const toggleFavorite = async (prompt: PromptChoice): Promise<void> => {
    try {
      await window.aibench.prompts.favorite(prompt.id, !prompt.favorite)
      setPrompts((items) => items.map((p) => p.id === prompt.id ? { ...p, favorite: !prompt.favorite } : p))
    } catch (error) {
      showError(error, '收藏失败')
    }
  }

  const showingExamples = source === 'examples' || (source === null && prompts.length === 0)
  const visiblePrompts = useMemo(() => {
    if (showingExamples) return searchChoices(examples, search)
    const items = activeCategory === ''
      ? prompts
      : prompts.filter((prompt) => activeCategory === '-'
          ? prompt.tags.length === 0
          : prompt.tags.includes(activeCategory.slice(1)))
    const result = searchChoices(items, search)
    if (source === 'favorites') return result.filter((p) => p.favorite)
    if (source === 'recent') return result.filter((p) => p.lastUsed)
      .sort((a, b) => (b.lastUsed ?? '').localeCompare(a.lastUsed ?? ''))
    return result
  }, [showingExamples, activeCategory, prompts, search, source])

  const uncategorizedCount = prompts.filter((prompt) => prompt.tags.length === 0).length
  const categoryNames = categories.map((category) => category.name)

  const openEditor = (prompt: PromptItem): void => {
    setDraft({ ...prompt })
    setBaseline(JSON.stringify(prompt))
    setTagInput('')
    setHistoryOpen(false)
    setCopyTarget(null)
  }

  const draftPlaceholders = useMemo(
    () => (draft ? extractPlaceholders(draft.body) : []),
    [draft]
  )

  const isDirty =
    draft !== null && (JSON.stringify(draft) !== baseline || tagInput.trim() !== '')

  const closeEditor = (): void => {
    if (isDirty && !confirm('有未保存的修改，确定关闭吗？')) return
    setHistoryOpen(false)
    setCopyTarget(null)
    setDraft(null)
  }

  const createNew = (example?: PromptChoice): void => {
    const tag = showingExamples ? '' : activeCategory.slice(1)
    const now = new Date().toISOString()
    openEditor({
      id: '',
      title: example?.title ?? '新 Prompt',
      body: example?.body ?? '',
      tags: example?.tags ?? (tag ? [tag] : []),
      createdAt: now,
      updatedAt: now
    })
  }

  const saveDraft = async (): Promise<PromptItem | null> => {
    if (!draft) return null
    const tags = normalizePromptTags([...draft.tags, tagInput])
    try {
      const saved = draft.id
        ? await window.aibench.prompts.update(draft.id, draft.title, draft.body, tags)
        : await window.aibench.prompts.create(draft.title, draft.body, tags)
      setTagInput('')
      await loadList()
      if (!draft.id) {
        setSource('mine')
        setActiveCategory('')
        setSearch('')
      }
      openEditor(saved)
      return saved
    } catch (error) {
      showError(error, '保存 Prompt 失败')
      return null
    }
  }

  const addTag = (): void => {
    if (!draft || !tagInput.trim()) return
    const tag = tagInput.trim()
    setDraft({ ...draft, tags: normalizePromptTags([...draft.tags, tag]) })
    setTagInput('')
  }

  const removeTag = (tag: string): void => {
    if (!draft) return
    setDraft({ ...draft, tags: draft.tags.filter((item) => item !== tag) })
  }

  const copyText = async (id: string, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyTarget(null)
      if (id && prompts.some((p) => p.id === id)) {
        void window.aibench.prompts.used(id).then(() => {
          setPrompts((items) => items.map((p) => p.id === id ? { ...p, lastUsed: new Date().toISOString() } : p))
        }).catch(console.error)
      }
      setCopiedId(id)
      if (copyTimer.current) window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopiedId(null), 1500)
    } catch (error) {
      showError(error, '复制失败')
    }
  }

  const copyPrompt = (prompt: PromptChoice): void => {
    const placeholders = extractPlaceholders(prompt.body)
    if (placeholders.length) setCopyTarget({ prompt, placeholders })
    else void copyText(prompt.id, prompt.body)
  }

  const exportOne = async (): Promise<void> => {
    if (!draft) return
    const saved = await saveDraft()
    if (!saved) return
    try {
      const path = await window.aibench.prompts.exportOne(saved.id)
      alert(`已导出到：${path}`)
    } catch (error) {
      showError(error, '导出失败')
    }
  }

  const exportAll = async (): Promise<void> => {
    try {
      const paths = await window.aibench.prompts.exportAll()
      alert(`已导出 ${paths.length} 个文件`)
    } catch (error) {
      showError(error, '导出全部 Prompt 失败')
    }
  }

  const confirmDelete = async (): Promise<void> => {
    if (!deleteId) return
    try {
      await window.aibench.prompts.delete(deleteId)
      if (draft?.id === deleteId) setDraft(null)
      setDeleteId(null)
      await loadList()
    } catch (error) {
      showError(error, '删除 Prompt 失败')
    }
  }

  const createCategory = async (name: string): Promise<void> => {
    try {
      const next = await window.aibench.prompts.createCategory(name)
      setCategories(next)
    } catch (error) {
      showError(error, '创建分类失败')
    }
  }

  const renameCategory = async (oldName: string, newName: string): Promise<void> => {
    try {
      const next = await window.aibench.prompts.renameCategory(oldName, newName)
      setCategories(next)
      if (activeCategory === '#' + oldName) setActiveCategory('#' + newName)
      await loadList()
    } catch (error) {
      showError(error, '重命名分类失败')
    }
  }

  const deleteCategory = async (name: string): Promise<void> => {
    try {
      const next = await window.aibench.prompts.deleteCategory(name)
      setCategories(next)
      if (activeCategory === '#' + name) setActiveCategory('')
      await loadList()
    } catch (error) {
      showError(error, '删除分类失败')
    }
  }

  return (
    <div className="page-shell prompt-library">
      <header className="command-header">
        <div className="flex items-center justify-between gap-4">
          <div className="prompt-sources" aria-label="Prompt 来源" role="group">
            <button type="button" aria-pressed={!showingExamples && (!source || source === 'mine')} onClick={() => setSource('mine')}>
              我的 Prompt <span>{prompts.length}</span>
            </button>
            <button type="button" aria-pressed={source === 'favorites'} onClick={() => setSource('favorites')}>收藏</button>
            <button type="button" aria-pressed={source === 'recent'} onClick={() => setSource('recent')}>最近使用</button>
            <button type="button" aria-pressed={showingExamples} onClick={() => setSource('examples')}>示例</button>
          </div>
          <div className="flex items-center gap-2">
            {window.aibench.desktop && (
              <PromptImport api={window.aibench.desktop} onImported={() => {
                setSearch('')
                setSource('mine')
                setActiveCategory('')
                refresh()
              }} />
            )}
            {prompts.length > 0 && (
              <button type="button" className="btn-ghost" onClick={() => void exportAll()}>
                导出全部
              </button>
            )}
            <button type="button" className="btn-primary" data-testid="prompt-new" onClick={() => createNew()}>
              <PromptIcon name="plus" /> 新建 Prompt
            </button>
          </div>
        </div>

        <div className="prompt-tools">
          <div className="search-field">
            <SearchIcon />
            <input
              className="input"
              type="search"
              aria-label="搜索 Prompt"
              placeholder="搜索标题、正文或分类"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          {showingExamples ? <span className="ml-auto text-xs text-[var(--text-2)]">试用示例，保存后加入我的 Prompt</span> : (
            <>
              <select className="input" aria-label="筛选分类" value={activeCategory}
                onChange={(event) => setActiveCategory(event.target.value)}>
                <option value="">全部分类</option>
                <option value="-">未分类 ({uncategorizedCount})</option>
                {categories.map(({ name, promptCount }) => (
                  <option key={name} value={'#' + name}>{name} ({promptCount})</option>
                ))}
              </select>
              <button type="button" className="btn-ghost" onClick={() => setManageCategoriesOpen(true)}>
                管理分类
              </button>
            </>
          )}
        </div>
      </header>

      <section className="content-scroll">
        {status !== 'ready' ? (
          <div className="empty-state" role="status">
            {status === 'loading' ? '正在读取 Prompt…' : (
              <button className="btn-secondary" onClick={refresh}>读取失败，点击重试</button>
            )}
          </div>
        ) : visiblePrompts.length === 0 ? (
          <div className="empty-state">
            {search.trim() || (activeCategory && !showingExamples) ? (
              <>
                <p className="empty-state-title">没有匹配的 Prompt</p>
                <button className="btn-secondary" onClick={() => { setSearch(''); setActiveCategory('') }}>
                  清除筛选
                </button>
              </>
            ) : (
              <>
                <p className="empty-state-title">
                  {source === 'favorites' ? '点击 Prompt 旁的星标即可收藏' :
                    source === 'recent' ? '复制过的个人 Prompt 会显示在这里' : '还没有保存过 Prompt'}
                </p>
                <button className="btn-secondary" onClick={() => setSource(prompts.length ? 'mine' : 'examples')}>
                  {prompts.length ? '查看我的 Prompt' : '从示例开始'}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="prompt-list">
            {visiblePrompts.map((prompt) => {
              const copied = copiedId === prompt.id
              return (
                <article key={prompt.id} className="prompt-row">
                  {!showingExamples && (
                    <button className="icon-btn favorite" aria-pressed={!!prompt.favorite}
                      title={prompt.favorite ? '取消收藏' : '收藏'} onClick={() => void toggleFavorite(prompt)}>
                      <PromptIcon name="star" />
                    </button>
                  )}
                  <button
                    type="button"
                    className="prompt-edit"
                    title={showingExamples ? '编辑并另存为我的 Prompt' : '编辑 Prompt'}
                    onClick={() => prompt.updatedAt === undefined ? createNew(prompt) : openEditor(prompt)}
                  >
                    {showingExamples && <PromptIcon name={prompt.id} className="prompt-symbol" />}
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-3">
                        <strong className="truncate">{prompt.title}</strong>
                        {prompt.tags.length > 0 && <span className="prompt-labels truncate">{prompt.tags.join(' · ')}</span>}
                      </span>
                      <span className="prompt-excerpt truncate">{promptPreview(prompt.body)}</span>
                    </span>
                  </button>
                  {showingExamples && (
                    <button type="button" className="btn-ghost" onClick={() => createNew(prompt)}>使用模板</button>
                  )}
                  <button type="button" className="btn-secondary prompt-copy" data-copied={copied}
                    aria-live="polite" onClick={() => copyPrompt(prompt)}>
                    <PromptIcon name={copied ? 'check' : 'copy'} /> {copied ? '已复制' : '复制'}
                  </button>
                </article>
              )
            })}
          </div>
        )}
      </section>

      {draft && (
        <Modal
          open
          title={draft.id ? '编辑 Prompt' : '新建 Prompt'}
          onClose={closeEditor}
          headerActions={
            <>
              {draft.id && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setHistoryOpen(true)}
                >
                  历史
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => copyPrompt(draft)}>
                {copiedId === draft.id ? '已复制' : '复制'}
              </button>
            </>
          }
          panelClassName="max-w-5xl"
          footer={
            <>
              {draft.id && (
                <button
                  type="button"
                  className="btn-danger"
                  onClick={() => setDeleteId(draft.id)}
                >
                  删除
                </button>
              )}
              <button type="button" className="btn-secondary" onClick={() => void exportOne()}>
                导出
              </button>
              <button
                type="button"
                className="btn-primary"
                data-testid="prompt-save"
                onClick={() => void saveDraft()}
              >
                保存
              </button>
            </>
          }
        >
          <div className="grid min-h-[540px] gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
            <aside className="rounded-2xl border border-slate-300 bg-slate-50/60 p-4 dark:border-slate-800 dark:bg-slate-900/60">
              <div className="meta-line">Prompt Profile</div>
              <label className="mt-4 block text-sm font-semibold text-slate-800 dark:text-slate-100">
                标题
                <input
                  className="input mt-2"
                  data-testid="prompt-title"
                  value={draft.title}
                  onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                />
              </label>

              <div className="mt-5 text-sm">
                <span className="font-semibold text-slate-800 dark:text-slate-100">分类</span>
                <div className="mt-2 flex min-h-9 flex-wrap gap-1.5">
                  {draft.tags.length === 0 ? (
                    <span className="tag tag-muted">未分类</span>
                  ) : (
                    draft.tags.map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        className="tag tag-removable"
                        title={`移除 ${tag}`}
                        onClick={() => removeTag(tag)}
                      >
                        <span>{tag}</span>
                        <span className="tag-remove-mark">x</span>
                      </button>
                    ))
                  )}
                </div>
                <div className="mt-3 flex gap-2">
                  <input
                    className="input"
                    list="category-suggestions"
                    placeholder="添加分类"
                    value={tagInput}
                    onChange={(event) => setTagInput(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        addTag()
                      }
                    }}
                  />
                  <datalist id="category-suggestions">
                    {categoryNames.map((name) => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                  <button type="button" className="btn-secondary shrink-0" onClick={addTag}>
                    添加
                  </button>
                </div>
              </div>

              <div className="mt-5 text-sm">
                <span className="font-semibold text-slate-800 dark:text-slate-100">占位符</span>
                {draftPlaceholders.length === 0 ? (
                  <p className="mt-2 text-xs leading-5 text-slate-500">
                    在正文中使用 {'{{name}}'} 定义复制时填写的变量。
                  </p>
                ) : (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {draftPlaceholders.map((name) => (
                      <span key={name} className="tag tag-muted">{`{{${name}}}`}</span>
                    ))}
                  </div>
                )}
              </div>

              <div className="mt-5 rounded-xl border border-slate-300 bg-white/80 p-3 dark:border-slate-800 dark:bg-slate-950/70">
                <div className="meta-line">Updated</div>
                <div className="mt-1 text-sm font-semibold text-slate-800 dark:text-slate-100">
                  {formatUpdatedAt(draft.updatedAt)}
                </div>
              </div>
            </aside>

            <label className="flex min-h-0 flex-col text-sm font-semibold text-slate-800 dark:text-slate-100">
              <span>正文</span>
              <textarea
                className="textarea mt-2 min-h-[500px] flex-1 rounded-lg leading-7"
                data-testid="prompt-body"
                value={draft.body}
                onChange={(event) => setDraft({ ...draft, body: event.target.value })}
              />
            </label>
          </div>
        </Modal>
      )}

      {copyTarget && (
        <PlaceholderDialog
          key={copyTarget.prompt.id}
          placeholders={copyTarget.placeholders}
          body={copyTarget.prompt.body}
          onClose={() => setCopyTarget(null)}
          onConfirm={(text) => void copyText(copyTarget.prompt.id, text)}
        />
      )}

      {historyOpen && draft?.id && (
        <RevisionHistory
          promptId={draft.id}
          current={draft}
          onClose={() => setHistoryOpen(false)}
          onRestored={(restored) => {
            openEditor(restored)
            void loadList()
          }}
        />
      )}

      {manageCategoriesOpen && (
        <CategoryManager
          categories={categories}
          onClose={() => setManageCategoriesOpen(false)}
          onCreate={(name) => void createCategory(name)}
          onRename={(oldName, newName) => void renameCategory(oldName, newName)}
          onDelete={(name) => void deleteCategory(name)}
        />
      )}

      {deleteId && (
        <ConfirmDialog
          message="确定永久删除此 Prompt 吗？此操作不可恢复。"
          confirmLabel="删除"
          danger
          onCancel={() => setDeleteId(null)}
          onConfirm={() => void confirmDelete()}
        />
      )}
    </div>
  )
}

function CategoryManager({
  categories,
  onClose,
  onCreate,
  onRename,
  onDelete
}: {
  categories: PromptCategory[]
  onClose: () => void
  onCreate: (name: string) => void
  onRename: (oldName: string, newName: string) => void
  onDelete: (name: string) => void
}): React.ReactElement {
  const [newName, setNewName] = useState('')
  const [editingName, setEditingName] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState('')

  const create = (): void => {
    if (!newName.trim()) return
    onCreate(newName.trim())
    setNewName('')
  }

  const startEdit = (name: string): void => {
    setEditingName(name)
    setEditingValue(name)
  }

  const saveEdit = (): void => {
    if (!editingName || !editingValue.trim()) return
    onRename(editingName, editingValue.trim())
    setEditingName(null)
    setEditingValue('')
  }

  const remove = (name: string): void => {
    const ok = confirm(`删除分类「${name}」？这会从所有 Prompt 中移除此分类，但不会删除 Prompt。`)
    if (ok) onDelete(name)
  }

  return (
    <Modal
      open
      title="管理分类"
      onClose={onClose}
      footer={
        <button type="button" className="btn-primary" onClick={onClose}>
          完成
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-2">
          <input
            className="input"
            placeholder="新分类名称"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                create()
              }
            }}
          />
          <button type="button" className="btn-secondary shrink-0" onClick={create}>
            新建
          </button>
        </div>
        <div className="space-y-2">
          {categories.length === 0 ? (
            <p className="text-sm text-slate-500">暂无分类</p>
          ) : (
            categories.map((category) => (
              <div
                key={category.name}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-300 bg-white/70 p-2 dark:border-slate-800 dark:bg-slate-900/70"
              >
                {editingName === category.name ? (
                  <input
                    className="input min-w-[180px] flex-1"
                    value={editingValue}
                    onChange={(event) => setEditingValue(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault()
                        saveEdit()
                      }
                    }}
                  />
                ) : (
                  <div>
                    <div className="text-sm font-semibold">{category.name}</div>
                    <div className="meta-line">{category.promptCount} 个 Prompt</div>
                  </div>
                )}
                <div className="flex gap-2">
                  {editingName === category.name ? (
                    <button type="button" className="btn-secondary" onClick={saveEdit}>
                      保存
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => startEdit(category.name)}
                    >
                      重命名
                    </button>
                  )}
                  <button type="button" className="btn-danger" onClick={() => remove(category.name)}>
                    删除
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </Modal>
  )
}
