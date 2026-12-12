import { useEffect, useMemo, useRef, useState } from 'react'
import { examples, promptPreview, searchChoices, type PromptChoice } from '../lib/prompt-choices'
import { extractPlaceholders, renderPrompt } from '@shared/prompt-placeholders'
import { PromptIcon, SearchIcon } from '../components/icons'
import { useTheme } from '../lib/useTheme'

interface FillState {
  prompt: PromptChoice
  placeholders: string[]
}

export default function QuickSearch(): React.ReactElement {
  const [prompts, setPrompts] = useState<PromptChoice[] | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const [fill, setFill] = useState<FillState | null>(null)
  const [values, setValues] = useState<Record<string, string>>({})
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')

  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const firstInputRef = useRef<HTMLInputElement>(null)
  const hideTimerRef = useRef<number | null>(null)

  useTheme()

  useEffect(() => {
    let revision = 0
    const reset = (): void => {
      const current = ++revision
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
      setPrompts(null)
      setLoadFailed(false)
      void window.aibench.prompts.list().then(
        (items) => {
          if (current !== revision) return
          setPrompts(items.sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) ||
            (b.lastUsed ?? '').localeCompare(a.lastUsed ?? '')))
        },
        () => { if (current === revision) setLoadFailed(true) }
      )
      setQuery('')
      setSelected(0)
      setFill(null)
      setValues({})
      setCopyState('idle')
      window.setTimeout(() => searchRef.current?.focus(), 0)
    }

    reset()
    const offOpened = window.aibench.quick.onOpened(reset)
    return () => {
      revision++
      offOpened()
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
    }
  }, [])

  const showingExamples = prompts?.length === 0
  const filtered = useMemo(
    () => searchChoices(showingExamples ? examples : prompts ?? [], query),
    [prompts, showingExamples, query]
  )

  const activeIndex = Math.min(selected, Math.max(0, filtered.length - 1))

  useEffect(() => {
    const target = listRef.current?.querySelector<HTMLElement>('[data-selected="true"]')
    target?.scrollIntoView({ block: 'nearest' })
  }, [activeIndex, filtered, fill])

  useEffect(() => {
    if (fill) firstInputRef.current?.focus()
    else searchRef.current?.focus()
  }, [fill])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || event.key !== 'Escape') return
      event.preventDefault()
      if (fill) {
        setFill(null)
        setValues({})
        setCopyState('idle')
      } else {
        void window.aibench.quick.hide()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [fill])

  const copyText = async (prompt: PromptChoice, text: string): Promise<void> => {
    try {
      await navigator.clipboard.writeText(text)
      if (!showingExamples) void window.aibench.prompts.used(prompt.id).catch(console.error)
      setCopyState('copied')
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current)
      hideTimerRef.current = window.setTimeout(() => {
        void window.aibench.quick.hide()
      }, 550)
    } catch {
      setCopyState('failed')
    }
  }

  const activate = (prompt: PromptChoice): void => {
    const placeholders = extractPlaceholders(prompt.body)
    if (placeholders.length === 0) {
      void copyText(prompt, prompt.body)
      return
    }
    setFill({ prompt, placeholders })
    setValues(Object.fromEntries(placeholders.map((name) => [name, ''])))
    setCopyState('idle')
  }

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>): void => {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      if (filtered.length === 0) return
      setSelected((current) => Math.min(current + 1, filtered.length - 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setSelected((current) => Math.max(current - 1, 0))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const prompt = filtered[activeIndex]
      if (prompt) activate(prompt)
    }
  }

  return (
    <div className="quick-shell">
      <div className="quick-panel">
        {fill ? (
          <>
            <div className="quick-search">
              <span className="quick-fill-title">{fill.prompt.title}</span>
              {copyState === 'copied' && <span className="quick-copied">已复制</span>}
              {copyState === 'failed' && <span className="quick-failed">复制失败</span>}
            </div>
            <div className="quick-fill-body">
              <p className="quick-fill-hint">填写占位符后按 Enter 复制，留空会移除该变量。</p>
              {fill.placeholders.map((name, index) => (
                <label key={name} className="quick-fill-field">
                  {name}
                  <input
                    ref={index === 0 ? firstInputRef : undefined}
                    className="input mt-1"
                    placeholder={`{{${name}}}`}
                    value={values[name] ?? ''}
                    onChange={(event) =>
                      setValues((current) => ({ ...current, [name]: event.target.value }))
                    }
                    onKeyDown={(event) => {
                      if (!event.nativeEvent.isComposing && event.key === 'Enter') {
                        event.preventDefault()
                        void copyText(fill.prompt, renderPrompt(fill.prompt.body, values))
                      }
                    }}
                  />
                </label>
              ))}
            </div>
            <div className="quick-footer quick-footer-actions">
              <button type="button" className="btn-ghost" onClick={() => setFill(null)}>
                返回
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void copyText(fill.prompt, renderPrompt(fill.prompt.body, values))}
              >
                复制
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="quick-search">
              <SearchIcon />
              <input
                ref={searchRef}
                autoFocus
                value={query}
                spellCheck={false}
                placeholder="搜索 Prompt 标题、正文或分类…"
                onChange={(event) => {
                  setSelected(0)
                  setQuery(event.target.value)
                  setCopyState('idle')
                }}
                onKeyDown={onSearchKeyDown}
              />
              {copyState === 'copied' && <span className="quick-copied">已复制</span>}
              {copyState === 'failed' && <span className="quick-failed">复制失败</span>}
            </div>

            <div ref={listRef} className="quick-results">
              {filtered.length === 0 ? (
                <div className="quick-empty">
                  {loadFailed ? '读取失败，请重新打开快速复制' : prompts ? '没有匹配的 Prompt' : '正在读取 Prompt…'}
                </div>
              ) : (
                filtered.map((prompt, index) => (
                  <button
                    key={prompt.id}
                    type="button"
                    data-selected={index === activeIndex}
                    className={
                      index === activeIndex ? 'quick-item quick-item-active' : 'quick-item'
                    }
                    onMouseMove={(event) => {
                      if (event.movementX || event.movementY) setSelected(index)
                    }}
                    onFocus={() => setSelected(index)}
                    onClick={() => activate(prompt)}
                  >
                    {prompt.favorite && <PromptIcon name="star" className="fav-mark" />}
                    <span className="min-w-0 flex-1">
                      <span className="quick-item-title">{prompt.title}</span>
                      <span className="quick-item-body">{promptPreview(prompt.body)}</span>
                    </span>
                    {prompt.tags.length > 0 && (
                      <span className="quick-item-tags">
                        {prompt.tags.slice(0, 2).map((tag) => (
                          <span key={tag} className="tag">
                            {tag}
                          </span>
                        ))}
                      </span>
                    )}
                    <PromptIcon name="copy" className="quick-copy-icon" />
                  </button>
                ))
              )}
            </div>

            <div className="quick-footer">
              <span className="mr-auto">{showingExamples ? '示例 Prompt' : '我的 Prompt'} · {filtered.length}</span>
              <span>↑↓ 选择</span>
              <span>Enter 复制</span>
              <span>Esc 关闭</span>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
