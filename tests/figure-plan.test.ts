import { expect, it } from 'vitest'
import { createProject } from '../src/core/project'
import { parseAutomaticFigurePlan } from '../src/core/figure-plan'
import { checkProject } from '../src/core/checks'
import { readFileSync } from 'node:fs'

function project() {
  const p = createProject('材料制备', '将原料于80℃加热。SMILES: CCO')
  p.facts = [{ id: 'fact-source', sourceId: 'brief', text: '将原料于80℃加热。SMILES: CCO', quote: p.brief, confirmed: false, verification: 'matched' }]
  return p
}
const flow = { kind: 'flow', title: '制备流程示意', sourceFactIds: ['fact-source'], direction: 'DOWN', nodes: [{ id: 'n1', label: '80℃加热', shape: 'process' }], edges: [] }
it('accepts source-grounded plans and retains valid plans when another plan is invalid', () => {
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [flow, { ...flow, sourceFactIds: ['invented'] }] }), project())
  expect(result.specs).toHaveLength(1); expect(result.issues).toHaveLength(1)
  expect(result.specs[0].sourceFactIds).toEqual(['fact-source'])
})
it('rejects unsupported temperatures and fabricated chart data', () => {
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, nodes: [{ id: 'n1', label: '90℃加热', shape: 'process' }] }, { kind: 'chart', title: '虚构效果', sourceFactIds: ['fact-source'], xLabel: '时间', yLabel: '效果', series: [{ id: 's1', name: '样品', points: [{ x: 0, y: 0 }, { x: 1, y: 99 }] }] }] }), project())
  expect(result.specs).toHaveLength(0); expect(result.issues).toHaveLength(2)
})
it('accepts chemical structures only when the literal structure is present in evidence', () => {
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [{ kind: 'chemical', title: '结构示意', sourceFactIds: ['fact-source'], smiles: 'CCO' }, { kind: 'chemical', title: '无出处结构', sourceFactIds: ['fact-source'], smiles: 'CCN' }] }), project())
  expect(result.specs).toHaveLength(1); expect(result.issues).toHaveLength(1)
})
it('does not use excluded or unresolved source facts for automatic figures', () => {
  const p = project(); p.facts[0].verification = 'unmatched'
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [flow] }), p).specs).toHaveLength(0)
})
it('does not interpret a substring of a different molecule as an explicitly provided structure', () => {
  const p = project(); p.brief = 'SMILES:CCOC'; p.facts[0] = { ...p.facts[0], text: p.brief, quote: p.brief }
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [{ kind: 'chemical', title: '不应切断化学结构', sourceFactIds: ['fact-source'], smiles: 'CCO' }] }), p).specs).toHaveLength(0)
})
it('rejects malformed top-level planning output without discarding previous figures', () => {
  expect(() => parseAutomaticFigurePlan('not JSON', project())).toThrow(/JSON/)
  expect(() => parseAutomaticFigurePlan('{"figures":"no"}', project())).toThrow(/附图/)
})
it('does not confuse unlabelled molecular formulas with SMILES structures', () => {
  const p = project(); p.brief = '将CO通入反应器。'; p.facts[0] = { ...p.facts[0], text: p.brief, quote: p.brief }
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [{ kind: 'chemical', title: '结构', sourceFactIds: ['fact-source'], smiles: 'CO' }] }), p).specs).toHaveLength(0)
})
it('rejects invented quantitative claims in graph and chemical titles', () => {
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, title: '90℃加热、收率99%的工艺' }, { kind: 'chemical', title: '收率99%的材料', sourceFactIds: ['fact-source'], smiles: 'CCO' }] }), project())
  expect(result.specs).toHaveLength(0); expect(result.issues).toHaveLength(2)
})
it('reports a figure whose linked fact was removed, and an unmentioned actual figure', () => {
  const p = project(); p.drafts.specification = '## 附图说明\n图1为流程示意图。'
  p.figures = [1, 2].map(i => ({ id: 'figure-' + i, title: '流程', width: 100, height: 100, hash: 'hash', png: 'data:image/png;base64,AA==', abstractFigure: false, spec: { ...flow, sourceFactIds: ['removed-fact'] } as any }))
  const checks = checkProject(p)
  expect(checks.some(c => c.code === 'figure-source')).toBe(true)
  expect(checks.some(c => c.code === 'figure-unmentioned')).toBe(true)
})

