import { z } from 'zod'

export const figureShapes = ['process', 'decision', 'startEnd', 'reactor', 'vessel', 'pump', 'light', 'gas', 'filter', 'collector'] as const
const node = z.object({ id: z.string().min(1).max(80), label: z.string().min(1).max(160), shape: z.enum(figureShapes).default('process'), position: z.object({ x: z.number().finite().min(-10000).max(20000), y: z.number().finite().min(-10000).max(20000) }).optional(), sourceFactIds: z.array(z.string().max(100)).max(100).optional() })
const edge = z.object({ id: z.string().min(1).max(80), source: z.string().max(80), target: z.string().max(80), label: z.string().max(100).optional() })
const base = z.object({ title: z.string().trim().min(1).max(200), sourceFactIds: z.array(z.string().max(100)).max(200).optional() })
const graph = base.extend({ direction: z.enum(['DOWN', 'RIGHT']).default('DOWN'), nodes: z.array(node).min(1).max(40), edges: z.array(edge).max(100) })
export const figureSpecSchema = z.discriminatedUnion('kind', [
  graph.extend({ kind: z.literal('flow') }), graph.extend({ kind: z.literal('apparatus') }),
  base.extend({ kind: z.literal('chemical'), smiles: z.string().max(5000).default(''), molblock: z.string().max(100000).optional() }),
  base.extend({ kind: z.literal('chart'), xLabel: z.string().max(100), yLabel: z.string().max(100), series: z.array(z.object({ id: z.string().min(1).max(80), name: z.string().max(100), points: z.array(z.object({ x: z.number().finite(), y: z.number().finite() })).min(2).max(5000) })).min(1).max(10) })
])
export type FigureSpec = z.infer<typeof figureSpecSchema>
export type GraphFigureSpec = Extract<FigureSpec, { kind: 'flow' | 'apparatus' }>
export type ChemicalFigureSpec = Extract<FigureSpec, { kind: 'chemical' }>
export type ChartFigureSpec = Extract<FigureSpec, { kind: 'chart' }>
export type FigureKind = FigureSpec['kind']
