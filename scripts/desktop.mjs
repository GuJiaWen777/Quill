import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { execFileSync } from 'node:child_process'

import { checkVersion, manifest } from './release.mjs'

const env = { ...process.env }
if (existsSync('.tools/cargo/bin/cargo.exe')) {
  env.CARGO_HOME = resolve('.tools/cargo')
  env.RUSTUP_HOME = resolve('.tools/rustup')
  const key = Object.keys(env).find(k => k.toUpperCase() === 'PATH') || 'PATH'
  env[key] = join(env.CARGO_HOME, 'bin') + delimiter + env[key]
}
function run(program, ...args) {
  execFileSync(program, args, { env, stdio: 'inherit' })
}

const action = process.argv[2]
const output = 'src-tauri/target/release'
if (action === 'preview') {
  run(resolve(output, 'quill.exe'))
  process.exit(0)
}
const gnu = execFileSync('rustc', ['-vV'], { env, encoding: 'utf8' }).includes('host: x86_64-pc-windows-gnu')
if (gnu) env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS ??= '-C link-self-contained=yes'
const cargo = ['--manifest-path', 'src-tauri/Cargo.toml', '--locked', '--release', '-j', '7']
const cli = resolve('node_modules/@tauri-apps/cli/tauri.js')
if (action !== 'bundle') {
  run(process.execPath, 'node_modules/vite/bin/vite.js', 'build')
  run('cargo', action === 'test' ? 'test' : 'build', ...cargo)
}
if (action === 'test') process.exit(0)
if (action === 'dev') {
  run(resolve(output, 'quill.exe'))
  process.exit(0)
}

const { productName, version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const name = checkVersion()
const prefix = 'release/' + name
const loader = 'WebView2Loader.dll'
if (gnu && !existsSync(join(output, loader))) throw Error('Missing ' + loader)
mkdirSync('release', { recursive: true })

// Only package the executable, its loader, notices and the portable-mode marker, never user data.
const portable = prefix + '-Portable-x64.zip'
run('tar.exe', '-a', '-cf', resolve(portable), '-C', resolve(output),
  'quill.exe', ...(gnu ? [loader] : []), '-C', resolve('src-tauri'), 'portable.txt', 'GIT-NOTICES.txt', '-C', resolve('.'), 'LICENSE')
console.log('Portable:', portable)
if (action === 'portable') process.exit(0)

const resources = { 'GIT-NOTICES.txt': 'GIT-NOTICES.txt', '../LICENSE': 'LICENSE' }
if (gnu) resources['target/release/' + loader] = loader
const config = { bundle: { resources } }
execFileSync(process.execPath, [cli, 'bundle', '--ci', '--bundles', 'nsis', '--config', JSON.stringify(config)], {
  env, stdio: 'inherit'
})
copyFileSync(
  join(output, 'bundle/nsis', productName + '_' + version + '_x64-setup.exe'),
  prefix + '-Setup-x64.exe'
)
manifest('write', name)
