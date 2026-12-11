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
import { parseAutomaticFigurePlan, unnumberedFigureTitle } from '../core/figure-plan'
import { renderFigure } from './figure-renderer'
import { assessQuality, validateStageOutput, parseClarificationQuestions, qualityFingerprint } from '../core/quality'
import { parseReviewResult } from '../core/review-result'
import { validateSourceFindings, recordSourceAudit } from '../core/source-audit'
import { findUnsupportedEvidenceAtom } from '../core/evidence'
import { clarificationSignature, currentClarifications } from '../core/clarification'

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
  private invalidateClarifications(p:Project) {
    if(!p.clarifications||currentClarifications(p))return
    const old=p.clarifications
    p.clarificationHistory=[...(p.clarificationHistory||[]),structuredClone(old)].slice(-20)
    const questionIds=new Set(old.questions.map(q=>q.id)),supplements=new Set(p.documents.filter(d=>d.clarificationId&&questionIds.has(d.clarificationId)).map(d=>d.id))
    p.documents.forEach(d=>{if(supplements.has(d.id))d.included=false})
    p.facts=p.facts.filter(f=>!supplements.has(f.sourceId));p.clarifications=undefined
  }
  private async save(p: Project) { p.quality = assessQuality(p); const saved = await this.store.save(p); Object.assign(p, saved); this.emit(p); return saved }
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
    incoming.quality = previous.quality; incoming.clarifications = previous.clarifications; incoming.clarificationHistory=previous.clarificationHistory; incoming.reviewIssues = previous.reviewIssues; incoming.rejectedOutputs = previous.rejectedOutputs
    incoming.qualityReport=previous.qualityReport;incoming.sourceAudit=previous.sourceAudit
    for (const kind of ['claims', 'specification', 'abstract'] as DraftKind[]) if (incoming.drafts[kind] !== texts[kind]) recordDraft(incoming, kind, texts[kind], '编辑前版本')
    this.invalidateClarifications(incoming);incoming.quality = assessQuality(incoming)
    const result = await this.store.save(incoming); if (notify) this.emit(result); return result
  }
  async answerClarifications(id:string, answers:{id:string;answer:string}[], expectedHash:string, origin:'user'|'mcp'='user') {
    this.idle(); this.reserved=true
    try {
      const p=await this.store.load(id); const pending=p.clarifications
      if(!pending || expectedHash!==pending.sourceHash || !currentClarifications(p))throw new Error('资料、事实或问题已变化，请重新载入并重新运行澄清后答复')
      const unresolved=pending.questions.filter(q=>!q.answer?.trim())
      if(!Array.isArray(answers)||!answers.length||answers.length>pending.questions.length||unresolved.some(q=>!answers.some(a=>a.id===q.id))||new Set(answers.map(a=>a.id)).size!==answers.length||answers.some(a=>!pending.questions.some(q=>q.id===a.id)||typeof a.answer!=='string'||!a.answer.trim()||a.answer.length>3000))throw new Error('请为所有待澄清问题提供有效答复，不接受未知或重复问题')
      if(answers.some(a=>pending.questions.some(q=>q.id===a.id&&q.answer&&q.answer!==a.answer.trim())))p.clarificationHistory=[...(p.clarificationHistory||[]),structuredClone(pending)].slice(-20)
      for(const a of answers){const q=pending.questions.find(q=>q.id===a.id)!;if(q.answer===a.answer.trim())continue;q.answer=a.answer.trim();q.answeredAt=new Date().toISOString();q.origin=origin
        let doc=p.documents.find(d=>d.clarificationId===q.id);const text=`问题：${q.question}\n答复：${q.answer}`
        if(doc){doc.text=text;doc.hash=uid();doc.included=true;doc.importedAt=q.answeredAt}else{doc={id:uid(),name:origin==='mcp'?'经授权客户端提交的澄清答复':'用户提交的澄清答复',text,hash:uid(),importedAt:q.answeredAt,role:'own',included:true,clarificationId:q.id};p.documents.push(doc)}
        const fact=p.facts.find(f=>f.sourceId===doc!.id)
        if(fact)Object.assign(fact,{text:q.answer,quote:text,confirmed:false,verification:'matched'});else p.facts.push({id:uid(),text:q.answer,sourceId:doc.id,quote:text,sourceRole:'own',confirmed:false,verification:'matched'})
      }
      pending.sourceHash=clarificationSignature(p)
      if(p.workflow){p.workflow.completedSteps=p.workflow.completedSteps.filter(s=>s.startsWith('extract-')||['extraction','analysis','clarification'].includes(s));p.workflow.sections={};p.workflow.pendingOutput=undefined;p.workflow.job={...p.workflow.job,status:'paused',stage:'澄清答复已保存',message:'可从检查点继续生成并重新复核',updatedAt:new Date().toISOString()}}
      const canonical=validateProject(p)
      if(canonical.workflow){canonical.workflow.sourceHash=materialHash(canonical);canonical.workflow.resumeHash=resumeHash(canonical)}
      const saved=await this.save(canonical);if(saved.workflow)await this.persistJob(saved.workflow.job);return saved
    } finally { this.reserved=false }
  }
  async confirmQuality(id:string, fingerprint:string) {
    this.idle();this.reserved=true
    try {const p=await this.store.load(id);const assessment=assessQuality(p)
      if(assessment.fingerprint!==fingerprint)throw new Error('稿件已变化，请重新核对当前版本')
      if(p.workflow?.pendingOutput||assessment.issues.some(i=>i.level==='error')||p.clarifications?.questions.some(q=>!q.answer?.trim())||!p.facts.length||p.facts.some(f=>!f.confirmed)||draftEvidence(p).length!==p.facts.length)throw new Error('请先处理内容错误、未完成输出、澄清问题并核对全部事实来源')
      p.quality={...assessment,status:'human_confirmed',humanConfirmedAt:new Date().toISOString()};return await this.save(p)
    }finally{this.reserved=false}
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
      if(!options.resume)this.invalidateClarifications(p)
      if(task==='automatic'&&!options.resume&&currentClarifications(p)&&p.clarifications?.questions.some(q=>!q.answer?.trim()))throw new Error('请先答复当前关键技术澄清问题，再从检查点继续')
      const settings = await this.options.settings.get()
      if (!settings.hasKey || !settings.model) throw new Error('请先配置 API 地址、模型和密钥')
      if (!p.documents.some(d => d.included !== false) && !p.brief.trim() && !p.facts.some(f => f.confirmed)) throw new Error('请先导入资料、填写技术构思或添加已确认事实')
      if (options.resume && (!p.workflow || p.workflow.sourceHash !== materialHash(p))) throw new Error('资料或来源类型已变化，无法沿用旧检查点，请重新自动生成')
      if (options.resume && (!p.workflow?.resumeHash || p.workflow.resumeHash !== resumeHash(p))) throw new Error('正文、标题或事实等内容已修改，旧检查点不能覆盖人工修订，请保留修改后重新自动生成')
      const now = new Date().toISOString(); job = { id: uid(), projectId: id, task, status: 'running', stage: '准备', progress: 0, message: '正在准备任务', startedAt: now, updatedAt: now }
      if (task === 'automatic') {
        if(options.resume&&options.instructions?.trim()&&options.instructions!==p.workflow?.instructions)throw new Error('续跑须沿用已保存的成稿要求；修改要求请重新自动生成，不能混用旧检查点')
        const old = options.resume ? p.workflow : undefined
        p.workflow = { job, completedSteps: old?.completedSteps || [], sourceHash: materialHash(p), resumeHash: resumeHash(p), logs: old?.logs || [], report: old?.report, sections: old?.sections || {}, searchRequested: options.search ?? old?.searchRequested, pendingOutput: old?.pendingOutput, instructions:options.resume ? old?.instructions || '' : options.instructions ?? p.workflow?.instructions ?? '' }
        p.workflow.resumeHash=resumeHash(p)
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
    const ask = async (stage: string, segments?: SourceSegment[], extra = '', webSearch = false, promptProject = p) => {
      latestOutput = ''; const settings = await this.options.settings.get(); const key = await this.options.settings.key()
      const configured = { ...settings, maxTokens: Math.min(settings.maxTokens, settings.modelMaxOutputTokens || Infinity) }
      const savedRequirements=p.workflow?.instructions||''
      const taskRequirements=job.task==='automatic'?'':options.instructions||''
      const requirements=[savedRequirements,taskRequirements!==savedRequirements?taskRequirements:''].filter(Boolean).join('\n')
      const diagnostics=extra&&extra!==requirements&&extra!==savedRequirements?extra:''
      const prompt = buildWorkflowPrompt(promptProject, stage, segments) + (requirements ? '\n[已保存的项目成稿要求，所有阶段及续跑均适用；不得改变当前阶段的输出结构]\n' + requirements : '') + (diagnostics?'\n[本阶段校验与修正提示]\n'+diagnostics:'')
      if (prompt.length > 240000) throw new Error('本阶段事实量超过安全上下文范围，请缩小选中资料或拆分项目；已提取内容均已保存')
      const response = await this.model(configured, key, prompt, signal, text => { latestOutput += text; this.options.onProgress?.({ task: job.task, text, stage, progress: job.progress }) }, webSearch)
      latestOutput = response.text
      if (signal.aborted) throw new Error('任务已暂停')
      p.runs.unshift({ id: uid(), task: job.task, model: settings.model, createdAt: new Date().toISOString(), inputTokens: response.inputTokens, outputTokens: response.outputTokens }); p.runs = p.runs.slice(0, 500)
      return response
    }
    const checkpoint = async (name: string) => { if (p.workflow && job.task === 'automatic') { if (!p.workflow.completedSteps.includes(name)) p.workflow.completedSteps.push(name); p.workflow.pendingOutput = undefined; p.workflow.resumeHash = resumeHash(p) }; await this.save(p) }
    const done = (name: string) => job.task === 'automatic' && !!p.workflow?.completedSteps.includes(name)
    const rejectOutput=async(stage:string,text:string,reason:string)=>{p.rejectedOutputs=[...(p.rejectedOutputs||[]),{id:uid(),stage,text:text.slice(0,500000),reason:reason.slice(0,3000),createdAt:new Date().toISOString()}].slice(-20);await this.save(p)}
    const validated=async(stage:string)=>{
      let text=(await ask(stage)).text
      for(let attempt=0;attempt<2;attempt++){
        const issues=validateStageOutput(stage,text,p).filter(i=>i.level==='error')
        if(!issues.length)return text
        const reason=issues.map(i=>i.title+'：'+i.detail).join('\n');await rejectOutput(stage,text,reason)
        if(attempt===1)throw new Error('章节校验未通过，原始响应已保留，已有正文未覆盖：'+reason.slice(0,700))
        text=(await ask(stage,undefined,`[仅修正本阶段一次]\n${reason}\n只返回当前阶段的正文，不输出其他文档或解释。保持原有有据技术参数与方案，不替用户决策；不编造缺口。待修正响应：\n${text.slice(0,60000)}`)).text
      }
      throw new Error('章节校验失败')
    }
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
    const structured=async<T>(stage:string,parse:(text:string)=>T,promptProject=p,extra=''):Promise<T>=>{
      let text=(await ask(stage,undefined,extra,false,promptProject)).text
      for(let i=0;i<2;i++){try{return parse(text)}catch(e:any){await rejectOutput(stage,text,e.message);if(i===1)throw e;text=(await ask(stage,undefined,`${extra}\n仅重试一次：${e.message}。严格按本阶段JSON结构返回，不使用Markdown、不返回其他阶段。`,false,promptProject)).text}}
      throw new Error('结构化结果无效')
    }
    const observedSourceFindings:ReturnType<typeof validateSourceFindings>=[]
    const reviewed=(stage:string,promptProject=p,extra='')=>structured(stage,raw=>{
      const result=parseReviewResult(raw,true)
      result.sourceFindings=validateSourceFindings(result.sourceFindings,promptProject)
      const untracked=result.issues.some(issue=>{
        const sourceRisk=/(推断|推得|引入未确认的技术特征)/.test(issue.detail)||(/(?:没有|缺乏|无|未)[^。\n]{0,12}(?:原文|来源|出处)[^。\n]{0,12}(?:支持|依据|记载)|(?:原文|披露)[^。\n]{0,12}(?:未|没有|无)[^。\n]{0,12}(?:支持|依据|记载)/.test(issue.detail)&&/(表述|特征|断言|确定性|排除|结论|说法)/.test(issue.detail))
        return issue.level==='warning'&&sourceRisk&&!/已标(?:注|明)[^。\n]{0,40}(?:预期|待验证|推断待核对)/.test(issue.detail)&&!result.sourceFindings!.some(f=>f.kind===issue.kind)
      })
      if(untracked)throw new Error('复核指出技术推断但未定位来源：请在sourceFindings逐字列出相关正文和出处，不能只放在warning中视为通过；普通已明确标注的预期研究建议无需阻塞')
      observedSourceFindings.push(...result.sourceFindings)
      return result
    },promptProject,extra)
    const consistency=async()=>{
      const review=await reviewed('review')
      let report=review.summary;let finalIssues=review.issues
      const correctiveIssues:(typeof finalIssues[number]&{rejectedCorrection?:true})[]=[]
      const pool=draftEvidence(p).map(f=>f.text+'\n'+f.quote).join('\n')+'\n'+Object.values(p.drafts).join('\n')
      const prepare=async(result:ReturnType<typeof parseReviewResult>,base:Project)=>{
        const candidate=structuredClone(base);let applied=false
        for(const kind of ['claims','specification','abstract'] as DraftKind[]){
        const correction=result.corrections[kind];if(correction===undefined||correction===base.drafts[kind])continue
        if(kind==='claims'){await rejectOutput('consistency-'+kind,correction,'最终复核不得自行改变已冻结的权利要求，需人工修改保护范围');correctiveIssues.push({kind,level:'error',detail:'最终复核建议改变权利要求，需人工决定，建议稿保留在未采纳响应中'});continue}
        const errors=validateStageOutput(kind,correction,p).filter(i=>i.level==='error')
        const unsupported=findUnsupportedEvidenceAtom(correction.replace(/【[^】]*】/g,'').replace(/图\s*\d+/g,'图').replace(/权利要求\s*\d+/g,'权利要求'),pool)
        if(errors.length||unsupported){const reason=errors.map(i=>i.detail).join('；')+(unsupported?'；新增无依据数值/公式：'+unsupported:'');await rejectOutput('consistency-'+kind,correction,reason);correctiveIssues.push({kind,level:'error',rejectedCorrection:true,detail:'最终修正未通过校验，原稿已保留：'+reason.slice(0,1500)});continue}
        recordDraft(candidate,kind,correction,'一致性修正前版本');applied=true
        }
        const seen=new Set<string>()
        for(const item of result.figureCorrections||[]){
          try{
            const index=candidate.figures.findIndex(f=>f.id===item.figureId),previous=candidate.figures[index]
            if(seen.has(item.figureId))throw new Error('同一附图不能重复修正')
            seen.add(item.figureId)
            if(!previous?.spec||!['flow','apparatus'].includes(previous.spec.kind)||item.spec.kind!==previous.spec.kind)throw new Error('仅能修正现有可编辑流程/装置图，不得新增图、替换原图类型或改写实验数据')
            if(unnumberedFigureTitle(item.spec.title)!==previous.title)throw new Error('附图名称及图号关系必须保持一致')
            const plan=parseAutomaticFigurePlan(JSON.stringify({figures:[item.spec]}),p)
            if(plan.issues.length||plan.specs.length!==1)throw new Error(plan.issues.join('；')||'无有效修正图')
            if(JSON.stringify(plan.specs[0])===JSON.stringify(previous.spec))continue
            const rendered=await renderFigure(plan.specs[0]);if(signal.aborted)throw new Error('任务已暂停')
            await rejectOutput('prior-figure-consistency',JSON.stringify({id:previous.id,title:previous.title,spec:previous.spec}),'图文一致性修正前的可编辑源，候选须复核通过才采用')
            candidate.figures[index]={...rendered,id:previous.id,abstractFigure:previous.abstractFigure};applied=true
          }catch(e:any){
            if(signal.aborted)throw e
            await rejectOutput('consistency-figures',JSON.stringify(item),e.message)
            correctiveIssues.push({kind:'specification',level:'error',rejectedCorrection:true,detail:'附图修正候选已拒绝：'+e.message})
          }
        }
        return {candidate,applied}
      }
      let {candidate,applied}=await prepare(review,p)
      if(applied){let verified:ReturnType<typeof parseReviewResult>
        const retainCandidate=async(reason:string)=>{for(const kind of ['specification','abstract'] as DraftKind[])if(candidate.drafts[kind]!==p.drafts[kind])await rejectOutput('unverified-consistency-'+kind,candidate.drafts[kind],reason);if(JSON.stringify(candidate.figures)!==JSON.stringify(p.figures))await rejectOutput('unverified-consistency-figures',JSON.stringify(candidate.figures.map(f=>({id:f.id,title:f.title,spec:f.spec}))),reason)}
        for(let attempt=0;;attempt++){
          try{verified=await reviewed('verifyConsistency',candidate)}catch(error){await retainCandidate('修正后复核未完成，候选保留且未覆盖原稿');throw error}
          report+='\n\n## 修正后复核'+(attempt+1)+'\n'+verified.summary
          const errors=verified.issues.filter(i=>i.level==='error')
          // Only one extra targeted pass. Technical/claim decisions stay with the user.
          if(attempt>0||!errors.length||errors.some(i=>i.kind==='claims')||correctiveIssues.some(i=>i.level==='error'&&!i.rejectedCorrection))break
          await retainCandidate('首次修正后复核仍有问题：'+errors.map(i=>i.detail).join('；')+'；保留候选并仅定向重修一次')
          await progress('针对一致性问题修正',93,'按剩余问题修正一次，权利要求保持冻结')
          const repair=await reviewed('repairConsistency',candidate,'[本轮必须逐项解决的剩余问题]\n'+JSON.stringify(verified.issues)+'\n不得只修措辞却保留已指出的规则矛盾；无法依据披露与补充答复消除的技术歧义必须保留error，不能猜测。')
          report+='\n\n## 定向重修\n'+repair.summary
          for(const issue of repair.issues)if(issue.level==='error'&&issue.kind==='claims')correctiveIssues.push(issue)
          const next=await prepare(repair,candidate)
          if(!next.applied)break
          candidate=next.candidate
        }
        finalIssues=verified!.issues
        const suggestions=(['claims','specification','abstract'] as DraftKind[]).filter(kind=>verified!.corrections[kind]&&verified!.corrections[kind]!==candidate.drafts[kind])
        const figureSuggestions=verified!.figureCorrections?.length||0
        if(!verified!.issues.some(i=>i.level==='error')&&!suggestions.length&&!figureSuggestions){
          p.drafts=candidate.drafts;p.history=candidate.history;p.draftContexts=candidate.draftContexts;p.figures=candidate.figures
          for(const issue of correctiveIssues)if(issue.rejectedCorrection){issue.level='warning';issue.detail='无效修正候选已拒绝，实际保留版本已再次复核：'+issue.detail}
        }
        else {await retainCandidate('修正后复核未通过，候选未覆盖原稿');correctiveIssues.push({kind:'specification',level:'error',detail:'自动修正候选未通过复核，原稿保留，候选保留在未采纳输出中'})}
        if(figureSuggestions)correctiveIssues.push({kind:'specification',level:'error',detail:'复核阶段仍要求替换附图，已达到修正上限，需人工处理'})
        for(const kind of suggestions){await rejectOutput('verification-suggestion-'+kind,verified!.corrections[kind]!,'已达到自动修正上限，后续建议保留为人工待办');correctiveIssues.push({kind,level:'error',detail:'修正后复核仍提出正文替换建议，已保留建议稿，需人工处理'})}
      }
      finalIssues=[...finalIssues,...correctiveIssues]
      report+='\n\n## 一致性待办\n'+(finalIssues.map(i=>`- [${i.level}] ${i.kind}：${i.detail}`).join('\n')||'本轮自动复核未报告未解决的一致性问题，仍需人工核对。')
      const sourcePending=recordSourceAudit(p,validateSourceFindings(observedSourceFindings.filter(f=>p.drafts[f.kind].includes(f.statement)),p))
      p.reviewIssues={fingerprint:qualityFingerprint(p),issues:finalIssues.map((issue,i)=>({code:'model-review-'+i,level:issue.level,title:'一致性复核待办',detail:issue.detail,kind:issue.kind,location:issue.kind}))}
      if(!finalIssues.some(i=>i.level==='error'))for(const kind of ['claims','specification','abstract'] as DraftKind[])p.draftContexts[kind]=contextHash(p)
      p.qualityReport=this.reviewReport(p,report);if(p.workflow)p.workflow.report=p.qualityReport
      if(sourcePending){const error=new Error('存在原文未支持的重要AI推断，已标注正文与来源，请明确答复后继续');Object.assign(error,{awaitingInput:true});throw error}
    }
    try {
      if (job.task === 'automatic') {
        if (!done('extraction')) await extract()
        if (!done('analysis')) { await progress('方案与标题', 32, '结合材料形成保护方向、三个标题与缺口清单'); await analyze() }
        if(!done('clarification')){
          this.invalidateClarifications(p)
          await progress('关键技术澄清',35,'检查会改变技术方案的歧义，不替用户决定')
          const previous=currentClarifications(p)?p.clarifications:undefined
          if(!previous?.questions.length||previous.questions.some(q=>!q.answer?.trim())){const questions=await structured('clarify',text=>parseClarificationQuestions(text,p));p.clarifications={sourceHash:clarificationSignature(p,questions),questions}}
          await checkpoint('clarification')
        }
        if(p.clarifications?.questions.some(q=>!q.answer?.trim())){const error=new Error('存在关键技术歧义，请查看项目澄清问题，答复后从检查点继续');Object.assign(error,{awaitingInput:true});throw error}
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
        if (!done('claims')) { await progress('权利要求书', 43, '组织必要特征、从属层级及待确认保护点'); const text = await validated('claims'); recordDraft(p, 'claims', text, '自动生成前版本'); await checkpoint('claims') }
        // Legacy editable auto figures may contain candidate ordinals (e.g. 图4)
        // after some candidates were rejected. The actual array defines numbering.
        for(let i=0;i<p.figures.length;i++){
          const previous=p.figures[i],spec=previous.spec
          if(!spec||previous.title!==spec.title||unnumberedFigureTitle(spec.title)===spec.title)continue
          const title=unnumberedFigureTitle(spec.title)
          const rendered=await renderFigure({...spec,title})
          if(signal.aborted)throw new Error('任务已暂停')
          await rejectOutput('prior-figure-numbering',JSON.stringify({id:previous.id,title:previous.title,spec}),'旧候选图号前缀已移除，实际图号按当前顺序生成；旧可编辑源保留')
          p.figures[i]={...rendered,id:previous.id,abstractFigure:previous.abstractFigure}
          p.workflow!.completedSteps=p.workflow!.completedSteps.filter(step=>!['section-figures','abstract','review','export'].includes(step))
          if(p.workflow!.sections)delete p.workflow!.sections.figures
        }
        if (!done('figures')) {
          if (!p.figures.length) {
            const figureNote = (stage: string, message: string) => { p.workflow!.logs.push({ at: new Date().toISOString(), stage, message }); p.workflow!.logs = p.workflow!.logs.slice(-2000) }
            await progress('规划与绘制附图', 49, '根据可定位事实规划流程、装置或明确披露的化学结构')
            try {
              let raw=(await ask('figurePlan')).text
              let plan:ReturnType<typeof parseAutomaticFigurePlan>={specs:[],issues:[]}
              for(let attempt=0;attempt<2;attempt++){
                try{plan=parseAutomaticFigurePlan(raw,p)}catch(e:any){plan={specs:[],issues:[e.message]}}
                for(const issue of plan.issues)figureNote('附图待核验',issue)
                if(!plan.issues.length)break
                await rejectOutput('figurePlan',raw,plan.issues.join('\n'))
                // Keep partial valid plans; only retry if every candidate was rejected.
                if(plan.specs.length||attempt===1)break
                raw=(await ask('figurePlan',undefined,'[仅修正附图规划一次]\n'+plan.issues.join('\n')+'\n保留实际来源，禁止为了通过校验删除出处或改变阈值。计数只表达有据采样计数，不编造参数。失败JSON：\n'+raw.slice(0,60000))).text
              }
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
          const text = await validated(key)
          p.workflow!.sections![key] = text.replace(new RegExp('^#{1,6}\\s*'+sectionLabels[key]+'\\s*\\n?'), '').trim()
          const combined = keys.filter(k => p.workflow!.sections![k]).map(k => `## ${sectionLabels[k]}\n${p.workflow!.sections![k]}`).join('\n\n')
          recordDraft(p, 'specification', combined, '说明书前一阶段版本'); await checkpoint(step)
        }
        if (!done('abstract')) { await progress('说明书摘要', 85, '概括最终主题和核心手段'); const text = await validated('abstract'); recordDraft(p, 'abstract', text, '自动生成前版本'); await checkpoint('abstract') }
        if (!done('review')) {
          await progress('一致性复核', 91, '检查来源、支持关系、缺口与附图')
          await consistency(); await checkpoint('review')
        }
        await progress('导出初稿', 98, '生成可编辑 Word 与待确认清单')
        job.exportPath = await this.exportDraft(p, true)
        await checkpoint('export')
      } else if (job.task === 'review') { if(!draftEvidence(p).length)throw new Error('没有可用事实，不能复核');if(p.clarifications?.questions.some(q=>!q.answer?.trim()))throw new Error('请先答复关键技术问题');await progress('重新一致性复核',80,'核对当前版本并尝试一次有据修正');if(p.workflow?.pendingOutput){const previous=p.workflow.pendingOutput;await rejectOutput('prior-incomplete-'+previous.stage,previous.text,previous.reason);p.workflow.pendingOutput=undefined}await consistency();await this.save(p) }
      else if (job.task === 'facts') await extract()
      else if (job.task === 'titles') { if (!draftEvidence(p).length) await extract(); await progress('标题推荐', 60, '推荐三个标题并保留前几轮'); await analyze('titles') }
      else {
        if (!draftEvidence(p).length) throw new Error('请先提取可定位的事实或确认手动事实')
        await progress('生成正文', 20, '依据可定位事实撰写草稿，人工确认状态保持独立')
        if (job.task === 'research' && (await this.options.settings.get()).protocol !== 'responses') throw new Error('当前接口不支持内置联网检索，请改用 Responses 协议及支持 web_search 的模型，或手动导入检索记录')
        const result = job.task==='research'?await ask(job.task, undefined, options.instructions || '', true):{text:await validated(job.task),citations:[]}
        if (job.task === 'research') { p.researchNotes = result.text; result.citations.forEach(c => { if (!p.references.some(r => r.url === c.url)) p.references.push({ id: uid(), title: c.title, publication: '', url: c.url, text: '', verified: false }) }) }
        else recordDraft(p, job.task as DraftKind, result.text, '生成前版本')
        p.draftMode = 'automatic'; await this.save(p)
      }
      const quality=assessQuality(p)
      Object.assign(job, { status: 'completed', progress: 100, stage: '流程完成', message: quality.status==='needs_revision'?'流程已完成，内容存在待修正问题；导出文件为待修正草稿':job.task === 'automatic' ? '初稿已生成，等待人工核对；流程完成不等于内容确认完成' : '已完成并保存，仍需人工核对', updatedAt: new Date().toISOString() })
    } catch (e: any) {
      Object.assign(job, { status: e.awaitingInput?'awaiting_input':signal.aborted ? job.task === 'automatic' ? 'paused' : 'cancelled' : 'failed', error: e.awaitingInput?undefined:e.message, stage:e.awaitingInput?'等待技术澄清':job.stage,message: e.awaitingInput?e.message:signal.aborted ? '已暂停，可继续已保存的阶段' : '当前阶段未完成；已完成内容保持可用', updatedAt: new Date().toISOString() })
      if (p.workflow && job.task === 'automatic' && !e.awaitingInput) {
        const text = e.partialText || latestOutput
        if (text) p.workflow.pendingOutput = { stage: job.stage, text: text.slice(0, 500000), reason: e.message }
      }
      if(job.task==='review'&&!e.awaitingInput)p.reviewIssues={fingerprint:qualityFingerprint(p),issues:[{code:'review-failed',level:'error',title:'当前版本复核未完成',detail:e.message}]}
    }
    if (p.workflow && job.task === 'automatic') { p.workflow.job = { ...job }; p.workflow.resumeHash = resumeHash(p) }
    try { await this.save(p); await this.persistJob(job) } catch (e: any) { job.status = 'failed'; job.error = '结果保存失败：' + e.message; await this.persistJob(job).catch(() => {}) }
    return { ...job }
  }
  reviewReport(p: Project, modelReview = '') {
    return `# 专利初稿待确认清单\n\n${modelReview}\n\n## 程序检查\n${checkProject(p).map(f => `- [${f.level}] ${f.title}：${f.detail}`).join('\n')}\n\n## 附图记录\n${(p.workflow?.logs || []).filter(log => ['附图待核验', '附图未生成', '附图待补充'].includes(log.stage)).map(log => '- ' + log.message).join('\n') || `共${p.figures.length}张实际附图，仍需核对图文关系。`}\n\n## 方案缺口\n${(p.innovation?.missingInfo || []).map(s => '- ' + s).join('\n') || '- 请复核实施条件及证据完整性'}\n\n## 来源归属核验\n${p.sourceAudit?p.sourceAudit.findings.length?p.sourceAudit.findings.map(f=>'- [AI推断待确认] '+f.kind+'：'+f.statement+'；依据事实：'+(f.sourceFactIds.join('、')||'未找到直接出处')+'；'+f.reason).join('\n'):'本次来源核验未标出新的重要推断，仍需人工核对原文。':'尚未进行新版来源归属核验。'}\n\n## 来源与状态\n- 共${p.facts.length}条事实，${p.facts.filter(f => f.confirmed).length}条由用户确认；机器提取结果不等于人工确认。\n- ${p.extractionIssues?.length || 0}项摘录/来源问题仍需核验。\n- 公开文献内容不是新增发明贡献的证明，需独立查新和确认差异。\n\n## 检索记录\n${p.researchNotes || '未完成现有技术检索。'}`
  }
  async exportDraft(p: Project, internal = false): Promise<string> {
    if (!internal) this.idle()
    const root = join(this.options.dataRoot, 'exports', p.id); await mkdir(root, { recursive: true })
    const path = join(root, safeName(p.title || p.name) + '-专利初稿.docx')
    await writeFile(path, await buildDocx({ ...p, name: p.title || p.name }))
    await writeFile(join(root, '待确认清单.md'), this.exportReviewChecklist(p), 'utf8')
    for (let i = 0; i < p.figures.length; i++) {
      const figure = p.figures[i]
      if (figure.svg) await writeFile(join(root, `图${i + 1}.svg`), figure.svg, 'utf8')
      if (figure.spec) await writeFile(join(root, `图${i + 1}.figure.json`), JSON.stringify(figure.spec, null, 2), 'utf8')
    }
    return path
  }
  exportReviewChecklist(p:Project):string {
    const quality=assessQuality(p)
    return (p.qualityReport||p.workflow?.report||this.reviewReport(p))+'\n\n## 当前稿件状态与问题定位\n'+quality.status+'\n'+quality.issues.map(i=>`- [${i.level}] ${i.kind||'project'} ${i.location||''} ${i.title}：${i.detail}`).join('\n')
  }
}
