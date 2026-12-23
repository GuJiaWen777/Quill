import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { session } from './library-session.mjs'

test('upgrade, shared roots, ordering, switches and safe reset', { timeout: 70000 }, async t => {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quill-platforms-'))
  t.after(() => fs.rm(home, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }))
  const root = path.join(home, 'app')
  const frameworks = [
    { id: 'cursor', name: 'Cursor', builtIn: true, path: path.join(home, '.cursor/skills') },
    { id: 'codex', name: 'Codex CLI', builtIn: true, path: path.join(home, '.agents/skills') },
    { id: 'codex-local', platformId: 'codex', name: 'Codex CLI · .codex', builtIn: false, path: path.join(home, '.codex/skills') }
  ]
  const files = []
  for (const [i, folder] of [...frameworks.map(f => f.path), path.join(home, '.pi/agent/skills')].entries()) {
    const f = path.join(folder, 'demo' + i, 'SKILL.md')
    await fs.mkdir(path.dirname(f), { recursive: true })
    await fs.writeFile(f, 'content' + i)
    files.push(f)
  }
  const extraConfig = {
    independentSkills: ['demo0'], platformReviews: { demo1: 'known' },
    skillSources: [{ frameworkId:'cursor', dirName:'demo0', source:{ owner:'sample', repo:'demo', ref:'main', subdir:'' }, baseline:'a'.repeat(64) }]
  }
  await session(root, frameworks, async (run, page) => {
    page.setDefaultTimeout(7500)
    const config = () => page.evaluate(() => window.quill.config.get())
    const initial = await config()
    assert.deepEqual(initial.frameworks, frameworks)
    assert.deepEqual(initial.detectedPlatforms.sort(), ['codex','cursor','pi'])
    assert.equal(initial.activeRoots.length, 3)
    await run('save', { keys:['cursor:demo0','codex:demo1'], message:'before' })
    await page.getByTestId('nav-settings').click()
    const button = name => page.getByRole('button', { name, exact:true })
    const toggle = name => page.getByRole('switch', { name:'启用 ' + name, exact:true })
    const save = async () => {
      const dialog = page.waitForEvent('dialog')
      const click = button('保存设置').click()
      const result = await dialog
      const message = result.message()
      await result.accept()
      await click
      assert.equal(message, '设置已保存')
    }
    assert.equal(await toggle('Pi').isChecked(), false)
    assert.equal(await page.locator('[data-platform="codex"]').count(), 1)
    await page.locator('[data-platform="codex"] [aria-expanded]').click()
    assert.equal(await page.locator('[data-platform="codex"] input[readonly]').count(), 2)
    await toggle('Pi').click()
    await toggle('Cursor').click()
    await page.locator('[data-platform="codex"] [aria-expanded]').click()
    await page.locator('[aria-label="平台管理"]').evaluate(el => el.scrollIntoView({ block:'center' }))
    const grip = button('排序 Pi')
    await grip.scrollIntoViewIfNeeded()
    const from = await grip.boundingBox()
    const to = await button('排序 Codex CLI').boundingBox()
    await page.mouse.move(from.x + 5, from.y + 5)
    await page.mouse.down()
    await page.mouse.move(to.x + 6, to.y + 6, { steps: 8 })
    await page.mouse.up()
    await save()
    const cfg = await config()
    assert.equal(cfg.frameworks.filter(f => !f.platformId)[1].id, 'pi')
    assert.deepEqual(cfg.skillSources, extraConfig.skillSources)
    assert.deepEqual(cfg.platformReviews, extraConfig.platformReviews)
    assert.deepEqual(cfg.independentSkills, extraConfig.independentSkills)
    assert.equal(cfg.activeRoots.length, 3)
    assert.deepEqual(cfg.activeRoots.find(f => f.id === 'codex').platformIds.sort(), ['codex','pi'])
    await assert.rejects(page.evaluate(() => window.quill.skills.list('cursor')))
    const state = await run('status')
    assert.equal(state.live['cursor:demo0'], undefined)
    assert.ok(state.saved['cursor:demo0'])
    assert.equal(Object.keys(state.live).length, 3)
    await page.getByTestId('nav-skills').click()
    const nav = page.locator('.platforms')
    await nav.getByText('Pi', { exact:true }).click()
    await nav.getByText('3', { exact:true }).waitFor()
    assert.deepEqual(await nav.locator('.platform-count').allTextContents(), ['3','2','2'])
    assert.equal(await nav.getByText('Cursor').count(), 0)
    await page.getByTestId('nav-settings').click()
    await toggle('Codex CLI').click()
    await save()
    const pi = (await config()).activeRoots
    assert.equal(pi.length, 2)
    assert.equal(pi.find(f => f.id === 'codex').name, 'Pi · 共享')
    await toggle('Pi').click()
    await save()
    await page.getByTestId('nav-skills').click()
    await button('管理平台').click()
    await page.getByLabel('自定义平台名称').fill('My Tool')
    await page.getByLabel('自定义平台目录').fill(path.join(home,'tools/skills'))
    await button('添加平台').click()
    await button('排序 My Tool').press('ArrowUp')
    assert.equal(await page.locator('[data-platform]').nth(-2).getByText('My Tool').count(), 1)
    page.once('dialog', dialog => dialog.accept())
    await button('恢复默认设置').click()
    await save()
    const reset = await config()
    assert.equal(reset.activeRoots.length, 5)
    assert.deepEqual(reset.skillSources, extraConfig.skillSources)
    assert.equal(reset.frameworks.find(f => f.name === 'My Tool').path, path.join(home,'tools/skills'))
    assert.equal(reset.frameworks.find(f => f.id === 'codex-local').path, frameworks[2].path)
    const custom = reset.frameworks.find(f => f.name === 'My Tool')
    const card = page.locator('[data-platform="' + custom.id + '"]')
    page.once('dialog', d => d.accept('Other Tool'))
    await card.getByText('重命名').click()
    await card.getByText('Other Tool').waitFor()
    page.once('dialog', d => d.accept())
    await card.getByText('移除平台').click()
    await save()
    assert.ok(!(await config()).frameworks.some(f => f.id === custom.id))
    const disk = JSON.parse(await fs.readFile(path.join(root, 'config.json')))
    assert.ok(!disk.activeRoots && !disk.platformDefaults && !disk.detectedPlatforms)
    for (const [i, file] of files.entries()) assert.equal(await fs.readFile(file, 'utf8'), 'content' + i)
  }, { home, extraConfig })
})
