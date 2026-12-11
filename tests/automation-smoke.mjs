import { _electron as electron } from 'playwright'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdtemp, mkdir, readFile, writeFile, readdir, stat, copyFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { Document, Packer, Paragraph } from 'docx'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'

// Every launch uses this isolated profile and every model request stays on loopback.
const require = createRequire(import.meta.url)
const root = resolve('.')
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-automation-smoke-'))
const output = resolve('outputs/automation-smoke'); await mkdir(output, { recursive: true })
const fixtures = join(profile, 'fixtures'); await mkdir(fixtures)
const fakeKey = 'automation-smoke-local-only-fake-key'
const requestBudget = 64000
const txt = join(fixtures, 'own-technical-note.txt')
const word = join(fixtures, 'own-disclosure.docx')
const pdfPath = join(fixtures, 'public-reference.pdf')
const dropped = join(fixtures, 'native-dropped-note.txt')
await writeFile(txt, '压力传感器采集管道压力。控制器根据预设压力阈值调整阀门开度。未提供实测数据。')
await writeFile(dropped, '用户自有补充披露：控制器接收压力反馈，随后输出阀门控制信号。')
await writeFile(word, await Packer.toBuffer(new Document({ sections: [{ children: [new Paragraph('自有技术披露：控制器根据传感器采集的压力调节阀门。')] }] })))
const pdfStream = 'BT /F1 16 Tf 50 750 Td (Published pressure sensor control reference) Tj ET'
const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${pdfStream.length} >>\nstream\n${pdfStream}\nendstream`]
let pdf = '%PDF-1.4\n'; const offsets = []
objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
const xref = Buffer.byteLength(pdf)
pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`
await writeFile(pdfPath, pdf)

