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
import { migrate } from '../src/main/db-migrations.ts'

const exe = path.resolve(process.env.AIBENCH_TEST_EXE || 'src-tauri/target/release/aibench-lite.exe')

test('WebView2 loads Electron data, watches files, compares copies and persists changes', {timeout: 60000}, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aibench-lite-test-'))
  const dbPath = path.join(root, 'aibench.db')
  const db = new DatabaseSync(dbPath)
  migrate(db)
  db.prepare('INSERT INTO prompts VALUES(?,?,?,?,?,?)').run('before', '来自 Electron', 'first', '["兼容"]', new Date().toISOString(), new Date().toISOString())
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
  const env = { ...process.env, AIBENCH_USER_DATA:root, WEBVIEW2_USER_DATA_FOLDER:path.join(root,'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:'--remote-debugging-port=' + port }
  const proc = spawn(exe, ['--silent'], {env, stdio:'inherit'})
  let browser
  t.after(async () => {
    await browser?.close().catch(()=>{})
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
  await delay(1200)
  assert.equal(proc.exitCode, null)
  assert.equal(await fetch(endpoint+'/json/version').then(r=>r.ok).catch(()=>false), false)
  const wake = spawn(exe, [], {env})
  await once(wake, 'exit', {signal:AbortSignal.timeout(10000)})
  for (let i=0;i<120;i++) {
    if (proc.exitCode!==null) throw Error('Lite exited with code ' + proc.exitCode)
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
  await assert.rejects(page.evaluate(() => window.aibench.skills.remove('cursor','local-only')))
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
  await page.getByTestId('nav-prompts').click()
  await page.getByTitle('收藏', {exact:true}).click()
  await page.getByTitle('取消收藏').waitFor()
  await page.getByText('来自 Electron',{exact:true}).click()
  await page.getByTestId('prompt-body').fill('second')
  await page.getByTestId('prompt-save').click()
  await page.waitForFunction(async()=> (await window.aibench.prompts.listRevisions('before')).length===1)
  await page.getByRole('button',{name:'关闭',exact:true}).click()
  await page.getByTestId('nav-settings').click()
  await page.getByTestId('theme-dark').click()
  await page.waitForFunction(()=>document.documentElement.classList.contains('dark'))
  await page.getByRole('button',{name:'运行检查'}).click()
  await page.getByRole('button',{name:'重新检查'}).waitFor()
  const probe=new DatabaseSync(dbPath,{readOnly:true})
  assert.equal(probe.prepare('SELECT body FROM prompts').get().body,'second')
  assert.equal(probe.prepare('SELECT body FROM prompt_revisions').get().body,'first')
  probe.close()
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'config.json'))).theme,'dark')
  // Open from the app even outside the Prompts tab. Intercept only the final
  // clipboard write so the test preserves the desktop user's clipboard.
  await page.evaluate(async () => {
    for (let n = 0; n < 21; n++) {
      await window.aibench.prompts.create('选项 ' + n, '写给{{对象}}的信', [])
    }
  })
  const pickerOpened = ctx.waitForEvent('page', {timeout:10000})
  await page.getByTestId('quick-launch').click()
  const picker = await pickerOpened
  picker.setDefaultTimeout(6000)
  await picker.locator('.quick-item').nth(21).waitFor({state:'attached'})
  assert.equal(await picker.locator('.quick-item').count(), 22)
  assert.equal(await picker.locator('.quick-item-title').first().textContent(), '来自 Electron')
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
  await quick.locator('.quick-item-title').filter({hasText:'来自 Electron'}).waitFor({timeout:6000})
  assert.equal(await quick.locator('.quick-item-title').nth(1).textContent(), '选项 20')
  const closed = quick.waitForEvent('close', {timeout:5000})
  await quick.keyboard.press('Escape')
  await closed
  assert.equal(ctx.pages().length, 1)
  await page.getByTestId('nav-prompts').click()
  await page.getByText('最近使用',{exact:true}).click()
  await page.getByText('选项 20',{exact:true}).waitFor()
  assert.equal(await page.locator('.prompt-row').count(), 1)
  await page.getByRole('group',{name:'Prompt 来源'}).getByText('收藏').click()
  await page.getByText('来自 Electron',{exact:true}).waitFor()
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
    const s=await window.aibench.desktop.status()
    return s.registered && s.shortcut==='Ctrl+Alt+Shift+F9'
  })
  await assert.rejects(page.evaluate(()=>window.aibench.desktop.set('shortcut','X')))
  const backup = page.getByRole('checkbox',{name:'每日自动备份'})
  assert.equal(await backup.isChecked(),false)
  await backup.click()
  await page.waitForFunction(async()=>!!(await window.aibench.desktop.status()).lastBackup)
  await page.getByText(/最近备份 ·/).waitFor()
  assert.ok(await backup.isChecked())
  assert.ok(fs.readdirSync(path.join(root,'auto-backups')).some(name=>name.endsWith('.zip')))
  const prefs = JSON.parse(fs.readFileSync(path.join(root,'desktop.json')))
  assert.equal(prefs.shortcut, 'Ctrl+Alt+Shift+F9')
  assert.equal(prefs.autoBackup,true)
  assert.equal(prefs.autoCheck,false)
})
