import { afterEach, expect, it } from 'vitest'
import { mkdtemp, rm, readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import JSZip from 'jszip'
import { ProjectStore } from '../src/main/store'
import { PatentService } from '../src/main/service'
import { createProject } from '../src/core/project'
import { draftEvidence } from '../src/main/workflow'
const roots: string[] = []
afterEach(async () => { await Promise.all(roots.splice(0).map(r => rm(r, { recursive: true, force: true }))) })
async function fixture(failStage = '', malformed = false) {
  const dataRoot = await mkdtemp(join(tmpdir(), 'zhiyan-auto-')); roots.push(dataRoot)
  const store = new ProjectStore(join(dataRoot, 'projects'))
  let shouldFail = !!failStage
  const settings = { get: async () => ({ baseUrl: 'https://example.invalid/v1', model: 'test', protocol: 'chat' as const, maxTokens: 32768, hasKey: true }), key: async () => 'fake-key' }
  const model = async (_settings: unknown, _key: string, prompt: string, signal: AbortSignal) => {
    if (signal.aborted) throw new Error('已取消')
    if (shouldFail && prompt.includes(failStage)) { shouldFail = false; if (malformed) return { text: '{"facts":[', inputTokens: 20, outputTokens: 30, citations: [] }; throw new Error('测试模拟暂时断线') }
    let text = '本发明公开一种压力控制方法，由传感器采集压力，并由控制器调整阀门开度。'
    if (prompt.includes('[STAGE:extraction]')) {
      const segment = JSON.parse(prompt.split('[SEGMENTS]\n')[1])[0]
      text = JSON.stringify({ facts: [{ text: '传感器采集压力，控制器调整阀门开度。', segmentId: segment.id }] })
    } else if (prompt.includes('[STAGE:analysis]') || prompt.includes('[STAGE:titles]')) text = JSON.stringify({ titles: [{ title: '一种压力控制方法', rationale: '突出控制过程' }, { title: '一种阀门调节装置', rationale: '突出装置' }, { title: '一种管道压力调节方法', rationale: '突出应用对象' }], innovation: { technicalField: '控制技术', problem: '调节管道压力', solution: '采集压力并调整阀门', contribution: '【待确认：与现有技术的差异】', effects: ['【待补充：实验效果】'], steps: ['采集压力', '调整阀门开度'], missingInfo: ['实测效果尚未提供'], sourceIds: [] } })
    else if (prompt.includes('[STAGE:figurePlan]')) { const data = JSON.parse(prompt.split('案件数据：\n')[1].split('\n')[0]); text = JSON.stringify({ figures: [{ kind: 'flow', title: '压力控制流程', sourceFactIds: data.facts.map((f: { id: string }) => f.id), direction: 'DOWN', nodes: [{ id: 'a', label: '采集压力' }, { id: 'b', label: '调整阀门开度' }], edges: [{ id: 'ab', source: 'a', target: 'b' }] }] }) }
    else if (prompt.includes('[STAGE:claims]')) text = '1. 一种压力控制方法，其特征在于，采集压力并调整阀门开度。'
    else if (prompt.includes('[STAGE:clarify]')) text = JSON.stringify({questions:[]})
    else if (prompt.includes('[STAGE:specification]')) text = '## 技术领域\n控制技术。\n## 背景技术\n【待补充：查新】\n## 发明内容\n采集压力并调阀。\n## 附图说明\n图1为压力控制流程。\n## 具体实施方式\n传感器采集压力，控制器调整阀门。'
    else if (prompt.includes('[STAGE:review]')||prompt.includes('[STAGE:verifyConsistency]')) text = JSON.stringify({sourceFindings:[],summary:'实测效果待补充，创造性待检索。',issues:[],corrections:{}})
    else if (prompt.includes('[STAGE:')) text = '传感器采集压力，控制器根据压力调整阀门开度。【待补充：具体阈值及实验效果】'
    return { text, inputTokens: 20, outputTokens: 30, citations: [] }
  }
  const service = new PatentService({ store, settings, dataRoot, model })
  const p = createProject('压力控制', '')
  p.documents.push({ id: 'source-one', name: '原始方案.docx', text: '传感器采集压力，控制器调整阀门开度。', hash: 'same-source', importedAt: new Date().toISOString(), role: 'own' })
  await store.save(p)
  return { service, store, project: p, dataRoot }
}
it('creates an unnamed workspace without requiring a patent title', () => {
  const p = createProject('', '')
  expect(p.name).toContain('未命名')
  expect(p.title || '').toBe('')
})
it('automatically saves complete editable drafts while keeping extracted facts unconfirmed', async () => {
  const { service, project, store } = await fixture()
  const job = await service.startWorkflow(project.id)
  const result = await service.waitForTask(job.id)
  expect(result.status).toBe('completed')
  const p = await store.load(project.id)
  expect(p.titleCandidates).toHaveLength(3)
  expect(p.drafts.claims).toContain('一种压力控制方法')
  expect(p.drafts.specification).toContain('具体实施方式')
  expect(p.drafts.abstract).toBeTruthy()
  expect(p.facts.every(f => !f.confirmed)).toBe(true)
  expect(p.draftMode).toBe('automatic')
  expect(p.figures.length).toBe(1)
  expect(p.figures[0].spec?.kind).toBe('flow')
  expect(p.figures[0].spec?.sourceFactIds).toEqual(p.facts.map(f => f.id))
  expect(JSON.parse(await readFile(join(result.exportPath!, '..', '图1.figure.json'), 'utf8'))).toEqual(p.figures[0].spec)
  const zip = await JSZip.loadAsync(await readFile(result.exportPath!))
  expect(await zip.file('word/document.xml')!.async('string')).toContain('压力控制方法')
  expect(p.workflow!.report).toContain('待确认')
})
it.each(['invalid JSON', '{"figures":[{"kind":"chart"}]}'])('keeps drafts and reports unsuitable figure planning: %s', async raw => {
  const original = await fixture()
  const service = new PatentService({ ...original.service.options, model: async (...args) => args[2].includes('[STAGE:figurePlan]') ? { text: raw, citations: [], inputTokens: 20, outputTokens: 30 } : original.service.options.model!(...args) })
  const job = await service.startWorkflow(original.project.id)
  const result = await service.waitForTask(job.id)
  expect(result.status, result.error).toBe('completed')
  const p = await original.store.load(original.project.id)
  expect(p.figures).toHaveLength(0); expect(p.drafts.claims).toBeTruthy()
  expect(p.workflow?.report).toContain('本次未生成可用附图')
  expect(p.workflow?.logs.some(log => log.stage === '附图待补充')).toBe(true)
})
it('keeps completed checkpoints and resumes a failed stage without losing an existing draft', async () => {
  const { service, project, store } = await fixture('[STAGE:background]')
  project.drafts.claims = '1. 原有手工稿。'; await store.save(project)
  const first = await service.startWorkflow(project.id)
  expect((await service.waitForTask(first.id)).status).toBe('failed')
  const partial = await store.load(project.id)
  expect(partial.workflow!.completedSteps).toContain('claims')
  expect(partial.history.some(h => h.text.includes('原有手工稿'))).toBe(true)
  const resumed = await service.startWorkflow(project.id, { resume: true })
  expect((await service.waitForTask(resumed.id)).status).toBe('completed')
})
it('prevents GUI edits from overwriting an externally changed project', async () => {
  const { service, store, project } = await fixture()
  const old = await store.load(project.id)
  const external = structuredClone(old); external.brief = '外部更新'; await new Promise(r => setTimeout(r, 3)); await store.save(external)
  old.brief = '过期的界面编辑'
  await expect(service.saveProject(old)).rejects.toThrow(/更新|冲突/)
  expect((await store.load(project.id)).brief).toBe('外部更新')
})
it('refuses checkpoint resume after source material changes', async () => {
  const { service, store, project } = await fixture('[STAGE:background]')
  const first = await service.startWorkflow(project.id); await service.waitForTask(first.id)
  const changed = await store.load(project.id); changed.documents[0].text += '材料已变化'; await store.save(changed)
  await expect(service.startWorkflow(project.id, { resume: true })).rejects.toThrow(/资料|来源/)
})
it('does not mark malformed extraction chunks complete and retries only unfinished chunks', async () => {
  const { service, store, project } = await fixture('[STAGE:extraction]', true)
  project.documents[0].text = '传感器采集压力，控制器调整阀门开度。'.repeat(900)
  await store.save(project)
  const first = await service.startWorkflow(project.id)
  expect((await service.waitForTask(first.id)).status).toBe('failed')
  const partial = await store.load(project.id)
  expect(partial.workflow!.completedSteps).not.toContain('extract-0')
  expect(partial.workflow!.completedSteps).not.toContain('extraction')
  expect(partial.facts.length).toBeGreaterThan(0)
  const resumed = await service.startWorkflow(project.id, { resume: true })
  expect((await service.waitForTask(resumed.id)).status).toBe('completed')
})
it('invalidates resume when actual PDF page evidence changes', async () => {
  const { service, store, project } = await fixture('[STAGE:background]')
  project.documents[0].pages = [{ page: 1, text: project.documents[0].text }]; await store.save(project)
  const job = await service.startWorkflow(project.id); await service.waitForTask(job.id)
  const changed = await store.load(project.id); changed.documents[0].pages![0].text += '新的页面证据'; await store.save(changed)
  await expect(service.startWorkflow(project.id, { resume: true })).rejects.toThrow(/资料|来源/)
})
it('reconciles interrupted workflow and standalone task files on restart', async () => {
  const { service, store, project, dataRoot } = await fixture()
  const job = { id: 'interrupted-job', projectId: project.id, task: 'automatic' as const, status: 'running' as const, stage: '正文', progress: 50, message: '运行中', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
  project.workflow = { job, completedSteps: ['claims'], sourceHash: 'hash', logs: [] }; await store.save(project)
  await mkdir(join(dataRoot, 'jobs')); await writeFile(join(dataRoot, 'jobs', job.id + '.json'), JSON.stringify(job))
  await writeFile(join(dataRoot, 'jobs', 'standalone-job.json'), JSON.stringify({ ...job, id: 'standalone-job', task: 'facts' }))
  await service.initialize()
  expect((await store.load(project.id)).workflow!.job.status).toBe('paused')
  expect((await service.getTask(job.id)).status).toBe('paused')
  expect((await service.getTask('standalone-job')).status).toBe('cancelled')
})
it('returns only persisted documents when an import exceeds the project limit', async () => {
  const { service, store, project, dataRoot } = await fixture()
  project.documents = Array.from({ length: 100 }, (_, i) => ({ ...project.documents[0], id: 'source-' + i, hash: 'hash-' + i })); await store.save(project)
  const path = join(dataRoot, 'extra.txt'); await writeFile(path, '额外技术资料')
  const result = await service.importPaths(project.id, [path])
  expect(result.warnings).toHaveLength(1)
  expect(result.project.documents).toHaveLength(100)
  expect((await store.load(project.id)).documents).toHaveLength(100)
})
it('enables the web tool for standalone research without sending source passages', async () => {
  const { store, project, dataRoot } = await fixture()
  project.facts = [{ id: 'f1', sourceId: 'source-one', text: '传感器采集压力', quote: project.documents[0].text, verification: 'matched', confirmed: false }]; await store.save(project)
  let web = false; let sent = ''
  const service = new PatentService({ store, dataRoot, settings: { get: async () => ({ baseUrl: 'https://example.invalid', model: 'test', protocol: 'responses', maxTokens: 32768, hasKey: true }), key: async () => 'fake' }, model: async (_s, _k, prompt, _signal, _onText, webSearch) => { web = !!webSearch; sent = prompt; return { text: '检索记录', citations: [], inputTokens: 0, outputTokens: 0 } } })
  await service.runTask(project.id, 'research')
  expect(web).toBe(true)
  expect(sent).not.toContain(project.documents[0].text)
})
it('excludes disabled sources and contradictory numeric facts from drafting', () => {
  const p = createProject('测试', '')
  p.documents = [{ id: 'source-one', name: '资料', text: '加热至80℃', hash: 'hash', importedAt: '', included: true }]
  p.facts = [{ id: 'fact-one', text: '加热至90℃', quote: '加热至80℃', sourceId: 'source-one', confirmed: false, verification: 'matched' }]
  expect(draftEvidence(p)).toHaveLength(0)
  p.facts[0].text = '加热至80℃'; p.documents[0].included = false
  expect(draftEvidence(p)).toHaveLength(0)
})
it('refuses stale checkpoints after the user revises a completed chapter during a pause', async () => {
  const { service, project, store } = await fixture('[STAGE:background]')
  const first = await service.startWorkflow(project.id); await service.waitForTask(first.id)
  const edited = await store.load(project.id); edited.drafts.specification = '## 技术领域\n用户人工修订内容'; await service.saveProject(edited)
  await expect(service.startWorkflow(project.id, { resume: true })).rejects.toThrow(/修改|变化|检查点/)
  expect((await store.load(project.id)).drafts.specification).toContain('用户人工修订')
})
it('cannot bypass the evidence requirement by resuming an empty extraction', async () => {
  const { store, project, dataRoot, service: original } = await fixture()
  const service = new PatentService({ ...original.options, model: async () => ({ text: '{"facts":[]}', citations: [], inputTokens: 0, outputTokens: 0 }) })
  const job = await service.startWorkflow(project.id); expect((await service.waitForTask(job.id)).status).toBe('failed')
  const p = await store.load(project.id)
  expect(p.workflow!.completedSteps).not.toContain('extraction')
  const resume = await service.startWorkflow(project.id, { resume: true }); expect((await service.waitForTask(resume.id)).status).toBe('failed')
  expect((await store.load(project.id)).drafts.claims).toBe('')
})
it('does not delete a project during a generation task and rejects stale edits after deletion', async () => {
  const { service, project } = await fixture()
  const job = await service.startWorkflow(project.id)
  await expect(service.deleteProject(project.id)).rejects.toThrow(/任务|运行/)
  await service.waitForTask(job.id)
  const stale = await service.loadProject(project.id)
  const result = await service.deleteProject(project.id)
  expect(result.archivePath).toContain('trash')
  expect(await service.listProjects()).toHaveLength(0)
  await expect(service.saveProject(stale)).rejects.toThrow()
  expect(await service.listProjects()).toHaveLength(0)
})
it.each([
  { budget: 64000, modelLimit: undefined, expected: 64000 },
  { budget: 64000, modelLimit: 32768, expected: 32768 },
  { budget: 2048, modelLimit: undefined, expected: 2048 }
])('uses the configured $budget output budget in every stage, bounded only by model limit $modelLimit', async ({ budget, modelLimit, expected }) => {
  const { service: original, project } = await fixture()
  const requests: { stage: string; budget: number }[] = []
  const service = new PatentService({ ...original.options,
    settings: { ...original.options.settings, get: async () => ({ ...await original.options.settings.get(), protocol: 'responses', maxTokens: budget, modelMaxOutputTokens: modelLimit }) },
    model: async (...args) => { requests.push({ stage: args[2].match(/\[STAGE:([^\]]+)\]/)![1], budget: args[0].maxTokens }); return original.options.model!(...args) }
  })
  const job = await service.startWorkflow(project.id, { search: true })
  expect((await service.waitForTask(job.id)).status).toBe('completed')
  await service.runTask(project.id, 'titles'); await service.runTask(project.id, 'specification')
  expect(requests.map(r => r.stage)).toEqual(expect.arrayContaining(['extraction', 'analysis', 'research', 'claims', 'technicalField', 'background', 'content', 'figures', 'embodiments', 'abstract', 'review', 'titles', 'specification']))
  expect(requests.every(r => r.budget === expected)).toBe(true)
})
