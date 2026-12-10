import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createProject } from '../src/core/project'
import { assessQuality, parseClarificationQuestions, qualityFingerprint, validateStageOutput } from '../src/core/quality'
import type { Project } from '../src/shared/types'

function ready(): Project {
  const p = createProject('设备控制方法', '控制器采集温度。')
  p.facts = [{ id: 'f1', text: p.brief, quote: p.brief, sourceId: 'brief', confirmed: true, verification: 'matched' }]
  p.drafts = { claims: '1. 一种控制方法，其特征在于控制器采集温度。', abstract: '一种控制器采集温度的方法。', specification: '技术领域\n涉及设备控制。\n背景技术\n现有方法需要改进。\n发明内容\n控制器采集温度。\n具体实施方式\n控制器采集温度。' }
  return p
}
const errors = (stage: string, text: string, p?: Project) => validateStageOutput(stage, text, p).filter(i => i.level === 'error')

describe('stage quality gates', () => {
  it.each(['# 说明书', '说明书', '**说明书摘要**', '## 技术领域'])('retains and flags cross-document claims heading %s', heading => {
    const text = `1. 一种控制方法。\n\n${heading}\n控制方法的其他正文。`
    expect(errors('claims', text).some(i => i.code === 'stage-contamination' && i.location)).toBe(true)
    expect(text).toContain(heading)
  })
  it('accepts normal inline references but requires continuous numbered claims', () => {
    expect(errors('claims', '1. 一种方法，其中说明书所述控制器参照图1工作。\n2. 根据权利要求1所述的方法。')).toEqual([])
    expect(errors('claims', '一种方法。').some(i => i.code === 'claims-format')).toBe(true)
    expect(errors('claims', '1. 一种方法。\n3. 根据权利要求1所述的方法。').some(i => i.code === 'claims-number')).toBe(true)
  })
  it('requires nonempty specification sections with plain or markdown headings', () => {
    expect(errors('specification', ready().drafts.specification)).toEqual([])
    expect(errors('specification', '## 技术领域\n领域。\n## 背景技术\n## 发明内容\n方案。\n## 具体实施方式\n步骤。').some(i => i.code === 'specification-sections')).toBe(true)
    expect(errors('technicalField', '背景技术\n已有控制器。').some(i => i.code === 'stage-contamination')).toBe(true)
  })
  it('limits abstract length and warns about unresolved placeholders', () => {
    expect(errors('abstract', '字'.repeat(301)).some(i => i.code === 'abstract-length')).toBe(true)
    expect(errors('abstract', '字'.repeat(300))).toEqual([])
    expect(validateStageOutput('abstract', '一种【待补充：控制器型号】控制方法。').some(i => i.level === 'warning')).toBe(true)
  })
  it('checks actual figures while excluding bracketed missing-figure placeholders', () => {
    const p = ready(); p.figures = [{ id: 'fig', title: '流程', png: '', hash: 'a', width: 100, height: 100, abstractFigure: false }]
    for (const text of ['本申请无附图。', '尚未提供附图。', '正式附图文件待制图【待补充：正式附图文件】。']) expect(errors('figures', text, p).some(i => i.code === 'figure-contradiction')).toBe(true)
    expect(errors('embodiments', '如图2所示，控制器采样。', p).some(i => i.code === 'figure-reference')).toBe(true)
    const placeholder = validateStageOutput('embodiments', '【待补充：图2】', p)
    expect(placeholder.some(i => i.level === 'warning')).toBe(true)
    expect(placeholder.some(i => i.code === 'figure-reference')).toBe(false)
    expect(errors('figures', '图1为流程图。', p)).toEqual([])
  })
  it.each(['【待绘制：图2】', '[图2待提供]', '【待补图2】'])('treats missing-figure marker %s as a warning rather than an actual citation', text => {
    const issues = validateStageOutput('figures', text, ready())
    expect(issues.some(i => i.level === 'warning')).toBe(true)
    expect(issues.some(i => i.code === 'figure-reference')).toBe(false)
  })
  it('catches both defects from the preserved actual full-flow output', () => {
    const p = JSON.parse(readFileSync('outputs/codex-mcp-fullflow/项目备份.json', 'utf8')) as Project
    expect(errors('claims', p.drafts.claims, p).some(i => i.code === 'stage-contamination')).toBe(true)
    expect(errors('specification', p.drafts.specification, p).some(i => i.code === 'figure-contradiction')).toBe(true)
  })
})

