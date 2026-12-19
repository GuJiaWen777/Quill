import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { session } from './library-session.mjs'

const system = path.join(process.env.SystemRoot, 'System32')
const oldZip = process.env.QUILL_TEST_PREVIOUS_ZIP
const readOnly = process.env.QUILL_TEST_READ_REPO

async function fixture(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quill-setup-'))
  t.after(() => fs.rm(root, { recursive:true, force:true, maxRetries:25, retryDelay:200 }))
  const folder = path.join(root, 'skills')
  const file = path.join(folder, '示例', 'SKILL.md')
  await fs.mkdir(path.dirname(file), { recursive:true })
  await fs.writeFile(file, 'old')
  return { root, file, frameworks:[{ id:'custom', name:'Custom', path:folder, builtIn:false }] }
}

test('offline first use, local versions and restore with no CLI', {timeout:60000}, async t => {
  const { root, file, frameworks } = await fixture(t)
  await session(root, frameworks, async (run, page) => {
    page.setDefaultTimeout(12000)
    const tools = await page.evaluate(() => window.quill.library.environment())
    assert.deepEqual(tools, {git:false, manager:false, gh:false})
    await page.getByTestId('nav-skills').click()
    await page.getByRole('button',{name:'从 GitHub 恢复'}).click()
    await page.getByRole('button',{name:'下载 Git for Windows'}).waitFor()
    await page.getByTestId('nav-skills').click()
    await page.getByRole('button',{name:'上游更新'}).waitFor()
    assert.equal(await page.getByLabel('快速开始').count(),0)
    await page.getByTestId('nav-library').click()
    await page.getByLabel('收录 custom:示例').check()
    await page.getByText('本地未保存 1 项').waitFor()
    await page.getByText('保存版本（1）').click()
    await page.getByText('已保存本地版本。').waitFor()
    const first = await run('status')
    assert.equal(first.sync, 'offline')
    await fs.writeFile(file, 'changed')
    const second = await run('save',{keys:['custom:示例'],message:'next'})
    assert.equal(second.history.length,2)
    const result = await run('restore',{id:first.history[0].id, targets:[
      {key:'custom:示例',frameworkId:'custom',expected:second.live['custom:示例'].hash}
    ]})
    assert.deepEqual(result.result.failed,[])
    assert.equal(await fs.readFile(file,'utf8'),'old')
  }, {paths:[system]})
})

test('old CLI-created history survives packing, upgrade and reopening in older Quill', {skip:!oldZip,timeout:90000},async t => {
  const { root, file, frameworks } = await fixture(t)
  const executable = path.join(root,'quill.exe')
  execFileSync('tar.exe',['-xf',path.resolve(oldZip),'-C',root,'quill.exe','WebView2Loader.dll'])
  let before, after
  await session(root,frameworks,async run => {
    before = await run('save',{keys:['custom:示例'],message:'旧版本'})
  },{executable})
  const git = (...args) => execFileSync('git',['--git-dir',before.path,...args],{windowsHide:true})
  git('pack-refs','--all')
  git('repack','-ad')
  await session(root,frameworks,async run => {
    const now = await run('status')
    assert.deepEqual(now.saved,before.saved)
    assert.equal(now.history[0].id,before.history[0].id)
    assert.equal(now.history[0].message,'旧版本')
    await fs.writeFile(file,'updated')
    after = await run('save',{keys:['custom:示例'],message:'新版写入'})
    assert.equal(after.history.length,2)
  },{paths:[system]})
  git('fsck','--full')
  await session(root,frameworks,async run => {
    const check = await run('status')
    assert.deepEqual(check.saved,after.saved)
    assert.equal(check.history[0].id,after.history[0].id)
  },{executable})
})

test('read-only GitHub private verification using Git Credential Manager without gh', {skip:!readOnly,timeout:90000},async t => {
  assert.match(readOnly,/^[a-z0-9_-]+\/[a-z0-9_.-]+$/i)
  const { root, frameworks } = await fixture(t)
  const git = execFileSync('where.exe',['git.exe'],{encoding:'utf8'}).trim().split(/\r?\n/)[0]
  await session(root,frameworks,async (run,page) => {
    assert.deepEqual(await page.evaluate(() => window.quill.library.environment()),{git:true,manager:true,gh:false})
    const checked = await run('connect',{remote:'https://github.com/'+readOnly+'.git'})
    assert.equal(checked.remote,readOnly)
    assert.ok(checked.account && checked.checkedAt)
    assert.equal(checked.sync,checked.branches.includes(checked.active) ? 'behind' : 'empty')
    assert.equal((await run('status')).checkedAt,checked.checkedAt)
    assert.equal((await run('disconnect')).sync,'offline')
  },{paths:[system,path.dirname(git)]})
})
