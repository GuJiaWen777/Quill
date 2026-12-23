import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { DatabaseSync } from 'node:sqlite'
import { chromium } from 'playwright-core'

const exe = path.resolve(process.env.QUILL_TEST_EXE || 'src-tauri/target/release/quill.exe')

test('WebView2 loads legacy v1 data, watches files, compares copies and persists changes', {timeout: process.env.QUILL_TEST_GITHUB_URL ? 340000 : 180000}, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'quill-test-'))
  const dbPath = path.join(root, 'aibench.db')
  const db = new DatabaseSync(dbPath)
  db.exec(fs.readFileSync(new URL('./fixtures/legacy-v1.sql', import.meta.url), 'utf8'))
  db.prepare('INSERT INTO prompts VALUES(?,?,?,?,?,?)').run('before', '旧版提示词', 'first', '["兼容"]', new Date().toISOString(), new Date().toISOString())
  db.close()
  const frameworks = ['cursor', 'codex'].map((id) => ({
    id, name: id, path: path.join(root, '.' + id, 'skills'), builtIn: true
  }))
  for (const f of frameworks) {
    const dir = path.join(f.path, 'review')
    fs.mkdirSync(dir, {recursive:true})
    fs.writeFileSync(path.join(dir, 'SKILL.md'), '---\nname: review\ndescription: 描述\n---\n' + f.id + ' body')
  }
  // Simulate a shared installation and the standard second Codex root.
  frameworks[1].path = path.join(root, '.agents', 'skills')
  fs.mkdirSync(path.dirname(frameworks[1].path), {recursive:true})
  fs.renameSync(path.join(root,'.codex','skills'), frameworks[1].path)
  const local = path.join(root,'.codex','skills','local-only')
  fs.mkdirSync(local, {recursive:true})
  fs.writeFileSync(path.join(local,'SKILL.md'),'---\nname: local-only\n---\nlocal')
  fs.symlinkSync(local, path.join(frameworks[0].path, 'local-only'), 'junction')
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({
    frameworks, theme: 'light', archivePath: path.join(root,'archive'), exportPath: path.join(root,'exports')
  }))
  const server = createServer().listen(0,'127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  server.close()
  const env = { ...process.env, QUILL_USER_DATA:root, WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=' + port }
  const proc = spawn(exe, ['--silent'], {env, stdio:'inherit'})
  let browser, wake
  t.after(async () => {
    await browser?.close().catch(()=>{})
    if (wake && wake.exitCode === null && wake.signalCode === null) {
      const closed = once(wake, 'exit')
      wake.kill()
      await closed
    }
    if (proc.exitCode===null && proc.signalCode===null) {
      const closed = once(proc,'exit')
      proc.kill()
      await closed
    }
    // WebView2 can still be flushing its profile after the host exits.
    for (let i=0; ;i++) {
      await delay(500)
      try {
        await fs.promises.rm(root, {recursive:true,force:true})
        break
      } catch (e) {
        if (i===30) throw e
      }
    }
  })
  const endpoint = 'http://127.0.0.1:' + port
  // Wait until the first process owns the profile before sending the wake event.
  const migrated = path.join(root, 'quill.db')
  for (let i = 0; i < 200 && !fs.existsSync(migrated); i++) {
    assert.equal(proc.exitCode, null)
    await delay(100)
  }
  assert.ok(fs.existsSync(migrated), 'silent instance did not initialize its database')
  await delay(300)
  assert.equal(proc.exitCode, null)
  assert.equal(await fetch(endpoint+'/json/version').then(r=>r.ok).catch(()=>false), false)
  wake = spawn(exe, [], {env})
  await once(wake, 'exit', {signal:AbortSignal.timeout(10000)})
  for (let i=0;i<120;i++) {
    if (proc.exitCode!==null) throw Error('Quill exited with code ' + proc.exitCode)
    if (await fetch(endpoint+'/json/version').then(r=>r.ok).catch(()=>false)) break
    await delay(120)
  }
  browser = await chromium.connectOverCDP(endpoint)
  const ctx = browser.contexts()[0]
  const page = ctx.pages()[0] ?? await ctx.waitForEvent('page')
  page.setDefaultTimeout(6500)
  page.on('pageerror', e=>console.error(e.message))
  page.on('console', msg=>{if(msg.type()==='error')console.error(msg.text())})
  page.on('dialog', d=>d.accept())
  await page.waitForSelector('.row-item')
  assert.equal(await page.locator('.row-item').count(), 2)
  await page.getByTitle('收起侧栏').click()
  await page.getByTitle('展开侧栏').click()
  await page.locator('.top-nav').dblclick({position:{x:340,y:22}})
  await page.getByTitle('还原').click()
  await page.getByTitle('最大化').click()
  await page.getByTitle('还原').click()
  await page.getByTitle('最大化').waitFor()
  const shared = page.locator('.row-item', {hasText:'local-only'})
  await shared.getByText('同一来源').waitFor()
  await shared.click()
  await page.getByText('查看', {exact:true}).click()
  assert.ok(await page.locator('textarea').evaluate(e=>e.readOnly))
  await page.keyboard.press('Escape')
  await shared.click()
  await assert.rejects(page.evaluate(() => window.quill.skills.remove('cursor','local-only')))
  assert.ok(fs.existsSync(path.join(local,'SKILL.md')))
  await page.getByText('只看差异').click()
  await page.locator('.row-item').getByText('有差异').waitFor()
  assert.equal(await page.locator('.row-item').count(), 1)
  await page.locator('.row-item').click()
  await page.locator('.skill-location').first().getByText('编辑').click()
  await page.getByRole('button',{name:'查看差异'}).click()
  await page.getByText('codex body',{exact:false}).last().waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  fs.writeFileSync(path.join(frameworks[0].path,'review','SKILL.md'),'---\nname: external\ndescription: 自动刷新\n---\nnew')
  await page.getByText('external',{exact:true}).waitFor()
  // Always exercise legacy manual binding offline. An optional public repository
  // drives the full network, diff, selection and archive flow in this sandbox.
  await page.getByRole('button',{name:'上游更新'}).click()
  const updates = page.getByRole('dialog',{name:'上游更新'})
  const check = updates.getByRole('button',{name:'检查全部更新'})
  assert.ok(await check.isDisabled())
  const row = updates.locator('li').filter({hasText:'review'}).filter({hasText:'cursor'})
  await row.getByRole('button',{name:'绑定来源'}).click()
  const url = updates.getByLabel('GitHub 来源链接')
  await url.fill('https://invalid.example/skills')
  await updates.getByText('保存来源').click()
  await updates.getByRole('alert').filter({hasText:'链接无效'}).waitFor()
  await url.fill(process.env.QUILL_TEST_GITHUB_URL || 'https://github.com/example/collection/tree/main/extensions/example')
  await updates.getByText('保存来源').click()
  await row.getByText('管理来源').waitFor()
  assert.ok(await check.isEnabled())
  const config = () => JSON.parse(fs.readFileSync(path.join(root,'config.json')))
  assert.equal(config().skillSources.length,1)
  assert.equal(config().skillSources[0].frameworkId,'cursor')
  if (process.env.QUILL_TEST_GITHUB_URL) {
    const other = path.join(frameworks[1].path,'review','SKILL.md')
    const before = fs.readFileSync(other)
    await check.click()
    await updates.getByRole('status').filter({hasText:/可更新/}).waitFor({timeout:175000})
    assert.equal(await row.getByText('可更新').count(),1,await row.innerText())
    assert.ok(await updates.getByText('更新所选（0）').isDisabled())
    await row.getByText('查看差异').click()
    const diff = page.getByRole('dialog',{name:'差异 — review'})
    await diff.getByRole('button',{name:/SKILL.md/}).click()
    await diff.getByText('external',{exact:false}).last().waitFor()
    await page.keyboard.press('Escape')
    await row.getByRole('checkbox').check()
    await updates.getByText('更新所选（1）').click()
    await page.getByRole('button',{name:'确认更新'}).click()
    await updates.getByText(/已更新 1 项，失败 0 项/).waitFor({timeout:15000})
    await updates.getByText('保存本次更新（1）').click()
    await updates.getByText(/已保存本次更新/).waitFor()
    const snapshot = await page.evaluate(() => window.quill.library.run({op:'status'}))
    assert.deepEqual(Object.keys(snapshot.saved), ['cursor:review'])
    assert.equal(snapshot.saved['cursor:review'].hash, snapshot.live['cursor:review'].hash)
    assert.equal(snapshot.sync, 'offline')
    assert.equal(await updates.getByText('推送到 GitHub').count(),0)
    assert.deepEqual(fs.readFileSync(other),before)
    assert.ok(fs.readdirSync(path.join(root,'archive')).some(n=>n.endsWith('-review')))
    assert.ok(!fs.readFileSync(path.join(frameworks[0].path,'review','SKILL.md'),'utf8').includes('name: external'))
  }
  await row.getByText('管理来源').click()
  await row.getByText('解除绑定').click()
  await updates.getByText(/已解除绑定/).waitFor()
  assert.equal(config().skillSources,undefined)
  await page.keyboard.press('Escape')

  // Run the complete library workflow only against the isolated fixture.
  page.setDefaultTimeout(20000)
  const file = path.join(frameworks[0].path,'review','SKILL.md')
  const saved = fs.readFileSync(file)
  await page.getByTestId('nav-library').click()
  const library = page.locator('.library')
  await library.getByLabel('收录 cursor:review').check()
  await library.getByLabel('版本说明').fill('端到端版本')
  await library.getByText('保存版本（1）').click()
  await library.getByText('已保存本地版本。').waitFor()
  await library.getByText('复制方案').click()
  await library.getByLabel('方案名称').fill('另一台设备')
  await library.getByText('创建并切换').click()
  await page.waitForFunction(() => document.querySelector('[aria-label="当前方案"]')?.value === '另一台设备')
  await library.getByText('自动收录',{exact:true}).click()
  await library.getByRole('button',{name:'开启自动收录'}).click()
  await library.getByText(/已启用自动收录/).waitFor()
  if (process.env.QUILL_TEST_AUTO_CAPTURE === '1') {
    const added = path.join(frameworks[0].path,'outside-quill')
    fs.mkdirSync(added)
    fs.writeFileSync(path.join(added,'SKILL.md'),'---\nname: outside-quill\n---\nadded externally')
    await library.getByText(/后台已更新版本库/).waitFor({timeout:130000})
    const captured = await page.evaluate(() => window.quill.library.run({op:'status'}))
    assert.ok(captured.saved['cursor:outside-quill'], captured.error)
    assert.equal(captured.history[0].message,'自动收录')
    await library.getByTitle('刷新版本库').click()
    await library.getByLabel('收录 cursor:outside-quill').waitFor()
    await page.waitForFunction(() => !document.querySelector('.library fieldset')?.disabled)
    assert.equal(await library.getByLabel('收录 cursor:outside-quill').isChecked(),true)
    assert.equal(await library.getByLabel('收录 codex:review').isChecked(),false)
  }
  await library.getByLabel('当前方案').selectOption('默认')
  await page.waitForFunction(() => document.querySelector('[aria-label="当前方案"]')?.value === '默认' &&
    !document.querySelector('.library fieldset')?.disabled)
  assert.equal(await library.getByLabel('自动收录').isChecked(),false)
  if (process.env.QUILL_TEST_AUTO_CAPTURE === '1') {
    assert.equal(await library.getByLabel('收录 cursor:outside-quill').isChecked(),false)
  }
  assert.deepEqual(fs.readFileSync(file),saved)
  fs.writeFileSync(file,'local change after snapshot')
  await library.getByText('版本历史',{exact:true}).click()
  await library.getByText('预览恢复').first().click()
  const recovery = page.getByRole('dialog',{name:'预览恢复'})
  const selection = recovery.getByLabel('恢复 cursor:review')
  assert.equal(await selection.isChecked(),false)
  await selection.check()
  await recovery.getByText('恢复所选（1）').click()
  await page.getByRole('button',{name:'确认恢复'}).click()
  await library.getByText(/已恢复 1 项，失败 0 项/).waitFor()
  assert.deepEqual(fs.readFileSync(file),saved)
  await library.getByText('GitHub 同步',{exact:true}).click()
  assert.equal(await library.getByLabel('已有的私有仓库').inputValue(),'')
  assert.ok(await library.getByText('推送已保存版本').isDisabled())
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'library.json'))).active,'默认')
  page.setDefaultTimeout(6500)
  await page.getByTestId('nav-prompts').click()
  await page.getByTitle('收藏', {exact:true}).click()
  await page.getByTitle('取消收藏').waitFor()
  await page.getByText('旧版提示词',{exact:true}).click()
  await page.getByTestId('prompt-body').fill('second')
  await page.getByTestId('prompt-save').click()
  await page.waitForFunction(async()=> (await window.quill.prompts.listRevisions('before')).length===1)
  await page.getByRole('button',{name:'关闭',exact:true}).click()
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('theme-dark').click()
  await page.waitForFunction(()=>document.documentElement.classList.contains('dark'))
  await page.getByRole('button',{name:'运行检查'}).click()
  await page.getByRole('button',{name:'重新检查'}).waitFor()
  const probe=new DatabaseSync(path.join(root,'quill.db'),{readOnly:true})
  assert.equal(probe.prepare('SELECT body FROM prompts').get().body,'second')
  assert.equal(probe.prepare('SELECT body FROM prompt_revisions').get().body,'first')
  probe.close()
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'config.json'))).theme,'dark')
  // Open from the app even outside the Prompts tab. Intercept only the final
  // clipboard write so the test preserves the desktop user's clipboard.
  await page.evaluate(async () => {
    for (let n = 0; n < 21; n++) {
      await window.quill.prompts.create('选项 ' + n, '写给{{对象}}的信', [])
    }
  })
  const pickerOpened = ctx.waitForEvent('page', {timeout:10000})
  await page.getByTestId('quick-launch').click()
  const picker = await pickerOpened
  picker.setDefaultTimeout(6000)
  await picker.locator('.quick-item').nth(21).waitFor({state:'attached'})
  assert.equal(await picker.locator('.quick-item').count(), 22)
  assert.equal(await picker.locator('.quick-item-title').first().textContent(), '旧版提示词')
  await picker.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      value: async text => { document.body.dataset.clipboard = text }
    })
  })
  await picker.locator('.quick-search input').fill('选项 20')
  await picker.locator('.quick-item').click()
  await picker.getByPlaceholder('{{对象}}').fill('读者')
  const pickerClosed = picker.waitForEvent('close')
  await picker.keyboard.press('Enter')
  await picker.waitForSelector('.quick-copied')
  assert.equal(await picker.locator('body').getAttribute('data-clipboard'), '写给读者的信')
  await pickerClosed
  // A second invocation forwards to the existing tray instance.
  const opened = ctx.waitForEvent('page', {timeout:10000})
  const launch = spawn(exe, ['--quick'], {env})
  const [quick] = await Promise.all([opened, once(launch, 'exit')])
  await quick.locator('.quick-item-title').filter({hasText:'旧版提示词'}).waitFor({timeout:6000})
  assert.equal(await quick.locator('.quick-item-title').nth(1).textContent(), '选项 20')
  const closed = quick.waitForEvent('close', {timeout:5000})
  // Escape destroys this WebView on keydown. A subsequent keyup can target a closed page.
  await quick.keyboard.down('Escape')
  await closed
  assert.equal(ctx.pages().length, 1)
  await page.getByTestId('nav-prompts').click()
  await page.getByText('最近使用',{exact:true}).click()
  await page.getByText('选项 20',{exact:true}).waitFor()
  assert.equal(await page.locator('.prompt-row').count(), 1)
  await page.getByRole('group',{name:'Prompt 来源'}).getByText('收藏').click()
  await page.getByText('旧版提示词',{exact:true}).waitFor()
  assert.equal(await page.locator('.prompt-row').count(), 1)

  await page.getByRole('button',{name:'导入',exact:true}).click()
  await page.locator('input[type=file]').setInputFiles([
    {name:'probe.md',mimeType:'text/markdown',buffer:Buffer.from('# 会议纪要\n请整理讨论要点。')},
    {name:'probe.json',mimeType:'application/json',buffer:Buffer.from('[{"title":"翻译","body":"请翻译为英文。"}]')}
  ])
  await page.getByText('会议纪要',{exact:true}).waitFor()
  await page.getByRole('button',{name:'导入 2 条'}).click()
  await page.getByText('已导入 2 条，跳过重复 0 条。').waitFor()
  await page.getByRole('button',{name:'完成',exact:true}).click()
  await page.getByText('翻译',{exact:true}).waitFor()

  await page.getByTestId('nav-settings').click()
  const startup = page.getByRole('combobox',{name:'开机自启'})
  assert.equal(await startup.inputValue(),'portable')
  assert.ok(await startup.isDisabled())
  await page.getByRole('button',{name:'录制快捷键'}).click()
  await page.keyboard.press('Control+Alt+Shift+F9')
  await page.waitForFunction(async()=>{
    const s=await window.quill.desktop.status()
    return s.registered && s.shortcut==='Ctrl+Alt+Shift+F9'
  })
  await assert.rejects(page.evaluate(()=>window.quill.desktop.set('shortcut','X')))
  const backup = page.getByRole('checkbox',{name:'每日自动备份'})
  assert.equal(await backup.isChecked(),false)
  await backup.click()
  await page.waitForFunction(async()=>!!(await window.quill.desktop.status()).lastBackup)
  await page.getByText(/最近备份 ·/).waitFor()
  assert.ok(await backup.isChecked())
  assert.ok(fs.readdirSync(path.join(root,'auto-backups')).some(name=>name.endsWith('.zip')))
  const prefs = JSON.parse(fs.readFileSync(path.join(root,'desktop.json')))
  assert.equal(prefs.shortcut, 'Ctrl+Alt+Shift+F9')
  assert.equal(prefs.autoBackup,true)
  assert.equal(prefs.autoCheck,false)
})
