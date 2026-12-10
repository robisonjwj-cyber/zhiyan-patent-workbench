import type { Project, Finding } from '../shared/types'
import { contextHash, assertDraftReady } from './project'
import { usableFacts } from './evidence'
export function checkProject(p: Project): Finding[] {
  const out: Finding[] = []
  const add = (code: string, level: Finding['level'], title: string, detail: string) => out.push({ code, level, title, detail })
  if (!p.facts.some(f => f.confirmed)) add('facts-empty', p.draftMode === 'automatic' && p.facts.some(f => f.verification === 'matched') ? 'warning' : 'error', '尚无人工确认的技术事实', '机器定位事实可用于初稿；正式使用前仍需核对技术方案与来源。')
  if (!p.title?.trim() && p.name.startsWith('未命名项目')) add('title-empty', 'warning', '尚未确定专利名称', '可从三个候选中选择，也可手动填写。')
  if (p.extractionIssues?.length) add('evidence-issues', 'warning', '部分摘录仍待核验', `${p.extractionIssues.length}项问题已隔离，不作为正文事实依据。请在技术资料页核对。`)
  if (Object.values(p.drafts).some(text => /【待(?:补充|验证|确认|核验)[：:]/.test(text))) add('draft-placeholders', 'warning', '初稿含待补充或待验证内容', '逐项补齐真实条件和证据后再定稿，不能用推测替代实验记录。')
  if (p.facts.some(f => !f.confirmed)) add('facts-pending', 'warning', '仍有待确认事实', '逐条核对来源、参数和技术效果。')
  else if (p.facts.length) { try { assertDraftReady(p) } catch (e: any) { add('facts-source', 'error', '技术事实需要重新核对', e.message) } }
  const abstract = p.drafts.abstract.replace(/[#*`\s]/g, '')
  if (!abstract) add('abstract-empty', 'error', '说明书摘要为空', '生成或填写与最终方案一致的摘要。')
  else if (abstract.length > 300) add('abstract-length', 'error', `摘要当前约 ${abstract.length} 字`, '程序按非空白字符计数，请压缩至 300 字以内并人工核对。')
  const claims = [...p.drafts.claims.matchAll(/^\s*(\d+)[.、．]\s*([\s\S]*?)(?=^\s*\d+[.、．]\s*|$(?![\s\S]))/gm)]
  if (!p.drafts.claims.trim()) add('claims-empty', 'error', '权利要求书为空', '建立必要特征及从属保护层级。')
  else if (!claims.length) add('claims-format', 'warning', '未识别到权利要求编号', '每项使用“1. ”“2. ”形式起段，便于检查引用。')
  claims.forEach((c, i) => {
    const number = Number(c[1])
    if (number !== i + 1) add('claims-number', 'error', '权利要求编号不连续', `第 ${i + 1} 个识别项编号为 ${number}。`)
    for (const ref of c[2].matchAll(/权利要求\s*([\d\s、,，至到或和及-]+)/g)) {
      for (const target of ref[1].match(/\d+/g) || []) if (+target >= number || +target < 1) add('claims-reference', 'error', `权利要求 ${number} 存在无效引用`, `引用了第 ${target} 项；从属项应引用在前的有效权利要求。`)
    }
  })
  if (claims.length > 10) add('claims-count', 'info', `共 ${claims.length} 项权利要求`, '超过十项可能涉及附加费；按保护需要决定项数。')
  if (!p.drafts.specification.trim()) add('specification-empty', 'error', '说明书为空', '补齐技术领域、背景技术、发明内容、附图说明及具体实施方式。')
  else {
    const sections = [...p.drafts.specification.matchAll(/^\s*#{1,6}\s+(.+)\r?\n?([\s\S]*?)(?=^\s*#{1,6}\s+|$(?![\s\S]))/gm)]
    const required = ['技术领域', '背景技术', '发明内容', '具体实施方式', ...(p.figures.length ? ['附图说明'] : [])]
    const missing = required.filter(title => !sections.some(s => s[1].includes(title) && s[2].trim().length > 0))
    if (missing.length) add('specification-sections', 'warning', '说明书部分章节缺失或为空', `请检查：${missing.join('、')}。使用“## 技术领域”等章节标题便于程序识别。`)
  }
  if (!p.references.length) add('references-empty', 'warning', '尚未录入现有技术证据', '初稿可以继续整理，新颖性与创造性需基于真实对比文献复核。')
  else if (p.references.some(r => !r.verified)) add('references-pending', 'warning', '有对比文献尚未核验', '打开来源，核对公开日、全文及相关段落。')
  const hash = Object.keys(p.draftContexts).some(kind => p.drafts[kind as keyof typeof p.drafts]) ? contextHash(p) : undefined
  for (const kind of ['claims', 'specification', 'abstract'] as const) {
    if (p.drafts[kind] && p.draftContexts[kind] && p.draftContexts[kind] !== hash) add(`stale-${kind}`, 'warning', '技术事实或证据已更新', `${{ claims: '权利要求书', specification: '说明书', abstract: '摘要' }[kind]}需要与最新事实及附图重新核对。`)
  }
  const cited = new Set([...p.drafts.specification.matchAll(/图\s*(\d+)/g)].map(m => +m[1]))
  for (const n of cited) if (n > p.figures.length || n < 1) add('figure-reference', 'error', `正文引用的图 ${n} 不存在`, '补充该图或修正图号，不要求固定附图数量。')
  const available = new Set(usableFacts(p).map(f => f.id))
  p.figures.forEach((figure, i) => {
    if (p.drafts.specification.trim() && !cited.has(i + 1)) add('figure-unmentioned', 'warning', `图${i + 1}尚未在说明书中引用`, '检查附图说明、具体实施方式与当前图号是否对应。')
    const links = [...(figure.spec?.sourceFactIds || []), ...(figure.spec?.kind === 'flow' || figure.spec?.kind === 'apparatus' ? figure.spec.nodes.flatMap(node => node.sourceFactIds || []) : [])]
    if (links.some(id => !available.has(id))) add('figure-source', 'warning', `图${i + 1}的关联事实需重新核验`, '部分事实已移除、未确认或来源失效；核对图中参数、结构及出处后更新关联。')
  })
  add('professional-review', 'info', '需要人工完成的专业审查', '程序检查覆盖格式和部分一致性；充分公开、支持性、创造性、单一性及保护范围仍需专业复核。')
  return out
}
