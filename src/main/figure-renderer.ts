import { createHash, randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFile } from 'node:fs/promises'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import ELK from 'elkjs/lib/elk.bundled.js'
import type { ElkPoint } from 'elkjs/lib/elk-api'
import type { MainModule, Mol } from '@rdkit/rdkit'
import { figureSpecSchema, type FigureSpec, type GraphFigureSpec, type ChemicalFigureSpec, type ChartFigureSpec } from '../shared/figure-types'
import type { Figure } from '../shared/types'

// Only structured primitives are accepted, never imported SVG, HTML or URLs.
const FONT = 'Microsoft YaHei, Noto Sans CJK SC, sans-serif'
const SCALE = 2
type Node = GraphFigureSpec['nodes'][number]
type Size = { width: number; height: number }
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '\ufffd')
const xml = (s: string) => clean(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!))
const num = (n: number) => Number(n.toFixed(3))

function lines(text: string, maxUnits: number): string[] {
  const result: string[] = []; let line = ''; let units = 0
  for (const char of clean(text)) {
    if (char === '\n') { result.push(line); line = ''; units = 0; continue }
    const width = /[\u0000-\u00ff]/u.test(char) ? 0.58 : 1
    if (line && units + width > maxUnits) { result.push(line); line = ''; units = 0 }
    line += char; units += width
  }
  result.push(line)
  return result
}
function textBlock(text: string, x: number, y: number, maxUnits: number, font = 22, anchor = 'middle'): string {
  // Separate absolute text baselines keep browser and NAPI/SVG rasterization identical.
  return lines(text, maxUnits).map((line, i) => `<text x="${num(x)}" y="${num(y + i * font * 1.35)}" text-anchor="${anchor}" font-family="${FONT}" font-size="${font}" fill="black">${xml(line)}</text>`).join('')
}
function nodeSize(n: Node, kind: GraphFigureSpec['kind']): Size {
  if (kind === 'apparatus') return { width: 260, height: 150 + lines(`40 ${n.label}`, 10).length * 30 }
  const rows = lines(n.label, n.shape === 'decision' ? 8 : 11).length
  return { width: n.shape === 'decision' ? 360 : 260, height: n.shape === 'decision' ? Math.max(145, rows * 60 + 80) : Math.max(90, rows * 30 + 30) }
}
function validateGraph(spec: GraphFigureSpec): void {
  const ids = new Set<string>()
  for (const node of spec.nodes) { if (ids.has(node.id)) throw new Error('节点标识重复'); ids.add(node.id) }
  const edgeIds = new Set<string>()
  for (const edge of spec.edges) {
    if (edgeIds.has(edge.id)) throw new Error('连接标识重复')
    edgeIds.add(edge.id)
    if (!ids.has(edge.source) || !ids.has(edge.target)) throw new Error('连接引用不存在的节点')
  }
}
function chainOrder(spec: GraphFigureSpec): Node[] | undefined {
  if (spec.edges.length !== spec.nodes.length - 1) return
  const incoming = new Map<string, number>(); const next = new Map<string, string>()
  for (const edge of spec.edges) {
    if (edge.source === edge.target || next.has(edge.source) || incoming.has(edge.target)) return
    next.set(edge.source, edge.target); incoming.set(edge.target, 1)
  }
  const start = spec.nodes.filter(n => !incoming.has(n.id))
  if (start.length !== 1) return
  const order: Node[] = []; const seen = new Set<string>(); let id: string | undefined = start[0].id
  while (id && !seen.has(id)) { seen.add(id); order.push(spec.nodes.find(n => n.id === id)!); id = next.get(id) }
  return order.length === spec.nodes.length ? order : undefined
}
function assertDimensions(width: number, height: number): void {
  if (![width, height].every(n => Number.isFinite(n) && n > 0 && n <= 6000) || width * height * SCALE * SCALE > 32_000_000) throw new Error('图形尺寸过大，请压缩布局或拆分附图')
}
function graphBounds(spec: GraphFigureSpec) {
  const left = Math.min(...spec.nodes.map(n => n.position!.x)); const top = Math.min(...spec.nodes.map(n => n.position!.y))
  const right = Math.max(...spec.nodes.map(n => n.position!.x + nodeSize(n, spec.kind).width))
  const bottom = Math.max(...spec.nodes.map(n => n.position!.y + nodeSize(n, spec.kind).height))
  assertDimensions(right - left + 160, bottom - top + 220)
  return { left, top, right, bottom }
}
async function computeLayout(input: GraphFigureSpec): Promise<GraphFigureSpec> {
  const spec = figureSpecSchema.parse(input) as GraphFigureSpec
  validateGraph(spec)
  if (spec.nodes.every(n => n.position && Number.isFinite(n.position.x) && Number.isFinite(n.position.y))) { graphBounds(spec); return spec }
  const order = chainOrder(spec)
  if (order && order.length >= 6) {
    // Serpentine rows keep sequential flows legible at page scale.
    const columns = Math.min(order.length <= 12 ? 3 : 4, Math.ceil(Math.sqrt(order.length)))
    const cellWidth = Math.max(...spec.nodes.map(n => nodeSize(n, spec.kind).width)) + 110
    const cellHeight = Math.max(...spec.nodes.map(n => nodeSize(n, spec.kind).height)) + 105
    const positions = new Map(order.map((n, i) => { const row = Math.floor(i / columns); const col = row % 2 ? columns - 1 - i % columns : i % columns; return [n.id, { x: col * cellWidth, y: row * cellHeight }] }))
    const positioned = { ...spec, nodes: spec.nodes.map(n => ({ ...n, position: positions.get(n.id)! })) }
    graphBounds(positioned)
    return positioned
  }
  const elk = new ELK()
  try {
    const graph = await elk.layout({ id: 'root', layoutOptions: { 'elk.algorithm': 'layered', 'elk.direction': spec.direction, 'elk.edgeRouting': 'ORTHOGONAL', 'elk.spacing.nodeNode': '100', 'elk.layered.spacing.nodeNodeBetweenLayers': '100', 'elk.randomSeed': '1', 'elk.padding': '[top=0,left=0,bottom=0,right=0]' }, children: spec.nodes.map(n => ({ id: n.id, ...nodeSize(n, spec.kind) })), edges: spec.edges.map(e => ({ id: e.id, sources: [e.source], targets: [e.target], ...(e.label ? { labels: [{ text: e.label, width: Math.min(260, lines(e.label, 11)[0].length * 22), height: lines(e.label, 11).length * 30 }] } : {}) })) })
    const positioned = { ...spec, nodes: spec.nodes.map(n => { const point = graph.children!.find(c => c.id === n.id)!; return { ...n, position: { x: point.x!, y: point.y! } } }) }
    graphBounds(positioned)
    return positioned
  } finally {
    // elk.bundled uses an in-process worker shim in Node, which has no terminate.
    const worker = (elk as unknown as { worker?: { worker?: { terminate?: () => void } } }).worker?.worker
    worker?.terminate?.()
  }
}
export async function layoutFigure(spec: GraphFigureSpec): Promise<GraphFigureSpec> { return computeLayout(spec) }

