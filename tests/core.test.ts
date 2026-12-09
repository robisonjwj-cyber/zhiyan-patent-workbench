import { describe, expect, it } from 'vitest'
import { createProject, assertDraftReady, parseFacts, contextHash } from '../src/core/project'
import { checkProject } from '../src/core/checks'

describe('patent facts and draft gates', () => {
  it('blocks stale confirmed facts when their source quote no longer exists', () => {
    const p = createProject('温控方案', '加热至60℃')
    p.facts = [{ id: 'f1', text: '加热至80℃', sourceId: 'brief', quote: '80℃', confirmed: true }]
    expect(() => assertDraftReady(p)).toThrow(/来源|摘录/)
  })
  it('blocks drafting when material facts remain unconfirmed', () => {
    const p = createProject('一种调度方法', '降低队列等待')
    p.facts = [{ id: 'f1', text: '每个任务携带截止时间', sourceId: 'manual', quote: '用户确认', confirmed: false }]
    expect(() => assertDraftReady(p)).toThrow(/确认/)
    p.facts[0].confirmed = true
    expect(() => assertDraftReady(p)).not.toThrow()
  })
  it('rejects model facts with nonexistent source identifiers', () => {
    expect(() => parseFacts('{"facts":[{"text":"提高50%","sourceId":"invented","quote":"提高50%"}]}', [])).toThrow(/来源/)
  })
  it('rejects fabricated evidence quotes even for a real source', () => {
    expect(() => parseFacts('{"facts":[{"text":"提高50%","sourceId":"d1","quote":"提高50%"}]}', [{ id: 'd1', text: '尚未开展实验' }] as any)).toThrow(/摘录/)
  })
  it('parses fenced JSON but keeps extracted facts unconfirmed', () => {
    const facts = parseFacts('```json\n{"facts":[{"text":"温度80℃","sourceId":"d1","quote":"80℃"}]}\n```', [{ id: 'd1', text: '加热至80℃' }] as any)
    expect(facts[0].confirmed).toBe(false)
    expect(facts[0].text).toBe('温度80℃')
  })
})

describe('quality review', () => {
  it('keeps machine evidence reviewable without declaring an automatic draft empty', () => {
    const p = createProject('', ''); p.draftMode = 'automatic'
    p.facts = [{ id: 'f1', text: '技术事实', sourceId: 'brief', quote: '技术事实', confirmed: false, verification: 'matched' }]
    expect(checkProject(p).find(f => f.code === 'facts-empty')?.level).toBe('warning')
    expect(checkProject(p).some(f => f.code === 'title-empty')).toBe(true)
  })
  it('marks drafts stale when evidence quotes change without changing fact wording', () => {
    const p = createProject('测试', '')
    p.facts = [{ id: 'f1', text: '传感器采集压力', sourceId: 'd1', quote: '原始摘录', confirmed: true }]
    p.drafts.claims = '1. 一种压力采集装置。'; p.draftContexts.claims = contextHash(p)
    p.facts[0].quote = '更新后的摘录'
    expect(checkProject(p).some(f => f.code === 'stale-claims')).toBe(true)
  })
  it('detects required specification sections containing only empty headings', () => {
    const p = createProject('测试', '')
    p.drafts.specification = '## 技术领域\n\n## 背景技术\n\n## 发明内容\n\n## 具体实施方式'
    expect(checkProject(p).some(f => f.code === 'specification-sections')).toBe(true)
  })
  it('rejects an empty abstract instead of passing its zero length', () => {
    const p = createProject('测试', '')
    expect(checkProject(p).some(f => f.code === 'abstract-empty' && f.level === 'error')).toBe(true)
  })
  it('reports forward references in dependent claims', () => {
    const p = createProject('测试', '')
    p.drafts.claims = '1. 一种装置，包括壳体。\n2. 根据权利要求3所述的装置，其特征在于设有接口。\n3. 根据权利要求1所述的装置，其特征在于设有盖板。'
    expect(checkProject(p).some(f => f.code === 'claims-reference')).toBe(true)
  })
  it('treats eleven claims as a fee advisory, not an invalid application', () => {
    const p = createProject('测试', '')
    p.drafts.claims = Array.from({ length: 11 }, (_, i) => `${i + 1}. 一种结构。`).join('\n')
    expect(checkProject(p).find(f => f.code === 'claims-count')?.level).toBe('info')
  })
})
