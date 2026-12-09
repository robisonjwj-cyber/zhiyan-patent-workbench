import { describe, expect, it } from 'vitest'
import { normalizeEvidenceText, parseEvidence, segmentDocuments } from '../src/core/evidence'
import { buildWorkflowPrompt, getSkillInfo } from '../src/core/workflow-prompts'
import type { SourceDocument } from '../src/shared/types'
import { createProject } from '../src/core/project'

const doc = (text: string, extra: Partial<SourceDocument> = {}): SourceDocument => ({ id: 'd1', name: '原始材料.pdf', text, hash: 'hash', importedAt: '2026-12-09', ...extra })
const response = (facts: unknown[]) => JSON.stringify({ facts })

describe('traceable evidence extraction', () => {
  it('normalizes PDF ligatures, soft hyphens and line-break hyphenation without changing numbers', () => {
    expect(normalizeEvidenceText(' Ｆｅ₂Ｏ₃\t80℃ efﬁ-\nciency co\u00adating ')).toBe('Fe2O380°Cefficiencycoating')
    expect(normalizeEvidenceText('80℃')).not.toBe(normalizeEvidenceText('90℃'))
  })

  it('segments the entire source and brief with stable ids and document roles', () => {
    const sources = [doc('第一段\n第二段\n第三段', { role: 'reference' }), doc('忽略', { id: 'd2', included: false })]
    const segments = segmentDocuments(sources, '自己的构思', 4)
    expect(segments.filter(s => s.sourceId === 'd1').map(s => s.text).join('')).toBe('第一段\n第二段\n第三段')
    expect(segments.every(s => s.text.length <= 4)).toBe(true)
    expect(segments[0]).toMatchObject({ sourceId: 'd1', role: 'reference', start: 0, end: 4 })
    expect(segments.filter(s => s.sourceId === 'brief').map(s => s.text).join('')).toBe('自己的构思')
    expect(segments.some(s => s.sourceId === 'd2')).toBe(false)
    expect(segmentDocuments(sources, '自己的构思', 4).map(s => s.id)).toEqual(segments.map(s => s.id))
    expect(segmentDocuments([doc('改变原文')], '', 4)[0].id).not.toBe(segments[0].id)
  })

  it('preserves PDF page identity and page-local offsets', () => {
    const segments = segmentDocuments([doc('第一页第二页', { pages: [{ page: 1, text: '第一页' }, { page: 2, text: '第二页' }] })], '', 2)
    expect(segments.map(s => [s.page, s.start, s.end, s.text])).toEqual([[1, 0, 2, '第一'], [1, 2, 3, '页'], [2, 0, 2, '第二'], [2, 2, 3, '页']])
  })

  it('locates normalized quotes but stores the honest original source substring', () => {
    const segments = segmentDocuments([doc('前文 efﬁ-\nciency 为 ８０℃；后文', { role: 'own' })], '')
    const result = parseEvidence(response([{ text: '效率温度为80℃', segmentId: segments[0].id, quote: 'efficiency为80℃' }]), segments)
    expect(result.issues).toEqual([])
    expect(result.facts[0]).toMatchObject({ verification: 'matched', confirmed: false, quote: 'efﬁ-\nciency 为 ８０℃', sourceId: 'd1', sourceRole: 'own', segmentId: segments[0].id })
  })

  it('uses the cited segment original when no model-written quote is requested', () => {
    const segments = segmentDocuments([doc('制备温度为80℃。', { pages: [{ page: 3, text: '制备温度为80℃。' }] })], '')
    expect(parseEvidence(response([{ text: '制备温度为80℃', segmentId: segments[0].id }]), segments).facts[0]).toMatchObject({ quote: '制备温度为80℃。', page: 3, confirmed: false, verification: 'matched' })
  })

  it.each([
    ['制备温度为80℃。', '制备温度为90℃'],
    ['制备温度为80℃。', '制备温度为80K'],
    ['加入H2O。', '加入H2O2'],
    ['加入NaCl。', '加入KCl'],
    ['质量为15mg。', '质量为5mg'],
    ['冷却至−80℃。', '冷却至80℃'],
    ['压力为1.5MPa。', '压力为5MPa'],
    ['浓度为1e-3mol/L。', '浓度为1e3mol/L']
  ])('quarantines unsupported fact atoms even when segment identity is valid: %s => %s', (source, text) => {
    const segments = segmentDocuments([doc(source)], '')
    const result = parseEvidence(response([{ text, segmentId: segments[0].id }]), segments)
    expect(result.facts[0]).toMatchObject({ verification: 'unmatched', confirmed: false, quote: source })
    expect(result.issues[0].reason).toMatch(/数值|单位|化学式/)
  })

  it.each(['−', '–', '—', '﹣', '±', '− ', '−\n'])('does not drop the source sign %s from a numeric quote', sign => {
    const segments = segmentDocuments([doc(`冷却至${sign}80℃`)], '')
    expect(parseEvidence(response([{ text: '80℃', segmentId: segments[0].id, quote: '80℃' }]), segments).facts[0].verification).toBe('unmatched')
  })

  it('retains supported decimal, scientific, signed-unit and chemical formula atoms', () => {
    const source = '原料为Fe₂O₃和(NH4)2SO4，冷却至−80℃，压力为1.5MPa，浓度为1e-3mol/L。'
    const segments = segmentDocuments([doc(source)], '')
    const result = parseEvidence(response([{ text: 'Fe2O3与(NH4)2SO4在−80℃、1.5MPa、1e-3mol/L条件下处理', segmentId: segments[0].id }]), segments)
    expect(result.issues).toEqual([])
    expect(result.facts[0].verification).toBe('matched')
  })

  it('keeps supported dimensional unit exponents intact', () => {
    const segments = segmentDocuments([doc('比表面积为5m²/g，通量为2mol m⁻²。')], '')
    const result = parseEvidence(response([{ text: '比表面积5m2/g，通量2mol m−2', segmentId: segments[0].id }]), segments)
    expect(result.issues).toEqual([])
  })

  it.each(['90℃', '80K', 'H2O2', '5mg'])('quarantines changed numbers, units, formulas or numeric substrings: %s', quote => {
    const segments = segmentDocuments([doc('加热至80℃；加入H2O和15mg粉末。')], '')
    const result = parseEvidence(response([{ text: quote, segmentId: segments[0].id, quote }]), segments)
    expect(result.facts[0]).toMatchObject({ verification: 'unmatched', confirmed: false, quote })
    expect(result.issues).toHaveLength(1)
  })

  it('does not match a part of an expanded Unicode symbol or Greek-prefixed unit', () => {
    const segments = segmentDocuments([doc('长度单位μm，标记ﬁ。')], '')
    const result = parseEvidence(response([{ text: '单位m', sourceId: 'd1', quote: 'm' }, { text: '标记f', sourceId: 'd1', quote: 'f' }]), segments)
    expect(result.facts.map(f => f.verification)).toEqual(['unmatched', 'unmatched'])
  })

  it('retains valid items when other facts have wrong quotes, nonexistent segments or mismatched source identity', () => {
    const segments = segmentDocuments([doc('加入2g粉末。', { role: 'draft' })], '')
    const result = parseEvidence(response([
      { text: '加入2g粉末', segmentId: segments[0].id },
      { text: '加入9g粉末', segmentId: segments[0].id, quote: '9g' },
      { text: '来源错误', segmentId: 'invented', sourceId: 'd1', quote: '2g' },
      { text: '身份错误', segmentId: segments[0].id, sourceId: 'other' },
      { text: '字段缺失' }
    ]), segments)
    expect(result.facts).toHaveLength(5)
    expect(result.facts.filter(f => f.verification === 'matched')).toHaveLength(1)
    expect(result.facts[0]).toMatchObject({ sourceRole: 'draft', confirmed: false })
    expect(result.issues).toHaveLength(4)
    expect(result.facts.every(f => !f.confirmed)).toBe(true)
  })

  it('supports sourceId plus quote compatibility without searching across a different source', () => {
    const segments = segmentDocuments([doc('2g粉末'), doc('9g粉末', { id: 'd2' })], '')
    const result = parseEvidence(response([{ text: '2g', sourceId: 'd1', quote: '2g' }, { text: '9g', sourceId: 'd1', quote: '9g' }]), segments)
    expect(result.facts.map(f => f.verification)).toEqual(['matched', 'unmatched'])
  })

  it('quarantines malformed individual rows without losing the valid facts in that batch', () => {
    const segments = segmentDocuments([doc('已经制备材料。')], '')
    const result = parseEvidence(response([{ text: '已制备材料', segmentId: segments[0].id }, null, { quote: '错误条目' }]), segments)
    expect(result.facts).toHaveLength(3)
    expect(result.facts[0].verification).toBe('matched')
    expect(result.issues).toHaveLength(2)
    expect(result.issues.every(issue => issue.reason.includes('正文'))).toBe(true)
  })

  it('parses fenced JSON, permits an honest empty result and explains malformed responses', () => {
    expect(parseEvidence('```json\n{"facts":[]}\n```', [])).toEqual({ facts: [], issues: [] })
    for (const raw of ['not JSON', '{"facts":{}}', '{}']) expect(() => parseEvidence(raw, [])).toThrow(/JSON|事实|格式/)
  })
})

