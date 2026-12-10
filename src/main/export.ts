import { Document, Packer, Paragraph, TextRun, HeadingLevel, ImageRun, AlignmentType, PageBreak } from 'docx'
import type { Project } from '../shared/types'
import { assessQuality } from '../core/quality'

export async function buildDocx(p: Project): Promise<Buffer> {
  const children: Paragraph[] = []
  const heading = (title: string) => children.push(new Paragraph({ text: title, heading: HeadingLevel.HEADING_1, alignment: AlignmentType.CENTER, spacing: { after: 280 } }))
  const lines = (text: string) => {
    for (const line of text.split('\n')) {
      if (/^#{1,6}\s/.test(line)) children.push(new Paragraph({ text: line.replace(/^#{1,6}\s*/, ''), heading: HeadingLevel.HEADING_2, spacing: { before: 160, after: 120 } }))
      else children.push(new Paragraph({ children: [new TextRun({ text: line.replace(/\*\*(.*?)\*\*/g, '$1'), font: '宋体', size: 24 })], spacing: { line: 360, after: 80 } }))
    }
  }
  const quality=assessQuality(p)
  const labels={needs_clarification:'等待关键技术澄清',needs_revision:'内容待修正',awaiting_review:'待人工审核',human_confirmed:'当前版本已人工确认'}
  lines('稿件状态：'+labels[quality.status]+'；本文件为待专业复核草稿。')
  if(quality.issues.some(i=>i.level==='error'))lines('待修正问题：'+quality.issues.filter(i=>i.level==='error').slice(0,5).map(i=>i.title).join('；'))
  heading('说明书摘要'); lines(p.name); lines(p.drafts.abstract || '【摘要尚未填写】')
  const abstractFigure = p.figures.find(f => f.abstractFigure)
  const image = (f: Project['figures'][number]) => {
    const data = Buffer.from(f.png.split(',')[1], 'base64'); const scale = Math.min(520 / f.width, 760 / f.height, 1)
    children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new ImageRun({ data, type: f.png.includes('image/jpeg') ? 'jpg' : 'png', transformation: { width: Math.round(f.width * scale), height: Math.round(f.height * scale) } })] }))
  }
  if (abstractFigure) { children.push(new Paragraph({ children: [new PageBreak()] })); heading('摘要附图'); image(abstractFigure) }
  for (const [title, text] of [['权利要求书', p.drafts.claims], ['说明书', p.drafts.specification]]) { children.push(new Paragraph({ children: [new PageBreak()] })); heading(title); lines(text || '【尚未填写】') }
  p.figures.forEach((f, i) => {
    children.push(new Paragraph({ children: [new PageBreak()] })); heading('说明书附图')
    image(f); children.push(new Paragraph({ text: `图${i + 1} ${f.title}`, alignment: AlignmentType.CENTER, spacing: { after: 240 } }))
  })
  return Packer.toBuffer(new Document({ creator: '知研专利工作台', title: p.name, description: '待专业复核的专利申请文件草稿', styles: { default: { document: { run: { font: '宋体', size: 24 } } } }, sections: [{ properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1417, bottom: 1417, left: 1701, right: 1417 } } }, children }] }))
}
