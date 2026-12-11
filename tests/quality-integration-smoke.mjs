import { _electron as electron } from 'playwright'
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import assert from 'node:assert/strict'
import JSZip from 'jszip'

const require = createRequire(import.meta.url)
const profile = await mkdtemp(join(tmpdir(), 'zhiyan-quality-integration-'))
const output = resolve('outputs/quality-integration-smoke'); await mkdir(output, { recursive: true })
const key = 'local-quality-fixture-only'
const calls = [], checks = [], errors = [], serverErrors = []
let claimsCount = 0, app, page
const correctedSpec = '## 技术领域\n本方案涉及压力控制技术。\n## 背景技术\n未联网查新，相关现有技术待核验。\n## 发明内容\n控制器采集压力并调整阀门。\n## 附图说明\n图1为压力控制流程。\n## 具体实施方式\n控制器采集压力并控制阀门。'
const server = createServer(async (req, res) => {
  try {
    assert.equal(req.headers.authorization, `Bearer ${key}`)
    let raw = ''; for await (const chunk of req) raw += chunk
    const request = JSON.parse(raw), prompt = request.messages.at(-1).content
    const stage = /\[STAGE:([^\]]+)\]/.exec(prompt)?.[1] || 'connection'
    calls.push({ stage, model: request.model })
    const data = () => JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0])
    let text = '连接成功'
    if (stage === 'extraction') { const segments = JSON.parse(prompt.split('[SEGMENTS]\n')[1]); text = JSON.stringify({ facts: segments.map(s => ({ text: s.text, segmentId: s.id })) }) }
    else if (stage === 'analysis') text = JSON.stringify({ titles: ['一种压力控制方法', '一种压力调节装置', '一种阀门控制方法'].map(title => ({ title, rationale: '依据压力采集与阀门控制披露' })), innovation: { technicalField: '压力控制技术', problem: '调节压力', solution: '采集压力并控制阀门', contribution: '压力采集与阀门调整步骤', steps: ['采集压力', '调整阀门'], effects: [], missingInfo: [], sourceIds: [] } })
    else if (stage === 'clarify') text = JSON.stringify({ questions: [{ question: '控制器的压力反馈触发条件如何处理？', sourceFactIds: data().facts.map(f => f.id) }] })
    else if (stage === 'claims') { claimsCount++; text = claimsCount === 1 ? '1. 一种压力控制方法。\n# 说明书\n其他章节混入。' : '1. 一种压力控制方法，其特征在于，采集压力并调整阀门。' }
    else if (stage === 'figurePlan') text = JSON.stringify({ figures: [{ kind: 'flow', title: '压力控制流程', sourceFactIds: data().facts.map(f => f.id), nodes: [{ id: 'n', label: '采集压力' }], edges: [] }] })
    else if (stage === 'technicalField') text = '本方案涉及压力控制技术。'
    else if (stage === 'background') text = '未联网查新，相关现有技术待核验。'
    else if (stage === 'content') text = '控制器采集压力并调整阀门。'
    else if (stage === 'figures') text = '图1为控制器采集压力的流程。'
    else if (stage === 'embodiments') text = '控制器采集压力并调整阀门。'
    else if (stage === 'abstract') text = '本方案公开一种采集压力并调整阀门的控制方法。'
    else if (stage === 'review') text = JSON.stringify({ sourceFindings: [], summary: '核对实际附图，统一流程名称。', issues: [], corrections: { specification: correctedSpec } })
    else if (stage === 'verifyConsistency') { assert(prompt.includes(correctedSpec), 'Verification must receive the corrected candidate'); text = JSON.stringify({ sourceFindings: [], summary: '修正后全文与实际附图一致，仍需人工复核。', issues: [], corrections: {} }) }
    else if (stage !== 'connection') throw Error(`Unexpected stage ${stage}`)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`)
    res.end('data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":10,"completion_tokens":20}}\n\ndata: [DONE]\n\n')
  } catch (e) { serverErrors.push(e.message); res.statusCode = 500; res.end(e.message) }
})
await new Promise(r => server.listen(0, '127.0.0.1', r))
const env = { ...process.env, ZHIYAN_DATA_DIR: profile }; delete env.ELECTRON_RUN_AS_NODE; delete env.ELECTRON_RENDERER_URL
async function eventually(check, label, timeout = 45000) { const end = Date.now() + timeout; while (Date.now() < end) { if (await check()) return; await new Promise(r => setTimeout(r, 150)) } throw Error(`Timed out: ${label}`) }
async function project() { return page.evaluate(async () => { const all = await window.desktop.listProjects(); return window.desktop.loadProject(all[0].id) }) }
async function shot(name) { await page.screenshot({ path: join(output, name), fullPage: true }) }
const nav = name => page.getByRole('navigation').getByRole('button').filter({ hasText: name })
try {
  app = await electron.launch({ executablePath: require('electron'), args: [resolve('.')], env, timeout: 30000 })
  page = await app.firstWindow(); page.on('pageerror', e => errors.push(e.message)); page.setDefaultTimeout(15000)
  await page.getByRole('heading', { name: '我的专利项目' }).waitFor()
  await page.getByRole('button', { name: '新建项目', exact: true }).click()
  await page.getByLabel('项目名称', { exact: true }).fill('质量流程隔离验证')
  await page.getByLabel('初始技术构思').fill('控制器采集压力并调整阀门。')
  await page.getByRole('button', { name: '创建项目', exact: true }).click()
  await page.getByRole('heading', { name: '质量流程隔离验证', exact: true }).waitFor()
  await page.getByRole('button', { name: '模型与 API 设置', exact: true }).click()
  await page.getByLabel('API地址').fill(`http://127.0.0.1:${server.address().port}/v1`)
  await page.getByLabel('接口协议').selectOption('chat')
  await page.getByLabel('模型名称').fill('local-quality-model')
  await page.getByLabel('API密钥').fill(key)
  await page.getByRole('button', { name: '保存并测试', exact: true }).click()
  await page.getByText('连接正常：连接成功', { exact: true }).waitFor()
  await page.getByRole('button', { name: '关闭', exact: true }).click()
  await page.getByRole('button', { name: '自动生成专利初稿', exact: true }).click()
  await eventually(async () => (await project()).workflow?.job.status === 'awaiting_input', 'pause for clarification')
  assert(!calls.some(c => c.stage === 'claims'))
  await page.getByRole('textbox', { name: '问题 1 的补充回答', exact: true }).waitFor()
  await shot('01-awaiting-clarification.png')
  checks.push('Actual workflow pauses awaiting_input before any claims generation')
  await page.getByRole('textbox', { name: '问题 1 的补充回答', exact: true }).fill('控制器接收压力反馈后调整阀门。')
  await page.getByRole('button', { name: '提交补充并继续', exact: true }).click()
  await eventually(async () => ['completed', 'failed'].includes((await project()).workflow?.job.status), 'workflow autoresumes and finishes')
  let p = await project()
  assert.equal(p.workflow.job.status, 'completed', p.workflow.job.error)
  assert.equal(claimsCount, 2)
  assert(!p.drafts.claims.includes('# 说明书'))
  assert(p.rejectedOutputs.some(r => r.text.includes('# 说明书')))
  assert.equal(p.drafts.specification, correctedSpec)
  assert(p.history.some(r => r.kind === 'specification' && r.text !== correctedSpec))
  assert.equal(p.figures.length, 1)
  assert.equal(p.quality.status, 'awaiting_review')
  assert.equal(p.clarifications.questions[0].origin, 'user')
  assert(p.facts.every(f => !f.confirmed))
  assert.equal(calls.filter(c => c.stage === 'clarify').length, 1)
  assert(calls.some(c => c.stage === 'verifyConsistency'))
  await eventually(async () => (await page.locator('.generation-bar').count()) === 0, 'UI settles')
  await shot('02-completed-awaiting-review.png')
  await writeFile(join(output, 'completed-project.json'), JSON.stringify(p, null, 2))
  checks.push('UI answer invokes attributed user supplemental source and automatic checkpoint resume', 'One bounded claims correction retains rejected raw text without contamination', 'Final candidate is verified then applied with previous specification archived', 'Completed process remains awaiting human review with facts unconfirmed')
  const docx = join(output, 'quality-current.docx')
  await app.evaluate(({ dialog }, filePath) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath }) }, docx)
  await page.getByRole('button', { name: '导出 Word', exact: true }).click()
  await eventually(async () => { try { return (await readFile(docx)).length > 0 } catch { return false } }, 'Word export')
  const zip = await JSZip.loadAsync(await readFile(docx)), xml = await zip.file('word/document.xml').async('string')
  assert(xml.includes('图1为压力控制流程')); assert(!xml.includes('其他章节混入'))
  checks.push('DOCX export contains accepted correction and no rejected contamination')
  await nav('技术资料').click()
  await page.getByRole('button', { name: '全部确认', exact: true }).click()
  await page.getByRole('button', { name: '确认执行', exact: true }).click()
  await eventually(async () => (await project()).facts.every(f => f.confirmed), 'all facts saved confirmed')
  await nav('质量检查').click()
  const confirm = page.getByRole('button', { name: '确认已核对当前稿件', exact: true })
  await eventually(() => confirm.isEnabled(), 'explicit human confirmation enabled')
  await confirm.click()
  assert(await page.getByRole('button', { name: '记录当前版本确认', exact: true }).isDisabled())
  await page.getByRole('checkbox', { name: '我已核对当前稿件', exact: true }).check()
  await page.getByRole('button', { name: '记录当前版本确认', exact: true }).click()
  await eventually(async () => (await project()).quality.status === 'human_confirmed', 'human review persisted')
  p = await project(); assert(p.quality.humanConfirmedAt)
  await shot('03-human-confirmed.png')
  checks.push('Batch fact confirmation followed by explicit checked modal binds human review to current fingerprint')
  await nav('申请文件').click()
  await page.getByRole('button', { name: '说明书摘要', exact: true }).click()
  const abstract = page.getByRole('textbox', { name: '说明书摘要编辑器', exact: true })
  await abstract.fill((await abstract.inputValue()) + '用于压力调节。')
  await eventually(async () => (await project()).quality.status !== 'human_confirmed', 'abstract edit invalidates confirmation')
  await nav('质量检查').click()
  assert.equal(await page.locator('.quality-state').innerText(), '需修订')
  assert((await project()).quality.issues.some(issue => issue.code === 'source-audit-stale'))
  await shot('04-confirmation-invalidated.png')
  checks.push('Editing actual abstract invalidates human confirmation and requires renewed source audit')
  await nav('申请文件').click()
  await page.getByRole('button', { name: '说明书', exact: true }).click()
  await page.getByRole('textbox', { name: '说明书编辑器', exact: true }).fill('## 技术领域\n压力控制。')
  await eventually(async () => (await project()).quality.status === 'needs_revision', 'missing specification sections detected')
  await nav('质量检查').click()
  const locate = page.locator('.quality-issue.error').getByRole('button', { name: /查看说明书/ }).first()
  await locate.click()
  await page.getByRole('textbox', { name: '说明书编辑器', exact: true }).waitFor()
  assert.equal(await page.getByRole('textbox', { name: '说明书编辑器', exact: true }).inputValue(), '## 技术领域\n压力控制。')
  checks.push('Real issue location navigates from quality error to specification editor')
  assert.deepEqual(errors, []); assert.deepEqual(serverErrors, [])
  await writeFile(join(output, 'result.json'), JSON.stringify({ success: true, profile, checks, calls, errors, serverErrors }, null, 2))
  console.log(JSON.stringify({ success: true, checks, output }, null, 2))
} catch (e) {
  if (page) { await shot('failure.png').catch(() => {}); await writeFile(join(output, 'failure-ui.txt'), await page.locator('body').innerText()).catch(() => {}) }
  await writeFile(join(output, 'result.json'), JSON.stringify({ success: false, error: e.stack, profile, checks, calls, errors, serverErrors }, null, 2))
  throw e
} finally { await app?.close(); await new Promise(r => server.close(r)) }
