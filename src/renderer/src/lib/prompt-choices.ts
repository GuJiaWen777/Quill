import { tr } from './i18n'
import type { PromptItem } from '@shared/types'

export type PromptChoice = Pick<PromptItem, 'id' | 'title' | 'body' | 'tags' | 'favorite' | 'lastUsed'>

const samples: (PromptChoice & { updatedAt?: never })[] = [
  {
    id: 'summary',
    title: '提炼文章要点',
    body: '用一句话概括下文的核心观点，再列出最重要的三条依据。保留关键数字和原文中的限制条件。\n\n',
    tags: ['阅读']
  },
  {
    id: 'write',
    title: '润色中文表达',
    body: '请把下面这段话改得自然、简洁，保留原意和语气。删去重复的表述，直接给出修改后的正文。\n\n',
    tags: ['写作']
  },
  {
    id: 'translate',
    title: '中英互译',
    body: '中文译成英文，英文译成中文。保留段落、代码和专有名词，按上下文选择自然的表达，只输出译文。\n\n',
    tags: ['翻译']
  },
  {
    id: 'tasks',
    title: '整理会议纪要',
    body: '将下面的会议记录整理为已定事项、待办和未决问题。每项待办列出负责人和截止日期，记录中未提及的写「待确认」。\n\n',
    tags: ['办公']
  },
  {
    id: 'code',
    title: '审查代码变更',
    body: '审查以下代码改动，优先找出会影响用户的错误。逐项说明触发条件、影响和最小修复方法，再给出验证步骤。\n\n',
    tags: ['开发']
  },
  {
    id: 'learn',
    title: '学懂一个概念',
    body: '请用一个日常例子解释「{{概念}}」，指出这个例子在哪些地方不够准确，最后出一道题让我检验自己的理解。',
    tags: ['学习']
  }
]

export function builtInExamples() {
  return samples.map(s=>({...s, title:tr(s.title), body:tr(s.body.trimEnd())+s.body.slice(s.body.trimEnd().length),tags:s.tags.map(tag=>tr(tag))}))
}

export function searchChoices<T extends PromptChoice>(items: T[], query: string): T[] {
  const term = query.trim().toLowerCase()
  if (!term) return items
  return items.filter(({ title, body, tags }) =>
    title.toLowerCase().includes(term) || body.toLowerCase().includes(term) ||
    tags.some((tag) => tag.toLowerCase().includes(term))
  )
}

export function promptPreview(body: string): string {
  return body.slice(0, 400).replace(/\s+/g, ' ').trim() || tr('空白 Prompt')
}
