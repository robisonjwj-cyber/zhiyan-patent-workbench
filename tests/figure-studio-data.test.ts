import { describe, expect, it } from 'vitest'
import { graphNodeSize, parseChartCsv, preserveFigureIdentity } from '../src/renderer/src/figure-studio-data'
import { buildPlotlyTraces } from '../src/renderer/src/figure-chart'
import type { Figure } from '../src/shared/types'

describe('figure studio data', () => {
  it('preserves explicit decimal and scientific notation paired values and quoted names', () => {
    expect(parseChartCsv('时间,"电流,样本A",样本B\n0,1.25,-2\n1e-3,3.5,4')).toEqual({
      xLabel: '时间', series: [
        { name: '电流,样本A', points: [{ x: 0, y: 1.25 }, { x: 0.001, y: 3.5 }] },
        { name: '样本B', points: [{ x: 0, y: -2 }, { x: 0.001, y: 4 }] }
      ]
    })
  })
  it('accepts headerless tab and whitespace pairs without dropping the first measurement', () => {
    expect(parseChartCsv('0\t1\n2\t3').series[0].points).toEqual([{ x: 0, y: 1 }, { x: 2, y: 3 }])
    expect(parseChartCsv('0 1\n2 3').series[0].points).toEqual([{ x: 0, y: 1 }, { x: 2, y: 3 }])
  })
  it.each(['x,A,A\n0,1,2\n1,2,3', 'x,y\n0,\n1,3', 'x,y\n0,Infinity\n1,3', 'x,y\n0,1\n1,2,3', 'x,y\n0,1', 'x,y\n0,=1+1\n1,3', '0,1\n2,NaN', 'x,"bad\n0,1\n1,2', '0,NaN\n1,2\n3,4', 'Infinity,y\n1,2\n3,4'])('rejects ambiguous or non-finite CSV rather than silently changing data: %s', input => {
    expect(() => parseChartCsv(input)).toThrow()
  })
  it('retains edited figure identity and abstract selection', () => {
    const rendered = { id: 'new', title: 'changed', abstractFigure: false } as Figure
    expect(preserveFigureIdentity(rendered, { id: 'original', abstractFigure: true } as Figure)).toEqual({ id: 'original', title: 'changed', abstractFigure: true })
  })
  it('keeps all ten dense measured curves visually distinct without dropping their measurements', () => {
    const spec = { kind: 'chart' as const, title: 'test', xLabel: 'X', yLabel: 'Y', series: Array.from({ length: 10 }, (_, i) => ({ id: String(i), name: `series${i}`, points: Array.from({ length: 201 }, (_, j) => ({ x: j, y: i + j / 100 })) })) }
    const traces = buildPlotlyTraces(spec)
    expect(new Set(traces.map(trace => trace.line.dash)).size).toBe(10)
    expect(traces[9].x).toHaveLength(201)
    expect(traces[9].y[200]).toBe(11)
    expect(traces.every(trace => trace.line.simplify === false)).toBe(true)
  })
  it('uses renderer-sized graph boundaries so visible non-overlap survives saving', () => {
    expect(graphNodeSize({ label: '步骤1', shape: 'process' }, 'flow')).toEqual({ width: 260, height: 90 })
    expect(graphNodeSize({ label: '条件成立', shape: 'decision' }, 'flow')).toEqual({ width: 360, height: 145 })
    expect(graphNodeSize({ label: '传感器', shape: 'vessel' }, 'apparatus')).toEqual({ width: 260, height: 180 })
  })
})