const calls = []
let titleBatch = 0
let holdBackground = false
let backgroundReached = false
let releaseBackground = () => {}
let app, page, client
let normalRestarts = 0
const rendererErrors = []
const assertions = []
const serverErrors = []
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.headers.authorization, `Bearer ${fakeKey}`)
    if (req.method === 'GET' && req.url === '/v1/models') {
      res.setHeader('Content-Type', 'application/json')
      res.end(JSON.stringify({ data: [{ id: 'local-automation-model', max_output_tokens: 128000, context_window: 256000 }, { id: 'local-unknown-capability' }] })); return
    }
    assert.equal(req.url, '/v1/chat/completions')
    let raw = ''; for await (const chunk of req) raw += chunk
    const request = JSON.parse(raw)
    const prompt = request.messages?.at(-1)?.content || ''
    const stage = /\[STAGE:([^\]]+)\]/.exec(prompt)?.[1] || 'connection'
    calls.push({ stage, model: request.model, maxTokens: request.max_completion_tokens ?? request.max_tokens, systemMessage: request.messages?.[0]?.role === 'system' })
    let text = '连接成功'
    if (stage === 'extraction') {
      const segments = JSON.parse(prompt.split('[SEGMENTS]\n')[1].split('\n')[0])
      text = JSON.stringify({ facts: [...segments.map(s => ({ text: s.text, segmentId: s.id, sourceId: s.sourceId })), { text: '无来源效果提升999999倍', segmentId: segments[0].id, quote: '材料原文中不存在的999999 MPa' }] })
    } else if (stage === 'analysis' || stage === 'titles') {
      titleBatch++
      text = JSON.stringify({ titles: [{ title: `一种压力控制方法（第${titleBatch}批）`, rationale: '保护资料披露的反馈控制步骤。' }, { title: `一种阀门压力调节装置（第${titleBatch}批）`, rationale: '保护传感器与执行机构的关联。' }, { title: `一种管道反馈调节方法（第${titleBatch}批）`, rationale: '明确应用对象，具体阈值待补充。' }], innovation: { technicalField: '压力控制技术', problem: '调节管道压力', solution: '采集压力并根据反馈调整阀门开度', contribution: '【待确认：与现有技术差异及权属】', effects: ['【待验证：控制效果】'], steps: ['采集管道压力', '比较反馈压力与预设阈值', '调整阀门开度'], missingInfo: ['具体阈值与实测效果尚未提供'], sourceIds: [] } })
    } else if (stage === 'figurePlan') {
      const data = JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0]);
      text = JSON.stringify({ figures: [{ kind: 'flow', title: '压力反馈控制流程', sourceFactIds: data.facts.map(f => f.id), direction: 'DOWN', nodes: [{ id: 'a', label: '采集管道压力' }, { id: 'b', label: '调整阀门开度' }], edges: [{ id: 'ab', source: 'a', target: 'b' }] }] })
    } else if (stage === 'claims') {
      assert(!prompt.includes('无来源效果提升999999倍'), 'Unmatched extraction must not enter drafting evidence')
      text = '1. 一种压力控制方法，其特征在于，采集管道压力，并根据压力反馈调整阀门开度。\n\n2. 根据权利要求1所述的方法，其特征在于，控制器接收压力传感器的信号。'
    } else if (stage === 'technicalField') text = '本方案涉及管道压力控制技术。'
    else if (stage === 'background') text = '公开参考资料描述压力传感器控制。其公开日期及最接近现有技术仍需人工核验。'
    else if (stage === 'content') text = '采集压力，并由控制器根据压力反馈调整阀门开度。【待补充：具体阈值；待验证：控制效果】'
    else if (stage === 'figures') text = '图1为方法流程图，包括采集压力、比较反馈与调整阀门三个步骤。'
    else if (stage === 'embodiments') text = '控制器接收传感器信号并调整阀门。【待补充：阈值和实施条件】尚未开展性能实验。'
    else if (stage === 'abstract') text = '本发明公开一种压力控制方法，通过压力传感器采集管道压力，由控制器根据压力反馈调整阀门开度，用于管道压力调节。'
    else if (stage === 'clarify') text = JSON.stringify({questions:[]})
    else if (stage === 'review'||stage === 'verifyConsistency') text = JSON.stringify({sourceFindings:[],summary:'具体阈值和实测效果待补充；文献公开日期、权属和创造性待核验。',issues:[],corrections:{}})
    else if (stage === 'research') text = '联网初检未完成；请检索压力反馈控制、阀门调节及相关分类号。'
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    if (stage === 'background' && holdBackground) {
      backgroundReached = true
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '未完成的背景章节片段' } }] })}\n\n`)
      await new Promise(resolve => { releaseBackground = resolve; res.once('close', resolve) })
      if (res.destroyed) return
    }
    for (let i = 0; i < text.length; i += 73) res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text.slice(i, i + 73) } }] })}\n\n`)
    res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":120,"completion_tokens":80}}\n\ndata: [DONE]\n\n')
  } catch (e) { serverErrors.push(e.message); res.statusCode = 500; res.end('Local smoke fixture error') }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
