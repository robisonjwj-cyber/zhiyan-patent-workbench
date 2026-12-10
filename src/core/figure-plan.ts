import type { Project } from '../shared/types'
import { figureSpecSchema, type FigureSpec } from '../shared/figure-types'
import { usableFacts } from './evidence'
import { unsupportedFigureAtom } from './figure-evidence'

export function unnumberedFigureTitle(title: string): string {
  return title.replace(/^(?:图\s*|Figure\s+)\d+(?:\s*[：:、.．\-—]\s*|\s+|(?=[\p{Script=Han}])|$)/iu, '').trim() || '示意图'
}

export function parseAutomaticFigurePlan(raw: string, project: Project): { specs: FigureSpec[]; issues: string[] } {
  let data: unknown
  try { data = JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) } catch { throw new Error('附图规划未返回有效JSON') }
  if (!data || typeof data !== 'object' || !Array.isArray((data as any).figures) || (data as any).figures.length > 6) throw new Error('附图规划必须包含最多6项的figures数组')
  const sources = new Map(usableFacts(project).map(fact => [fact.id, fact]))
  const specs: FigureSpec[] = []; const issues: string[] = []
  for (const [index, value] of (data as { figures: unknown[] }).figures.entries()) {
    try {
      const parsed = figureSpecSchema.safeParse(value)
      if (!parsed.success) throw new Error('图形结构或字段无效')
      const spec = parsed.data
      spec.title = unnumberedFigureTitle(spec.title)
      if (!spec.sourceFactIds?.length || spec.sourceFactIds.some(id => !sources.has(id))) throw new Error('缺少可用事实出处或引用了未知事实')
      if(spec.kind==='flow'||spec.kind==='apparatus') {
        const nodeIds=spec.nodes.flatMap(n=>n.sourceFactIds||[])
        if(nodeIds.some(id=>!sources.has(id)))throw new Error('节点引用了未知事实')
        spec.sourceFactIds=[...new Set([...spec.sourceFactIds,...nodeIds])]
      }
      const pool = spec.sourceFactIds.map(id => { const f = sources.get(id)!; return f.text + '\n' + f.quote }).join('\n')
      const titleAtom = unsupportedFigureAtom(spec.title, pool)
      if (titleAtom) throw new Error('图标题中数值、单位或化学式无出处：' + titleAtom)
      if (spec.kind === 'chart') throw new Error('数据曲线需要用户提供真实成对数据，不能由AI编造')
      if (spec.kind === 'chemical') {
        const labeledSmiles = [...pool.matchAll(/SMILES\s*[:：=]\s*([^\s，；;“”"'<>]+)/gi)].map(match => match[1])
        if (spec.molblock ? !pool.includes(spec.molblock) : !spec.smiles.trim() || !labeledSmiles.includes(spec.smiles)) throw new Error('化学结构需要原始事实明确标注SMILES或提供完整MOL，不能把分子式当作结构')
      } else {
        const unsupported = [...spec.nodes.map(n => unsupportedFigureAtom(n.label, n.sourceFactIds?.length ? n.sourceFactIds.map(id => { const f = sources.get(id)!; return f.text+'\n'+f.quote }).join('\n') : pool)), ...spec.edges.map(e => unsupportedFigureAtom(e.label || '', pool))].find(Boolean)
        if (unsupported) throw new Error('图中数值、单位或化学式无出处：' + unsupported)
      }
      specs.push(spec)
    } catch (e: any) { issues.push(`附图候选${index + 1}：${e.message}`) }
  }
  return { specs, issues }
}
