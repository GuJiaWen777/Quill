import test from 'node:test'
import assert from 'node:assert/strict'
import { diffLines } from '../src/shared/text-diff.ts'

test('diffLines marks unchanged, deleted and added lines', () => {
  const diff = diffLines('a\nb\nc', 'a\nx\nc')
  assert.deepEqual(
    diff.map((line) => `${line.type}:${line.text}`),
    ['same:a', 'del:b', 'add:x', 'same:c']
  )
})

test('diffLines handles identical text', () => {
  assert.deepEqual(diffLines('same\nfile', 'same\nfile'), [
    { type: 'same', text: 'same' },
    { type: 'same', text: 'file' }
  ])
})

test('diffLines keeps context for local edits in long documents', () => {
  const original = Array.from({ length: 5000 }, (_, i) => String(i))
  const edited = original.with(4500, 'edited')
  const diff = diffLines(original.join('\n'), edited.join('\n'))
  assert.deepEqual(diff.filter((line) => line.type !== 'same'), [
    { type: 'del', text: '4500' },
    { type: 'add', text: 'edited' }
  ])
  assert.deepEqual(diffLines('', 'added'), [{ type: 'add', text: 'added' }])
  assert.deepEqual(diffLines('x\nx', 'x').map((line) => line.type), ['same', 'del'])
})
