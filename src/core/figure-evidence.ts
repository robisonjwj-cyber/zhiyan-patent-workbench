import { findUnsupportedEvidenceAtom } from './evidence'

// Comparison aliases only: never rewrite stored source, labels or convert units.
function temperatureNotation(text: string): string {
  return text.normalize('NFKC').replace(/摄氏度/g, '°C').replace(/华氏度/g, '°F')
}

/** A counter's single-event update is notation, not a new measured parameter. */
export function unsupportedFigureAtom(label: string, source: string): string | undefined {
  let checked = temperatureNotation(label)
  const evidence = temperatureNotation(source)
  const boundary = String.raw`(?=\s*(?:$|[，。；、:：;,）)]))`
  // Require cited evidence of counting consecutive events. This exception cannot
  // turn temperature+1, count+2, count+10 or count+1mol into grounded parameters.
  if (/(?:连续[^。；\n]{0,30}[\d一二三四五六七八九十]+次|每次[^。；\n]{0,30}计数[^。；\n]{0,10}(?:加1|递增))/.test(evidence) && /计数/.test(evidence)) {
    checked = checked.replace(new RegExp(String.raw`计数(?:器|值)?\s*(?:\+\s*1|加\s*1)${boundary}`, 'g'), '计数递增')
  }
  if (/(?:计数[^。；\n]{0,30}清零|清零[^。；\n]{0,30}计数)/.test(evidence)) {
    checked = checked.replace(new RegExp(String.raw`计数(?:器|值)?\s*(?:=|置为|重置为|设为)\s*0${boundary}`, 'g'), '计数清零')
  }
  return findUnsupportedEvidenceAtom(checked, evidence)
}
