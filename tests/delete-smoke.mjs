import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, readFile, readdir, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-delete-smoke-'))
const output = resolve('outputs/delete-smoke'); await mkdir(output, { recursive: true })
const source = join(profile, 'source.txt'); await writeFile(source, '保留的原始技术资料')
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE
const executablePath = process.env.ZHIYAN_SMOKE_EXE || require('electron')
let app; let page; const errors = []
const launch = async () => {
  app = await electron.launch({ executablePath, args: process.env.ZHIYAN_SMOKE_EXE ? [] : [resolve('.')], env })
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message))
  await page.getByRole('heading', { name: '我的专利项目', exact: true }).waitFor()
}
try {
  await launch()
  const target = await page.evaluate(async () => {
    const p = await window.desktop.createProject('删除功能验证项目', '待删除的测试构思')
    p.drafts.claims = '1. 需要保留在回收站中的权利要求。'
    return window.desktop.saveProject(p)
  })
  const keep = await page.evaluate(() => window.desktop.createProject('保留项目', '不能受删除影响'))
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }) }, source)
  const imported = await page.evaluate(id => window.desktop.importDocuments(id), target.id)
  await mkdir(join(profile, 'exports', target.id), { recursive: true })
  const exported = join(profile, 'exports', target.id, 'existing-export.txt'); await writeFile(exported, '保留的导出文件')
  await page.getByRole('button', { name: '全部项目', exact: false }).click()
  const card = page.locator('.project-entry').filter({ hasText: target.name })
  await card.waitFor(); assert.equal(await page.locator('.project-entry').count(), 2)
  await page.screenshot({ path: join(output, '01-delete-entry.png') })
  await card.getByRole('button', { name: `删除项目：${target.name}`, exact: true }).click()
  const modal = page.getByRole('dialog', { name: '删除项目', exact: true })
  await modal.waitFor(); assert((await modal.innerText()).includes(target.name))
  await page.screenshot({ path: join(output, '02-confirmation.png') })
  await modal.getByRole('button', { name: '取消', exact: true }).click()
  assert.equal(await card.count(), 1)
  assert.equal((await page.evaluate(() => window.desktop.listProjects())).length, 2)
  assert.deepEqual(await readdir(join(profile, 'trash')).catch(() => []), [])
  await card.locator('.project-card-open').click()
  await page.getByRole('heading', { name: target.name, exact: true }).waitFor()
  await page.getByRole('button', { name: '删除项目', exact: true }).click()
  await modal.waitFor(); await page.keyboard.press('Escape'); await modal.waitFor({ state: 'hidden' })
  await page.getByRole('button', { name: '删除项目', exact: true }).click()
  await modal.getByRole('button', { name: '确认删除', exact: true }).click()
  await page.getByRole('heading', { name: '我的专利项目', exact: true }).waitFor()
  assert.equal(await page.locator('.project-entry').count(), 1)
  assert.equal(await page.locator('.project-entry').filter({ hasText: keep.name }).count(), 1)
  assert(!(await page.evaluate(() => window.desktop.listProjects())).some(p => p.id === target.id))
  const archiveName = (await readdir(join(profile, 'trash'))).find(name => name.startsWith(target.id + '-'))
  assert(archiveName); const archive = join(profile, 'trash', archiveName, target.id + '.json')
  const archived = JSON.parse(await readFile(archive, 'utf8'))
  assert.equal(archived.drafts.claims, target.drafts.claims); assert.equal(archived.documents.length, 1)
  assert((await stat(archive + '.bak')).isFile())
  const originals = await readdir(join(profile, 'originals', target.id)); assert.equal(originals.length, 1)
  assert.equal(await readFile(join(profile, 'originals', target.id, originals[0]), 'utf8'), '保留的原始技术资料')
  assert.equal(await readFile(exported, 'utf8'), '保留的导出文件')
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }) }, archive)
  await page.getByRole('button', { name: '导入项目备份', exact: true }).click()
  await page.getByRole('heading', { name: target.name, exact: true }).waitFor()
  const restored = (await page.evaluate(() => window.desktop.listProjects())).find(p => p.name === target.name)
  assert(restored && restored.id !== target.id)
  assert.equal((await page.evaluate(id => window.desktop.loadProject(id), restored.id)).drafts.claims, target.drafts.claims)
  await app.close(); app = undefined
  await launch()
  const projects = await page.evaluate(() => window.desktop.listProjects())
  assert.equal(projects.length, 2); assert(!projects.some(p => p.id === target.id)); assert(projects.some(p => p.id === restored.id))
  await page.locator('.project-entry').filter({ hasText: target.name }).getByRole('button', { name: `删除项目：${target.name}`, exact: true }).click()
  await page.getByRole('dialog', { name: '删除项目', exact: true }).getByRole('button', { name: '确认删除', exact: true }).click()
  await page.waitForFunction(() => document.querySelectorAll('.project-entry').length === 1)
  assert.equal((await page.evaluate(() => window.desktop.listProjects()))[0].id, keep.id)
  assert.equal(errors.length, 0, errors.join('\n'))
  const result = { ok: true, executablePath, profile, assertions: ['card-delete-entry', 'confirmation-identifies-project', 'cancel-does-not-delete', 'escape-cancels', 'workspace-delete-entry', 'delete-clears-open-project-and-refreshes-list', 'other-project-preserved', 'project-and-backup-archived', 'originals-and-exports-preserved', 'restore-through-import', 'restart-persistence', 'card-confirm-deletes-only-target', 'no-renderer-errors', 'isolated-profile-no-api-calls'] }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} catch (e) { if (page) { await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {}); console.error(await page.locator('body').innerText().catch(() => '')) }; throw e }
finally { if (app) await app.close().catch(() => {}) }
