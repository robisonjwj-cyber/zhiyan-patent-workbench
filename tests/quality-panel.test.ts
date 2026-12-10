import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { createProject } from '../src/core/project'
import type { QualityAssessment } from '../src/shared/types'

const assessment = vi.hoisted(() => ({ value: { status: 'awaiting_review', fingerprint: 'current', checkedAt: '', issues: [] } as QualityAssessment }))
vi.mock('../src/core/quality', () => ({ assessQuality: () => assessment.value }))
import { QualityPanel } from '../src/renderer/src/quality-panel'

function render(project = createProject('测试', '传感器采集压力')) {
  return renderToStaticMarkup(createElement(QualityPanel, { project, busy: false, onAnswer: async () => {}, onConfirm: async () => {}, onNavigate: () => {} }))
}
describe('quality review panel', () => {
  it('shows process completion separately from current review status', () => {
    const p = createProject('测试', '')
    p.workflow = { job: { id: 'job', projectId: p.id, task: 'automatic', status: 'completed', stage: '完成', progress: 100, message: '', startedAt: '', updatedAt: '' }, completedSteps: [], sourceHash: '', logs: [] }
    const html = render(p)
    expect(html).toContain('流程已完成')
    expect(html).toContain('待人工复核')
    expect(html).not.toContain('已人工确认')
  })
  it('links questions to fact text and original quotes while identifying MCP answers', () => {
    const p = createProject('测试', '')
    p.facts = [{ id: 'f1', text: '压力采样频率待确定', quote: '按固定频率采样', sourceId: 'd1', confirmed: false }]
    p.documents = [{ id: 'd1', name: '技术交底', text: '按固定频率采样', hash: '', importedAt: '' }]
    p.clarifications = { sourceHash: 'source1', questions: [{ id: 'q1', question: '采样频率是多少？', sourceFactIds: ['f1'] }, { id: 'q2', question: '是否滤波？', sourceFactIds: [], answer: '是', origin: 'mcp' }] }
    const html = render(p)
    expect(html).toContain('压力采样频率待确定')
    expect(html).toContain('按固定频率采样')
    expect(html).toContain('技术交底')
    expect(html).toContain('MCP 客户端补充')
    expect(html).toMatch(/disabled=""[^>]*>提交补充并继续/)
  })
  it('does not offer confirmation when facts are unusable even if assessment says awaiting review', () => {
    const p = createProject('测试', '')
    p.facts = [{ id: 'f1', text: '未知事实', quote: '', sourceId: 'manual', confirmed: false }]
    expect(render(p)).toMatch(/disabled=""[^>]*>确认已核对当前稿件/)
  })
  it('renders current assessment rather than persisted stale human confirmation', () => {
    const p = createProject('测试', '')
    p.quality = { status: 'human_confirmed', fingerprint: 'old', humanConfirmedAt: '2026-12-09', checkedAt: '', issues: [] }
    expect(render(p)).not.toContain('已人工确认')
  })
  it('requires explicit fact confirmation even when a quote matched automatically', () => {
    const p = createProject('测试', '传感器采集压力')
    p.facts = [{ id: 'f1', text: '传感器采集压力', quote: '传感器采集压力', sourceId: 'brief', confirmed: false, verification: 'matched' }]
    const html = render(p)
    expect(html).toMatch(/disabled=""[^>]*>确认已核对当前稿件/)
    expect(html).toContain('请先逐条核对并确认技术事实')
  })
  it('keeps rejected raw output collapsed until explicitly expanded', () => {
    const p = createProject('测试', '')
    p.rejectedOutputs = [{ id: 'r', stage: '说明书', text: 'PRIVATE_RAW_OUTPUT', reason: '章节缺失', createdAt: '' }]
    const html = render(p)
    expect(html).toContain('章节缺失')
    expect(html).not.toContain('PRIVATE_RAW_OUTPUT')
  })
})
