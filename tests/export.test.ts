import { expect, it } from 'vitest'
import JSZip from 'jszip'
import { createProject } from '../src/core/project'
import { buildDocx } from '../src/main/export'

it('exports actual editable paragraphs with claims, specification and abstract', async () => {
  const p = createProject('一种队列调度方法', '')
  p.drafts.claims = '1. 一种队列调度方法，其特征在于按截止时间排序。'
  p.drafts.specification = '## 技术领域\n本发明涉及任务调度。\n## 具体实施方式\n接收任务并计算优先级。'
  p.drafts.abstract = '本发明公开一种队列调度方法。'
  const zip = await JSZip.loadAsync(await buildDocx(p))
  const xml = await zip.file('word/document.xml')!.async('string')
  expect(xml).toContain('按截止时间排序')
  expect(xml).toContain('接收任务并计算优先级')
  expect(xml).toContain('本发明公开一种队列调度方法')
  expect(xml).toContain('<w:t')
})
