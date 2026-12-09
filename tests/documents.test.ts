import { expect, it } from 'vitest'
import { extractDocument } from '../src/main/documents'
import { buildDocx } from '../src/main/export'
import { createProject } from '../src/core/project'
it('imports editable Word text as source material without executing markup', async () => {
  const p = createProject('导入测试', ''); p.drafts.abstract = '采用压力传感器采集信号。'
  const result = await extractDocument('原始交底.docx', await buildDocx(p))
  expect(result.text).toContain('采用压力传感器采集信号')
  expect(result.name).toBe('原始交底.docx')
  expect(result.hash).toMatch(/^[a-f0-9]{64}$/)
})
it('does not silently accept empty text files', async () => {
  await expect(extractDocument('空材料.txt', Buffer.from('  '))).rejects.toThrow(/文字/)
})
it('extracts text from a real PDF buffer using the bundled PDF parser', async () => {
  const stream = 'BT /F1 16 Tf 50 750 Td (Pressure sensor control) Tj ET'
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`]
  let pdf = '%PDF-1.4\n'; const offsets = [0]
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${o}\nendobj\n` })
  const start = Buffer.byteLength(pdf)
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`
  expect((await extractDocument('example.pdf', Buffer.from(pdf))).text).toContain('Pressure sensor control')
})
