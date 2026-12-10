import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { Document, Packer, Paragraph } from 'docx'
const require = createRequire(import.meta.url)
const root = resolve('.')
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-smoke-'))
const output = resolve('outputs/desktop-smoke'); await mkdir(output, { recursive: true })
const docxPath = join(output, 'smoke-export.docx'); const backupPath = join(output, 'smoke-backup.json')
const imports = join(output, 'technical-note.txt')
await writeFile(imports, '压力传感器采集管道压力。控制器根据预设压力阈值调整阀门开度。未提供实测数据。', 'utf8')
const wordInput = join(output, 'source.docx'); const pdfInput = join(output, 'reference.pdf')
await writeFile(wordInput, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('控制器接收压力传感器采集的管道压力。')] }] })))
const pdfStream = 'BT /F1 16 Tf 50 750 Td (Pressure sensor control) Tj ET'
const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${pdfStream.length} >>\nstream\n${pdfStream}\nendstream`]
let pdf = '%PDF-1.4\n'; const offsets = []
objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
const xref = Buffer.byteLength(pdf)
pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
await writeFile(pdfInput, pdf)
const server = createServer(async (req, res) => {
  let raw = ''; for await (const chunk of req) raw += chunk
  const request = JSON.parse(raw); const prompt = request.messages?.at(-1)?.content || request.input
  let text = '连接成功'
  if (prompt.includes('[STAGE:extraction]')) {
    const segment = JSON.parse(prompt.split('[SEGMENTS]\n')[1])[0]
    text = JSON.stringify({ facts: [{ text: '压力传感器采集管道压力。', segmentId: segment.id, quote: '压力传感器采集管道压力' }, { text: '控制器根据预设压力阈值调整阀门开度。', segmentId: segment.id, quote: '控制器根据预设压力阈值调整阀门开度' }] })
  } else if (prompt.includes('[STAGE:claims]')) text = '1. 一种压力控制装置，其特征在于，包括压力传感器及控制器，所述压力传感器采集管道压力，所述控制器根据预设压力阈值调整阀门开度。\n\n2. 根据权利要求1所述的装置，其特征在于，所述控制器接收所述压力传感器的采集信号。'
  else if (prompt.includes('[STAGE:specification]')) text = '## 技术领域\n本发明涉及压力控制。\n\n## 背景技术\n【待补充：核验的现有技术】\n\n## 发明内容\n压力传感器采集管道压力，控制器根据预设压力阈值调整阀门开度。\n\n## 附图说明\n图1为方法流程图。\n\n## 具体实施方式\n控制器接收管道压力，并根据预设阈值调整阀门开度。'
  else if (prompt.includes('[STAGE:abstract]')) text = '本发明公开一种压力控制装置，包括采集管道压力的压力传感器及根据预设压力阈值调整阀门开度的控制器。'
  res.writeHead(200, { 'Content-Type': 'text/event-stream' })
  for (let i = 0; i < text.length; i += 11) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 11) } }] })}\n\n`)
  res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":80}}\n\ndata: [DONE]\n\n')
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE
let app
let page
const errors = []
const executablePath = process.env.ZHIYAN_SMOKE_EXE || require('electron')
const launch = async () => {
  app = await electron.launch({ executablePath, args: process.env.ZHIYAN_SMOKE_EXE ? [] : [root], env, timeout: 30000 })
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message)); await page.waitForLoadState('domcontentloaded')
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor({ timeout: 15000 })
}
try {
  await launch()
  await page.screenshot({ path: join(output, '01-home.png') })
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  await page.getByLabel('项目名称', { exact: true }).fill('压力调节装置 · 验证项目')
  await page.getByLabel('初始技术构思').fill('压力传感器采集管道压力，控制器根据预设压力阈值调整阀门开度。')
  await page.getByRole('button', { name: '创建项目', exact: true }).click()
  await page.getByRole('heading', { name: '压力调节装置 · 验证项目', exact: true }).waitFor()
  await page.getByRole('button', { name: '模型与 API 设置', exact: true }).click()
  await page.getByLabel('API地址').fill(baseUrl)
  await page.getByLabel('接口协议').selectOption('chat')
  await page.getByLabel('模型名称').fill('local-test-model')
  await page.getByLabel('API密钥').fill('smoke-test-secret')
  await page.getByRole('button', { name: '保存并测试', exact: true }).click()
  await page.getByText('连接正常：连接成功', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '技术资料', exact: true }).click()
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [imports, pdfInput, wordInput])
  await page.getByRole('button', { name: '导入资料', exact: true }).click()
  await page.getByText('technical-note.txt', { exact: true }).waitFor()
  await page.getByText('reference.pdf', { exact: true }).waitFor()
  await page.getByText('source.docx', { exact: true }).waitFor()
  await page.getByRole('button', { name: 'AI 提取事实', exact: true }).click()
  await page.getByLabel('确认事实1', { exact: true }).waitFor({ timeout: 15000 })
  await page.getByLabel('确认事实1', { exact: true }).click(); await page.getByLabel('确认事实2', { exact: true }).click()
  await page.screenshot({ path: join(output, '02-facts.png') })
  await page.getByRole('button', { name: '申请文件', exact: true }).click()
  await page.getByRole('button', { name: '生成草稿', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="权利要求书编辑器"]')?.value.includes('压力控制装置'))
  await page.locator('.editor-tabs').getByRole('button', { name: '附图', exact: false }).filter({ hasText: '附图' }).first().click()
  await page.getByRole('button', { name: '制作附图', exact: true }).click()
  await page.getByLabel('附图名称', { exact: true }).fill('方法流程图')
  await page.locator('.react-flow__node').first().click()
  await page.getByLabel('节点文字', { exact: true }).fill('采集压力并调节阀门')
  await page.getByRole('button', { name: '保存附图', exact: true }).click()
  await page.getByAltText('图1 方法流程图').waitFor()
  await page.getByRole('button', { name: '说明书', exact: true }).click()
  await page.getByRole('button', { name: '生成草稿', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="说明书编辑器"]')?.value.includes('具体实施方式'))
  await page.getByRole('button', { name: '说明书摘要', exact: true }).click()
  await page.getByRole('button', { name: '生成草稿', exact: true }).click()
  await page.waitForFunction(() => document.querySelector('textarea[aria-label="说明书摘要编辑器"]')?.value.includes('公开一种压力控制装置'))
  await page.getByLabel('说明书摘要编辑器').fill('人工修订：本发明公开一种压力控制装置，利用压力传感器采集管道压力，并由控制器根据预设阈值调整阀门开度。')
  await page.getByText('已保存到本机', { exact: true }).waitFor()
  await page.screenshot({ path: join(output, '03-editor.png') })
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, docxPath)
  await page.getByRole('button', { name: '导出 Word', exact: true }).click()
  await page.getByRole('status').filter({ hasText: 'Word 已导出' }).waitFor()
  const zip = await JSZip.loadAsync(await readFile(docxPath)); const xml = await zip.file('word/document.xml').async('string')
  assert(xml.includes('人工修订')); assert(xml.includes('压力控制装置')); assert(Object.keys(zip.files).some(p => p.startsWith('word/media/')))
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, backupPath)
  await page.getByRole('button', { name: '备份项目', exact: true }).click()
  await page.getByRole('status').filter({ hasText: '项目备份已导出' }).waitFor()
  const backup = await readFile(backupPath, 'utf8'); assert(!backup.includes('smoke-test-secret'))
  const settingsText = await readFile(join(profile, 'settings.json'), 'utf8'); assert(!settingsText.includes('smoke-test-secret'))
  await page.getByRole('button', { name: '质量检查', exact: true }).click(); await page.screenshot({ path: join(output, '04-review.png') })
  await app.close(); app = undefined
  await launch()
  await page.locator('.project-card-open').filter({ hasText: '压力调节装置 · 验证项目' }).click()
  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click(); await page.getByRole('button', { name: '说明书摘要', exact: true }).click()
  assert((await page.getByLabel('说明书摘要编辑器').inputValue()).includes('人工修订'))
  await app.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('projects:save')
    ipcMain.removeHandler('projects:save')
    ipcMain.handle('projects:save', async (...args) => { await new Promise(r => setTimeout(r, 600)); return original(...args) })
  })
  await page.getByLabel('说明书摘要编辑器').fill('保存竞争测试：这段最新正文必须保留。')
  await page.getByRole('button', { name: '全部项目', exact: false }).click()
  assert.notEqual(await page.getByLabel('说明书摘要编辑器').getAttribute('readonly'), null)
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor()
  await page.locator('.project-card-open').filter({ hasText: '压力调节装置 · 验证项目' }).click()
  await page.getByRole('navigation').getByRole('button', { name: '申请文件', exact: true }).click()
  await page.getByRole('button', { name: '说明书摘要', exact: true }).click()
  assert.equal(await page.getByLabel('说明书摘要编辑器').inputValue(), '保存竞争测试：这段最新正文必须保留。')
  assert.equal(errors.length, 0, errors.join('\n'))
  const result = { ok: true, executable: executablePath, profile, screenshots: await readdir(output), assertions: ['project-create', 'encrypted-key', 'api-test', 'text-pdf-docx-import', 'source-linked-facts', 'fact-confirmation', 'three-drafts', 'deterministic-flow', 'editable-docx-with-image', 'secret-free-backup', 'restart-persistence', 'save-race-lock', 'no-renderer-errors'] }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} catch (e) { if (page) { console.error('PAGE:', await page.locator('body').innerText().catch(() => '')); await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {}) } throw e }
finally { if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) } server.closeAllConnections(); await new Promise(r => server.close(r)) }
