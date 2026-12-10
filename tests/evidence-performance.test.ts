import { expect, it, vi } from 'vitest'
import { usableFacts, locateEvidenceQuote, normalizeEvidenceText } from '../src/core/evidence'
import { createProject } from '../src/core/project'

it('normalizes an unchanged large source once for 356 facts, preserving all evidence decisions', () => {
  const quote = '在80℃下进行光催化反应，产物通过过滤收集。SMILES: CCO。'
  const source = ('性能回归专用材料。' + quote).repeat(1400).slice(0, 55703)
  const p = createProject('性能回归专用', '')
  p.documents = [{ id: 'perf-doc', name: 'fixture.txt', text: source, hash: 'test', importedAt: '', included: true }]
  p.facts = Array.from({ length: 356 }, (_, i) => ({ id: 'perf-' + i, sourceId: 'perf-doc', quote, text: quote, confirmed: false, verification: 'matched' }))
  const segment = vi.spyOn(Intl.Segmenter.prototype, 'segment')
  try {
    expect(usableFacts(p)).toHaveLength(356)
    expect(usableFacts(p)).toHaveLength(356)
    expect(segment.mock.calls.filter(([text]) => text === source)).toHaveLength(1)
    p.documents[0].text = '改为90℃处理，原始80℃摘录已删除。'
    expect(usableFacts(p)).toHaveLength(0)
    p.documents[0].text = source; p.documents[0].included = false
    expect(usableFacts(p)).toHaveLength(0)
  } finally { segment.mockRestore() }
})

it('does not share original offsets between differently formatted equivalent sources', () => {
  expect(locateEvidenceQuote('Fe2O3 80°C', '首段Ｆｅ₂Ｏ₃\n80℃尾段')).toBe('Ｆｅ₂Ｏ₃\n80℃')
  expect(locateEvidenceQuote('Fe2O3 80°C', '另一段 Fe2O3 80°C。')).toBe('Fe2O3 80°C')
  expect(locateEvidenceQuote('80°C', '180°C')).toBeUndefined()
})

it('evicts old normalization entries instead of retaining every document ever opened', () => {
  const first = 'LRU回归材料第一段'
  normalizeEvidenceText(first)
  const segment = vi.spyOn(Intl.Segmenter.prototype, 'segment')
  try {
    for (let i = 0; i < 100; i++) normalizeEvidenceText('LRU回归新材料' + i)
    normalizeEvidenceText(first)
    expect(segment.mock.calls.filter(([text]) => text === first)).toHaveLength(1)
  } finally { segment.mockRestore() }
})
