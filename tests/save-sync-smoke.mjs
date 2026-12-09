import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-sync-smoke-'))
const output = resolve('outputs/save-sync-smoke'); await mkdir(output, { recursive: true })
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
const executablePath = process.env.ZHIYAN_SMOKE_EXE || require('electron')
let app; let page; const errors = []
async function until(check, label) {
  const end = Date.now() + 10000
  while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 30)) }
  throw new Error('Timed out: ' + label)
}
try {
  app = await electron.launch({ executablePath, args: process.env.ZHIYAN_SMOKE_EXE ? [] : [resolve('.')], env })
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message))
  await page.getByRole('heading', { name: '我的专利项目', exact: true }).waitFor()
  let record = await page.evaluate(() => window.desktop.createProject('后台刷新竞态验证', '最初版本'))
  await page.locator('.project-card-open').filter({ hasText: '后台刷新竞态验证' }).evaluate(button => button.click())
  await page.getByRole('heading', { name: '后台刷新竞态验证', exact: true }).waitFor()
  record = await page.evaluate(id => window.desktop.loadProject(id), record.id)
  await page.evaluate(() => { window.__syncEvents = []; window.desktop.onProjectChanged(id => window.__syncEvents.push(id)) })
  await app.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('projects:load')
    ipcMain.__syncHeld = []; ipcMain.__syncCapture = true
    ipcMain.removeHandler('projects:load')
    ipcMain.handle('projects:load', async (...args) => {
      const snapshot = await original(...args)
      return ipcMain.__syncCapture ? new Promise(resolve => ipcMain.__syncHeld.push({ resolve, snapshot })) : snapshot
    })
  })
  const change = async text => { await new Promise(r => setTimeout(r, 3)); record = await page.evaluate(p => window.desktop.saveProject(p), { ...record, brief: text }) }
  const notify = async count => {
    await app.evaluate(({ BrowserWindow }, id) => BrowserWindow.getAllWindows()[0].webContents.send('projects:changed', id), record.id)
    await until(() => page.evaluate(count => window.__syncEvents.length >= count, count), 'project change event reaches preload')
    await until(() => app.evaluate(({ ipcMain }, count) => ipcMain.__syncHeld.length >= count, count), 'capture asynchronous project read')
  }
  const release = index => app.evaluate(({ ipcMain }, index) => { const item = ipcMain.__syncHeld[index]; item.resolve(item.snapshot) }, index)
  const brief = page.getByLabel('技术构思', { exact: true })
  // Same overlap as repeated stage notifications / polling, without user edits.
  await change('后台阶段一'); await notify(1)
  await change('后台阶段二'); await notify(2)
  await release(0); await new Promise(r => setTimeout(r, 60)); await release(1)
  await until(async () => (await brief.inputValue()) === '后台阶段二' || await page.getByRole('alert').count(), 'two ordered refreshes settle')
  assert.equal(await page.getByRole('alert').count(), 0, 'Background refreshes alone must not be classified as user editing conflicts')
  assert.equal(await brief.inputValue(), '后台阶段二')
  // A delayed older read must never replace a newer displayed snapshot.
  await change('后台较旧版本'); await notify(3)
  await change('后台最新版本'); await notify(4)
  await release(3); await until(async () => (await brief.inputValue()) === '后台最新版本', 'newest background snapshot applied')
  await release(2); await new Promise(r => setTimeout(r, 100))
  assert.equal(await brief.inputValue(), '后台最新版本'); assert.equal(await page.getByRole('alert').count(), 0)
  await page.screenshot({ path: join(output, '01-background-refresh-no-conflict.png') })
  // A pre-save read must not roll back a newer successful user save.
  await notify(5)
  await brief.fill('用户已成功保存的新修订')
  await until(async () => JSON.parse(await readFile(join(profile, 'projects', record.id + '.json'), 'utf8')).brief === '用户已成功保存的新修订', 'local autosave reaches disk')
  await page.getByText('已保存到本机', { exact: true }).waitFor()
  record = JSON.parse(await readFile(join(profile, 'projects', record.id + '.json'), 'utf8'))
  await release(4); await new Promise(r => setTimeout(r, 100))
  assert.equal(await brief.inputValue(), '用户已成功保存的新修订'); assert.equal(await page.getByRole('alert').count(), 0)
  // Actual unsaved user edits still require protection against an external write.
  await brief.fill('用户尚未保存的修订内容')
  await change('其他调用已写入磁盘的版本'); await notify(6); await release(5)
  await page.locator('.conflict-banner').waitFor()
  assert.equal(await brief.inputValue(), '用户尚未保存的修订内容')
  await app.evaluate(({ ipcMain }) => { ipcMain.__syncCapture = false })
  assert.equal((await page.evaluate(id => window.desktop.loadProject(id), record.id)).brief, '其他调用已写入磁盘的版本')
  await page.screenshot({ path: join(output, '02-real-conflict-keeps-local-edit.png') })
  await page.getByRole('button', { name: '载入最新项目', exact: true }).click()
  await page.locator('.conflict-banner').waitFor({ state: 'hidden' })
  assert.equal(await brief.inputValue(), '其他调用已写入磁盘的版本')
  assert.equal(await page.getByRole('alert').count(), 0, 'Resolved conflict must not leave a stale error toast')
  assert.equal(errors.length, 0, errors.join('\n'))
  const result = { ok: true, executablePath, profile, assertions: ['overlapping-background-refreshes-no-false-conflict', 'late-older-response-does-not-roll-back-ui', 'late-pre-save-read-keeps-newly-saved-user-edit', 'real-unsaved-edit-conflict-still-blocks-autosave', 'local-edit-preserved', 'external-disk-version-preserved', 'conflict-resolution-clears-obsolete-toast', 'no-renderer-errors', 'no-real-user-data-or-api'] }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} catch (e) { if (page) await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {}); throw e }
finally { if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) } }
