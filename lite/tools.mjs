import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve, delimiter } from 'node:path'
import { execFileSync } from 'node:child_process'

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
  run(resolve(output, 'aibench-lite.exe'))
  process.exit(0)
}
const gnu = execFileSync('rustc', ['-vV'], { env, encoding: 'utf8' }).includes('host: x86_64-pc-windows-gnu')
if (gnu) env.CARGO_TARGET_X86_64_PC_WINDOWS_GNU_RUSTFLAGS ??= '-C link-self-contained=yes'
const cargo = ['--manifest-path', 'src-tauri/Cargo.toml', '--locked', '--release', '-j', '7']
const cli = 'node_modules/@tauri-apps/cli/tauri.js'
if (action !== 'bundle') {
  run(process.execPath, 'node_modules/vite/bin/vite.js', 'build')
  run('cargo', action === 'test' ? 'test' : 'build', ...cargo)
}
if (action !== 'test') {
  // The Windows GNU target loads the Microsoft WebView2 loader dynamically.
  const config = {}
  if (gnu) {
    if (!existsSync(join(output, 'WebView2Loader.dll'))) throw Error('Missing WebView2Loader.dll')
    config.bundle = { resources: { 'target/release/WebView2Loader.dll': 'WebView2Loader.dll' } }
  }
  if (action === 'dev') {
    run(resolve(output, 'aibench-lite.exe'))
  } else {
    run(process.execPath, cli, 'bundle', '--ci', '--bundles', 'nsis', '--config', JSON.stringify(config))
    const { productName, version } = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
    mkdirSync('../release', { recursive: true })
    copyFileSync(
      join(output, 'bundle/nsis', `${productName}_${version}_x64-setup.exe`),
      `../release/AIBench-Lite-${version}-Setup-x64.exe`
    )
  }
}
