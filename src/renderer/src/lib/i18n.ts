import strings from './en.json'

type Locale = 'zh-CN' | 'en'
let current: Locale = 'zh-CN'
export const locale = () => current

export function setLocale(next: Locale) {
  current = next
  document.documentElement.lang = current
}

const english: Record<string, string> = strings

// Only app labels are keys. Interpolated values never go through translation.
export function tr(key: string, ...args: unknown[]): string {
  const value = current === 'en' && Object.hasOwn(english, key) ? english[key] : key
  return args.length ? value.replace(/\{(\d+)\}/g, (m,i) => Number(i)<args.length ? String(args[Number(i)]) : m) : value
}

// Only match complete native diagnostics. Keep unknown strings and captured values intact.
const patterns = Object.keys(strings).filter(k => k.includes('{0}')).map(key => {
  const parts = key.split(/\{\d+\}/).map(s => s.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&'))
  return {key, pattern:new RegExp('^' + parts.join('([\\s\\S]*?)') + '$')}
})

export function message(value: string): string {
  if (!value || current !== 'en') return value
  if (Object.hasOwn(english,value)) return tr(value)
  if (!/[\u3400-\u9fff]/.test(value)) return value
  const line = /^第 (\d+) 行，第 (\d+) 列(.*)$/.exec(value)
  if (line) return 'Line ' + line[1] + ', column ' + line[2] + line[3]
  for (const {key,pattern} of patterns) {
    const match = pattern.exec(value)
    if (match) return tr(key,...match.slice(1))
  }
  return value
}

export function canLeaveSettings(): boolean {
  return !document.querySelector('[data-pending-settings]') ||
    confirm(tr('平台或路径有未保存的修改，放弃这些修改吗？'))
}