function apparatusPrimitive(shape: Node['shape'], width: number): string {
  const x = width / 2
  // Source-defined black and white vector templates.
  switch (shape) {
    case 'reactor': return `<rect x="${x - 48}" y="22" width="96" height="82" rx="20"/><path d="M${x - 58} 40 V90 M${x + 58} 40 V90 M${x} 5 V83 M${x - 24} 76 H${x + 24} M${x - 34} 104 V117 M${x + 34} 104 V117"/>`
    case 'vessel': return `<path d="M${x - 22} 12 V35 L${x - 53} 92 Q${x - 60} 110 ${x - 37} 112 H${x + 37} Q${x + 60} 110 ${x + 53} 92 L${x + 22} 35 V12 M${x - 30} 12 H${x + 30} M${x - 43} 78 H${x + 43}"/>`
    case 'pump': return `<circle cx="${x}" cy="66" r="43"/><path d="M${x - 20} 42 L${x + 26} 66 L${x - 20} 90 Z M${x - 70} 66 H${x - 43} M${x + 43} 66 H${x + 70} M${x - 30} 109 V120 H${x + 30} V109"/>`
    case 'light': return `<circle cx="${x}" cy="58" r="32"/><path d="M${x - 20} 90 V102 H${x + 20} V90 M${x - 17} 110 H${x + 17} M${x - 9} 118 H${x + 9} M${x} 3 V15 M${x - 56} 58 H${x - 44} M${x + 44} 58 H${x + 56} M${x - 40} 18 L${x - 31} 27 M${x + 40} 18 L${x + 31} 27"/>`
    case 'gas': return `<rect x="${x - 32}" y="26" width="64" height="89" rx="19"/><path d="M${x - 9} 26 V9 H${x + 9} V26 M${x - 18} 9 H${x + 18} M${x + 9} 16 H${x + 45} V41 M${x - 22} 99 H${x + 22}"/>`
    case 'filter': return `<path d="M${x - 62} 23 H${x + 62} L${x + 14} 78 V113 H${x - 14} V78 Z M${x - 43} 48 H${x + 43} M${x - 31} 61 H${x + 31}"/>`
    case 'collector': return `<path d="M${x - 48} 22 V105 Q${x - 48} 117 ${x - 36} 117 H${x + 36} Q${x + 48} 117 ${x + 48} 105 V22 M${x - 57} 22 H${x + 57} M${x - 43} 88 H${x + 43} M${x - 43} 98 H${x + 43}"/>`
    default: return `<rect x="${x - 57}" y="25" width="114" height="84" rx="6"/>`
  }
}
function graphNode(node: Node, kind: GraphFigureSpec['kind'], index: number): string {
  const { width: w, height: h } = nodeSize(node, kind)
  let content: string
  if (kind === 'apparatus') {
    content = `<g data-shape="${node.shape}" fill="white" stroke="black" stroke-width="2.5">${apparatusPrimitive(node.shape, w)}</g><path data-leader="${index + 1}" d="M${w / 2 + 40} 85 L${w - 12} 122 H${w / 2}" fill="none" stroke="black" stroke-width="1.8"/>${textBlock(`${index + 1} ${node.label}`, w / 2, 151, 10)}`
  } else {
    const outline = node.shape === 'decision' ? `<polygon points="${w / 2},0 ${w},${h / 2} ${w / 2},${h} 0,${h / 2}"/>` : `<rect width="${w}" height="${h}" rx="${node.shape === 'startEnd' ? Math.min(45, h / 2) : 0}"/>`
    const count = lines(node.label, node.shape === 'decision' ? 8 : 11).length
    content = `<g fill="white" stroke="black" stroke-width="2.5">${outline}</g>${textBlock(node.label, w / 2, (h - (count - 1) * 29.7) / 2 + 8, node.shape === 'decision' ? 8 : 11)}`
  }
  return `<g transform="translate(${num(node.position!.x)} ${num(node.position!.y)})">${content}</g>`
}
function fallbackRoute(source: Node, target: Node, kind: GraphFigureSpec['kind']): ElkPoint[] {
  const s = nodeSize(source, kind); const t = nodeSize(target, kind); const a = source.position!; const b = target.position!
  if (source.id === target.id) return [{ x: a.x + s.width, y: a.y + s.height / 2 }, { x: a.x + s.width + 45, y: a.y + s.height / 2 }, { x: a.x + s.width + 45, y: a.y - 35 }, { x: a.x + s.width / 2, y: a.y - 35 }, { x: a.x + s.width / 2, y: a.y }]
  const dx = b.x + t.width / 2 - a.x - s.width / 2; const dy = b.y + t.height / 2 - a.y - s.height / 2
  if (Math.abs(dx) > Math.abs(dy)) {
    const start = { x: dx > 0 ? a.x + s.width : a.x, y: a.y + s.height / 2 }; const end = { x: dx > 0 ? b.x : b.x + t.width, y: b.y + t.height / 2 }; const mid = (start.x + end.x) / 2
    return [start, { x: mid, y: start.y }, { x: mid, y: end.y }, end]
  }
  const start = { x: a.x + s.width / 2, y: dy > 0 ? a.y + s.height : a.y }; const end = { x: b.x + t.width / 2, y: dy > 0 ? b.y : b.y + t.height }; const mid = (start.y + end.y) / 2
  return [start, { x: start.x, y: mid }, { x: end.x, y: mid }, end]
}
function obstacleRoute(source: Node, target: Node, spec: GraphFigureSpec): ElkPoint[] {
  const direct = fallbackRoute(source, target, spec.kind)
  const boxes = spec.nodes.map(node => {
    const size = nodeSize(node, spec.kind); const pad = node.id === source.id || node.id === target.id ? 0 : 18
    return { left: node.position!.x - pad, right: node.position!.x + size.width + pad, top: node.position!.y - pad, bottom: node.position!.y + size.height + pad }
  })
  const clear = (a: ElkPoint, b: ElkPoint) => boxes.every(box => a.x === b.x
    ? !(a.x > box.left + 1e-7 && a.x < box.right - 1e-7 && Math.max(a.y, b.y) > box.top + 1e-7 && Math.min(a.y, b.y) < box.bottom - 1e-7)
    : !(a.y > box.top + 1e-7 && a.y < box.bottom - 1e-7 && Math.max(a.x, b.x) > box.left + 1e-7 && Math.min(a.x, b.x) < box.right - 1e-7))
  if (direct.slice(1).every((point, i) => clear(direct[i], point))) return direct
  const start = direct[0]; const end = direct.at(-1)!
  // Rectilinear visibility grid from obstacle boundaries; depends only on saved positions.
  const xs = [...new Set([start.x, end.x, ...boxes.flatMap(b => [b.left, b.right])])].sort((a, b) => a - b)
  const ys = [...new Set([start.y, end.y, ...boxes.flatMap(b => [b.top, b.bottom])])].sort((a, b) => a - b)
  const columns = xs.length
  const point = (id: number): ElkPoint => ({ x: xs[id % columns], y: ys[Math.floor(id / columns)] })
  const valid = ys.flatMap(y => xs.map(x => !boxes.some(b => x > b.left + 1e-7 && x < b.right - 1e-7 && y > b.top + 1e-7 && y < b.bottom - 1e-7)))
  const startId = ys.indexOf(start.y) * columns + xs.indexOf(start.x); const endId = ys.indexOf(end.y) * columns + xs.indexOf(end.x)
  const distance = new Float64Array(xs.length * ys.length * 3).fill(Infinity)
  const parent = new Int32Array(distance.length).fill(-1)
  type Entry = { state: number; cost: number; estimate: number }
  const heap: Entry[] = []
  const push = (entry: Entry) => {
    let i = heap.length; heap.push(entry)
    while (i > 0) { const p = (i - 1) >> 1; if (heap[p].estimate <= entry.estimate) break; heap[i] = heap[p]; i = p }
    heap[i] = entry
  }
  const pop = (): Entry => {
    const first = heap[0]; const last = heap.pop()!
    if (heap.length) {
      let i = 0
      while (i * 2 + 1 < heap.length) { let child = i * 2 + 1; if (child + 1 < heap.length && heap[child + 1].estimate < heap[child].estimate) child++; if (last.estimate <= heap[child].estimate) break; heap[i] = heap[child]; i = child }
      heap[i] = last
    }
    return first
  }
  distance[startId * 3] = 0; push({ state: startId * 3, cost: 0, estimate: 0 })
  let reached = -1
  while (heap.length) {
    const current = pop(); if (current.cost !== distance[current.state]) continue
    const id = Math.floor(current.state / 3); const dir = current.state % 3; const a = point(id)
    if (id === endId) { reached = current.state; break }
    const column = id % columns; const row = Math.floor(id / columns)
    const neighbors = [column > 0 ? id - 1 : -1, column + 1 < columns ? id + 1 : -1, row > 0 ? id - columns : -1, row + 1 < ys.length ? id + columns : -1]
    for (const next of neighbors) {
      if (next < 0 || !valid[next]) continue
      const b = point(next); if (!clear(a, b)) continue
      const nextDir = a.x === b.x ? 2 : 1; const state = next * 3 + nextDir
      const cost = current.cost + Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + (dir && dir !== nextDir ? 16 : 0)
      if (cost >= distance[state]) continue
      distance[state] = cost; parent[state] = current.state
      push({ state, cost, estimate: cost + Math.abs(b.x - end.x) + Math.abs(b.y - end.y) })
    }
  }
  if (reached < 0) throw new Error('连线无法绕过重叠节点，请调整节点位置')
  const path: ElkPoint[] = []
  for (let state = reached; state >= 0; state = parent[state]) path.push(point(Math.floor(state / 3)))
  path.reverse()
  return path.filter((p, i) => !i || i === path.length - 1 || !((path[i - 1].x === p.x && p.x === path[i + 1].x) || (path[i - 1].y === p.y && p.y === path[i + 1].y)))
}
function titleBlock(title: string, width: number): { svg: string; height: number } {
  const maxUnits = Math.max(10, Math.floor((width - 120) / 28))
  return { svg: textBlock(title, width / 2, 42, maxUnits, 28), height: lines(title, maxUnits).length * 38 + 38 }
}
function svgDocument(width: number, height: number, content: string): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><rect width="100%" height="100%" fill="white"/>${content}</svg>`
}
async function graphSvg(input: GraphFigureSpec): Promise<{ spec: GraphFigureSpec; svg: string; width: number; height: number }> {
  const spec = await computeLayout(input)
  const bounds = graphBounds(spec)
  const nodes = new Map(spec.nodes.map(n => [n.id, n]))
  let connections = ''
  for (const edge of spec.edges) {
    // Routes derive from retained positions, so reopening a saved spec is stable.
    const points = obstacleRoute(nodes.get(edge.source)!, nodes.get(edge.target)!, spec)
    for (const point of points) {
      bounds.left = Math.min(bounds.left, point.x); bounds.right = Math.max(bounds.right, point.x)
      bounds.top = Math.min(bounds.top, point.y); bounds.bottom = Math.max(bounds.bottom, point.y)
    }
    connections += `<path d="${points.map((p, i) => `${i ? 'L' : 'M'}${num(p.x)} ${num(p.y)}`).join(' ')}" data-edge="${xml(edge.id)}" fill="none" stroke="black" stroke-width="2.2"/>`
    const end = points.at(-1)!
    const previous = [...points].reverse().find(p => p.x !== end.x || p.y !== end.y)
    if (previous) {
      const length = Math.hypot(end.x - previous.x, end.y - previous.y)
      const dx = (end.x - previous.x) / length; const dy = (end.y - previous.y) / length
      const baseX = end.x - dx * 12; const baseY = end.y - dy * 12
      connections += `<path d="M${num(end.x)} ${num(end.y)} L${num(baseX - dy * 6)} ${num(baseY + dx * 6)} L${num(baseX + dy * 6)} ${num(baseY - dx * 6)} Z" data-arrowhead="${xml(edge.id)}" fill="black"/>`
    }
    if (edge.label) {
      const a = points[Math.floor((points.length - 1) / 2)]; const b = points[Math.ceil((points.length - 1) / 2)]
      const x = (a.x + b.x) / 2 + 15; const y = (a.y + b.y) / 2 - 12
      connections += textBlock(edge.label, x, y, 11, 20, 'start')
      bounds.right = Math.max(bounds.right, x + 220)
      bounds.top = Math.min(bounds.top, y - 22)
      bounds.bottom = Math.max(bounds.bottom, y + (lines(edge.label, 11).length - 1) * 27 + 8)
    }
  }
  const width = Math.max(600, Math.ceil(bounds.right - bounds.left + 160)); const title = titleBlock(spec.title, width)
  const height = Math.ceil(bounds.bottom - bounds.top + title.height + 160)
  assertDimensions(width, height)
  const svg = svgDocument(width, height, `${title.svg}<g transform="translate(${num(80 - bounds.left)} ${num(title.height + 65 - bounds.top)})">${connections}${spec.nodes.map((n, i) => graphNode(n, spec.kind, i)).join('')}</g>`)
  return { spec, svg, width, height }
}

const requireLocal = createRequire(import.meta.url)
let rdkitPromise: Promise<MainModule> | undefined
async function rdkit(): Promise<MainModule> {
  if (!rdkitPromise) {
    rdkitPromise = (async () => {
      // Supplying bytes bypasses file URL loading and supports unpacked Electron assets.
      const asset = requireLocal.resolve('@rdkit/rdkit/RDKit_minimal.wasm').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')
      const wasmBinary = await readFile(asset)
      const factory = requireLocal('@rdkit/rdkit') as (options: unknown) => Promise<MainModule>
      const module = await factory({ wasmBinary, print: () => {}, printErr: () => {} })
      module.disable_logging()
      return module
    })().catch(error => { rdkitPromise = undefined; throw new Error(`化学结构引擎加载失败：${error instanceof Error ? error.message : 'RDKit'}`) })
  }
  return rdkitPromise
}
async function chemicalSvg(spec: ChemicalFigureSpec): Promise<{ svg: string; width: number; height: number }> {
  const input = spec.molblock?.trim() ? spec.molblock : spec.smiles.trim()
  if (!input) throw new Error('请输入有效的 SMILES 或 MOL 化学结构')
  const module = await rdkit(); let molecule: Mol | null = null
  try {
    molecule = module.get_mol(input)
    if (!molecule?.is_valid()) throw new Error('invalid')
    const data = JSON.parse(molecule.get_json()) as { molecules?: { atoms?: unknown[] }[] }
    const atoms = data.molecules?.[0]?.atoms?.length || 0
    if (!atoms || atoms > 600) throw new Error('化学结构原子数量须为1–600，请拆分复杂结构')
    const width = 1000; const title = titleBlock(spec.title, width); const height = 700 + title.height
    const drawing = molecule.get_svg_with_highlights(JSON.stringify({ width: 920, height: 620, padding: 0.12, bondLineWidth: 2, minFontSize: 20, maxFontSize: 32 }))
    // This fragment is generated solely by pinned RDKit, never provided by callers.
    // MinimalLib ignores useBWAtomPalette. Normalize only its trusted hex palette,
    // preserving white backgrounds and every generated bond/glyph coordinate.
    const inner = drawing.slice(drawing.indexOf('>', drawing.indexOf('<svg')) + 1, drawing.lastIndexOf('</svg>')).replace(/#[0-9a-f]{6}/gi, color => color.toUpperCase() === '#FFFFFF' ? '#FFFFFF' : '#000000')
    return { svg: svgDocument(width, height, `${title.svg}<g transform="translate(40 ${title.height + 30})">${inner}</g>`), width, height }
  } catch (error) {
    if (error instanceof Error && error.message.includes('原子数量')) throw error
    throw new Error('无法解析化学结构，请检查 SMILES 或 MOL 内容')
  } finally { molecule?.delete() }
}
function chartSvg(spec: ChartFigureSpec): { svg: string; width: number; height: number } {
  const ids = new Set<string>()
  for (const series of spec.series) { if (ids.has(series.id)) throw new Error('数据系列标识重复'); ids.add(series.id) }
  const all = spec.series.flatMap(s => s.points)
  const minX = Math.min(...all.map(p => p.x)); const maxX = Math.max(...all.map(p => p.x)); const minY = Math.min(...all.map(p => p.y)); const maxY = Math.max(...all.map(p => p.y))
  let rangeX = maxX - minX; let rangeY = maxY - minY
  if (![rangeX, rangeY].every(Number.isFinite)) throw new Error('数据数值范围过大，无法绘制坐标轴')
  rangeX ||= 1; rangeY ||= 1
  const width = 1200; const title = titleBlock(spec.title, width); const plotTop = title.height + 40; const plotBottom = plotTop + 540
  const labelSpace = Math.max(0, lines(spec.xLabel, 44).length - 1) * 33
  const height = plotBottom + 150 + labelSpace + spec.series.reduce((sum, s) => sum + lines(s.name, 40).length * 30 + 8, 0)
  const x = (value: number) => 150 + (value - minX) / rangeX * 950; const y = (value: number) => plotBottom - (value - minY) / rangeY * 540
  let content = `${title.svg}<path d="M150 ${plotTop} V${plotBottom} H1100" fill="none" stroke="black" stroke-width="2.5"/>`
  for (let i = 0; i <= 4; i++) {
    const vx = minX + rangeX * i / 4; const vy = minY + rangeY * i / 4
    content += `<path d="M${num(x(vx))} ${plotBottom} v8 M142 ${num(y(vy))} h8" fill="none" stroke="black"/>${textBlock(String(Number(vx.toPrecision(7))), x(vx), plotBottom + 32, 14, 19)}${textBlock(String(Number(vy.toPrecision(7))), 130, y(vy) + 7, 14, 19, 'end')}`
  }
  content += textBlock(spec.xLabel, 625, plotBottom + 80, 44, 24)
  content += `<g transform="translate(38 ${(plotTop + plotBottom) / 2}) rotate(-90)">${textBlock(spec.yLabel, 0, 0, 30, 24)}</g>`
  let legendY = plotBottom + 133 + labelSpace
  spec.series.forEach((series, i) => {
    const dash = ['', '8 4', '2 3', '12 4 2 4', '16 5', '2 7', '12 3 2 3 2 3', '20 3 6 3', '4 4 12 4', '24 4 2 4 6 4'][i]
    content += `<polyline points="${series.points.map(p => `${num(x(p.x))},${num(y(p.y))}`).join(' ')}" fill="none" stroke="black" stroke-width="2.3"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`
    if (all.length <= 200) for (const point of series.points) content += `<circle cx="${num(x(point.x))}" cy="${num(y(point.y))}" r="3.3" fill="white" stroke="black"><title>${xml(`${series.name}: (${point.x}, ${point.y})`)}</title></circle>`
    content += `<path d="M150 ${legendY - 7} h90" fill="none" stroke="black" stroke-width="2.3"${dash ? ` stroke-dasharray="${dash}"` : ''}/>${textBlock(series.name, 260, legendY, 40, 22, 'start')}`
    legendY += lines(series.name, 40).length * 30 + 8
  })
  return { svg: svgDocument(width, height, content), width, height }
}

export async function renderFigure(input: FigureSpec): Promise<Figure> {
  const spec = figureSpecSchema.parse(input)
  let savedSpec = spec
  const drawing = spec.kind === 'flow' || spec.kind === 'apparatus' ? await graphSvg(spec) : spec.kind === 'chemical' ? await chemicalSvg(spec) : chartSvg(spec)
  if ('spec' in drawing) savedSpec = (drawing as Awaited<ReturnType<typeof graphSvg>>).spec
  if (drawing.svg.length > 2_000_000) throw new Error('附图矢量内容超过2MB，请拆分附图')
  assertDimensions(drawing.width, drawing.height)
  const width = Math.ceil(drawing.width * SCALE); const height = Math.ceil(drawing.height * SCALE)
  const highResSvg = drawing.svg.replace(`width="${drawing.width}" height="${drawing.height}"`, `width="${width}" height="${height}"`)
  const image = await loadImage(Buffer.from(highResSvg))
  const canvas = createCanvas(width, height); const ctx = canvas.getContext('2d')
  ctx.fillStyle = 'white'; ctx.fillRect(0, 0, width, height); ctx.drawImage(image, 0, 0, width, height)
  const buffer = await canvas.encode('png')
  const hash = createHash('sha256').update(buffer).digest('hex')
  return { id: randomUUID(), title: spec.title, png: `data:image/png;base64,${buffer.toString('base64')}`, svg: drawing.svg, hash, width, height, abstractFigure: false, spec: savedSpec }
}
