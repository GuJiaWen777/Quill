import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const json = path => JSON.parse(readFileSync(path, 'utf8'))

export function checkVersion(ref = process.env.GITHUB_REF) {
  const { version } = json('package.json')
  const config = json('src-tauri/tauri.conf.json')
  const lock = json('package-lock.json')
  const cargo = readFileSync('src-tauri/Cargo.toml', 'utf8')
  const rust = /^version\s*=\s*"([^"]+)"/m.exec(cargo)?.[1]
  const versions = [config.version, lock.version, lock.packages[''].version, rust]
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version) || versions.some(v => v !== version)) {
    throw Error('Inconsistent package versions: ' + [version, ...versions].join(', '))
  }
  if (ref?.startsWith('refs/tags/') && ref !== 'refs/tags/v' + version) {
    throw Error('Tag must match v' + version)
  }
  return config.productName + '-' + version
}

export function checksums(prefix, dir = 'release') {
  return ['Setup-x64.exe', 'Portable-x64.zip'].map(suffix => {
    const name = prefix + '-' + suffix
    const bytes = readFileSync(join(dir, name))
    if (!bytes.length) throw Error('Empty package: ' + name)
    return createHash('sha256').update(bytes).digest('hex') + '  ' + name + '\n'
  }).join('')
}

export function manifest(mode, prefix, dir = 'release') {
  const file = join(dir, 'SHA256SUMS.txt')
  const expected = checksums(prefix, dir)
  if (mode === 'write') writeFileSync(file, expected, 'utf8')
  else if (mode !== 'verify' || readFileSync(file, 'utf8').replaceAll('\r\n', '\n') !== expected) {
    throw Error('Release checksum mismatch')
  }
  console.log(file + ' ' + mode + ' OK')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const prefix = checkVersion()
  const mode = process.argv[2]
  if (mode === 'check') console.log(prefix)
  else manifest(mode, prefix)
}
