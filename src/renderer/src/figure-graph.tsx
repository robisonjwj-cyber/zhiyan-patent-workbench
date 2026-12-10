import { useEffect, useMemo, useRef, useState } from 'react'
import { ReactFlow, Background, Controls, Handle, MarkerType, Position, type Node, type NodeProps, type NodeChangeset, type EdgeChangeset, type Connection, type ReactFlowInstance } from '@xyflow/react'
import type { GraphFigureSpec } from '../../shared/figure-types'
import { graphNodeSize } from './figure-studio-data'
import '@xyflow/react/dist/style.css'

const shapeLabels: Record<GraphFigureSpec['nodes'][number]['shape'], string> = { process: '步骤框', decision: '判断菱形', startEnd: '起止框', reactor: '反应器', vessel: '储液罐', pump: '泵', light: '光源', gas: '气源', filter: '过滤器', collector: '收集器' }
type StudioNode = Node<{ label: string; shape: GraphFigureSpec['nodes'][number]['shape']; direction: GraphFigureSpec['direction']; width: number; height: number }, 'patent'>
function PatentNode({ data, selected }: NodeProps<StudioNode>) {
  const horizontal = data.direction === 'RIGHT'
  return <div className={`fs-graph-node ${selected ? 'selected' : ''}`} style={{ width: data.width, height: data.height }}>
    <Handle type="target" position={horizontal ? Position.Left : Position.Top} />
    <svg viewBox="0 0 200 100" preserveAspectRatio="none" style={{ width: '100%', height: '100%' }} aria-hidden="true">
      {data.shape === 'decision' ? <path d="M100 3L197 50 100 97 3 50Z" /> : data.shape === 'pump' ? <><circle cx="100" cy="50" r="43" /><path d="M75 27L130 50 75 73Z" /></> : data.shape === 'light' ? <><circle cx="100" cy="50" r="27" /><path d="M100 6V17M100 83V94M56 50H66M134 50H144M70 20L77 27M123 73L130 80M70 80L77 73M123 27L130 20" /></> : data.shape === 'vessel' || data.shape === 'gas' || data.shape === 'collector' ? <><path d="M35 18V82C35 98 165 98 165 82V18" /><ellipse cx="100" cy="18" rx="65" ry="13" /></> : data.shape === 'reactor' ? <><rect x="25" y="12" width="150" height="76" rx="17" /><path d="M100 3V70M70 62H130M55 88V98M145 88V98" /></> : data.shape === 'filter' ? <><path d="M25 10H175L125 60V90H75V60Z" /><path d="M42 28H158M55 40H145" /></> : <rect x="3" y="3" width="194" height="94" rx={data.shape === 'startEnd' ? 45 : 3} />}
    </svg>
    <span className={['reactor', 'light', 'pump', 'filter', 'gas', 'vessel', 'collector'].includes(data.shape) ? 'apparatus-label' : ''}>{data.label}</span>
    <Handle type="source" position={horizontal ? Position.Right : Position.Bottom} />
  </div>
}
const nodeTypes = { patent: PatentNode }

