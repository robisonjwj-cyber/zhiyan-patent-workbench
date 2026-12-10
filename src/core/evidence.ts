import type { EvidenceIssue, Fact, Project, SourceDocument, SourceSegment } from '../shared/types'

interface NormalizedSource { text: string; starts: number[]; ends: number[] }
const normalizedCache = new Map<string, NormalizedSource>()
const MAX_CACHE_ENTRIES = 32
const MAX_CACHE_CHARS = 1_000_000
let cachedChars = 0

function normalizedSource(source: string): NormalizedSource {
  const found = normalizedCache.get(source)
  if (found) { normalizedCache.delete(source); normalizedCache.set(source, found); return found }
  const result = buildNormalizedSource(source)
  // Exact source strings are the keys: an edited source can never reuse stale offsets.
  if (source.length <= MAX_CACHE_CHARS) {
    while (normalizedCache.size >= MAX_CACHE_ENTRIES || cachedChars + source.length > MAX_CACHE_CHARS) {
      const oldest = normalizedCache.keys().next().value
      if (oldest === undefined) break
      normalizedCache.delete(oldest); cachedChars -= oldest.length
    }
    normalizedCache.set(source, result); cachedChars += source.length
  }
  return result
}

// Keep a character map so a normalized match always resolves back to untouched source text.
function buildNormalizedSource(source: string): NormalizedSource {
  let text = ''
  const starts: number[] = [], ends: number[] = []
  for (const part of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(source)) {
    const normalized = part.segment.normalize('NFKC')
    text += normalized
    for (let i = 0; i < normalized.length; i++) { starts.push(part.index); ends.push(part.index + part.segment.length) }
  }
  const skipped = new Set<number>()
  // Restrict discretionary line-break joining to lower-case words. Never drop minus signs,
  // numeric range separators, or hyphens between chemical element symbols.
  for (const match of text.matchAll(/(?<=[a-z]{3})[-\u2010][ \t]*\r?\n[ \t]*(?=[a-z]{2})/g)) {
    for (let i = match.index; i < match.index + match[0].length; i++) skipped.add(i)
  }
  let result = ''
  const resultStarts: number[] = [], resultEnds: number[] = []
  for (let i = 0; i < text.length; i++) {
    if (skipped.has(i) || /[\s\u00ad]/u.test(text[i])) continue
    result += text[i]; resultStarts.push(starts[i]); resultEnds.push(ends[i])
  }
  return { text: result, starts: resultStarts, ends: resultEnds }
}

export function normalizeEvidenceText(text: string): string { return normalizedSource(text).text }

function fingerprint(text: string): string {
  let value = 2166136261
  for (let i = 0; i < text.length; i++) value = Math.imul(value ^ text.charCodeAt(i), 16777619)
  return (value >>> 0).toString(16)
}

/** PDF start/end are page-local; other offsets are relative to the document/brief. */
export function segmentDocuments(documents: SourceDocument[], brief: string, maxChars = 4000): SourceSegment[] {
  if (!Number.isInteger(maxChars) || maxChars < 1) throw new Error('分段字符数必须为正整数')
  const segments: SourceSegment[] = []
  const append = (sourceId: string, sourceName: string, text: string, role: SourceSegment['role'], page?: number) => {
    for (let start = 0; start < text.length; start += maxChars) {
      const end = Math.min(start + maxChars, text.length), chunk = text.slice(start, end)
      segments.push({ id: `${sourceId}:${page === undefined ? 'text' : `p${page}`}:${start}-${end}:${fingerprint(chunk)}`, sourceId, sourceName, text: chunk, role, start, end, ...(page === undefined ? {} : { page }) })
    }
  }
  for (const document of documents.filter(d => d.included !== false)) {
    if (document.pages?.some(page => page.text.length)) {
      for (const page of document.pages) append(document.id, document.name, page.text, document.role ?? 'unknown', page.page)
    } else append(document.id, document.name, document.text, document.role ?? 'unknown')
  }
  if (brief.trim()) append('brief', '用户技术构思', brief, 'own')
  return segments
}

