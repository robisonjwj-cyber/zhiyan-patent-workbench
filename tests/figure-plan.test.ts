import { expect, it } from 'vitest'
import { createProject } from '../src/core/project'
import { parseAutomaticFigurePlan } from '../src/core/figure-plan'
import { checkProject } from '../src/core/checks'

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
