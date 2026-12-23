import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkVersion, manifest } from '../scripts/release.mjs'

test('release tags match the package versions', () => {
  const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(checkVersion('refs/tags/v' + version), 'Quill-' + version)
  assert.throws(() => checkVersion('refs/tags/v0.0.0-mismatch'), /Tag must match/)
})

test('manifest covers only this version and detects changed or missing packages', t => {
  const dir = mkdtempSync(join(tmpdir(), 'quill-checksums-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const setup = join(dir, 'Quill-1-Setup-x64.exe')
  const zip = join(dir, 'Quill-1-Portable-x64.zip')
  writeFileSync(setup, 'abc')
  writeFileSync(join(dir, 'old.zip'), 'ignore')
  assert.throws(() => manifest('write', 'Quill-1', dir), /ENOENT/)
  writeFileSync(zip, 'portable')
  manifest('write', 'Quill-1', dir)
  const lines = readFileSync(join(dir, 'SHA256SUMS.txt'), 'utf8').trim().split('\n')
  assert.equal(lines.length, 2)
  assert.equal(lines[0], 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad  Quill-1-Setup-x64.exe')
  manifest('verify', 'Quill-1', dir)
  writeFileSync(zip, 'changed')
  assert.throws(() => manifest('verify', 'Quill-1', dir), /mismatch/)
})