export function locateEvidenceQuote(quote: string, source: string): string | undefined {
  const needle = normalizeEvidenceText(quote)
  if (!needle) return undefined
  const haystack = normalizedSource(source)
  for (let index = haystack.text.indexOf(needle); index !== -1; index = haystack.text.indexOf(needle, index + 1)) {
    const start = haystack.starts[index], end = haystack.ends[index + needle.length - 1]
    const before = source.slice(0, start).normalize('NFKC').at(-1) ?? '', after = source.slice(end).normalize('NFKC')[0] ?? ''
    // A short numeric/formula quote must not match a suffix/prefix of another value or unit.
    if (/^[\d.]/.test(needle) && /[+\-−±‒–—―]\s*$/u.test(source.slice(0, start).normalize('NFKC'))) continue
    if (/[\p{Script=Latin}\p{Script=Greek}\p{N}_]/u.test(needle[0]) && /[\p{Script=Latin}\p{Script=Greek}\p{N}_.+\-−±‒–—―]/u.test(before)) continue
    if (/[\p{Script=Latin}\p{Script=Greek}\p{N}_]/u.test(needle.at(-1)!) && /[\p{Script=Latin}\p{Script=Greek}\p{N}_.+\-−±‒–—―]/u.test(after)) continue
    const original = source.slice(start, end)
    if (normalizeEvidenceText(original) === needle) return original
  }
  return undefined
}

const elements = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' '))

function quantitativeAtoms(text: string): string[] {
  const normalized = text.normalize('NFKC')
  const atoms: string[] = [], formulaSpans: { start: number; end: number }[] = []
  // Formula symbols are case-sensitive and validated against element names. This is
  // deliberately conservative: no formula/stoichiometry or unit conversions are inferred.
  for (const match of normalized.matchAll(/(?<![A-Za-z0-9°])(?:[A-Z][a-z]?\d*|\((?:[A-Z][a-z]?\d*)+\)\d*)+(?:[·.]\d*(?:[A-Z][a-z]?\d*)+)*(?:[+\-−])?(?![A-Za-z])/g)) {
    const symbols = match[0].match(/[A-Z][a-z]?/g) ?? []
    if (!symbols.length || !symbols.every(symbol => elements.has(symbol))) continue
    atoms.push(match[0]); formulaSpans.push({ start: match.index, end: match.index + match[0].length })
  }
  const number = String.raw`[+\-−±]?\s*(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+\-−]?\d+)?`
  const range = String.raw`(?:\s*(?:[-−–—~～:∶/]|至)\s*${number})*`
  const unit = String.raw`(?:\s*(?:°[CFK]|(?:wt|at|vol)\.?%|[%‰]|[A-Za-zμΩ]+(?:[+\-−]?\d+)?)(?:\s*[·*/⁄]\s*[A-Za-zμΩ]+(?:[+\-−]?\d+)?)*)?`
  for (const match of normalized.matchAll(new RegExp(`${number}${range}${unit}`, 'g'))) {
    if (formulaSpans.some(span => match.index >= span.start && match.index < span.end)) continue
    atoms.push(match[0].trim())
  }
  return [...new Set(atoms)]
}

/** Location is necessary but insufficient: every quantitative/formula atom must also occur in its actual quote. */
export function findUnsupportedEvidenceAtom(text: string, quote: string): string | undefined {
  return quantitativeAtoms(text).find(atom => locateEvidenceQuote(atom, quote) === undefined)
}

/** Human confirmation does not override unresolved evidence or a disabled source. */
export function usableFacts(project: Project): Fact[] {
  return project.facts.filter(fact => {
    if (fact.verification === 'unmatched' || !(fact.confirmed || fact.verification === 'matched')) return false
    if (fact.sourceId === 'manual') return fact.confirmed
    const document = project.documents.find(item => item.id === fact.sourceId && item.included !== false)
    const source = fact.sourceId === 'brief' ? project.brief : fact.page ? document?.pages?.find(page => page.page === fact.page)?.text : document?.text || document?.pages?.map(page => page.text).join('\n')
    return !!source && !!fact.quote.trim() && locateEvidenceQuote(fact.quote, source) !== undefined && findUnsupportedEvidenceAtom(fact.text, fact.quote) === undefined
  })
}

