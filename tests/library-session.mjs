import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import path from 'node:path'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'

export async function session(root, frameworks, check, { executable, paths, home, extraConfig } = {}) {
  await fs.mkdir(root, { recursive: true })
  await fs.writeFile(path.join(root, 'config.json'), JSON.stringify({
    ...extraConfig, frameworks, codexPathsChecked: true, theme: 'light',
    archivePath: path.join(root, 'archive'), exportPath: path.join(root, 'exports')
  }))
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  const env = { ...process.env, QUILL_USER_DATA: root, WEBVIEW2_USER_DATA_FOLDER: path.join(root, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port }
  if (home) {
    for (const sub of ['Local', 'Roaming', 'LocalLow']) {
      await fs.mkdir(path.join(home, 'AppData', sub), { recursive: true })
    }
    env.USERPROFILE = home
    delete env.PI_CODING_AGENT_DIR
  }
  if (paths) {
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'PATH') delete env[k]
    env.Path = paths.join(path.delimiter)
  }
  const exe = path.resolve(executable || process.env.QUILL_TEST_EXE || 'src-tauri/target/release/quill.exe')
  const proc = spawn(exe, [], { env, stdio: 'inherit' })
  let browser
  try {
    const endpoint = 'http://127.0.0.1:' + port
    for (let i = 0; i < 160; i++) {
      assert.equal(proc.exitCode, null)
      if (await fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false)) break
      await delay(120)
    }
    browser = await chromium.connectOverCDP(endpoint)
    const page = browser.contexts()[0].pages()[0]
    await page.getByTestId('nav-library').click()
    await page.getByLabel('当前方案').waitFor()
    let last
    const run = async (op, args = {}) => {
      last = await page.evaluate(command => window.quill.library.run(command),
        { op, active: last?.active, head: last?.history[0]?.id || '', ...args })
      return last
    }
    await run('status')
    await check(run, page)
  } finally {
    await browser?.close().catch(() => {})
    if (proc.exitCode === null && proc.signalCode === null) {
      const closed = once(proc, 'exit')
      proc.kill()
      await closed
    }
  }
}
