import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import AdmZip from 'adm-zip'
import { BACKUP_MANIFEST_FILE, BACKUP_SKILLS_DIR } from '../../src/shared/backup-manifest.ts'
import { launchApp, createFixture, removeFixture, waitFor } from './helpers.ts'
import type { E2eFixture, LaunchedApp } from './helpers.ts'

let fixture: E2eFixture
let launched: LaunchedApp

before(
  async () => {
    fixture = createFixture()
    launched = await launchApp(fixture)
  },
  { timeout: 60_000 }
)

after(async () => {
  await launched?.app.close()
  if (fixture) removeFixture(fixture)
})

test('启动后进入 Skills 视图，并列出各 Framework 的 Skill', { timeout: 60_000 }, async () => {
  const { page } = launched

  assert.equal(await page.locator('.nav-tabs button').count(), 3)
  assert.equal(
    await page.locator('[data-testid="nav-skills"]').getAttribute('aria-current'),
    'page'
  )

  await page.waitForSelector('.list-card .row-item')
  const rows = page.locator('.list-card .row-item')
  assert.equal(await rows.count(), 1)
  assert.equal(await rows.first().locator('.row-title').textContent(), 'code-review')

  assert.equal(await rows.locator('.row-meta').textContent(), 'Cursor · Claude Code')
  await rows.getByText('有差异', { exact: true }).waitFor()
})

test('隐藏目录下的 Skill 在外部新增、修改和移除后自动刷新', async () => {
  const { page } = launched
  const dir = path.join(fixture.frameworks.codex, 'external')
  const file = path.join(dir, 'SKILL.md')
  fs.mkdirSync(dir)
  try {
    fs.writeFileSync(file, '---\nname: external\n---\n')
    await page.getByText('external', { exact: true }).waitFor({ timeout: 5000 })
    fs.writeFileSync(file, '---\nname: external-updated\n---\n')
    const updated = page.getByText('external-updated', { exact: true })
    await updated.waitFor({ timeout: 5000 })
    fs.unlinkSync(file)
    await updated.waitFor({ state: 'detached', timeout: 5000 })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('后台比较副本，按需预览长文件并同步', async () => {
  const { page } = launched
  const lines = Array.from({ length: 5000 }, (_, i) => String(i))
  const cursor = path.join(fixture.frameworks.cursor, 'code-review', 'notes.md')
  const claude = path.join(fixture.frameworks['claude-code'], 'code-review', 'notes.md')
  for (const file of [cursor, claude]) {
    fs.writeFileSync(path.join(path.dirname(file), 'same.txt'), 'unchanged content')
  }
  fs.writeFileSync(cursor, lines.join('\n'))
  lines[4500] = 'late-change'
  fs.writeFileSync(claude, lines.join('\n'))

  await page.locator('.row-item', { hasText: 'Cursor' }).click()
  await page.locator('.skill-location', { has: page.getByText('Cursor', { exact: true }) }).getByText('编辑').click()
  await page.getByRole('button', { name: '查看差异' }).click()
  const dialog = page.getByRole('dialog', { name: /差异 —/ })
  await dialog.getByText('Cursor copy', { exact: false }).last().waitFor()
  await dialog.getByRole('button', { name: /notes.md/ }).click()
  await dialog.getByText('late-change', { exact: false }).last().waitFor()
  await dialog.getByRole('button', { name: '展开未改动行' }).click()
  await dialog.getByRole('button', { name: '下一页' }).click()
  await dialog.getByText('2 / 11', { exact: true }).waitFor()
  const unchanged = dialog.getByRole('button', { name: /same.txt/ })
  assert.equal(await unchanged.count(), 0)
  await dialog.getByRole('checkbox', { name: /只看差异/ }).uncheck()
  await unchanged.click()
  await dialog.getByText('unchanged content', { exact: false }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '用当前版本覆盖' }).click()
  await page.getByText('内容一致', { exact: true }).waitFor()
  assert.equal(fs.readFileSync(claude, 'utf8'), fs.readFileSync(cursor, 'utf8'))
  await page.keyboard.press('Escape')
})

test('空库可试用示例，复制不写入个人库，使用模板会填入草稿', async () => {
  const { page } = launched
  await page.getByTestId('nav-prompts').click()
  const row = page.locator('.prompt-row', { hasText: '提炼文章要点' })
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, 'writeText', {
      configurable: true,
      value: async (text: string) => { document.body.dataset.clipboard = text }
    })
  })
  try {
    await row.getByRole('button', { name: '复制' }).click()
    await row.getByText('已复制').waitFor()
    assert.equal(await page.getByRole('dialog').count(), 0)
    await row.getByText('使用模板').click()
    assert.equal(await page.getByTestId('prompt-body').inputValue(), await page.locator('body').getAttribute('data-clipboard'))
    await page.getByRole('button', { name: '关闭' }).click()
    assert.equal(await page.evaluate(async () => (await window.aibench.prompts.list()).length), 0)
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(navigator.clipboard, 'writeText'))
  }
})

test('新建 Prompt 保存后进入列表', { timeout: 60_000 }, async () => {
  const { page } = launched

  await page.click('[data-testid="nav-prompts"]')
  await page.click('[data-testid="prompt-new"]')
  await page.fill('[data-testid="prompt-title"]', 'E2E 示例 Prompt')
  await page.fill('[data-testid="prompt-body"]', '请总结下面的内容：{{text}}')
  await page.click('[data-testid="prompt-save"]')

  await page.waitForFunction(
    () => document.querySelector('[role="dialog"] .modal-title')?.textContent === '编辑 Prompt'
  )
  await page.getByRole('button', { name: '关闭' }).click()

  const card = page.locator('article.prompt-row', { hasText: 'E2E 示例 Prompt' })
  await card.waitFor()
  assert.equal(await card.count(), 1)
  assert.match((await card.textContent()) ?? '', /请总结下面的内容/)
  await card.getByRole('button', { name: '复制' }).click()
  await page.getByPlaceholder('{{text}}').fill('测试内容')
  await page.getByText('请总结下面的内容：测试内容', { exact: true }).waitFor()
  await page.getByRole('button', { name: '取消' }).click()
})

test('设置中切换深浅色主题立即生效', { timeout: 60_000 }, async () => {
  const { page } = launched

  await page.click('[data-testid="nav-settings"]')
  await page.click('[data-testid="theme-dark"]')
  await page.waitForFunction(() => document.documentElement.classList.contains('dark'))

  await page.click('[data-testid="theme-light"]')
  await page.waitForFunction(() => !document.documentElement.classList.contains('dark'))
})

test('导出备份生成包含 Skill 的 zip', { timeout: 60_000 }, async () => {
  const { app, page } = launched
  const target = path.join(fixture.backupDir, 'e2e-backup.zip')

  await app.evaluate(async (electron, filePath) => {
    const dialog = electron.dialog as unknown as {
      showSaveDialog: () => Promise<{ canceled: boolean; filePath: string }>
    }
    dialog.showSaveDialog = async () => ({ canceled: false, filePath })
  }, target)

  await page.click('[data-testid="backup-create"]')
  await waitFor(() => fs.existsSync(target) && fs.statSync(target).size > 0, 20_000, '备份文件')

  const zip = new AdmZip(target)
  const manifest = JSON.parse(zip.readAsText(BACKUP_MANIFEST_FILE)) as {
    format: string
    counts: { skills: number }
  }
  assert.equal(manifest.format, 'aibench-backup')
  assert.equal(manifest.counts.skills, 2)
  assert.ok(zip.getEntry(`${BACKUP_SKILLS_DIR}/claude-code/code-review/SKILL.md`))
})