describe('bundled patent workflow prompts', () => {
  it('provides extraction segment identifiers and analyses public references without inventing experimental facts', () => {
    const p = createProject('材料', '制备构思')
    p.documents = [doc('公开论文实验80℃', { role: 'reference' })]
    const segments = segmentDocuments(p.documents, p.brief)
    const extraction = buildWorkflowPrompt(p, 'extraction', segments)
    expect(extraction).toContain(segments[0].id)
    expect(extraction).toContain('segmentId')
    const analysis = buildWorkflowPrompt(p, 'analysis')
    expect(analysis).toContain('documentRoles')
    expect(analysis).toContain('恰好3')
    expect(analysis).toContain('公开内容')
    expect(analysis).toContain('不编造实验')
    expect(getSkillInfo()).toMatchObject({ name: 'patent-disclosure-skill', license: 'MIT' })
  })

  it('excludes quarantined and disabled-source facts from drafting input', () => {
    const p = createProject('材料', '')
    p.documents = [doc('真实材料'), doc('不采用', { id: 'disabled', included: false })]
    p.facts = [
      { id: 'good', text: '真实材料', sourceId: 'd1', quote: '真实材料', confirmed: false, verification: 'matched' },
      { id: 'bad', text: '不可信数据999', sourceId: 'd1', quote: '999', confirmed: false, verification: 'unmatched' },
      { id: 'off', text: '停用数据888', sourceId: 'disabled', quote: '888', confirmed: true, verification: 'matched' }
    ]
    const claims = buildWorkflowPrompt(p, 'claims')
    expect(claims).toContain('真实材料')
    expect(claims).not.toContain('不可信数据999')
    expect(claims).not.toContain('停用数据888')
  })

  it('uses PDF page-only evidence in generation with its actual source quote', () => {
    const p = createProject('材料', '')
    p.documents = [doc('', { pages: [{ page: 2, text: '原始页面中的长摘录：材料经干燥后制得。' }] })]
    p.facts = [{ id: 'pagefact', text: '材料经过干燥', sourceId: 'd1', quote: '原始页面中的长摘录：材料经干燥后制得。', confirmed: false, verification: 'matched' }]
    const prompt = buildWorkflowPrompt(p, 'claims')
    expect(prompt).toContain('材料经过干燥')
    expect(prompt).toContain('原始页面中的长摘录')
  })

  it('does not send legacy machine facts with unsupported numeric claims to drafting', () => {
    const p = createProject('材料', '')
    p.documents = [doc('制备温度为80℃')]
    p.facts = [{ id: 'old', text: '制备温度为90℃', sourceId: 'd1', quote: '制备温度为80℃', confirmed: false, verification: 'matched' }]
    expect(buildWorkflowPrompt(p, 'claims')).not.toContain('90℃')
  })

  it('includes relevant original quote context near the end of a long segment without cutting fact values', () => {
    const p = createProject('材料', '')
    const source = '前置信息。'.repeat(150) + '本次制备温度为80℃，投料为15mg，浓度为1e-3mol/L。'
    p.documents = [doc(source)]
    p.facts = [{ id: 'long', text: '材料制备温度为80℃，投料为15mg，浓度为1e-3mol/L', sourceId: 'd1', quote: source, confirmed: false, verification: 'matched' }]
    const prompt = buildWorkflowPrompt(p, 'claims')
    const data = JSON.parse(prompt.split('案件数据：\n')[1].split('\n已有权利要求：')[0])
    expect(data.facts[0].quote).toContain('本次制备温度为80℃，投料为15mg，浓度为1e-3mol/L。')
    expect(data.facts[0].quote.length).toBeLessThan(500)
    expect(source).toContain(data.facts[0].quote)
  })
})