/** Keep genuine contiguous source context around all quantitative details; never cut a fact's numeric atoms. */
export function compactEvidenceQuote(text: string, quote: string, targetChars = 400): string {
  if (quote.length <= targetChars) return quote
  const positions = quantitativeAtoms(text).map(atom => locateEvidenceQuote(atom, quote)).filter((atom): atom is string => atom !== undefined).map(atom => ({ start: quote.indexOf(atom), end: quote.indexOf(atom) + atom.length }))
  const exact = locateEvidenceQuote(text, quote)
  if (exact) positions.push({ start: quote.indexOf(exact), end: quote.indexOf(exact) + exact.length })
  if (!positions.length) return quote.slice(0, targetChars)
  const first = Math.min(...positions.map(position => position.start)), last = Math.max(...positions.map(position => position.end))
  const length = Math.max(targetChars, last - first + 120)
  const start = Math.max(0, Math.min(first - 60, quote.length - length))
  return quote.slice(start, Math.max(start + length, last))
}

export function parseEvidence(raw: string, segments: SourceSegment[]): { facts: Fact[]; issues: EvidenceIssue[] } {
  const clean = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')
  let data: unknown
  try { data = JSON.parse(clean) } catch { throw new Error('模型未返回有效的事实 JSON；请重试，已有事实不应被覆盖') }
  if (!data || typeof data !== 'object' || !Array.isArray((data as { facts?: unknown }).facts)) throw new Error('事实结果格式错误：应返回 {"facts":[...]} JSON')
  const rows = (data as { facts: unknown[] }).facts
  const facts: Fact[] = [], issues: EvidenceIssue[] = []
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row) || typeof (row as { text?: unknown }).text !== 'string' || !(row as { text: string }).text.trim()) {
      const id = globalThis.crypto.randomUUID(), text = JSON.stringify(row), reason = '事实条目格式错误：缺少非空 text 正文；保留原始条目供核验'
      facts.push({ id, text, sourceId: '', quote: '', confirmed: false, verification: 'unmatched', issue: reason })
      issues.push({ id, text, sourceId: '', quote: '', reason, createdAt: new Date().toISOString() })
      continue
    }
    const value = row as { text: string; segmentId?: unknown; sourceId?: unknown; quote?: unknown }
    const segmentId = typeof value.segmentId === 'string' ? value.segmentId : undefined
    const requestedSourceId = typeof value.sourceId === 'string' ? value.sourceId : undefined
    const providedQuote = typeof value.quote === 'string' ? value.quote : ''
    let segment: SourceSegment | undefined, quote: string | undefined, reason = ''
    if (value.segmentId !== undefined) {
      segment = segments.find(item => item.id === segmentId)
      if (!segment) reason = '引用段落不存在，无法定位来源'
      else if (value.sourceId !== undefined && requestedSourceId !== segment.sourceId) reason = '来源标识与引用段落不一致'
      else if (value.quote !== undefined) {
        quote = locateEvidenceQuote(providedQuote, segment.text)
        if (quote === undefined) reason = '摘录与该来源原文不匹配，请核验数值、单位或化学式'
      } else quote = segment.text
    } else if (requestedSourceId && providedQuote.trim()) {
      for (const candidate of segments.filter(item => item.sourceId === requestedSourceId)) {
        const located = locateEvidenceQuote(providedQuote, candidate.text)
        if (located !== undefined) { segment = candidate; quote = located; break }
      }
      if (!segment) reason = '无法在指定来源中定位原文摘录'
    } else reason = '缺少可定位的段落编号或来源与原文摘录'
    if (!reason && quote !== undefined) {
      const unsupported = findUnsupportedEvidenceAtom(value.text, quote)
      if (unsupported) reason = `事实正文含原文摘录未支持的数值、单位或化学式：${unsupported}`
    }
    const id = globalThis.crypto.randomUUID()
    const sourceId = requestedSourceId ?? segment?.sourceId ?? ''
    const fact: Fact = { id, text: value.text.trim(), sourceId, quote: quote ?? providedQuote, confirmed: false, verification: reason ? 'unmatched' : 'matched', ...(segmentId || segment ? { segmentId: segmentId ?? segment!.id } : {}), ...(segment && !reason ? { sourceRole: segment.role, ...(segment.page === undefined ? {} : { page: segment.page }) } : {}), ...(reason ? { issue: reason } : {}) }
    facts.push(fact)
    if (reason) issues.push({ id, text: fact.text, quote: fact.quote, sourceId, ...(fact.segmentId ? { segmentId: fact.segmentId } : {}), reason, createdAt: new Date().toISOString() })
  }
  return { facts, issues }
}