const executable = process.env.ZHIYAN_SMOKE_EXE || require('electron')
async function launch() {
  app = await electron.launch({ executablePath: executable, args: process.env.ZHIYAN_SMOKE_EXE ? [] : [root], env, timeout: 30000 })
  page = await app.firstWindow(); page.on('pageerror', e => rendererErrors.push(e.message))
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor({ timeout: 15000 })
}
async function normalQuit() {
  // Exercise before-quit/service.shutdown/mcp.shutdown; never force app.exit on
  // the successful path. The finally block may force cleanup after a failure.
  const closing = app
  const child = closing.process()
  const closed = closing.waitForEvent('close', { timeout: 20000 })
  await closing.evaluate(({ app }) => { setTimeout(() => app.quit(), 25) })
  await closed
  await eventually(() => child.exitCode !== null, 'Electron process exits normally', 10000)
  assert.equal(child.exitCode, 0, 'Normal application quit must exit successfully')
  app = undefined; page = undefined
}
async function restart() { await normalQuit(); await launch(); normalRestarts++ }
async function openExisting(id) {
  const items = await page.evaluate(() => window.desktop.listProjects())
  const item = items.find(p => p.id === id); assert(item, 'Saved project must survive process restart')
  await page.locator('.project-card-open').filter({ hasText: item.name }).click()
  await page.getByRole('heading', { name: item.name, exact: true }).waitFor()
}
async function eventually(check, description, timeout = 30000) {
  const end = Date.now() + timeout
  while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 150)) }
  throw new Error('Timed out: ' + description)
}
async function project() { return page.evaluate(async () => { const items = await window.desktop.listProjects(); return window.desktop.loadProject(items[0].id) }) }
async function settled() { await eventually(async () => (await page.locator('.generation-bar').count()) === 0, 'GUI operation settles') }
async function saved() { await page.getByText('已保存到本机', { exact: true }).waitFor(); await settled() }
const nav = name => page.getByRole('navigation').getByRole('button', { name, exact: true })
async function tool(name, args = {}) {
  const result = await client.callTool({ name, arguments: args })
  assert(!result.isError, `${name}: ${JSON.stringify(result)}`)
  return JSON.parse(result.content.find(c => c.type === 'text').text)
}

