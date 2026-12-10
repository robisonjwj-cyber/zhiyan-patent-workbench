import type { Figure } from '../../shared/types'
import type { GraphFigureSpec } from '../../shared/figure-types'

/** Same source-unit boundaries used by the patent SVG renderer. */
export function graphNodeSize(node: Pick<GraphFigureSpec['nodes'][number], 'label' | 'shape'>, kind: GraphFigureSpec['kind']): { width: number; height: number } {
  function rows(text: string, limit: number) {
    let count = 1; let units = 0
    for (const c of text) {
      if (c === '\n') { count++; units = 0; continue }
      const width = /[\u0000-\u00ff]/u.test(c) ? 0.58 : 1
      if (units && units + width > limit) { count++; units = 0 }
      units += width
    }
    return count
  }
  if (kind === 'apparatus') return { width: 260, height: 150 + rows(`40 ${node.label}`, 10) * 30 }
  const count = rows(node.label, node.shape === 'decision' ? 8 : 11)
  return { width: node.shape === 'decision' ? 360 : 260, height: node.shape === 'decision' ? Math.max(145, count * 60 + 80) : Math.max(90, count * 30 + 30) }
}

const numeric = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i
const isNumeric = (value: string) => numeric.test(value) && Number.isFinite(Number(value))

/** A shared X column followed by one or more measured Y columns. Never evaluates cells. */
export function parseChartCsv(text: string): { xLabel: string; series: { name: string; points: { x: number; y: number }[] }[] } {
  const lines = text.replace(/^\uFEFF/, '').trim().split(/\r?\n/).filter(line => line.trim())
  if (lines.length < 2) throw new Error('至少输入两行成对数值。')
  if (lines.length > 5001) throw new Error('每个序列最多5000个数据点。')
  const delimiter = lines[0].includes('\t') ? '\t' : lines[0].includes(',') ? ',' : lines[0].includes(';') ? ';' : null
  const rows = lines.map((line, row) => {
    if (!delimiter) return line.trim().split(/\s+/)
    const cells: string[] = []; let cell = ''; let quoted = false; let closed = false
    for (let i = 0; i < line.length; i++) {
      const c = line[i]
      if (c === '"') {
        if (quoted && line[i + 1] === '"') { cell += '"'; i++ }
        else if (quoted) { quoted = false; closed = true }
        else if (!cell.trim() && !closed) quoted = true
        else throw new Error(`第${row + 1}行引号格式不正确。`)
      } else if (c === delimiter && !quoted) { cells.push(cell.trim()); cell = ''; closed = false }
      else { if (closed && c.trim()) throw new Error(`第${row + 1}行引号后存在多余内容。`); cell += c }
    }
    if (quoted) throw new Error(`第${row + 1}行引号没有闭合。`)
    cells.push(cell.trim()); return cells
  })
  const width = rows[0].length
  if (width < 2 || width > 11) throw new Error('需要一列X和1–10列Y。')
  if (rows.some(row => row.length !== width)) throw new Error('各行列数不一致，请检查缺失值或多余分隔符。')
  const hasHeader = !rows[0].every(isNumeric)
  if (hasHeader && (rows[0].some(isNumeric) || rows[0].some(value => /^(?:[+-]?infinity|nan)$/i.test(value) || value.startsWith('=')))) throw new Error('首行混有数值或无效数值，无法作为列名；请修正该行或填写完整列名。')
  const headers = hasHeader ? rows.shift()! : ['X', ...Array.from({ length: width - 1 }, (_, i) => `序列${i + 1}`)]
  if (headers.some(value => !value || value.length > 100)) throw new Error('列名不能为空，且不能超过100个字符。')
  if (new Set(headers.map(value => value.toLowerCase())).size !== width) throw new Error('列名重复，请为每列填写不同名称。')
  if (rows.length < 2) throw new Error('每个序列至少需要两个数据点。')
  if (rows.length > 5000) throw new Error('每个序列最多5000个数据点。')
  if (rows.some(row => row.some(value => !isNumeric(value)))) throw new Error('数据必须为有限数值，不能留空、使用公式或含NaN/Infinity。')
  return { xLabel: headers[0], series: headers.slice(1).map((name, i) => ({ name, points: rows.map(row => ({ x: Number(row[0]), y: Number(row[i + 1]) })) })) }
}

export function preserveFigureIdentity(rendered: Figure, previous?: Figure): Figure {
  return previous ? { ...rendered, id: previous.id, abstractFigure: previous.abstractFigure } : rendered
}
