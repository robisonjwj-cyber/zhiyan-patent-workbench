import { z } from 'zod'
import type { Project, Fact, SourceDocument, DraftKind } from '../shared/types'

export const uid = () => globalThis.crypto.randomUUID()
export function createProject(name: string, brief: string): Project {
  const now = new Date().toISOString()
  return { id: uid(), name: name.trim().slice(0, 160) || `未命名项目 ${now.slice(0, 10)} ${now.slice(11, 19).replaceAll(':', '')}`, title: name.trim().slice(0, 160), brief, createdAt: now, updatedAt: now,
    documents: [], facts: [], references: [], figures: [], drafts: { claims: '', specification: '', abstract: '' },
    draftContexts: {}, history: [], runs: [], researchNotes: '' }
}
export function assertDraftReady(project: Project) {
  if (!project.facts.length || !project.facts.some(f => f.confirmed)) throw new Error('请先提取或添加技术事实，并确认后再生成正文')
  if (project.facts.some(f => !f.confirmed)) throw new Error('存在尚未确认的技术事实，请确认或移除后再生成正文')
  for (const fact of project.facts) {
    if (!fact.text.trim()) throw new Error('技术事实不能为空，请补充后重新确认')
    if (fact.sourceId === 'manual') continue
    const source = fact.sourceId === 'brief' ? project.brief : project.documents.find(d => d.id === fact.sourceId)?.text
    if (!source || !fact.quote.trim() || !source.replace(/\s/g, '').includes(fact.quote.replace(/\s/g, ''))) throw new Error('技术事实的来源或摘录已失效，请重新核对并确认')
  }
}
export function parseFacts(raw: string, documents: Pick<SourceDocument, 'id' | 'text'>[]): Fact[] {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let data: unknown
  try { data = JSON.parse(clean) } catch { throw new Error('模型未返回有效 JSON；原有事实未被修改，请重试或手动添加') }
  const result = z.object({ facts: z.array(z.object({ text: z.string().trim().min(1).max(3000), sourceId: z.string(), quote: z.string().trim().min(1) })).min(1).max(100) }).safeParse(data)
  if (!result.success) throw new Error('事实结果缺少正文、来源或原文摘录，请重试或手动添加')
  return result.data.facts.map(f => {
    const source = documents.find(d => d.id === f.sourceId)
    if (!source) throw new Error('模型引用了不存在的来源，结果未保存')
    if (!source.text.replace(/\s/g, '').includes(f.quote.replace(/\s/g, ''))) throw new Error('模型提供的摘录不在来源原文中，结果未保存')
    return { ...f, id: uid(), confirmed: false }
  })
}
export function contextHash(project: Project): string {
  const text = JSON.stringify({ title: project.title, brief: project.brief, facts: project.facts.filter(f => f.confirmed || f.verification === 'matched').map(f => [f.text, f.sourceId, f.quote, f.verification]), documents: project.documents.map(d => [d.id, d.hash, d.text, d.pages, d.role]), references: project.references, figures: project.figures.map(f => [f.title, f.hash]) })
  let hash = 2166136261
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619)
  return (hash >>> 0).toString(16)
}
export function recordDraft(project: Project, kind: DraftKind, text: string, reason: string): Project {
  const prior = project.drafts[kind]
  if (prior && prior !== text) project.history.unshift({ id: uid(), kind, text: prior, createdAt: new Date().toISOString(), reason, contextHash: project.draftContexts[kind] || '' })
  project.history = project.history.slice(0, 100)
  project.drafts[kind] = text
  project.draftContexts[kind] = contextHash(project)
  return project
}