function counterProject() {
  const p = createProject('温度告警', '温度达到60摄氏度时对连续有效采样计数，连续3次触发告警；无效采样使计数清零。')
  p.facts = [{ id: 'count', sourceId: 'brief', text: p.brief, quote: p.brief, confirmed: false, verification: 'matched' }]
  return p
}
const counterFlow = (label: string) => ({ ...flow, title: '温度告警流程', sourceFactIds: ['count'], nodes: [{ id: 'n', label, shape: 'process' }] })
it.each(['温度≥60°C', '温度≥60℃', '连续有效采样计数+1', '连续有效采样计数加1', '无效采样：计数=0'])('accepts grounded notation without changing original label or source: %s', label => {
  const p = counterProject(), brief = p.brief
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [counterFlow(label)] }), p)
  expect(result.issues).toEqual([]); expect(result.specs).toHaveLength(1)
  expect((result.specs[0] as any).nodes[0].label).toBe(label); expect(p.brief).toBe(brief)
})
it.each(['温度≥61°C', '温度≥60°F', '温度≥60K', '温度+1°C', '连续有效采样计数+2', '连续有效采样计数+10', '连续有效采样计数+1mol', '计数=9', '收率+1%', '计数+1 mol', '计数+1 ℃', '计数+1\n%', '计数=0 MPa'])('still rejects unsupported quantitative changes: %s', label => {
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [counterFlow(label)] }), counterProject()).specs).toHaveLength(0)
})
it('does not infer a counting algorithm from an unrelated physical process', () => {
  const p = project()
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, nodes: [{ id: 'n', label: '计数+1' }] }] }), p).specs).toHaveLength(0)
})
it('keeps each node quantitative check within its own cited facts', () => {
  const p = counterProject(); p.brief += '另一个控制器的阈值为90摄氏度。'
  p.facts.push({ ...p.facts[0], id: 'other', text: '另一个控制器的阈值为90摄氏度。', quote: '另一个控制器的阈值为90摄氏度。' })
  const spec = { ...counterFlow('温度≥90°C'), sourceFactIds: ['count', 'other'] }
  spec.nodes = [{ ...spec.nodes[0], sourceFactIds: ['count'] } as any]
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [spec] }), p).specs).toHaveLength(0)
})
it('treats a leading figure ordinal as layout metadata and retains scientific title values', () => {
  const good = parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, title: '图3：材料制备流程' }] }), project())
  expect(good.issues).toEqual([]); expect(good.specs[0].title).toBe('材料制备流程')
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, title: '图3：90℃制备流程' }] }), project()).specs).toHaveLength(0)
  expect(parseAutomaticFigurePlan(JSON.stringify({ figures: [{ ...flow, title: '图99%收率' }] }), project()).specs).toHaveLength(0)
})
it('merges explicit valid node citations into the figure provenance without borrowing unrelated node evidence', () => {
  const p = counterProject(); p.brief += '另一个控制器的阈值为90摄氏度。'
  p.facts.push({ ...p.facts[0], id: 'other', text: '另一个控制器的阈值为90摄氏度。', quote: '另一个控制器的阈值为90摄氏度。' })
  const spec = { ...counterFlow('温度≥90°C') }
  spec.nodes = [{ ...spec.nodes[0], sourceFactIds: ['other'] } as any]
  const result = parseAutomaticFigurePlan(JSON.stringify({ figures: [spec] }), p)
  expect(result.issues).toEqual([]); expect(result.specs[0].sourceFactIds).toEqual(['count', 'other'])
})
it('replays all six actual API figure candidates with original source ids after notation and ordinal repair', () => {
  const fixture=JSON.parse(readFileSync('tests/fixtures/figure-plan-041-failure.json','utf8'))
  const p={...createProject('真实附图候选回归',fixture.brief),documents:fixture.documents,facts:fixture.facts}
  const result=parseAutomaticFigurePlan(fixture.raw,p)
  expect(result.issues).toEqual([]);expect(result.specs).toHaveLength(6)
  expect(result.specs.every(s=>!/^图\d/.test(s.title))).toBe(true)
})
