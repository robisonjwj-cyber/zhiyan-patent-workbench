import type { ClarificationQuestion, DraftKind, Project, QualityAssessment, QualityIssue } from '../shared/types'
import { checkProject } from './checks'
import { usableFacts } from './evidence'
import { uid } from './project'

const chapterTitles: Record<string, string> = { technicalField: '技术领域', background: '背景技术', content: '发明内容', figures: '附图说明', embodiments: '具体实施方式' }
const headings = ['权利要求书', '说明书', '说明书摘要', '摘要', ...Object.values(chapterTitles), '发明名称']
const missingPlaceholder = /【[^】]*(?:待补充|待补图|待验证|待确认|待核验|待绘制|待制图|待提供|缺失)[^】]*】|\[[^\]\n]*(?:待补充|待补图|待验证|待确认|待核验|待绘制|待制图|待提供|缺失)[^\]\n]*\]/g

function heading(line: string): string | undefined {
  const clean = line.trim().replace(/^#{1,6}\s*/, '').replace(/^(?:\*\*|__)(.*)(?:\*\*|__)$/, '$1').replace(/[：:]$/, '').trim()
  return headings.includes(clean) ? clean : undefined
}
function kindFor(stage: string): DraftKind {
  return stage === 'claims' || stage === 'abstract' ? stage : 'specification'
}

/** Inspect without trimming or rewriting: rejected raw text remains available to the caller. */
export function validateStageOutput(stage: string, text: string, project?: Project): QualityIssue[] {
  const issues: QualityIssue[] = [], kind = kindFor(stage)
  const add = (code: string, level: QualityIssue['level'], title: string, detail: string, line?: number) => issues.push({ code, level, title, detail, kind, location: `${stage}${line === undefined ? '' : `:行${line}`}` })
  if (!text.trim()) { add(`${stage}-empty`, 'error', '阶段输出为空', '生成结果必须包含当前阶段的正文。'); return issues }
  const lines = text.split(/\r?\n/)
  const found = lines.flatMap((line, i) => { const title = heading(line); return title ? [{ title, line: i + 1 }] : [] })
  const allowed = stage === 'specification' ? ['说明书', '发明名称', ...Object.values(chapterTitles)] : stage === 'claims' ? ['权利要求书'] : stage === 'abstract' ? ['摘要', '说明书摘要'] : [chapterTitles[stage]].filter(Boolean)
  for (const item of found) if (!allowed.includes(item.title)) add('stage-contamination', 'error', '输出混入其他文档或章节', `当前阶段为${chapterTitles[stage] || stage}，发现独立标题“${item.title}”；请重新生成当前阶段，不应截断后直接接受。`, item.line)
  if (stage === 'claims') {
    const numbers = [...text.matchAll(/^\s*(?:\*\*)?(\d+)[.、．]\s*/gm)].map(match => ({ number: +match[1], line: text.slice(0, match.index).split('\n').length }))
    if (!numbers.length) add('claims-format', 'error', '未识别到权利要求编号', '每项权利要求应以“1. ”等编号开始。')
    numbers.forEach((item, i) => { if (item.number !== i + 1) add('claims-number', 'error', '权利要求编号不连续', `第${i + 1}项识别编号为${item.number}。`, item.line) })
  }
  if (stage === 'abstract') {
    const body = lines.filter(line => !['摘要', '说明书摘要'].includes(heading(line) || '')).join('\n').replace(/[#*`\s]/g, '')
    if (body.length > 300) add('abstract-length', 'error', '摘要超过300字', `摘要按非空白字符计数为${body.length}字；应压缩至300字以内。`)
  }
  if (stage === 'specification') {
    const required = ['技术领域', '背景技术', '发明内容', '具体实施方式', ...(project?.figures.length ? ['附图说明'] : [])]
    const missing = required.filter(title => !found.some((section, i) => section.title === title && lines.slice(section.line, found[i + 1] ? found[i + 1].line - 1 : lines.length).join('\n').trim()))
    if (missing.length) add('specification-sections', 'error', '说明书章节缺失或为空', `请补齐：${missing.join('、')}。`)
  }
  for (const match of text.matchAll(missingPlaceholder)) add('draft-placeholders', 'warning', '初稿仍含待补充内容', match[0], text.slice(0, match.index).split('\n').length)
  if (project) {
    // Bracketed source gaps are warnings, not factual citations to nonexistent figures.
    const citationText = text.replace(missingPlaceholder, match => ' '.repeat(match.length))
    const cited = new Set<number>()
    for (const match of citationText.matchAll(/图\s*(\d+)(?:\s*(?:至|到|[-–—~～])\s*(?:图\s*)?(\d+))?/g)) {
      const start = +match[1], end = match[2] ? +match[2] : start
      if (start < 1 || start > project.figures.length || end < start || end > project.figures.length) {
        const number = start < 1 || start > project.figures.length ? start : end
        if (!cited.has(number)) { cited.add(number); add('figure-reference', 'error', `正文引用的图${number}不存在`, `当前实际附图共${project.figures.length}幅，请核对图号。`, text.slice(0, match.index).split('\n').length) }
      }
    }
    if (project.figures.length) {
      const contradiction = /(?:本(?:申请|方案|发明|项目)[^。；\n]{0,12})?(?:无附图|没有(?:提供|生成|绘制)?附图|不(?:含|包含|提供)附图)|(?:尚未|未曾|未)(?:提供|生成|绘制|上传|形成)(?:正式|实际|任何)?附图|(?:正式)?附图(?:文件)?[^。；\n]{0,10}(?:待制图|待绘制|尚未绘制|尚未提供|未提供)|(?:待制图|待绘制)[^。；\n]{0,8}附图/g
      for (const match of citationText.matchAll(contradiction)) add('figure-contradiction', 'error', '附图描述与实际文件矛盾', `项目已有${project.figures.length}幅附图，正文却称“${match[0]}”；请以实际附图为准。`, text.slice(0, match.index).split('\n').length)
    }
  }
  return issues
}

/** Only reviewable content participates; runtime logs and generated timestamps do not. */
export function qualityFingerprint(p: Project): string {
  const content = {
    name: p.name, title: p.title, brief: p.brief, drafts: p.drafts, ...(p.workflow?.instructions?{requirements:p.workflow.instructions}:{}),
    documents: p.documents.map(d => ({ id: d.id, name: d.name, text: d.text, hash: d.hash, included: d.included, role: d.role, pages: d.pages })),
    facts: p.facts, extractionIssues: p.extractionIssues?.map(({ createdAt: _, ...issue }) => issue),
    references: p.references, figures: p.figures.map(f => ({ id: f.id, title: f.title, hash: f.hash, spec: f.spec, abstractFigure: f.abstractFigure })),
    researchNotes: p.researchNotes, innovation: p.innovation, pendingOutput: p.workflow?.pendingOutput,
    clarifications: p.clarifications && { sourceHash: p.clarifications.sourceHash, questions: p.clarifications.questions.map(({ answeredAt: _, ...question }) => question) }
  }
  // Sort object keys recursively so import/export property order cannot invalidate a review.
  const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([key, item]) => [key, stable(item)])) : value
  const text = JSON.stringify(stable(content))
  // This is a content stamp, not an authentication token. Four independent lanes
  // keep it synchronous and usable in both the Electron renderer and backend.
  const hashes = [2166136261, 3339675911, 2246822507, 3266489909]
  const primes = [16777619, 2246822519, 3266489917, 668265263]
  for (let i = 0; i < text.length; i++) for (let lane = 0; lane < hashes.length; lane++) hashes[lane] = Math.imul(hashes[lane] ^ text.charCodeAt(i), primes[lane])
  return `${text.length.toString(16)}-${hashes.map(hash => (hash >>> 0).toString(16).padStart(8, '0')).join('')}`
}

export function assessQuality(p: Project): QualityAssessment {
  const fingerprint = qualityFingerprint(p)
  const issues: QualityIssue[] = checkProject(p).map(issue => ({ ...issue, location: 'project' }))
  // The stage validator understands both plain and Markdown section titles.
  const stageIssues = (['claims', 'specification', 'abstract'] as const).flatMap(stage => validateStageOutput(stage, p.drafts[stage], p))
  if (!stageIssues.some(issue => issue.code === 'specification-sections')) {
    const index = issues.findIndex(issue => issue.code === 'specification-sections'); if (index !== -1) issues.splice(index, 1)
  }
  // checkProject's legacy figure regex also reads bracketed placeholders as actual citations.
  for (let i = issues.length - 1; i >= 0; i--) if (issues[i].code === 'figure-reference') issues.splice(i, 1)
  issues.push(...stageIssues)
  if(p.sourceAudit){
    if(p.sourceAudit.fingerprint!==sourceAuditFingerprint(p))issues.push({code:'source-audit-stale',level:'error',title:'内容变化后需重新核对来源归属',detail:'上次来源核验不再适用于当前正文或资料。请重新复核；仅确认事实不会改变来源判定。',location:'review'})
    else for(const finding of p.sourceAudit.findings)issues.push({code:'source-audit-inference',level:'error',title:'AI推断尚待确认',detail:finding.statement+'；原文依据：'+(finding.sourceFactIds.join('、')||'未找到直接出处')+'；'+finding.reason,kind:finding.kind,location:finding.kind})
  }
  const usable = new Set(usableFacts(p).map(fact => fact.id))
  if (p.facts.some(fact => !usable.has(fact.id))) issues.push({ code: 'facts-unusable', level: 'error', title: '存在来源失效的技术事实', detail: '事实必须有有效来源、匹配摘录及受支持的数值；人工确认不能替代来源核验。', location: 'facts' })
  if (p.reviewIssues?.fingerprint === fingerprint) issues.push(...p.reviewIssues.issues)
  else if (p.reviewIssues?.issues.some(issue => issue.level === 'error')) issues.push({ code: 'review-needs-refresh', level: 'error', title: '修改后仍需重新进行一致性审查', detail: '上次一致性审查发现的问题尚未通过复查。请重新运行一致性审查；修改文字、确认事实或更名不能直接清除该问题。', location: 'review' })
  if (p.workflow?.pendingOutput) {
    const output = p.workflow.pendingOutput
    issues.push({ code: 'workflow-pending-output', level: 'error', title: '仍有未通过校验的生成结果待处理', detail: output.reason || '请处理当前阶段未通过校验的候选结果后重新审核。', kind: kindFor(output.stage), location: `workflow:${output.stage}` })
  }
  const pending = p.clarifications?.questions.some(question => !question.answer?.trim())
  const errors = issues.some(issue => issue.level === 'error')
  const confirmed = p.facts.length > 0 && p.facts.every(fact => fact.confirmed && usable.has(fact.id))
  const human = !pending && !errors && confirmed && p.quality?.status === 'human_confirmed' && p.quality.fingerprint === fingerprint && !!p.quality.humanConfirmedAt
  return { status: pending ? 'needs_clarification' : errors ? 'needs_revision' : human ? 'human_confirmed' : 'awaiting_review', fingerprint, checkedAt: new Date().toISOString(), issues, ...(human ? { humanConfirmedAt: p.quality!.humanConfirmedAt } : {}) }
}

/** Confirming an unchanged fact is review metadata, not a change to its source meaning. */
export function sourceAuditFingerprint(p:Project):string {
  return qualityFingerprint({...p,name:'',facts:p.facts.map(f=>({...f,confirmed:false}))})
}

export function parseClarificationQuestions(raw: string, p: Project): ClarificationQuestion[] {
  let value: unknown
  try { value = JSON.parse(raw.trim()) } catch { throw new Error('澄清结果必须是有效 JSON：{"questions":[...]}') }
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => key !== 'questions') || !Array.isArray((value as { questions?: unknown }).questions)) throw new Error('澄清结果格式错误：仅接受 questions 数组')
  const rows = (value as { questions: unknown[] }).questions
  if (rows.length > 10) throw new Error('澄清问题不能超过10项')
  const usable = new Set(usableFacts(p).map(fact => fact.id)), seen = new Set<string>(), result: ClarificationQuestion[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row).some(key => !['question', 'sourceFactIds'].includes(key))) throw new Error('澄清问题格式错误')
    const item = row as { question?: unknown; sourceFactIds?: unknown }
    if (typeof item.question !== 'string' || !item.question.trim() || item.question.length > 3000 || !Array.isArray(item.sourceFactIds) || !item.sourceFactIds.length || item.sourceFactIds.some(id => typeof id !== 'string' || !usable.has(id))) throw new Error('澄清问题必须包含非空问题和真实可用的来源事实编号')
    const question = item.question.trim(), key = question.replace(/\s/g, '')
    if (seen.has(key)) continue
    seen.add(key); result.push({ id: uid(), question, sourceFactIds: [...new Set(item.sourceFactIds as string[])] })
  }
  return result
}
