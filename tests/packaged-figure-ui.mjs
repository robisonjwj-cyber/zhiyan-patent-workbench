import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-packaged-figures-'))
const output = resolve('outputs/packaged-figure-ui'); await mkdir(output, { recursive: true })
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
let app, page
const errors = [], requests = [], checks = []
try {
  app = await electron.launch({ executablePath: process.env.ZHIYAN_SMOKE_EXE || require('electron'), args: process.env.ZHIYAN_SMOKE_EXE ? [] : [resolve('.')], env })
  page = await app.firstWindow()
  page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (/^https?:/.test(r.url())) requests.push(r.url()) })
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor()
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  await page.getByLabel('项目名称', { exact: true }).fill('附图本地依赖验证')
  await page.getByRole('button', { name: '创建项目', exact: true }).click()
  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click()
  await page.locator('.editor-tabs').getByRole('button', { name: /^附图/ }).click()
  await page.getByRole('button', { name: '制作附图', exact: true }).click()
  await page.getByRole('button', { name: '化学结构', exact: true }).click()
  await page.getByLabel('化学结构文本').fill('CCO')
  await page.getByRole('button', { name: '打开结构绘图器', exact: true }).click()
  await page.getByRole('button', { name: '采用结构', exact: true }).waitFor({ timeout: 60000 })
  await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent === '采用结构' && !b.disabled), null, { timeout: 60000 })
  const window = await app.browserWindow(page)
  await window.evaluate(async w => { const image = await w.webContents.capturePage(); globalThis.__figureCapture = image.toPNG() })
  const shot = await window.evaluate(() => globalThis.__figureCapture.toString('base64'))
  await writeFile(join(output, 'ketcher-local.png'), Buffer.from(shot, 'base64'))
  await page.getByRole('button', { name: '采用结构', exact: true }).click()
  await page.getByRole('dialog', { name: '本地化学结构绘图器' }).waitFor({ state: 'hidden' })
  assert((await page.getByLabel('化学结构文本').inputValue()).includes('M  END'))
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.getByRole('dialog', { name: '附图编辑器' }).waitFor({ state: 'hidden' })
  await page.getByText('已保存到本机', { exact: true }).waitFor()
  checks.push('file-protocol-Ketcher-local-worker-Indigo-WASM-MOL-adoption-RDKit-render-save')
  await page.getByRole('button', { name: '制作附图', exact: true }).click()
  await page.getByRole('button', { name: '数据曲线', exact: true }).click()
  await page.getByLabel('CSV数据').fill('时间,样品\n0,1.25\n0.001,3.5\n2,-4')
  await page.getByRole('button', { name: '导入全部序列', exact: true }).click()
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.getByRole('dialog', { name: '附图编辑器' }).waitFor({ state: 'hidden' })
  await page.getByText('已保存到本机', { exact: true }).waitFor()
  const project = await page.evaluate(async () => { const list = await window.desktop.listProjects(); return window.desktop.loadProject(list[0].id) })
  assert.equal(project.figures.length, 2)
  assert.equal(project.figures.filter(f => f.abstractFigure).length, 1)
  assert(project.figures[0].spec.molblock.includes('M  END'))
  assert(project.figures[0].svg.includes('bond-'))
  assert(project.figures[1].svg.includes('main-svg'))
  assert.deepEqual(project.figures[1].spec.series[0].points, [{ x: 0, y: 1.25 }, { x: 0.001, y: 3.5 }, { x: 2, y: -4 }])
  assert.deepEqual(errors, []); assert.deepEqual(requests, [])
  checks.push('file-protocol-Plotly-exact-points-and-images-save', 'single-abstract-figure', 'zero-renderer-errors', 'zero-network-model-or-CDN-requests')
  await writeFile(join(output, 'result.json'), JSON.stringify({ ok: true, profile, checks }, null, 2))
  console.log(JSON.stringify({ ok: true, checks }))
} catch (e) {
  await writeFile(join(output, 'failure.json'), JSON.stringify({ errors, requests, message: e.message, body: await page?.locator('body').innerText().catch(() => '') }, null, 2)); throw e
} finally { await app?.close() }