try {
  await launch()
  assert.equal(await page.evaluate(() => window.desktop.getMcpStatus()).then(s => s.enabled), false)
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  await page.getByRole('button', { name: '创建项目', exact: true }).click()
  await page.getByRole('heading', { name: /未命名项目/ }).waitFor()
  let p = await project(); assert(!p.title); assert(p.name.includes('未命名')); assertions.push('untitled-project-without-required-formal-title')

  await page.getByRole('button', { name: '模型与 API 设置', exact: true }).click()
  assert.equal(await page.getByLabel('最大输出Token').inputValue(), '32768')
  await page.getByLabel('最大输出Token').fill(String(requestBudget))
  assert.equal(await page.getByLabel('请求超时秒数').inputValue(), '900')
  assert.equal(await page.getByLabel('最大输出Token').getAttribute('max'), '1048576')
  await page.getByLabel('API地址').fill(baseUrl); await page.getByLabel('接口协议').selectOption('chat')
  await page.getByLabel('模型名称').fill('local-automation-model'); await page.getByLabel('API密钥').fill(fakeKey)
  await page.getByRole('button', { name: '保存并测试', exact: true }).click()
  await page.getByText('连接正常：连接成功', { exact: true }).waitFor()
  assert.equal(calls.find(c => c.stage === 'connection').maxTokens, requestBudget, 'Connection test must not silently cut a reasoning model to512 tokens')
  await page.getByRole('button', { name: '读取模型列表', exact: true }).click()
  await page.locator('.model-list button').filter({ hasText: 'local-unknown-capability' }).waitFor()
  assert((await page.locator('.model-list button').filter({ hasText: 'local-unknown-capability' }).innerText()).includes('未知'))
  await page.locator('.model-list button').filter({ hasText: 'local-automation-model' }).click()
  assert.equal(await page.getByLabel('已知模型输出上限').inputValue(), '128000')
  await page.getByRole('button', { name: '保存配置', exact: true }).click()
  await page.getByText('配置已保存，密钥已加密存储', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  assertions.push('local-chat-model-and-catalog-metadata', 'unknown-capability-honest', 'token-and-timeout-defaults')

  await nav('技术资料').click()
  await app.evaluate(({ dialog }, files) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: files }) }, [txt, word, pdfPath, join(fixtures, 'missing.txt')])
  await page.getByRole('button', { name: '导入资料', exact: true }).click()
  await page.getByText('public-reference.pdf', { exact: true }).waitFor(); await settled()
  p = await project(); assert.equal(p.documents.length, 3)
  assert((await page.locator('.import-results').innerText()).includes('missing.txt'))
  await page.getByLabel('own-technical-note.txt来源类型').selectOption('own')
  await page.getByLabel('own-disclosure.docx来源类型').selectOption('own')
  await page.getByLabel('public-reference.pdf来源类型').selectOption('reference'); await saved()
  assertions.push('multi-file-pdf-docx-txt-import-with-partial-failure', 'editable-own-reference-source-roles')

  // CDP assigns a real disk-backed File to an input; DataTransfer preserves it through
  // the React drop handler, contextBridge, and Electron webUtils.getPathForFile.
  await page.evaluate(() => { const input = document.createElement('input'); input.type = 'file'; input.id = 'smoke-native-file'; input.hidden = true; document.body.append(input) })
  const cdp = await page.context().newCDPSession(page)
  const { root: domRoot } = await cdp.send('DOM.getDocument')
  const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: domRoot.nodeId, selector: '#smoke-native-file' })
  await cdp.send('DOM.setFileInputFiles', { nodeId, files: [dropped] })
  await page.evaluate(() => {
    const transfer = new DataTransfer(); transfer.items.add(document.querySelector('#smoke-native-file').files[0])
    document.querySelector('.material-drop-area').dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: transfer }))
  })
  await page.locator('.material-drop-area.dragging').waitFor()
  await page.screenshot({ path: join(output, '01-native-drop-highlight.png') })
  await page.evaluate(() => { const transfer = new DataTransfer(); transfer.items.add(document.querySelector('#smoke-native-file').files[0]); document.querySelector('.material-drop-area').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: transfer })) })
  await page.getByText('native-dropped-note.txt', { exact: true }).waitFor(); await settled()
  await page.getByLabel('native-dropped-note.txt来源类型').selectOption('own'); await saved()
  assert.equal((await project()).documents.length, 4)
  assertions.push('native-disk-backed-File-through-real-drop-handler-and-webUtils')

  await page.getByRole('button', { name: 'AI 提取事实', exact: true }).click(); await settled()
  p = await project(); assert(p.facts.some(f => f.verification === 'matched')); assert(p.facts.some(f => f.verification === 'unmatched')); assert(p.extractionIssues.length > 0); assert(p.facts.every(f => !f.confirmed))
  await page.locator('.extraction-issues').waitFor(); await page.screenshot({ path: join(output, '02-evidence-partial-success.png') })
  assertions.push('matched-facts-preserved-with-unmatched-issues', 'machine-facts-remain-unconfirmed')

  await nav('项目概览').click()
  await page.getByRole('button', { name: '推荐三个标题', exact: true }).click(); await settled()
  assert.equal(await page.locator('.title-candidates>button').count(), 3)
  const beforeTitles = (await project()).titleCandidates.map(c => c.title)
  await page.getByLabel('标题生成要求').fill('本轮强调控制方法，保留压力反馈术语')
  await page.getByRole('button', { name: '再推荐三个标题', exact: true }).click(); await settled()
  p = await project(); assert.equal(p.titleCandidates.length, 3); assert(p.titleHistory.length >= 2); assert.notDeepEqual(p.titleCandidates.map(c => c.title), beforeTitles)
  assert.equal(p.titleHistory[0].instructions, '本轮强调控制方法，保留压力反馈术语')
  await page.getByLabel('正式专利标题').fill('一种具有压力反馈的管道阀门控制方法'); await saved()
  assertions.push('exactly-three-title-candidates-and-regeneration-history', 'editable-independent-formal-title')

  // Seed an existing hand-written draft through the real editor, then pause at a
  // streamed section so both old revision retention and pending output are exercised.
  await nav('申请文件').click(); await page.getByLabel('权利要求书编辑器').fill('1. 旧版人工权利要求稿，应保留在历史版本中。'); await saved()
  await nav('项目概览').click(); await page.getByLabel('自动成稿要求').fill('保留压力反馈术语，明确未开展实验')
  holdBackground = true
  await app.evaluate(({ ipcMain }) => {
    const original = ipcMain._invokeHandlers.get('projects:load'); let count = 0
    ipcMain.removeHandler('projects:load')
    ipcMain.handle('projects:load', async (...args) => {
      const snapshot = await original(...args)
      await new Promise(resolve => setTimeout(resolve, ++count % 2 ? 40 : 240))
      return snapshot
    })
  })
  await page.getByRole('button', { name: '自动生成专利初稿', exact: true }).click()
  await eventually(() => backgroundReached, 'background streaming stage reached')
  await page.locator('.workflow-status').getByRole('button', { name: '暂停任务', exact: true }).click()
  await eventually(async () => (await project()).workflow?.job.status === 'paused', 'automatic task paused')
  holdBackground = false; releaseBackground(); await settled()
  assert.equal(await page.locator('.conflict-banner').count(), 0, 'Delayed own background updates must not cause a false save conflict')
  assertions.push('delayed-background-refreshes-do-not-falsely-conflict')
  p = await project(); assert(p.workflow.completedSteps.includes('claims')); assert(p.workflow.pendingOutput?.text.includes('未完成')); assert(p.history.some(h => h.text.includes('旧版人工权利要求稿')))
  const claimsCallsAtPause = calls.filter(c => c.stage === 'claims').length
  const pausedProjectId = p.id
  const pausedJobId = p.workflow.job.id
  const pausedSteps = [...p.workflow.completedSteps]
  const pausedClaims = p.drafts.claims
  const settingsBeforeRestart = await page.evaluate(() => window.desktop.getSettings())
  await page.getByRole('button', { name: '本机 MCP 接入', exact: true }).click()
  await page.getByLabel('启用本机MCP').click(); await page.getByLabel('MCP客户端配置').waitFor()
  const mcpBeforeRestart = await page.evaluate(() => window.desktop.getMcpStatus())
  assert(mcpBeforeRestart.enabled)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await restart()
  const restoredSettings = await page.evaluate(() => window.desktop.getSettings())
  assert.equal(restoredSettings.baseUrl, baseUrl); assert.equal(restoredSettings.model, settingsBeforeRestart.model)
  assert.equal(restoredSettings.protocol, 'chat'); assert.equal(restoredSettings.hasKey, true)
  assert.equal(restoredSettings.maxTokens, requestBudget); assert.equal(restoredSettings.modelMaxOutputTokens, 128000)
  assert.equal(restoredSettings.requestTimeoutSeconds, 900)
  const restoredMcp = await page.evaluate(() => window.desktop.getMcpStatus())
  assert.equal(restoredMcp.enabled, true); assert.equal(restoredMcp.port, mcpBeforeRestart.port)
  assert.equal(restoredMcp.endpoint, mcpBeforeRestart.endpoint)
  // Credential equality stays in memory; result files and diagnostics never include it.
  assert.equal(restoredMcp.token === mcpBeforeRestart.token, true, 'MCP connection credential survives normal quit')
  await openExisting(pausedProjectId)
  p = await project(); assert.equal(p.workflow.job.status, 'paused'); assert.equal(p.workflow.job.id, pausedJobId)
  assert.deepEqual(p.workflow.completedSteps, pausedSteps); assert.equal(p.drafts.claims, pausedClaims)
  assert(p.workflow.pendingOutput?.text.includes('未完成'))
  await page.getByRole('button', { name: '从已保存阶段续跑', exact: true }).waitFor()
  assertions.push('normal-process-restart-restores-paused-checkpoints-and-pending-output', 'normal-restart-restores-settings-and-encrypted-key', 'mcp-enabled-choice-port-and-credential-persist-across-normal-restart')
  await page.getByRole('button', { name: '从已保存阶段续跑', exact: true }).click()
  await eventually(async () => (await project()).workflow?.job.status === 'completed', 'automatic draft completed', 60000); await settled()
  p = await project(); assert.equal(calls.filter(c => c.stage === 'claims').length, claimsCallsAtPause, 'Resume must reuse claims checkpoint')
  assert.equal(p.title, '一种具有压力反馈的管道阀门控制方法'); assert(p.facts.every(f => !f.confirmed)); assert.equal(p.draftMode, 'automatic')
  assert(p.drafts.claims && p.drafts.specification.includes('具体实施方式') && p.drafts.abstract)
  assert(p.figures.length === 1 && p.figures[0].svg); assert(p.workflow.report.includes('待确认')); assert(!p.workflow.pendingOutput)
  const exportPath = p.workflow.job.exportPath; assert(exportPath.startsWith(join(profile, 'exports')))
  const zip = await JSZip.loadAsync(await readFile(exportPath)); const xml = await zip.file('word/document.xml').async('string')
  assert(xml.includes(p.title)); assert(xml.includes('压力反馈')); assert(Object.keys(zip.files).some(f => f.startsWith('word/media/')))
  assert((await readFile(join(dirname(exportPath), '待确认清单.md'), 'utf8')).includes('机器提取结果不等于人工确认'))
  assert((await stat(join(dirname(exportPath), '图1.svg'))).size > 0)
  await copyFile(exportPath, join(output, 'automatic-patent-draft.docx'))
  await copyFile(join(dirname(exportPath), '待确认清单.md'), join(output, 'review-checklist.md'))
  await copyFile(join(dirname(exportPath), '图1.svg'), join(output, 'workflow-figure.svg'))
  await page.locator('.export-path').waitFor(); await page.screenshot({ path: join(output, '03-complete-automatic-draft.png') })
  assertions.push('pause-with-pending-stream-and-checkpoints', 'resume-skips-completed-claims', 'old-draft-retained-in-history', 'complete-editable-word-with-flow-and-review-report', 'formal-title-preserved-by-automatic-analysis')

  const completeSnapshot = { id: p.id, title: p.title, drafts: structuredClone(p.drafts), completedSteps: [...p.workflow.completedSteps], exportPath: p.workflow.job.exportPath, report: p.workflow.report }
  await restart(); await openExisting(completeSnapshot.id)
  p = await project(); assert.equal(p.title, completeSnapshot.title); assert.deepEqual(p.drafts, completeSnapshot.drafts)
  assert.equal(p.workflow.job.status, 'completed'); assert.deepEqual(p.workflow.completedSteps, completeSnapshot.completedSteps)
  assert.equal(p.workflow.job.exportPath, completeSnapshot.exportPath); assert.equal(p.workflow.report, completeSnapshot.report)
  assert(p.figures[0].svg); assert(p.facts.every(f => !f.confirmed)); assert(p.history.some(h => h.text.includes('旧版人工权利要求稿')))
  const completedRestartMcp = await page.evaluate(() => window.desktop.getMcpStatus())
  assert.equal(completedRestartMcp.enabled, true); assert.equal(completedRestartMcp.port, mcpBeforeRestart.port)
  assert.equal(completedRestartMcp.token === mcpBeforeRestart.token, true, 'MCP credential remains stable after second normal quit')
  await nav('申请文件').click(); assert.equal(await page.getByLabel('权利要求书编辑器').inputValue(), completeSnapshot.drafts.claims)
  await page.getByRole('button', { name: '说明书', exact: true }).click(); assert.equal(await page.getByLabel('说明书编辑器').inputValue(), completeSnapshot.drafts.specification)
  await page.getByRole('button', { name: '说明书摘要', exact: true }).click(); assert.equal(await page.getByLabel('说明书摘要编辑器').inputValue(), completeSnapshot.drafts.abstract)
  await nav('项目概览').click()
  assertions.push('normal-process-restart-restores-completed-project-drafts-history-report-and-export')

  await page.getByRole('button', { name: '本机 MCP 接入', exact: true }).click()
  await page.getByLabel('MCP客户端配置').waitFor()
  const mcp = await page.evaluate(() => window.desktop.getMcpStatus())
  assert(mcp.enabled && mcp.endpoint.startsWith('http://127.0.0.1:')); assert(!mcp.clientConfig.includes(fakeKey))
  client = new Client({ name: 'automation-electron-smoke', version: '0.2.0' })
  await client.connect(new StreamableHTTPClientTransport(new URL(mcp.endpoint), { requestInit: { headers: { Authorization: `Bearer ${mcp.token}` } } }))
  const tools = await client.listTools(); assert.equal(tools.tools.length, 13)
  assert((await tool('list_projects')).some(item => item.id === p.id))
  const mcpProject = await tool('get_project', { projectId: p.id }); assert.equal(mcpProject.title, p.title); assert.equal(mcpProject.documents.length, 4); assert(!JSON.stringify(mcpProject).includes(fakeKey))
  assert(Array.isArray(await tool('check_project', { projectId: p.id })))
  const exported = await tool('export_docx', { projectId: p.id }); assert(exported.path.startsWith(join(profile, 'exports'))); assert((await stat(exported.path)).size > 0)
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  const mcpJob = await tool('recommend_titles', { projectId: p.id, instructions: 'MCP 新批次标题，保留正式标题' })
  assert.equal(mcpJob.status, 'running')
  await eventually(async () => (await tool('get_task', { taskId: mcpJob.id })).status === 'completed', 'MCP shared job finishes')
  await eventually(async () => (await page.locator('.title-candidates').innerText()).includes(`第${titleBatch}批`), 'GUI reflects MCP external project update')
  assertions.push('mcp-default-off-enable-and-official-client', 'mcp-list-get-check-export', 'mcp-shared-background-title-job-and-gui-refresh')
  await client.close(); client = undefined
  await page.getByRole('button', { name: '本机 MCP 接入', exact: true }).click(); await page.getByLabel('启用本机MCP').click()
  await eventually(async () => !(await page.evaluate(() => window.desktop.getMcpStatus())).enabled, 'MCP disabled')
  await page.getByRole('button', { name: '关闭', exact: true }).click()

  const backupPath = join(output, 'automatic-project-backup.json')
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: path }) }, backupPath)
  await page.getByRole('button', { name: '备份项目', exact: true }).click(); await settled()
  const backup = await readFile(backupPath, 'utf8'); assert(!backup.includes(fakeKey)); assert(!backup.includes(mcp.token))
  assert(!(await readFile(join(profile, 'settings.json'), 'utf8')).includes(fakeKey))
  assert.equal(rendererErrors.length, 0, rendererErrors.join('\n')); assert.equal(serverErrors.length, 0, serverErrors.join('\n'))
  assert(calls.every(c => c.systemMessage)); assert(calls.filter(c => c.stage !== 'connection').every(c => c.maxTokens <= 128000))
  assert(calls.every(c => c.maxTokens === requestBudget), 'Every request must use the configured budget, including extraction, titles, abstract, review and connection test')
  assertions.push('all-stages-and-connection-use-configured-token-budget')
  assertions.push('secret-free-project-backup-and-encrypted-settings', 'no-renderer-errors', 'all-model-traffic-localhost')
  await rm(join(output, 'failure.png'), { force: true })
  await normalQuit(); assertions.push('final-success-path-normal-application-quit')
  const result = { ok: true, executable, profile, output, normalRestarts, assertions, nativeDropMethod: 'Real disk-backed File via CDP DOM.setFileInputFiles and DataTransfer through renderer/preload/webUtils; no OS mouse drag simulated', stages: calls, artifacts: (await readdir(output)).filter(f => f !== 'result.json') }
  await writeFile(join(output, 'result.json'), JSON.stringify(result, null, 2)); console.log(JSON.stringify(result, null, 2))
} catch (e) {
  if (page) { console.error('PAGE:', await page.locator('body').innerText().catch(() => '')); await page.screenshot({ path: join(output, 'failure.png') }).catch(() => {}) }
  console.error('PROFILE:', profile); throw e
} finally {
  holdBackground = false; releaseBackground()
  if (client) await client.close().catch(() => {})
  if (app) { await app.evaluate(({ app }) => app.exit(0)).catch(() => {}); await app.close().catch(() => {}) }
  server.closeAllConnections(); await new Promise(r => server.close(r))
}