export function FigureGraph({ spec, onChange, busy, onLayout }: { spec: GraphFigureSpec; onChange: (value: GraphFigureSpec) => void; busy: boolean; onLayout: () => void }) {
  const [selectedNode, selectNode] = useState<string | null>(null)
  const [selectedEdge, selectEdge] = useState<string | null>(null)
  const flow = useRef<Pick<ReactFlowInstance<StudioNode>, 'fitView'> | null>(null)
  useEffect(() => {
    if (busy) return
    const timer = window.setTimeout(() => void flow.current?.fitView({ padding: 0.2, duration: 150, maxZoom: 1.2 }), 80)
    return () => window.clearTimeout(timer)
  }, [spec.nodes.length, spec.direction, busy])
  const [nodes, setNodes] = useState<StudioNode[]>([])
  // Keep React Flow's measured dimensions/handle metadata between source updates.
  // Discarding dimension changes makes subsequent drags operate on uninitialized nodes.
  useEffect(() => { setNodes(current => spec.nodes.map((node, i) => ({ ...current.find(value => value.id === node.id), id: node.id, type: 'patent', position: node.position || current.find(value => value.id === node.id)?.position || { x: (i % 3) * 420 + 30, y: Math.floor(i / 3) * 320 + 30 }, data: { label: node.label, shape: node.shape, direction: spec.direction, ...graphNodeSize(node, spec.kind) }, selected: selectedNode === node.id }))) }, [spec, selectedNode])
  const edges = useMemo(() => spec.edges.map(edge => ({ ...edge, type: 'smoothstep', selected: edge.id === selectedEdge, markerEnd: { type: MarkerType.ArrowClosed, color: '#222' }, style: { stroke: '#222', strokeWidth: 1.5 }, labelStyle: { fontSize: 13, fill: '#111' }, labelBgPadding: [6, 4] as [number, number] })), [spec.edges, selectedEdge])
  const node = spec.nodes.find(value => value.id === selectedNode)
  const edge = spec.edges.find(value => value.id === selectedEdge)
  function changes(changeset: NodeChangeset<StudioNode>) {
    if (busy) return
    setNodes(current => changeset.applyTo(current))
    const values = changeset.toArray()
    const selection = values.findLast(value => value.type === 'select' && value.selected)
    if (selection) { selectNode(selection.id); selectEdge(null) }
    const removed = new Set(values.filter(value => value.type === 'remove').map(value => value.id))
    let changed = false
    const next = spec.nodes.filter(value => !removed.has(value.id)).map(value => {
      const position = values.find(change => change.type === 'position' && change.id === value.id)
      if (position?.type === 'position' && position.position) { changed = true; return { ...value, position: position.position } }
      return value
    })
    if (changed || removed.size) onChange({ ...spec, nodes: next, edges: spec.edges.filter(value => !removed.has(value.source) && !removed.has(value.target)) })
  }
  function edgeChanges(changeset: EdgeChangeset) {
    if (busy) return
    const values = changeset.toArray()
    const selection = values.findLast(value => value.type === 'select' && value.selected)
    if (selection) { selectEdge(selection.id); selectNode(null) }
    const removed = new Set(values.filter(value => value.type === 'remove').map(value => value.id))
    if (removed.size) onChange({ ...spec, edges: spec.edges.filter(value => !removed.has(value.id)) })
  }
  function connect(value: Connection) {
    if (!value.source || !value.target || busy || spec.edges.length >= 100) return
    onChange({ ...spec, edges: [...spec.edges, { id: crypto.randomUUID(), source: value.source, target: value.target, label: '' }] })
  }
  function add() {
    const id = crypto.randomUUID()
    onChange({ ...spec, nodes: [...spec.nodes, { id, label: spec.kind === 'apparatus' ? `部件${spec.nodes.length + 1}` : `步骤${spec.nodes.length + 1}`, shape: spec.kind === 'apparatus' ? 'vessel' : 'process', position: { x: (spec.nodes.length % 3) * 420 + 30, y: Math.floor(spec.nodes.length / 3) * 320 + 30 } }] }); selectNode(id); selectEdge(null)
  }
  return <div className="fs-graph-editor">
    <div className="fs-graph-toolbar"><button className="button secondary small" onClick={add} disabled={busy || spec.nodes.length >= 40}>＋节点</button><select aria-label="图方向" value={spec.direction} disabled={busy} onChange={e => onChange({ ...spec, direction: e.target.value as GraphFigureSpec['direction'] })}><option value="DOWN">纵向</option><option value="RIGHT">横向</option></select><button className="button secondary small" onClick={onLayout} disabled={busy || !spec.nodes.length}>自动布局</button><span>拖动位置 · 从圆点连线</span></div>
    <div className="fs-graph-canvas"><ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} onInit={instance => { flow.current = instance }} onNodesChange={changes} onEdgesChange={edgeChanges} onConnect={connect} onNodeClick={(_, value) => { selectNode(value.id); selectEdge(null) }} onEdgeClick={(_, value) => { selectEdge(value.id); selectNode(null) }} onPaneClick={() => { selectNode(null); selectEdge(null) }} nodesDraggable={!busy} nodesConnectable={!busy} elementsSelectable={!busy} deleteKeyCode={busy ? null : ['Backspace', 'Delete']} fitView fitViewOptions={{ maxZoom: 1.2 }} minZoom={0.15} maxZoom={2} defaultEdgeOptions={{ type: 'smoothstep' }}><Background gap={20} size={1} /><Controls showInteractive={false} /></ReactFlow></div>
    <div className="fs-graph-properties">{node ? <><label>节点文字<input maxLength={160} aria-label="节点文字" value={node.label} disabled={busy} onChange={e => onChange({ ...spec, nodes: spec.nodes.map(value => value.id === node.id ? { ...value, label: e.target.value } : value) })} /></label><label>节点形状<select aria-label="节点形状" value={node.shape} disabled={busy} onChange={e => onChange({ ...spec, nodes: spec.nodes.map(value => value.id === node.id ? { ...value, shape: e.target.value as typeof node.shape } : value) })}>{Object.entries(shapeLabels).map(([key, value]) => <option value={key} key={key}>{value}</option>)}</select></label><button className="button secondary small danger" disabled={busy} onClick={() => { onChange({ ...spec, nodes: spec.nodes.filter(value => value.id !== node.id), edges: spec.edges.filter(value => value.source !== node.id && value.target !== node.id) }); selectNode(null) }}>删除节点</button></> : edge ? <><label>连接文字<input aria-label="连接文字" maxLength={100} value={edge.label || ''} disabled={busy} onChange={e => onChange({ ...spec, edges: spec.edges.map(value => value.id === edge.id ? { ...value, label: e.target.value } : value) })} /></label><span>{spec.nodes.find(n => n.id === edge.source)?.label} → {spec.nodes.find(n => n.id === edge.target)?.label}</span><button className="button secondary small danger" disabled={busy} onClick={() => { onChange({ ...spec, edges: spec.edges.filter(value => value.id !== edge.id) }); selectEdge(null) }}>删除连接</button></> : <p>选择节点编辑文字和形状，选择连线编辑连接文字。</p>}</div>
  </div>
}
