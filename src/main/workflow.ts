import { createHash } from 'node:crypto'
import { createCanvas } from '@napi-rs/canvas'
import { z } from 'zod'
import type { Fact, InnovationPlan, Project, TitleCandidate, Figure } from '../shared/types'
import { uid } from '../core/project'
import { normalizeEvidenceText, locateEvidenceQuote, findUnsupportedEvidenceAtom } from '../core/evidence'

export function materialHash(p: Project): string {
  return createHash('sha256').update(JSON.stringify({ brief: p.brief, documents: p.documents.filter(d => d.included !== false).map(d => [d.id, d.name, d.text, d.pages, d.role, d.hash]) })).digest('hex')
}
export function resumeHash(p: Project): string {
  return createHash('sha256').update(JSON.stringify({ title: p.title, facts: p.facts, drafts: p.drafts, innovation: p.innovation, figures: p.figures, references: p.references, researchNotes: p.researchNotes })).digest('hex')
}
export function parseAnalysis(raw: string): { titles: TitleCandidate[]; innovation?: InnovationPlan } {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let data: any
  try { data = JSON.parse(clean) } catch { throw new Error('方案分析未返回有效 JSON，响应已保留，可重试当前阶段') }
  const result = z.object({ titles: z.array(z.object({ title: z.string().trim().min(2).max(160), rationale: z.string().max(3000).default('') })).length(3), innovation: z.object({ technicalField: z.string().max(3000).default(''), problem: z.string().max(3000).default(''), solution: z.string().max(100000).default(''), contribution: z.string().max(100000).default(''), effects: z.array(z.string().max(3000)).max(100).default([]), steps: z.array(z.string().max(3000)).max(100).default([]), missingInfo: z.array(z.string().max(3000)).max(100).default([]), sourceIds: z.array(z.string()).default([]), documentRoles: z.array(z.object({ sourceId: z.string(), role: z.enum(['own', 'reference', 'draft', 'unknown']) })).optional() }).optional() }).safeParse(data)
  if (!result.success) throw new Error('方案分析需返回三个完整候选标题及结构化方案，原稿未覆盖，可重试')
  return result.data
}
export function mergeFacts(existing: Fact[], incoming: Fact[]): Fact[] {
  const values = new Map(existing.map(f => [`${f.sourceId}|${normalizeEvidenceText(f.text)}|${f.segmentId || ''}`, f]))
  for (const fact of incoming) {
    const key = `${fact.sourceId}|${normalizeEvidenceText(fact.text)}|${fact.segmentId || ''}`
    const old = values.get(key)
    values.set(key, old?.confirmed && normalizeEvidenceText(old.quote) === normalizeEvidenceText(fact.quote) ? { ...fact, id: old.id, confirmed: true } : fact)
  }
  if (values.size > 2000) throw new Error('事实清单超过2000项，请分拆项目后继续；已完成阶段已保留')
  return [...values.values()]
}
export function draftEvidence(p: Project): Fact[] {
  return p.facts.filter(f => f.verification !== 'unmatched' && (f.verification === 'matched' || f.confirmed)).filter(f => {
    if (f.sourceId === 'manual') return f.confirmed
    const doc = p.documents.find(d => d.id === f.sourceId && d.included !== false)
    const source = f.sourceId === 'brief' ? p.brief : f.page ? doc?.pages?.find(page => page.page === f.page)?.text : doc?.text
    return !!source && !!f.quote && locateEvidenceQuote(f.quote, source) !== undefined && findUnsupportedEvidenceAtom(f.text, f.quote) === undefined
  })
}
const xml = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!))
export function createWorkflowFigure(steps: string[]): Figure | null {
  const nodes = steps.map(s => s.trim()).filter(Boolean)
  if (nodes.length < 2 || nodes.length > 12 || nodes.some(s => s.length > 160)) return null
  const width = 900; const row = Math.max(150, ...nodes.map(node => Math.ceil((Array.from(node).length + 4) / 30) * 27 + 55)); const height = 80 + row * nodes.length
  const canvas = createCanvas(width, height); const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, width, height); ctx.strokeStyle = '#000000'; ctx.fillStyle = '#000000'; ctx.lineWidth = 2.5; ctx.textAlign = 'center'; ctx.font = '22px "Microsoft YaHei", sans-serif'
  let shapes = ''
  nodes.forEach((node, i) => {
    const y = 30 + i * row; const chars = Array.from(`S${i + 1} ${node}`); const lines: string[] = []
    for (let n = 0; n < chars.length; n += 30) lines.push(chars.slice(n, n + 30).join(''))
    const boxHeight = Math.max(86, lines.length * 27 + 16)
    ctx.strokeRect(80, y, 740, boxHeight)
    shapes += `<rect x="80" y="${y}" width="740" height="${boxHeight}" fill="white" stroke="black" stroke-width="2.5"/>`
    lines.forEach((line, j) => { const textY = y + (boxHeight - lines.length * 27) / 2 + 23 + j * 27; ctx.fillText(line, 450, textY); shapes += `<text x="450" y="${textY}" text-anchor="middle" font-family="Microsoft YaHei,sans-serif" font-size="22">${xml(line)}</text>` })
    if (i < nodes.length - 1) {
      ctx.beginPath(); ctx.moveTo(450, y + boxHeight); ctx.lineTo(450, y + row - 12); ctx.moveTo(443, y + row - 22); ctx.lineTo(450, y + row - 12); ctx.lineTo(457, y + row - 22); ctx.stroke()
      shapes += `<path d="M450 ${y + boxHeight} V${y + row - 12} M443 ${y + row - 22} L450 ${y + row - 12} L457 ${y + row - 22}" fill="none" stroke="black" stroke-width="2.5"/>`
    }
  })
  const buffer = canvas.toBuffer('image/png')
  return { id: uid(), title: '方法流程图（初稿）', png: 'data:image/png;base64,' + buffer.toString('base64'), svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="white"/>${shapes}</svg>`, hash: createHash('sha256').update(buffer).digest('hex'), width, height, abstractFigure: true }
}
