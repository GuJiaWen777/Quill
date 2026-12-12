export interface TextDiffLine {
  type: 'same' | 'add' | 'del'
  text: string
}

// Keeps the LCS table bounded so a huge file cannot freeze the renderer.
const MAX_LINES = 20000
const MAX_CELLS = 1_000_000

function fullReplace(before: string[], after: string[]): TextDiffLine[] {
  return [
    ...before.map((text) => ({ type: 'del' as const, text })),
    ...after.map((text) => ({ type: 'add' as const, text }))
  ]
}

export function diffLines(before: string, after: string): TextDiffLine[] {
  const a = before === '' ? [] : before.split('\n')
  if (before === after) return a.map((text) => ({ type: 'same', text }))
  const b = after === '' ? [] : after.split('\n')
  let start = 0
  while (start < a.length && a[start] === b[start]) start += 1
  let endA = a.length
  let endB = b.length
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1
    endB -= 1
  }

  // Apply the quadratic work limit to the edited region, not the full document.
  return [
    ...a.slice(0, start).map((text) => ({ type: 'same' as const, text })),
    ...diffMiddle(a.slice(start, endA), b.slice(start, endB)),
    ...a.slice(endA).map((text) => ({ type: 'same' as const, text }))
  ]
}

function diffMiddle(a: string[], b: string[]): TextDiffLine[] {
  if (!a.length || !b.length) return fullReplace(a, b)
  if (a.length > MAX_LINES || b.length > MAX_LINES || a.length * b.length > MAX_CELLS) {
    return fullReplace(a, b)
  }

  const dp: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      dp[i][j] =
        a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    }
  }

  const result: TextDiffLine[] = []
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      result.push({ type: 'same', text: a[i] })
      i += 1
      j += 1
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      result.push({ type: 'del', text: a[i] })
      i += 1
    } else {
      result.push({ type: 'add', text: b[j] })
      j += 1
    }
  }
  while (i < a.length) {
    result.push({ type: 'del', text: a[i] })
    i += 1
  }
  while (j < b.length) {
    result.push({ type: 'add', text: b[j] })
    j += 1
  }
  return result
}
