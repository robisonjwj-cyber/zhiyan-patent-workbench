import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

const require = createRequire(import.meta.url)
const root = resolve('.')
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-upgrade-'))
const output = resolve(process.env.ZHIYAN_SMOKE_OUTPUT || 'outputs/upgrade-smoke')
await mkdir(output, { recursive: true })
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }
delete env.ELECTRON_RUN_AS_NODE
delete env.ELECTRON_RENDERER_URL
const executablePath = process.env.ZHIYAN_SMOKE_EXE || require('electron')
let app, page, client
let clipboardSaved = false
const rendererErrors = []
const assertions = []
const screenshots = []
const specs = [
  { kind: 'flow', title: '分行流程验证', direction: 'DOWN', sourceFactIds: ['fact-0'], nodes: Array.from({ length: 12 }, (_, i) => ({ id: `n${i}`, label: `步骤${i + 1}：采集压力并记录处理状态`, shape: i === 0 || i === 11 ? 'startEnd' : 'process', sourceFactIds: ['fact-0'] })), edges: Array.from({ length: 11 }, (_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` })) },
  { kind: 'apparatus', title: '装置部件验证', direction: 'RIGHT', sourceFactIds: ['fact-0'], nodes: [{ id: 'pump', label: '进料泵', shape: 'pump' }, { id: 'reactor', label: '反应器', shape: 'reactor' }, { id: 'filter', label: '过滤单元', shape: 'filter' }, { id: 'collector', label: '收集器', shape: 'collector' }], edges: [{ id: 'a', source: 'pump', target: 'reactor' }, { id: 'b', source: 'reactor', target: 'filter' }, { id: 'c', source: 'filter', target: 'collector' }] },
  { kind: 'chemical', title: '明确SMILES结构验证', smiles: 'CC(=O)Oc1ccccc1C(=O)O', sourceFactIds: ['fact-2'] },
  { kind: 'chart', title: '输入数值保真验证', xLabel: '测试输入X', yLabel: '测试输入Y', sourceFactIds: ['fact-3'], series: [{ id: 'values', name: '手动测试数值', points: [{ x: -1.5, y: 2.25 }, { x: 0, y: 0 }, { x: 3.125, y: -0.0125 }, { x: 9.75, y: 4.5 }] }] }
]

async function launch() {
  app = await electron.launch({ executablePath, args: process.env.ZHIYAN_SMOKE_EXE ? [] : [root], env, timeout: 45000 })
  page = await app.firstWindow()
  page.setDefaultTimeout(20000)
  page.on('pageerror', error => rendererErrors.push(error.message))
  // Block all renderer HTTP requests: this smoke exercises local files and local IPC only.
  await page.route(/^https?:\/\//, route => route.abort())
  await page.getByRole('heading', { name: '我的专利项目', exact: true }).waitFor()
  assert.equal(await app.evaluate(({ app }) => app.getPath('userData')), profile)
}

async function screenshot(name) {
  await page.screenshot({ path: join(output, name), scale: 'css', mask: [page.getByLabel('MCP客户端配置')] })
  screenshots.push(name)
}

async function waitFile(path) {
  const until = Date.now() + 30000
  while (Date.now() < until) {
    if ((await stat(path).catch(() => null))?.size) return await readFile(path)
    await new Promise(resolve => setTimeout(resolve, 120))
  }
  throw new Error('Export file was not written: ' + path)
}

async function diskProject(id) { return JSON.parse(await readFile(join(profile, 'projects', id + '.json'), 'utf8')) }
async function saved(id, check) {
  const until = Date.now() + 15000
  while (Date.now() < until) {
    const project = await diskProject(id)
    if (check(project)) return project
    await new Promise(resolve => setTimeout(resolve, 120))
  }
  throw new Error('Expected project state was not persisted')
}
async function chooseSave(path) {
  await app.evaluate(({ dialog }, destination) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: destination }) }, path)
}

async function snapshotClipboard() {
  await app.evaluate(async ({ clipboard, ClipboardItem }) => {
    // Keep user clipboard contents inside the Electron main-process memory only.
    const snapshots = []
    for (const item of await clipboard.read()) {
      const entries = []
      for (const type of item.types) {
        const value = await item.getType(type)
        entries.push([type, value instanceof Blob ? new Blob([await value.arrayBuffer()], { type: value.type }) : { ...value }])
      }
      snapshots.push(entries)
    }
    globalThis.__upgradeClipboard = { snapshots, items: snapshots.map(entries => new ClipboardItem(Object.fromEntries(entries))) }
  })
  clipboardSaved = true
}

async function restoreClipboard() {
  if (!clipboardSaved || !app) return
  const restored = await app.evaluate(async ({ clipboard }) => {
    const saved = globalThis.__upgradeClipboard
    if (!saved) return false
    if (saved.items.length) await clipboard.write(saved.items)
    else clipboard.clear()
    const restoredItems = await clipboard.read()
    let same = restoredItems.length === saved.snapshots.length
    for (let index = 0; index < saved.snapshots.length; index++) {
      const item = restoredItems[index]
      for (const [type, original] of saved.snapshots[index]) {
        if (!item?.types.includes(type)) { same = false; continue }
        const current = await item.getType(type)
        if (original instanceof Blob) same &&= current instanceof Blob && Buffer.from(await original.arrayBuffer()).equals(Buffer.from(await current.arrayBuffer()))
        else same &&= JSON.stringify(original) === JSON.stringify(current)
      }
    }
    delete globalThis.__upgradeClipboard
    return same
  })
  clipboardSaved = false
  assert.equal(restored, true, 'Original clipboard formats did not round-trip')
}

let projectId
let originalFacts
try {
  await launch()
  const seeded = await page.evaluate(async definitions => {
    const p = await window.desktop.createProject('0.3集成验证：356条事实与四类附图', '压力传感器采集压力。SMILES: CC(=O)Oc1ccccc1C(=O)O。所用数值仅为手动测试输入。')
    p.documents = [{ id: 'source', name: '验证原始材料.txt', text: '材料在80℃处理。压力传感器采集压力。', hash: 'smoke-source-hash', importedAt: new Date().toISOString(), included: true, role: 'own' }]
    p.facts = Array.from({ length: 356 }, (_, i) => ({ id: `fact-${i}`, text: i === 1 ? '材料在90℃处理。' : `验证事实${i + 1}：压力传感器采集压力。`, sourceId: 'source', quote: i === 1 ? '材料在80℃处理。' : '压力传感器采集压力。', confirmed: false, verification: i === 1 ? 'unmatched' : 'matched', segmentId: `segment-${i}`, sourceRole: 'own', page: 1, ...(i === 1 ? { issue: '测试保留：数值与原文不一致' } : {}) }))
    p.extractionIssues = [{ id: 'issue', text: p.facts[1].text, quote: p.facts[1].quote, sourceId: 'source', reason: p.facts[1].issue, createdAt: new Date().toISOString() }]
    p.drafts = { claims: '1. 一种验证装置，包括压力传感器与控制器。', specification: '## 技术领域\n本文件仅用于程序验证。\n## 附图说明\n图1为分行流程图。图2为装置图。图3为明确输入的化学结构。图4为手动测试数值曲线。', abstract: '本文件用于检查附图保存与导出，不代表真实实验结果。' }
    for (const definition of definitions) p.figures.push(await window.desktop.renderFigure(definition))
    p.figures.forEach((figure, index) => { figure.abstractFigure = index === 0 })
    const saved = await window.desktop.saveProject(p)
    const loaded = await window.desktop.loadProject(p.id)
    return { id: saved.id, facts: loaded.facts, specs: loaded.figures.map(f => f.spec), figures: loaded.figures.map(f => ({ id: f.id, title: f.title, width: f.width, height: f.height, spec: f.spec })) }
  }, specs)
  projectId = seeded.id; originalFacts = seeded.facts
  assert.equal(seeded.figures.length, 4)
  seeded.figures.forEach((figure, index) => { assert.equal(figure.spec.kind, specs[index].kind); assert(figure.width >= 400 && figure.height >= 400); assert.equal(figure.spec.sourceFactIds[0], specs[index].sourceFactIds[0]) })
  assert.deepEqual(seeded.specs[2], specs[2]); assert.deepEqual(seeded.specs[3], specs[3])
  assert(seeded.specs[0].nodes.every(node => Number.isFinite(node.position?.x) && Number.isFinite(node.position?.y)))
  assertions.push('four-real-render-ipc', 'saved-spec-source-and-chart-numeric-identity', 'flow-automatic-node-layout')

  await page.reload()
  await page.locator('.project-card-open').filter({ hasText: '0.3集成验证' }).click()
  await page.getByRole('navigation').getByRole('button', { name: '技术资料', exact: true }).click()
  await page.getByRole('button', { name: '全部确认', exact: true }).click()
  let dialog = page.getByRole('dialog')
  assert.match(await dialog.innerText(), /356 条/)
  assert.match(await dialog.innerText(), /异常\s*1 条/)
  assert.equal((await diskProject(projectId)).facts.filter(f => f.confirmed).length, 0)
  await screenshot('01-batch-preview.png')
  await dialog.getByRole('button', { name: '确认执行', exact: true }).click()
  const allConfirmed = await saved(projectId, p => p.facts.every(f => f.confirmed))
  assert.deepEqual(allConfirmed.facts.map(f => ({ ...f, confirmed: false })), originalFacts)
  assert.equal(allConfirmed.extractionIssues.length, 1)

  await page.getByLabel('事实编号范围').fill('1,357')
  await page.getByRole('button', { name: '取消所选确认', exact: true }).click()
  await page.getByRole('alert').filter({ hasText: '编号须在' }).waitFor()
  assert.equal((await diskProject(projectId)).facts.filter(f => f.confirmed).length, 356)
  await page.getByLabel('事实编号范围').fill('1,3,8-20')
  await page.getByRole('button', { name: '取消所选确认', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认执行', exact: true }).click()
  await saved(projectId, p => p.facts.filter(f => f.confirmed).length === 341)
  await page.getByRole('button', { name: '确认所选', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认执行', exact: true }).click()
  await saved(projectId, p => p.facts.every(f => f.confirmed))
  await page.getByRole('button', { name: '取消全部确认', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认执行', exact: true }).click()
  await saved(projectId, p => p.facts.every(f => !f.confirmed))
  await page.getByRole('button', { name: '确认所选', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: '确认执行', exact: true }).click()
  const finalFacts = await saved(projectId, p => p.facts.filter(f => f.confirmed).length === 15)
  assert.equal(finalFacts.facts[1].verification, 'unmatched')
  assert.equal(finalFacts.facts[1].issue, originalFacts[1].issue)
  assertions.push('356-fact-all-confirm-persistence', 'invalid-range-zero-mutation', 'range-confirm-and-unconfirm', 'all-unconfirm', 'unmatched-issue-source-quote-preserved')
  await screenshot('02-batch-persisted.png')

  await snapshotClipboard()
  await page.getByRole('button', { name: '本机 MCP 接入', exact: true }).click()
  if (!(await page.getByLabel('启用本机MCP').isChecked())) await page.getByLabel('启用本机MCP').click()
  await page.getByLabel('MCP客户端配置').waitFor()
  for (const type of ['codex', 'workbuddy']) {
    await page.getByLabel('MCP客户端类型').selectOption(type)
    const config = await page.getByLabel('MCP客户端配置').inputValue()
    assert(config.length > 50)
    await page.getByRole('button', { name: '复制接入配置', exact: true }).click()
    await page.getByRole('status').filter({ hasText: '配置已复制' }).waitFor()
    const copied = await app.evaluate(({ clipboard }) => clipboard.readText())
    assert.equal(copied === config, true, 'Native clipboard differed from the displayed client configuration')
    if (type === 'codex') assert(config.startsWith('[mcp_servers.patent-workbench-local]'), 'Codex configuration has an invalid section')
    else assert.equal(JSON.parse(config).mcpServers['patent-workbench-local'].type, 'streamableHttp')
  }
  await screenshot('03-mcp-copy-redacted.png')
  const status = await page.evaluate(() => window.desktop.getMcpStatus())
  client = new Client({ name: 'isolated-upgrade-smoke', version: '0.3.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(status.endpoint), { requestInit: { headers: { Authorization: 'Bearer ' + status.token } } }))
  assert((await client.listTools()).tools.some(tool => tool.name === 'list_projects'))
  const projects = await client.callTool({ name: 'list_projects', arguments: {} })
  assert(JSON.stringify(projects).includes(projectId))
  await client.close(); client = undefined
  await restoreClipboard()
  assertions.push('codex-native-clipboard-exact', 'workbuddy-native-clipboard-exact', 'clipboard-original-formats-restored', 'official-mcp-client-list-and-call')
  await page.getByRole('dialog').getByRole('button', { name: '关闭', exact: true }).click()

  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click()
  await page.locator('.editor-tabs').getByRole('button', { name: /^附图/ }).click()
  const cards = page.locator('.figure-card')
  await cards.first().waitFor()
  assert.equal(await cards.count(), 4)
  await cards.first().getByRole('button', { name: '编辑附图', exact: true }).click()
  await page.getByRole('dialog', { name: '附图编辑器' }).waitFor()
  await page.getByLabel('附图名称', { exact: true }).fill('分行流程验证·修订')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.getByRole('dialog', { name: '附图编辑器' }).waitFor({ state: 'hidden' })
  const edited = await saved(projectId, p => p.figures[0].title === '分行流程验证·修订')
  assert.equal(edited.figures[0].id, seeded.figures[0].id)
  assert.deepEqual({ ...edited.figures[0].spec, title: seeded.specs[0].title }, seeded.specs[0])
  await screenshot('04-four-figure-gallery.png')
  await cards.nth(2).scrollIntoViewIfNeeded()
  await screenshot('04b-chemical-chart-gallery.png')
  assertions.push('actual-gallery-edit-keeps-figure-id-and-source-spec')

  for (let index = 0; index < 4; index++) {
    for (const format of ['svg', 'json', 'pdf', 'png']) {
      const destination = join(output, `figure-${index + 1}-${specs[index].kind}.${format}`)
      await chooseSave(destination)
      await cards.nth(index).getByRole('button', { name: format === 'json' ? '可编辑源' : format.toUpperCase(), exact: true }).click()
      const contents = await waitFile(destination)
      if (format === 'json') assert.deepEqual(JSON.parse(contents.toString('utf8')), edited.figures[index].spec)
      if (format === 'svg') { assert.match(contents.toString('utf8'), /<svg\b/); assert(!/<script\b/i.test(contents.toString('utf8'))) }
      if (format === 'pdf') { assert.equal(contents.subarray(0, 5).toString(), '%PDF-'); assert(contents.length > 1000) }
      if (format === 'png') assert.equal(contents.subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
    }
  }
  assertions.push('four-types-ui-svg-json-pdf-png-exports')
  const wordPath = join(output, 'four-figures.docx')
  await chooseSave(wordPath)
  await page.getByRole('button', { name: '导出 Word', exact: true }).click()
  const zip = await JSZip.loadAsync(await waitFile(wordPath))
  const document = await zip.file('word/document.xml').async('string')
  const pages = document.split(/<w:br\s+w:type="page"\s*\/>/)
  const figurePages = pages.filter(section => section.includes('说明书附图'))
  assert.equal(figurePages.length, 4)
  for (let i = 0; i < figurePages.length; i++) {
    assert.equal((figurePages[i].match(/<wp:docPr\b/g) || []).length, 1)
    assert(figurePages[i].includes(`图${i + 1} ${edited.figures[i].title}`))
  }
  assertions.push('word-four-figures-separate-page-breaks')

  await app.close(); app = undefined
  await launch()
  await page.locator('.project-card-open').filter({ hasText: '0.3集成验证' }).click()
  const reopened = await page.evaluate(id => window.desktop.loadProject(id), projectId)
  assert.deepEqual(reopened.facts, finalFacts.facts)
  assert.deepEqual(reopened.figures.map(f => f.spec), edited.figures.map(f => f.spec))
  assert.equal(reopened.facts.filter(f => f.confirmed).length, 15)
  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click()
  await page.locator('.editor-tabs').getByRole('button', { name: /^附图/ }).click()
  await screenshot('05-restart-persistence.png')
  assert.deepEqual(rendererErrors, [])
  assertions.push('restart-facts-and-four-figure-spec-persistence', 'no-renderer-errors', 'isolated-profile-no-model-api')
  const result = { ok: true, executable: executablePath, profile, projectId, assertions, screenshots, output }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2))
  console.log(JSON.stringify(result, null, 2))
} catch (error) {
  if (page) await screenshot('failure.png').catch(() => {})
  // Never dump the page body or MCP config: a failure may occur with credentials visible.
  await writeFile(join(output, 'result.json'), JSON.stringify({ ok: false, profile, projectId, assertions, screenshots, error: error.message }, null, 2))
  throw error
} finally {
  await client?.close().catch(() => {})
  if (clipboardSaved) await restoreClipboard()
  if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) }
}
