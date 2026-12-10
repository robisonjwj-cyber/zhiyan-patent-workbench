import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-ui-performance-'))
const baseline = !!process.env.ZHIYAN_PERF_BASELINE
const output = resolve(baseline ? 'outputs/performance-before' : 'outputs/performance-after'); await mkdir(output, { recursive: true })
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
let app, page
const errors = [], timings = {}
try {
  app = await electron.launch({ executablePath: process.env.ZHIYAN_SMOKE_EXE || require('electron'), args: process.env.ZHIYAN_SMOKE_EXE ? [] : [resolve('.')], env })
  page = await app.firstWindow(); page.setDefaultTimeout(45000); page.on('pageerror', e => errors.push(e.message))
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor()
  await page.evaluate(async () => {
    const quote = '在80℃下进行光催化反应，产物通过过滤收集。SMILES: CCO。'
    const text = ('性能专用材料。' + quote).repeat(1500).slice(0, 55703)
    const p = await window.desktop.createProject('性能回归：356条事实', '')
    p.documents = [{ id: 'large-source', name: '性能验证.txt', text, hash: 'perf-only', importedAt: new Date().toISOString(), included: true, role: 'own' }]
    p.facts = Array.from({ length: 356 }, (_, i) => ({ id: 'fact-' + i, text: quote, quote, sourceId: 'large-source', confirmed: false, verification: 'matched' }))
    await window.desktop.saveProject(p)
  })
  await page.reload(); await page.locator('.project-card-open').waitFor()
  let start = performance.now()
  await page.locator('.project-card-open').click(); await page.getByRole('heading', { name: '性能回归：356条事实', exact: true }).waitFor()
  timings.openProjectMs = Math.round(performance.now() - start)
  start = performance.now()
  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click(); await page.getByLabel('权利要求书编辑器').waitFor()
  timings.switchPageMs = Math.round(performance.now() - start)
  start = performance.now()
  await page.getByLabel('权利要求书编辑器').fill('1. 一种光催化方法，其特征在于，在80℃下反应。')
  await page.waitForFunction(() => document.querySelector('[aria-label="权利要求书编辑器"]')?.value.includes('80℃'))
  timings.fillDraftMs = Math.round(performance.now() - start)
  if (!baseline) {
    assert(timings.openProjectMs < 1500, 'Opening project should not block for seconds')
    assert(timings.switchPageMs < 1000, 'Page navigation should not repeat the full evidence scan')
    assert(timings.fillDraftMs < 1000, 'Typing should not repeat the full evidence scan')
    await page.getByRole('navigation').getByRole('button', { name: '附图工作台', exact: true }).click()
    await page.getByRole('button', { name: '制作附图', exact: true }).click()
    for (const name of ['流程图', '装置图', '化学结构', '数据曲线']) await page.getByRole('dialog', { name: '附图编辑器' }).getByRole('button', { name, exact: true }).waitFor()
    await page.getByRole('dialog', { name: '附图编辑器' }).screenshot({ path: join(output, 'figure-types-visible.png') })
    await page.getByRole('button', { name: '关闭附图编辑器', exact: true }).click()
    await page.getByText('已保存到本机', { exact: true }).waitFor()
  }
  assert.deepEqual(errors, [])
  await writeFile(join(output, 'result.json'), JSON.stringify({ ok: true, baseline, timings, errors }, null, 2)); console.log(JSON.stringify({ baseline, timings, errors }))
} finally { await app?.close() }
