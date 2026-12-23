import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { chromium } from 'playwright-core'

async function launch(dir, home, check) {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  // WebView2 expects a Windows profile with these known folders.
  for (const sub of ['Local', 'Roaming', 'LocalLow']) {
    await fs.mkdir(path.join(home, 'AppData', sub), { recursive: true })
  }
  const env = { ...process.env, USERPROFILE: home,
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port=' + port }
  delete env.PI_CODING_AGENT_DIR
  delete env.QUILL_USER_DATA
  delete env.AIBENCH_USER_DATA
  delete env.WEBVIEW2_USER_DATA_FOLDER
  const proc = spawn(path.join(dir, 'quill.exe'), [], { env, stdio: 'inherit' })
  let browser
  try {
    const endpoint = 'http://127.0.0.1:' + port
    for (let i = 0; i < 120; i++) {
      assert.equal(proc.exitCode, null)
      if (await fetch(endpoint + '/json/version').then(r => r.ok).catch(() => false)) break
      await delay(120)
    }
    browser = await chromium.connectOverCDP(endpoint)
    const ctx = browser.contexts()[0]
    const page = ctx.pages()[0] ?? await ctx.waitForEvent('page', { timeout: 8000 })
    await page.getByTestId('nav-settings').click({ timeout: 8000 })
    const desktop = await page.evaluate(() => window.quill.desktop.status())
    assert.equal(desktop.language, 'system')
    assert.equal(desktop.installed, false)
    assert.equal(desktop.portable, true)
    await page.getByText(desktop.locale === 'en' ? 'Portable mode leaves Windows startup unchanged.' : '便携版不会修改系统启动项。').waitFor({timeout:6000})
    await assert.rejects(page.evaluate(()=>window.quill.desktop.action('uninstall')))
    const root = path.join(dir, 'data')
    const info = await page.evaluate(() => window.quill.backup.info())
    assert.equal(info.dataDir, root)
    assert.equal(info.archivePath, path.join(root, 'archive'))
    const cfg = await page.evaluate(() => window.quill.config.get())
    assert.equal(path.normalize(cfg.exportPath), path.join(root, 'exports', 'prompts'))
    assert.ok(cfg.frameworks.every(f => f.path.startsWith(home + path.sep)))
    assert.ok((await fs.readdir(path.join(root, 'webview'))).length > 0)
    await check(page)
  } finally {
    await browser?.close().catch(() => {})
    if (proc.exitCode === null && proc.signalCode === null) {
      const exit = once(proc, 'exit')
      proc.kill()
      await exit
    }
  }
}

test('portable ZIP retains prompts and relocates data on a different Windows profile', { timeout: 60000 }, async t => {
  const { version } = JSON.parse(await fs.readFile('package.json', 'utf8'))
  const zip = path.resolve('release/Quill-' + version + '-Portable-x64.zip')
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quill-portable-'))
  t.after(() => fs.rm(temp, { recursive: true, force: true, maxRetries: 12, retryDelay: 150 }))
  const first = path.join(temp, '便携 初始')
  const second = path.join(temp, '便携 移动')
  await fs.mkdir(first)
  execFileSync('tar.exe', ['-xf', zip, '-C', first])
  const files = await fs.readdir(first)
  assert.ok(files.includes('portable.txt') && files.includes('quill.exe'))
  assert.ok(files.every(f => ['portable.txt', 'quill.exe', 'WebView2Loader.dll', 'GIT-NOTICES.txt', 'LICENSE'].includes(f)))
  assert.deepEqual(await fs.readFile(path.join(first, 'LICENSE')), await fs.readFile('LICENSE'))
  assert.match(await fs.readFile(path.join(first,'GIT-NOTICES.txt'),'utf8'), /libgit2 is Copyright/)
  await fs.mkdir(path.join(temp, '.pi', 'agent', 'skills'), {recursive:true})
  await fs.mkdir(path.join(temp, '.codex', 'skills'), {recursive:true})
  await launch(first, temp, async page => {
    const cfg = await page.evaluate(() => window.quill.config.get())
    assert.deepEqual(cfg.detectedPlatforms.sort(), ['codex', 'pi'])
    assert.equal(cfg.activeRoots.length, 3)
    assert.deepEqual(cfg.activeRoots.find(f => f.id === 'codex').platformIds.sort(), ['codex', 'pi'])
    await page.evaluate(() => window.quill.prompts.create('便携测试', '移动后的正文', []))
  })
  // Windows may keep the WebView2 cache open briefly after exit.
  for (let i = 0; ; i++) {
    try { await fs.rename(first, second); break }
    catch (error) { if (i >= 40) throw error; await delay(200) }
  }
  const other = path.join(temp, 'another-profile')
  await fs.mkdir(other)
  await launch(second, other, async page => {
    const cfg = await page.evaluate(() => window.quill.config.get())
    assert.equal(cfg.activeRoots.length, 3)
    assert.equal(cfg.detectedPlatforms.length, 0)
    const prompts = await page.evaluate(() => window.quill.prompts.list())
    assert.equal(prompts[0].body, '移动后的正文')
    const exported = await page.evaluate(() => window.quill.prompts.exportAll())
    assert.ok(exported[0].startsWith(path.join(second, 'data', 'exports')))
  })
})
