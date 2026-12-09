import { expect, it } from 'vitest'
import { createProject } from '../src/core/project'
import { buildPrompt } from '../src/core/prompts'
it('does not send reference full text or figure captions during web research', () => {
  const p = createProject('温控方法', '')
  p.facts = [{ id: 'f1', text: '传感器采集温度', sourceId: 'manual', quote: '', confirmed: true }]
  p.references = [{ id: 'r1', title: '对比文件', publication: '', url: '', text: 'PRIVATE_REFERENCE_SENTINEL', verified: false }]
  const prompt = buildPrompt(p, 'research')
  expect(prompt).toContain('传感器采集温度')
  expect(prompt).not.toContain('PRIVATE_REFERENCE_SENTINEL')
})
