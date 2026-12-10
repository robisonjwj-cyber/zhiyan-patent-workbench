import { describe, expect, it } from 'vitest'
import { createCanvas, loadImage } from '@napi-rs/canvas'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { renderFigure, layoutFigure } from '../src/main/figure-renderer'
import type { GraphFigureSpec } from '../src/shared/figure-types'

const branch: GraphFigureSpec = { kind: 'flow', title: '分支流程', direction: 'DOWN', nodes: [
  { id: 'a', label: '原料加入', shape: 'startEnd' }, { id: 'b', label: '温度是否达到要求', shape: 'decision' },
  { id: 'c', label: '继续加热', shape: 'process' }, { id: 'd', label: '收集产物', shape: 'process' }
], edges: [{ id: 'ab', source: 'a', target: 'b' }, { id: 'bc', source: 'b', target: 'c', label: '否' }, { id: 'bd', source: 'b', target: 'd', label: '是' }] }

describe('structured figure rendering', () => {
  it('lays out real ELK branches without overlap and produces deterministic high resolution PNG', async () => {
    const layout = await layoutFigure(branch)
    expect(layout.nodes.every(n => Number.isFinite(n.position?.x) && Number.isFinite(n.position?.y))).toBe(true)
    expect(new Set(layout.nodes.map(n => JSON.stringify(n.position))).size).toBe(4)
    expect(layout.nodes[2].position?.x).not.toBe(layout.nodes[3].position?.x)
    const result = await renderFigure(branch)
    const again = await renderFigure(branch)
    const png = await loadImage(Buffer.from(result.png.split(',')[1], 'base64'))
    expect(png.width).toBe(result.width)
    expect(png.height).toBe(result.height)
    expect(png.width).toBeGreaterThanOrEqual(1200)
    expect(result.svg).toContain('温度是否达到要求')
    expect(result.svg).toContain('否')
    expect(result.hash).toBe(again.hash)
    expect(result.spec?.kind).toBe('flow')
    expect((await renderFigure(result.spec!)).hash).toBe(result.hash)
    expect(branch.nodes[0].position).toBeUndefined()
  })

  it('retains manual positions and wraps a long sequential flow into multiple columns', async () => {
    const manual = { ...branch, nodes: branch.nodes.map((n, i) => ({ ...n, position: { x: i * 320, y: i * 160 } })) }
    expect((await layoutFigure(manual)).nodes).toEqual(manual.nodes)
    const chain: GraphFigureSpec = { kind: 'flow', title: '完整流程', direction: 'DOWN', nodes: Array.from({ length: 18 }, (_, i) => ({ id: `n${i}`, label: `步骤${i + 1}充分混合`, shape: 'process' })), edges: Array.from({ length: 17 }, (_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` })) }
    const layout = await layoutFigure(chain)
    expect(new Set(layout.nodes.map(n => n.position?.x)).size).toBeGreaterThan(1)
    const result = await renderFigure(chain)
    expect(result.height / result.width).toBeLessThan(2.2)
    expect(result.svg).toContain('步骤18充分混合')
  })

  it('renders distinct apparatus primitives with numbered leader labels', async () => {
    const shapes = ['reactor', 'vessel', 'pump', 'light', 'gas', 'filter', 'collector'] as const
    const spec: GraphFigureSpec = { kind: 'apparatus', title: '实验装置', direction: 'RIGHT', nodes: shapes.map((shape, i) => ({ id: `n${i}`, label: `${shape}部件`, shape })), edges: shapes.slice(1).map((_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` })) }
    const result = await renderFigure(spec)
    for (const shape of shapes) expect(result.svg).toContain(`data-shape="${shape}"`)
    expect(result.svg).toContain('1 reactor部件')
    expect(result.svg).toContain('7 collector部件')
    expect(result.svg).toContain('data-leader')
  })

  it('escapes markup and XML control characters without losing long labels', async () => {
    const text = '混合<&"\u0000试剂' + '完整标签'.repeat(25)
    const result = await renderFigure({ kind: 'flow', title: '<script>alert(1)</script>', direction: 'DOWN', nodes: [{ id: 'a', label: text, shape: 'process' }], edges: [] })
    expect(result.svg).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(result.svg).toContain('&lt;&amp;&quot;')
    expect(result.svg).not.toContain('\u0000')
    expect(result.svg).not.toContain('<script>')
    const textContent = result.svg!.replace(/<[^>]*>/g, '')
    expect(textContent).toContain('完整标签'.repeat(25))
  })

  it('rejects duplicate identifiers, dangling edges and unrenderable geometry', async () => {
    await expect(layoutFigure({ ...branch, nodes: [branch.nodes[0], branch.nodes[0]] })).rejects.toThrow(/重复|duplicate/i)
    await expect(renderFigure({ ...branch, edges: [{ id: 'x', source: 'a', target: 'missing' }] })).rejects.toThrow(/节点|reference/i)
    await expect(renderFigure({ ...branch, edges: [{ id: 'x', source: 'a', target: 'b' }, { id: 'x', source: 'b', target: 'c' }] })).rejects.toThrow(/重复|duplicate/i)
    await expect(renderFigure({ ...branch, nodes: branch.nodes.map((n, i) => ({ ...n, position: { x: i * 10000, y: 0 } })) })).rejects.toThrow()
  })

  it('uses real RDKit to draw SMILES and MOL structures and rejects malformed chemistry', async () => {
    const ethanol = await renderFigure({ kind: 'chemical', title: '乙醇', smiles: 'CCO' })
    const benzene = await renderFigure({ kind: 'chemical', title: '苯', smiles: 'c1ccccc1' })
    expect(ethanol.svg).toContain('bond-0')
    expect(benzene.svg).toContain('bond-5')
    expect(ethanol.hash).not.toBe(benzene.hash)
    const molblock = '\n  test\n\n  2  1  0  0  0  0  0  0  0  0999 V2000\n    0.0000    0.0000    0.0000 C   0  0  0  0  0  0  0  0  0  0  0  0\n    1.2990    0.7500    0.0000 O   0  0  0  0  0  0  0  0  0  0  0  0\n  1  2  1  0  0  0  0\nM  END\n'
    expect((await renderFigure({ kind: 'chemical', title: '结构', smiles: '', molblock })).svg).toContain('bond-0')
    await expect(renderFigure({ kind: 'chemical', title: '错误结构', smiles: 'C1(CC' })).rejects.toThrow(/结构|SMILES|chemical/i)
    await expect(renderFigure({ kind: 'chemical', title: '无结构', smiles: '' })).rejects.toThrow()
  })

  it('renders heteroatoms and halogens in monochrome SVG and PNG', async () => {
    const figure = await renderFigure({ kind: 'chemical', title: '黑白结构', smiles: 'NCC(O)C(Cl)C(Br)F' })
    const colors = [...figure.svg!.matchAll(/#[0-9A-Fa-f]{6}/g)].map(m => m[0].toUpperCase())
    expect(colors).not.toContain('#FF0000')
    expect(colors).not.toContain('#0000FF')
    expect(colors.every(color => color.slice(1, 3) === color.slice(3, 5) && color.slice(3, 5) === color.slice(5, 7))).toBe(true)
    const canvas = createCanvas(figure.width, figure.height); const ctx = canvas.getContext('2d')
    ctx.drawImage(await loadImage(Buffer.from(figure.png.split(',')[1], 'base64')), 0, 0)
    const pixels = ctx.getImageData(0, 0, figure.width, figure.height).data
    let colored = 0
    for (let i = 0; i < pixels.length; i += 4) if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) - Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 3) colored++
    expect(colored).toBe(0)
  })

  it('preserves exact user chart points and escapes series labels', async () => {
    const spec = { kind: 'chart' as const, title: '测量曲线', xLabel: '时间/s', yLabel: '浓度', series: [{ id: 'a', name: '<原始测量>', points: [{ x: -1.25, y: 0.00123 }, { x: 2.5, y: 3.456789 }] }] }
    const result = await renderFigure(spec)
    expect(result.spec).toEqual(spec)
    expect(result.svg).toContain('&lt;原始测量&gt;')
    expect(result.svg).toContain('-1.25')
    expect(result.svg).toContain('3.456789')
    await expect(renderFigure({ ...spec, series: [{ ...spec.series[0], points: [{ x: NaN, y: 1 }, { x: 2, y: 3 }] }] })).rejects.toThrow()
  })

  it('keeps edge labels inside the image even for manually positioned graphs', async () => {
    const label = '完整连接标签'.repeat(12)
    const result = await renderFigure({ kind: 'flow', title: '手动布局', direction: 'DOWN', nodes: [{ id: 'a', label: '开始', shape: 'process', position: { x: 0, y: 0 } }, { id: 'b', label: '结束', shape: 'process', position: { x: 0, y: 200 } }], edges: [{ id: 'ab', source: 'a', target: 'b', label }] })
    const view = result.svg!.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/)!
    // A 72-character connection needs seven lines, beyond a one-line connector gap.
    expect(Number(view[2])).toBeGreaterThan(400)
    expect(result.svg!.replace(/<[^>]*>/g, '')).toContain(label)
    const edgeText = result.svg!.match(/<text x="([\d.]+)" y="([\d.]+)"[^>]*font-size="20"/)!
    const translate = result.svg!.match(/<g transform="translate\(([\d.-]+) ([\d.-]+)\)">/)!
    expect(Number(edgeText[2]) + Number(translate[2]) + 7 * 27).toBeLessThan(Number(view[2]))
  })

  it('retains all imported chart points without creating thousands of SVG marker objects', async () => {
    const points = Array.from({ length: 5000 }, (_, i) => ({ x: i * 0.0001, y: Math.sin(i * 0.01) }))
    const spec = { kind: 'chart' as const, title: '完整采样曲线', xLabel: '时间', yLabel: '信号', series: [{ id: 'raw', name: '5000次真实采样', points }] }
    const result = await renderFigure(spec)
    expect(result.spec).toEqual(spec)
    expect(result.svg!.length).toBeLessThan(200_000)
    expect(result.svg!.match(/<polyline points="([^"]*)"/)![1].split(' ')).toHaveLength(5000)
  })

  it('gives long decision labels enough space within the diamond', async () => {
    const label = '需要完整保留的判断条件'.repeat(12)
    const result = await renderFigure({ kind: 'flow', title: '长判断', direction: 'DOWN', nodes: [{ id: 'd', label, shape: 'decision' }], edges: [] })
    const points = result.svg!.match(/<polygon points="([^"]*)"/)![1].split(' ').map(p => p.split(',').map(Number))
    const w = points[1][0]; const h = points[2][1]
    const baseline = Number(result.svg!.match(/<text x="[\d.]+" y="([\d.]+)"[^>]*font-size="22"/)![1])
    const availableAtTextTop = w * 2 * (baseline - 22) / h
    expect(availableAtTextTop).toBeGreaterThanOrEqual(8 * 22)
    expect(result.svg!.replace(/<[^>]*>/g, '')).toContain(label)
  })

  it.each([false, true])('routes a bypass around intervening nodes with manual positions=%s', async manual => {
    const spec: GraphFigureSpec = { kind: 'flow', title: '含旁路的三步骤', direction: 'DOWN', nodes: ['a', 'b', 'c'].map((id, i) => ({ id, label: id, shape: 'process', ...(manual ? { position: { x: 0, y: i * 190 } } : {}) })), edges: [{ id: 'ab', source: 'a', target: 'b' }, { id: 'bc', source: 'b', target: 'c' }, { id: 'ac', source: 'a', target: 'c' }] }
    const result = await renderFigure(spec)
    const positioned = result.spec as GraphFigureSpec
    const paths = [...result.svg!.matchAll(/<path d="([ML\d.\s-]+)" data-edge="[^"]*"/g)]
    expect(paths).toHaveLength(3)
    paths.forEach((match, index) => {
      const points = [...match[1].matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)].map(p => ({ x: Number(p[1]), y: Number(p[2]) }))
      const edge = spec.edges[index]
      for (const node of positioned.nodes.filter(n => n.id !== edge.source && n.id !== edge.target)) {
        const { x, y } = node.position!
        for (let i = 1; i < points.length; i++) {
          const a = points[i - 1]; const b = points[i]
          const crosses = a.x === b.x
            ? a.x > x + 0.01 && a.x < x + 259.99 && Math.max(a.y, b.y) > y + 0.01 && Math.min(a.y, b.y) < y + 89.99
            : a.y > y + 0.01 && a.y < y + 89.99 && Math.max(a.x, b.x) > x + 0.01 && Math.min(a.x, b.x) < x + 259.99
          expect(crosses, `${edge.id} must bypass ${node.id}`).toBe(false)
        }
      }
    })
    if (manual) expect(positioned.nodes).toEqual(spec.nodes)
    expect((await renderFigure(positioned)).hash).toBe(result.hash)
  })

  it('distinguishes all ten black and white chart series when markers are omitted', async () => {
    const series = Array.from({ length: 10 }, (_, i) => ({ id: `s${i}`, name: `测量系列${i + 1}`, points: Array.from({ length: 21 }, (_, j) => ({ x: j, y: j * (i + 1) })) }))
    const result = await renderFigure({ kind: 'chart', title: '十组测量', xLabel: '时间', yLabel: '响应', series })
    const curves = [...result.svg!.matchAll(/<polyline [^>]*>/g)].map(m => m[0].match(/stroke-dasharray="([^"]*)"/)?.[1] || 'solid')
    expect(new Set(curves).size).toBe(10)
    const swatches = [...result.svg!.matchAll(/<path d="M150 [\d.]+ h\d+"[^>]*>/g)].map(m => m[0].match(/stroke-dasharray="([^"]*)"/)?.[1] || 'solid')
    expect(swatches).toEqual(curves)
  })

  it('rasterizes multiline node text as two separated ink bands', async () => {
    const figure = await renderFigure({ kind: 'flow', title: '两行文字', direction: 'DOWN', nodes: [{ id: 'a', label: 'MMMM\nMMMM', shape: 'process', position: { x: 0, y: 0 } }], edges: [] })
    const canvas = createCanvas(figure.width, figure.height); const ctx = canvas.getContext('2d')
    ctx.drawImage(await loadImage(Buffer.from(figure.png.split(',')[1], 'base64')), 0, 0)
    const pixels = ctx.getImageData(260, 302, 320, 140).data
    const bands: { start: number; end: number }[] = []
    for (let y = 0; y < 140; y++) {
      let dark = 0
      for (let x = 0; x < 320; x++) if (pixels[(y * 320 + x) * 4] < 128) dark++
      if (dark > 4) {
        if (!bands.length || bands.at(-1)!.end < y - 1) bands.push({ start: y, end: y })
        else bands.at(-1)!.end = y
      }
    }
    expect(bands).toHaveLength(2)
    expect(bands[1].start - bands[0].start).toBeGreaterThanOrEqual(55)
    expect(bands[1].start - bands[0].end).toBeGreaterThanOrEqual(15)
  })

  it('rasterizes a visible arrowhead at the target and leaves abstract selection to the gallery', async () => {
    const figure = await renderFigure({ kind: 'flow', title: '箭头', direction: 'RIGHT', nodes: [{ id: 'a', label: '起点', shape: 'process', position: { x: 0, y: 0 } }, { id: 'b', label: '终点', shape: 'process', position: { x: 400, y: 0 } }], edges: [{ id: 'ab', source: 'a', target: 'b' }] })
    const canvas = createCanvas(figure.width, figure.height); const ctx = canvas.getContext('2d')
    ctx.drawImage(await loadImage(Buffer.from(figure.png.split(',')[1], 'base64')), 0, 0)
    // Target left edge=(80+400)*2, connector centre=(141+45)*2.
    const pixels = ctx.getImageData(932, 352, 20, 14).data
    let dark = 0
    for (let i = 0; i < pixels.length; i += 4) if (pixels[i] < 128) dark++
    expect(dark).toBeGreaterThan(12)
    expect(figure.abstractFigure).toBe(false)
  })

  it('keeps twelve multiline steps within three columns for page readability', async () => {
    const nodes: GraphFigureSpec['nodes'] = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, label: `步骤${i + 1}：采集压力并记录处理状态`, shape: i === 0 || i === 11 ? 'startEnd' : 'process' }))
    const figure = await renderFigure({ kind: 'flow', title: '分行流程验证·修订', direction: 'DOWN', nodes, edges: nodes.slice(1).map((n, i) => ({ id: `e${i}`, source: nodes[i].id, target: n.id })) })
    const source = figure.spec as GraphFigureSpec
    expect(new Set(source.nodes.map(n => n.position?.x)).size).toBeLessThanOrEqual(3)
    if (process.env.FIGURE_RENDERER_PREVIEW_DIR) {
      const dir = process.env.FIGURE_RENDERER_PREVIEW_DIR
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'repaired-flow.png'), Buffer.from(figure.png.split(',')[1], 'base64'))
      await writeFile(join(dir, 'repaired-flow.svg'), figure.svg!)
    }
  })
})
