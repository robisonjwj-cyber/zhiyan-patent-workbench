import { join, basename, isAbsolute } from 'node:path'
import { mkdir, stat, readFile, writeFile, copyFile, readdir } from 'node:fs/promises'
import type { ApiSettings, JobInfo, Project, TaskKind, WorkflowOptions, ModelResult, SourceSegment, Progress, DraftKind } from '../shared/types'
import { createProject, uid, recordDraft, contextHash } from '../core/project'
import { checkProject } from '../core/checks'
import { parseEvidence, segmentDocuments } from '../core/evidence'
import { buildWorkflowPrompt } from '../core/workflow-prompts'
import { ProjectStore, validateProject } from './store'
import { callModel } from './model'
import { extractDocument } from './documents'
import { buildDocx } from './export'
import { materialHash, resumeHash, parseAnalysis, mergeFacts, draftEvidence } from './workflow'
import { parseAutomaticFigurePlan } from '../core/figure-plan'
import { renderFigure } from './figure-renderer'

interface SettingsProvider { get(): Promise<ApiSettings>; key(): Promise<string> }
interface ServiceOptions { store: ProjectStore; settings: SettingsProvider; dataRoot: string; model?: typeof callModel; onChange?: (id: string) => void; onProgress?: (p: Progress) => void }
const sectionLabels = { technicalField: '技术领域', background: '背景技术', content: '发明内容', figures: '附图说明', embodiments: '具体实施方式' }
const safeName = (name: string) => name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').slice(0, 90) || '未命名专利'
export class PatentService {
  private reserved = false
  private active?: { id: string; controller: AbortController; promise: Promise<JobInfo> }
  private jobs = new Map<string, JobInfo>()
  private waits = new Map<string, Promise<JobInfo>>()
  private model: typeof callModel
  constructor(readonly options: ServiceOptions) { this.model = options.model || callModel }
  get store() { return this.options.store }
  isBusy() { return this.reserved }
  private idle() { if (this.reserved) throw new Error('已有任务正在运行，请等待完成或暂停任务后再修改') }
  private emit(p: Project) { this.options.onChange?.(p.id) }
  private async save(p: Project) { const saved = await this.store.save(p); Object.assign(p, saved); this.emit(p); return saved }
  async listProjects() { return this.store.list() }
  async loadProject(id: string) { return this.store.load(id) }
  async createProject(name = '', brief = '') { this.idle(); return this.save(createProject(name, brief)) }
  async deleteProject(id: string) {
    this.idle(); this.reserved = true
    try {
      const archivePath = await this.store.archive(id, join(this.options.dataRoot, 'trash'))
      return { archivePath }
    } finally { this.reserved = false }
  }
  async saveProject(value: Project, notify = true) {
    this.idle(); const incoming = validateProject(value); const previous = await this.store.load(incoming.id)
    this.idle()
    if (incoming.updatedAt !== previous.updatedAt) throw new Error('项目已被其他调用更新，存在保存冲突。请保留当前编辑后重新加载最新项目')
    const texts = { ...incoming.drafts }; incoming.drafts = previous.drafts; incoming.history = previous.history; incoming.runs = previous.runs; incoming.workflow = previous.workflow; incoming.draftContexts = previous.draftContexts
    for (const kind of ['claims', 'specification', 'abstract'] as DraftKind[]) if (incoming.drafts[kind] !== texts[kind]) recordDraft(incoming, kind, texts[kind], '编辑前版本')
    const result = await this.store.save(incoming); if (notify) this.emit(result); return result
  }
  async importPaths(id: string, paths: string[]) {
    this.idle(); this.reserved = true
    try {
      if (!Array.isArray(paths) || paths.length > 100) throw new Error('一次最多导入100个文件')
      let p = await this.store.load(id); const warnings: string[] = []
      for (const path of paths) {
        try {
          if (!isAbsolute(path)) throw new Error('需要本机文件的完整路径')
          const info = await stat(path); if (!info.isFile() || info.size > 25 * 1024 * 1024) throw new Error('文件无效或超过25 MB')
          const doc = await extractDocument(basename(path), await readFile(path))
          if (p.documents.some(d => d.hash === doc.hash)) { warnings.push(`${doc.name}：内容重复，已跳过`); continue }
          const root = join(this.options.dataRoot, 'originals', p.id); await mkdir(root, { recursive: true }); await copyFile(path, join(root, doc.id + '-' + safeName(doc.name)))
          p = await this.save({ ...p, documents: [...p.documents, doc] })
        } catch (e: any) { warnings.push(`${basename(path)}：${e.message}`) }
      }
      return { project: p, warnings }
    } finally { this.reserved = false }
  }
  async initialize() {
    for (const item of await this.store.list()) {
      if (item.error) continue
      const p = await this.store.load(item.id)
      if (p.workflow?.job.status === 'running') { p.workflow.job.status = 'paused'; p.workflow.job.message = '上次运行中断，可从已保存阶段继续'; p.workflow.job.updatedAt = new Date().toISOString(); await this.save(p); await this.persistJob(p.workflow.job) }
    }
    const root = join(this.options.dataRoot, 'jobs')
    const files = await readdir(root).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return []; throw e })
    for (const file of files.filter(name => /^[a-zA-Z0-9-]{8,64}\.json$/.test(name))) {
      try {
        const job: JobInfo = JSON.parse(await readFile(join(root, file), 'utf8'))
        if (job.id !== file.slice(0, -5) || job.status !== 'running') continue
        job.status = job.task === 'automatic' ? 'paused' : 'cancelled'; job.message = '上次运行中断，已保存的结果保留，请重新开始或继续自动任务'; job.updatedAt = new Date().toISOString()
        await this.persistJob(job)
      } catch { /* A corrupt task log must not block opening valid projects. */ }
    }
  }
  private async persistJob(job: JobInfo) {
    this.jobs.set(job.id, { ...job }); const root = join(this.options.dataRoot, 'jobs'); await mkdir(root, { recursive: true }); await writeFile(join(root, job.id + '.json'), JSON.stringify(job), 'utf8')
  }
  async getTask(id: string): Promise<JobInfo> {
    if (!/^[a-zA-Z0-9-]{8,64}$/.test(id)) throw new Error('任务 ID 无效')
    if (this.jobs.has(id)) return { ...this.jobs.get(id)! }
    try { return JSON.parse(await readFile(join(this.options.dataRoot, 'jobs', id + '.json'), 'utf8')) } catch { throw new Error('任务不存在，可在项目中查看保存的阶段') }
  }
  async waitForTask(id: string) { const wait = this.waits.get(id); if (wait) return wait; return this.getTask(id) }
  async cancelTask(id: string) { if (this.active?.id !== id) throw new Error('该任务当前未运行'); this.active.controller.abort() }
  async cancel() { this.active?.controller.abort() }
  async shutdown() { this.active?.controller.abort(); if (this.active) await this.active.promise }
  async runTask(id: string, task: TaskKind, instructions = '') {
    const job = task === 'automatic' ? await this.startWorkflow(id) : await this.startTask(id, task, instructions)
    const result = await this.waitForTask(job.id)
    if (result.status !== 'completed') throw new Error(result.error || result.message)
    return this.store.load(id)
  }
  async startWorkflow(id: string, options: WorkflowOptions = {}) { return this.begin(id, 'automatic', options) }
  async startTask(id: string, task: TaskKind, instructions = '') { return this.begin(id, task, { instructions }) }
  private async begin(id: string, task: TaskKind, options: WorkflowOptions): Promise<JobInfo> {
    this.idle(); this.reserved = true
    let p: Project; let job: JobInfo
    try {
      p = await this.store.load(id)
      const settings = await this.options.settings.get()
      if (!settings.hasKey || !settings.model) throw new Error('请先配置 API 地址、模型和密钥')
      if (!p.documents.some(d => d.included !== false) && !p.brief.trim() && !p.facts.some(f => f.confirmed)) throw new Error('请先导入资料、填写技术构思或添加已确认事实')
      if (options.resume && (!p.workflow || p.workflow.sourceHash !== materialHash(p))) throw new Error('资料或来源类型已变化，无法沿用旧检查点，请重新自动生成')
      if (options.resume && (!p.workflow?.resumeHash || p.workflow.resumeHash !== resumeHash(p))) throw new Error('正文、标题或事实等内容已修改，旧检查点不能覆盖人工修订，请保留修改后重新自动生成')
      const now = new Date().toISOString(); job = { id: uid(), projectId: id, task, status: 'running', stage: '准备', progress: 0, message: '正在准备任务', startedAt: now, updatedAt: now }
      if (task === 'automatic') {
        const old = options.resume ? p.workflow : undefined
        p.workflow = { job, completedSteps: old?.completedSteps || [], sourceHash: materialHash(p), resumeHash: resumeHash(p), logs: old?.logs || [], report: old?.report, sections: old?.sections || {}, searchRequested: options.search ?? old?.searchRequested, pendingOutput: old?.pendingOutput }
        p.draftMode = 'automatic'; await this.save(p)
      }
      await this.persistJob(job)
    } catch (e) { this.reserved = false; throw e }
    const controller = new AbortController()
    const work = this.execute(p!, job!, controller, options).finally(() => { this.reserved = false; if (this.active?.id === job!.id) this.active = undefined })
    this.active = { id: job!.id, controller, promise: work }; this.waits.set(job!.id, work)
    return { ...job! }
  }
  private async execute(p: Project, job: JobInfo, controller: AbortController, options: WorkflowOptions): Promise<JobInfo> {
    let latestOutput = ''
    const signal = controller.signal
    const progress = async (stage: string, pct: number, message: string) => {
      if (signal.aborted) throw new Error('任务已暂停')
      Object.assign(job, { stage, progress: pct, message, updatedAt: new Date().toISOString() })
      if (p.workflow && job.task === 'automatic') { p.workflow.job = { ...job }; p.workflow.logs.push({ at: job.updatedAt, stage, message }); p.workflow.logs = p.workflow.logs.slice(-2000); await this.save(p) }
      await this.persistJob(job); this.options.onProgress?.({ task: job.task, text: '', stage, progress: pct })
    }
    const ask = async (stage: string, segments?: SourceSegment[], extra = '', webSearch = false) => {
      latestOutput = ''; const settings = await this.options.settings.get(); const key = await this.options.settings.key()
      const configured = { ...settings, maxTokens: Math.min(settings.maxTokens, settings.modelMaxOutputTokens || Infinity) }
      const requirements = extra || (stage === 'extraction' ? '' : options.instructions || '')
      const prompt = buildWorkflowPrompt(p, stage, segments) + (requirements ? '\n[本次补充要求，遵循证据与阶段输出规则]\n' + requirements : '')
      if (prompt.length > 240000) throw new Error('本阶段事实量超过安全上下文范围，请缩小选中资料或拆分项目；已提取内容均已保存')
      const response = await this.model(configured, key, prompt, signal, text => { latestOutput += text; this.options.onProgress?.({ task: job.task, text, stage, progress: job.progress }) }, webSearch)
      latestOutput = response.text
      if (signal.aborted) throw new Error('任务已暂停')
      p.runs.unshift({ id: uid(), task: job.task, model: settings.model, createdAt: new Date().toISOString(), inputTokens: response.inputTokens, outputTokens: response.outputTokens }); p.runs = p.runs.slice(0, 500)
      return response
    }
    const checkpoint = async (name: string) => { if (p.workflow && job.task === 'automatic') { if (!p.workflow.completedSteps.includes(name)) p.workflow.completedSteps.push(name); p.workflow.pendingOutput = undefined; p.workflow.resumeHash = resumeHash(p) }; await this.save(p) }
    const done = (name: string) => job.task === 'automatic' && !!p.workflow?.completedSteps.includes(name)
    const extract = async () => {
      const segments = segmentDocuments(p.documents.filter(d => d.included !== false), p.brief)
      const groups: SourceSegment[][] = []; let group: SourceSegment[] = []; let size = 0
      for (const s of segments) { if (size + s.text.length > 12000 && group.length) { groups.push(group); group = []; size = 0 }; group.push(s); size += s.text.length }
      if (group.length) groups.push(group)
      const failed: string[] = []
      for (let i = 0; i < groups.length; i++) {
        const step = 'extract-' + i
        if (done(step)) continue
        await progress('提取技术事实', 3 + Math.round(27 * i / Math.max(1, groups.length)), `分析资料分块 ${i + 1}/${groups.length}`)
        try {
          const response = await ask('extraction', groups[i]); const parsed = parseEvidence(response.text, groups[i])
          p.extractionIssues = (p.extractionIssues || []).filter(issue => !(issue.text === '此分块需要重试或人工核验' && issue.segmentId === groups[i][0]?.id))
          p.facts = mergeFacts(p.facts, parsed.facts); p.extractionIssues = [...(p.extractionIssues || []), ...parsed.issues].slice(-2000)
        } catch (e: any) {
          if (signal.aborted || !latestOutput) throw e
          p.extractionIssues = [...(p.extractionIssues || []), { id: uid(), text: '此分块需要重试或人工核验', quote: latestOutput.slice(0, 20000), sourceId: groups[i][0]?.sourceId || '', segmentId: groups[i][0]?.id, reason: e.message, createdAt: new Date().toISOString() }].slice(-2000)
          failed.push(step); await this.save(p); continue
        }
        await checkpoint(step)
      }
      if (failed.length) throw new Error(`${failed.length}个分块返回不完整或无效结果；其余事实已保存，续跑将重试未完成分块`)
      if (!draftEvidence(p).length) throw new Error('暂未获得能定位到原文的事实。结果与问题已保存，请核对来源或手动补充事实后再继续')
      await checkpoint('extraction')
    }
    const analyze = async (stage = 'analysis') => {
      const response = await ask(stage, undefined, options.instructions || '')
      const result = parseAnalysis(response.text)
      p.titleCandidates = result.titles; p.titleHistory = [{ id: uid(), candidates: result.titles, instructions: options.instructions || '', createdAt: new Date().toISOString() }, ...(p.titleHistory || [])].slice(0, 30)
      if (!p.title?.trim()) p.title = result.titles[0].title
      if (result.innovation) {
        p.innovation = result.innovation
        // Model role suggestions stay in innovation.documentRoles; only users confirm source ownership.
        p.facts.forEach(f => { const doc = p.documents.find(d => d.id === f.sourceId); if (doc) f.sourceRole = doc.role })
        if (p.workflow) p.workflow.sourceHash = materialHash(p)
      }
      await checkpoint('analysis')
    }
    try {
      if (job.task === 'automatic') {
        if (!done('extraction')) await extract()
        if (!done('analysis')) { await progress('方案与标题', 32, '结合材料形成保护方向、三个标题与缺口清单'); await analyze() }
        if (!done('research')) {
          if (p.workflow?.searchRequested) {
            const settings = await this.options.settings.get()
            if (settings.protocol === 'responses') {
              try {
                await progress('现有技术初检', 38, '检索可复核来源，结果仍需人工核验')
                const result = await ask('research', undefined, '', true); p.researchNotes = result.text
                result.citations.forEach(c => { if (!p.references.some(r => r.url === c.url)) p.references.push({ id: uid(), title: c.title, publication: '', url: c.url, text: '', verified: false }) })
              } catch (e: any) { if (signal.aborted) throw e; p.researchNotes = '检索未完成：' + e.message + '\n请按技术主题、关键组分/结构、步骤及分类号补充人工检索。' }
            } else p.researchNotes = '当前接口未提供内置联网工具。请按核心技术特征、同义词及相关分类号完成现有技术检索。'
          } else if (!p.researchNotes) p.researchNotes = '本次未执行联网查新。请根据候选方案补充专利及非专利文献检索，并记录公开日期和逐特征对比。'
          await checkpoint('research')
        }
        if (!done('claims')) { await progress('权利要求书', 43, '组织必要特征、从属层级及待确认保护点'); const result = await ask('claims'); recordDraft(p, 'claims', result.text, '自动生成前版本'); await checkpoint('claims') }
        if (!done('figures')) {
          if (!p.figures.length) {
            const figureNote = (stage: string, message: string) => { p.workflow!.logs.push({ at: new Date().toISOString(), stage, message }); p.workflow!.logs = p.workflow!.logs.slice(-2000) }
            await progress('规划与绘制附图', 49, '根据可定位事实规划流程、装置或明确披露的化学结构')
            try {
              const result = await ask('figurePlan'); const plan = parseAutomaticFigurePlan(result.text, p)
              for (const issue of plan.issues) figureNote('附图待核验', issue)
              for (const spec of plan.specs) {
                if (signal.aborted) throw new Error('任务已暂停')
                try { const figure = await renderFigure(spec); figure.abstractFigure = !p.figures.length; p.figures.push(figure) }
                catch (e: any) { figureNote('附图未生成', e.message) }
              }
            } catch (e: any) {
              if (signal.aborted) throw e
              figureNote('附图待补充', '规划未完成：' + e.message + '；可在申请文件中手动制作附图')
            }
            if (!p.figures.length) figureNote('附图待补充', '本次未生成可用附图；未推测结构或实验曲线，可在申请文件中补充真实图纸或手动制作')
          }
          await checkpoint('figures')
        }
        const keys = Object.keys(sectionLabels) as (keyof typeof sectionLabels)[]
        for (let i = 0; i < keys.length; i++) {
          const key = keys[i]
          if (key === 'figures' && !p.figures.length) { await checkpoint(key); continue }
          const step = 'section-' + key
          if (done(step)) continue
          await progress(sectionLabels[key], 52 + i * 6, '分章撰写并保存，缺失数据保留明确占位')
          const result = await ask(key)
          p.workflow!.sections![key] = result.text.replace(/^#{1,6}\s*[^\n]+\n?/, '').trim()
          const combined = keys.filter(k => p.workflow!.sections![k]).map(k => `## ${sectionLabels[k]}\n${p.workflow!.sections![k]}`).join('\n\n')
          recordDraft(p, 'specification', combined, '说明书前一阶段版本'); await checkpoint(step)
        }
        if (!done('abstract')) { await progress('说明书摘要', 85, '概括最终主题和核心手段'); const result = await ask('abstract'); recordDraft(p, 'abstract', result.text, '自动生成前版本'); await checkpoint('abstract') }
        if (!done('review')) {
          await progress('一致性复核', 91, '检查来源、支持关系、缺口与附图')
          const result = await ask('review'); p.workflow!.report = this.reviewReport(p, result.text); await checkpoint('review')
        }
        await progress('导出初稿', 98, '生成可编辑 Word 与待确认清单')
        job.exportPath = await this.exportDraft(p, true)
        await checkpoint('export')
      } else if (job.task === 'facts') await extract()
      else if (job.task === 'titles') { if (!draftEvidence(p).length) await extract(); await progress('标题推荐', 60, '推荐三个标题并保留前几轮'); await analyze('titles') }
      else {
        if (!draftEvidence(p).length) throw new Error('请先提取可定位的事实或确认手动事实')
        await progress('生成正文', 20, '依据可定位事实撰写草稿，人工确认状态保持独立')
        if (job.task === 'research' && (await this.options.settings.get()).protocol !== 'responses') throw new Error('当前接口不支持内置联网检索，请改用 Responses 协议及支持 web_search 的模型，或手动导入检索记录')
        const result = await ask(job.task, undefined, options.instructions || '', job.task === 'research')
        if (job.task === 'research') { p.researchNotes = result.text; result.citations.forEach(c => { if (!p.references.some(r => r.url === c.url)) p.references.push({ id: uid(), title: c.title, publication: '', url: c.url, text: '', verified: false }) }) }
        else recordDraft(p, job.task as DraftKind, result.text, '生成前版本')
        p.draftMode = 'automatic'; await this.save(p)
      }
      Object.assign(job, { status: 'completed', progress: 100, stage: '已完成', message: job.task === 'automatic' ? '专利初稿与待确认清单已生成' : '已完成并保存', updatedAt: new Date().toISOString() })
    } catch (e: any) {
      Object.assign(job, { status: signal.aborted ? job.task === 'automatic' ? 'paused' : 'cancelled' : 'failed', error: e.message, message: signal.aborted ? '已暂停，可继续已保存的阶段' : '当前阶段未完成；已完成内容保持可用', updatedAt: new Date().toISOString() })
      if (p.workflow && job.task === 'automatic') {
        const text = e.partialText || latestOutput
        if (text) p.workflow.pendingOutput = { stage: job.stage, text: text.slice(0, 500000), reason: e.message }
      }
    }
    if (p.workflow && job.task === 'automatic') { p.workflow.job = { ...job }; p.workflow.resumeHash = resumeHash(p) }
    try { await this.save(p); await this.persistJob(job) } catch (e: any) { job.status = 'failed'; job.error = '结果保存失败：' + e.message; await this.persistJob(job).catch(() => {}) }
    return { ...job }
  }
  reviewReport(p: Project, modelReview = '') {
    return `# 专利初稿待确认清单\n\n${modelReview}\n\n## 程序检查\n${checkProject(p).map(f => `- [${f.level}] ${f.title}：${f.detail}`).join('\n')}\n\n## 附图记录\n${(p.workflow?.logs || []).filter(log => ['附图待核验', '附图未生成', '附图待补充'].includes(log.stage)).map(log => '- ' + log.message).join('\n') || `共${p.figures.length}张实际附图，仍需核对图文关系。`}\n\n## 方案缺口\n${(p.innovation?.missingInfo || []).map(s => '- ' + s).join('\n') || '- 请复核实施条件及证据完整性'}\n\n## 来源与状态\n- 共${p.facts.length}条事实，${p.facts.filter(f => f.confirmed).length}条由用户确认；机器提取结果不等于人工确认。\n- ${p.extractionIssues?.length || 0}项摘录/来源问题仍需核验。\n- 公开文献内容不是新增发明贡献的证明，需独立查新和确认差异。\n\n## 检索记录\n${p.researchNotes || '未完成现有技术检索。'}`
  }
  async exportDraft(p: Project, internal = false): Promise<string> {
    if (!internal) this.idle()
    const root = join(this.options.dataRoot, 'exports', p.id); await mkdir(root, { recursive: true })
    const path = join(root, safeName(p.title || p.name) + '-专利初稿.docx')
    await writeFile(path, await buildDocx({ ...p, name: p.title || p.name }))
    await writeFile(join(root, '待确认清单.md'), p.workflow?.report || this.reviewReport(p), 'utf8')
    for (let i = 0; i < p.figures.length; i++) {
      const figure = p.figures[i]
      if (figure.svg) await writeFile(join(root, `图${i + 1}.svg`), figure.svg, 'utf8')
      if (figure.spec) await writeFile(join(root, `图${i + 1}.figure.json`), JSON.stringify(figure.spec, null, 2), 'utf8')
    }
    return path
  }
}