describe('quality assessment and review invalidation', () => {
  it('requires explicit matching human confirmation and usable confirmed facts', () => {
    const p = ready()
    expect(assessQuality(p).status).toBe('awaiting_review')
    p.quality = { ...assessQuality(p), status: 'human_confirmed', humanConfirmedAt: '2026-12-10' }
    expect(assessQuality(p).status).toBe('human_confirmed')
    p.drafts.abstract += '进一步记录温度。'
    expect(assessQuality(p).status).toBe('awaiting_review')
    p.facts[0].confirmed = false
    p.quality = { ...assessQuality(p), status: 'human_confirmed', humanConfirmedAt: '2026-12-10' }
    expect(assessQuality(p).status).not.toBe('human_confirmed')
    p.facts[0].confirmed = true; p.facts[0].verification = 'unmatched'
    expect(assessQuality(p).status).toBe('needs_revision')
  })
  it('prioritizes unanswered clarification and then validation errors', () => {
    const p = ready(); p.drafts.claims = ''
    p.clarifications = { sourceHash: 'h', questions: [{ id: 'q', question: '采集后如何判定？', sourceFactIds: ['f1'] }] }
    expect(assessQuality(p).status).toBe('needs_clarification')
    p.clarifications.questions[0].answer = '按温度阈值判定。'
    expect(assessQuality(p).status).toBe('needs_revision')
  })
  it('fingerprints content, evidence, figures and answers but excludes volatile metadata', () => {
    const p = ready(), original = qualityFingerprint(p)
    p.updatedAt = 'later'; p.runs.push({ id: 'run', task: 'claims', model: 'x', createdAt: 'now', inputTokens: 1, outputTokens: 1 }); p.quality = assessQuality(p)
    expect(qualityFingerprint(p)).toBe(original)
    for (const change of [(q: Project) => { q.facts[0].confirmed = false }, (q: Project) => { q.brief += '变化' }, (q: Project) => { q.figures.push({ id: 'fig', title: '流程', hash: 'b', png: '', width: 10, height: 10, abstractFigure: false }) }, (q: Project) => { q.clarifications = { sourceHash: 's', questions: [{ id: 'q', question: '如何采样？', sourceFactIds: ['f1'], answer: '连续采样' }] } }]) {
      const q = structuredClone(p); change(q); expect(qualityFingerprint(q)).not.toBe(original)
    }
  })
  it.each(['claim text', 'fact confirmation', 'project name'])('requires a fresh model review after unresolved errors and changes to %s', change => {
    const p = ready()
    if (change === 'fact confirmation') p.facts[0].confirmed = false
    p.reviewIssues = { fingerprint: qualityFingerprint(p), issues: [{ code: 'unsupported-step', level: 'error', title: '来源不足', detail: '控制步骤缺少来源。', kind: 'claims' }] }
    expect(assessQuality(p).status).toBe('needs_revision')
    if (change === 'claim text') p.drafts.claims += '执行采样。'
    else if (change === 'fact confirmation') p.facts[0].confirmed = true
    else p.name += '新版'
    expect(assessQuality(p).status).toBe('needs_revision')
    expect(assessQuality(p).issues.some(i => i.code === 'review-needs-refresh' && i.level === 'error')).toBe(true)
    expect(assessQuality(p).issues.some(i => i.code === 'unsupported-step')).toBe(false)
    p.quality = { ...assessQuality(p), status: 'human_confirmed', humanConfirmedAt: '2026-12-10' }
    expect(assessQuality(p).status).toBe('needs_revision')
    p.reviewIssues = { fingerprint: qualityFingerprint(p), issues: [] }
    delete p.quality
    expect(assessQuality(p).status).toBe('awaiting_review')
  })
  it('blocks review while rejected workflow output awaits processing and invalidates its stamp', () => {
    const p = ready(), original = qualityFingerprint(p)
    p.quality = { ...assessQuality(p), status: 'human_confirmed', humanConfirmedAt: '2026-12-10' }
    p.workflow = {
      job: { id: 'j', projectId: p.id, task: 'automatic', status: 'failed', stage: 'claims', progress: 40, message: '待处理', startedAt: 'now', updatedAt: 'now' },
      sourceHash: 'source', completedSteps: [], logs: [],
      pendingOutput: { stage: 'claims', text: '不合格的权利要求书候选', reason: '缺少编号' }
    }
    expect(qualityFingerprint(p)).not.toBe(original)
    expect(assessQuality(p).status).toBe('needs_revision')
    expect(assessQuality(p).issues.some(issue => issue.code === 'workflow-pending-output' && issue.level === 'error' && issue.location?.includes('claims'))).toBe(true)
    p.quality = { ...assessQuality(p), status: 'human_confirmed', humanConfirmedAt: '2026-12-10' }
    expect(assessQuality(p).status).toBe('needs_revision')
    const pendingStamp = qualityFingerprint(p)
    p.workflow.pendingOutput!.text += '修改后的候选'
    expect(qualityFingerprint(p)).not.toBe(pendingStamp)
    delete p.workflow.pendingOutput
    expect(qualityFingerprint(p)).toBe(original)
    expect(assessQuality(p).status).toBe('awaiting_review')
  })
})

describe('strict source-linked clarification parsing', () => {
  it('deduplicates real usable fact links and questions with fresh identifiers', () => {
    const raw = JSON.stringify({ questions: [{ question: '  如何判断无效采样？ ', sourceFactIds: ['f1', 'f1'] }, { question: '如何判断无效采样？', sourceFactIds: ['f1'] }] })
    const qs = parseClarificationQuestions(raw, ready())
    expect(qs).toHaveLength(1); expect(qs[0].sourceFactIds).toEqual(['f1']); expect(qs[0].id).toBeTruthy()
    expect(parseClarificationQuestions('{"questions":[]}', ready())).toEqual([])
  })
  it.each(['not json', '{"questions":[{"question":"如何采样？","sourceFactIds":[]}]}', '{"questions":[{"question":"如何采样？","sourceFactIds":["invented"]}]}', '{"questions":[],"answer":"extra"}', JSON.stringify({ questions: Array.from({ length: 11 }, (_, i) => ({ question: `问题${i}`, sourceFactIds: ['f1'] })) })])('rejects malformed or unsupported JSON %s', raw => {
    expect(() => parseClarificationQuestions(raw, ready())).toThrow()
  })
  it('rejects a source-linked fact whose source is no longer usable', () => {
    const p = ready(); p.brief = '其他资料'
    expect(() => parseClarificationQuestions('{"questions":[{"question":"如何采样？","sourceFactIds":["f1"]}]}', p)).toThrow()
  })
})
