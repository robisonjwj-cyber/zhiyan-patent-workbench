import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Figure, Project } from '../../shared/types'
import { figureSpecSchema, type ChartFigureSpec, type FigureKind, type FigureSpec } from '../../shared/figure-types'
import { FigureGraph } from './figure-graph'
import { parseChartCsv, preserveFigureIdentity } from './figure-studio-data'
import { renderPlotlyFigure } from './figure-chart'
import './figure-studio.css'

const FigureKetcher = lazy(() => import('./figure-ketcher'))
const kinds: { kind: FigureKind; label: string }[] = [{ kind: 'flow', label: '流程图' }, { kind: 'apparatus', label: '装置图' }, { kind: 'chemical', label: '化学结构' }, { kind: 'chart', label: '数据曲线' }]
const errorText = (reason: unknown) => reason instanceof Error ? reason.message : String(reason)
function blank(kind: FigureKind, title = ''): FigureSpec {
  const base = { title: title || kinds.find(value => value.kind === kind)!.label, sourceFactIds: [] }
  if (kind === 'chemical') return { ...base, kind, smiles: '' }
  if (kind === 'chart') return { ...base, kind, xLabel: 'X', yLabel: 'Y', series: [] }
  return { ...base, kind, direction: 'DOWN', nodes: [{ id: crypto.randomUUID(), label: kind === 'apparatus' ? '部件1' : '步骤1', shape: kind === 'apparatus' ? 'reactor' : 'process', position: { x: 30, y: 30 } }], edges: [] }
}
class KetcherBoundary extends Component<{ children: ReactNode; onClose: () => void }, { error: string }> {
  state = { error: '' }
  static getDerivedStateFromError(error: unknown) { return { error: errorText(error) } }
  render() { return this.state.error ? <div className="fs-ketcher-overlay"><p className="fs-error" role="alert">绘图器加载失败：{this.state.error}。可继续使用SMILES或MOL文本。</p><button className="button secondary" onClick={this.props.onClose}>返回文本编辑</button></div> : this.props.children }
}

export function FigureStudio({ project, figure, onSave, onClose }: { project: Project; figure?: Figure; onSave: (figure: Figure) => void; onClose: () => void }) {
  const [spec, setSpec] = useState<FigureSpec>(() => figure?.spec ? structuredClone(figure.spec) : blank('flow'))
  const [preview, setPreview] = useState<Figure | null>(figure || null)
  const [previewError, setPreviewError] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [ketcher, setKetcher] = useState(false)
  const [pendingData, setPendingData] = useState(false)
  const [chemicalMode, setChemicalMode] = useState<'smiles' | 'molblock'>(figure?.spec?.kind === 'chemical' && figure.spec.molblock ? 'molblock' : 'smiles')
  const [tab, setTab] = useState<'edit' | 'preview'>('edit')
  const sequence = useRef(0)
  const locked = !!figure && !figure.spec
  const validation = figureSpecSchema.safeParse(spec)
  useEffect(() => {
    if (locked || ketcher || busy) return
    const ticket = ++sequence.current
    const parsed = figureSpecSchema.safeParse(spec)
    if (!parsed.success) { setPreviewing(false); setPreviewError(spec.kind === 'chart' && !spec.series.length ? '输入真实数值后显示曲线。' : '请补全有效内容后预览。'); return }
    setPreviewing(true); setPreviewError('')
    const timer = window.setTimeout(() => {
      const rendered = parsed.data.kind === 'chart' ? window.desktop.renderFigure(parsed.data).then(async result => ({ ...result, ...await renderPlotlyFigure(parsed.data as ChartFigureSpec) })) : window.desktop.renderFigure(parsed.data)
      rendered.then(result => { if (ticket === sequence.current) { setPreview(result); setPreviewError('') } }).catch(reason => { if (ticket === sequence.current) setPreviewError(errorText(reason)) }).finally(() => { if (ticket === sequence.current) setPreviewing(false) })
    }, 500)
    return () => { window.clearTimeout(timer); sequence.current++ }
  }, [spec, locked, ketcher, busy])
  useEffect(() => { const listener = (event: KeyboardEvent) => { if (event.key === 'Escape' && !busy && !ketcher) onClose() }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener) }, [busy, ketcher, onClose])
  async function save() {
    if (busy || locked || pendingData) return
    setError(''); setBusy(true); sequence.current++
    try {
      const parsed = figureSpecSchema.parse(spec)
      let result = await window.desktop.renderFigure(parsed)
      if (parsed.kind === 'chart') {
        const images = await renderPlotlyFigure(parsed)
        const pngBytes = Uint8Array.from(atob(images.png.slice(images.png.indexOf(',') + 1)), value => value.charCodeAt(0))
        const digest = await crypto.subtle.digest('SHA-256', pngBytes)
        result = { ...result, ...images, hash: Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('') }
      }
      onSave(preserveFigureIdentity(result, figure))
    } catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  async function layout() {
    if (busy || (spec.kind !== 'flow' && spec.kind !== 'apparatus')) return
    setBusy(true); setError(''); sequence.current++
    try { setSpec(await window.desktop.layoutFigure({ ...spec, nodes: spec.nodes.map(({ position: _position, ...node }) => node) })) }
    catch (reason) { setError(errorText(reason)) }
    finally { setBusy(false) }
  }
  function change(value: FigureSpec) { if (!busy) { setSpec(value); setError('') } }
  return <div className="fs-backdrop"><section className="fs-dialog" role="dialog" aria-modal="true" aria-label="附图编辑器" aria-busy={busy}>
    <header className="fs-header"><div><h2>{figure ? '编辑附图' : '制作附图'}</h2><span>结构化源保存在项目中，可再次编辑</span></div><button className="icon-button" aria-label="关闭附图编辑器" disabled={busy} onClick={onClose}>✕</button></header>
    {locked ? <div className="fs-legacy"><p>此图为原始导入图片，没有结构化源，无法自动还原可编辑的节点、化学键或数据。原图保持完整，可关闭后另建附图。</p>{figure && <img src={figure.png} alt={figure.title} />}<button className="button secondary" onClick={onClose}>保留原图并关闭</button></div> : <>
      <div className="fs-topline"><nav aria-label="附图类型">{kinds.map(value => <button key={value.kind} disabled={busy || pendingData} className={spec.kind === value.kind ? 'active' : ''} onClick={() => { if (spec.kind !== value.kind) { change(blank(value.kind)); setPreview(null); setChemicalMode('smiles') } }}>{value.label}</button>)}</nav><label>图名<input aria-label="附图名称" value={spec.title} disabled={busy} maxLength={200} onChange={e => change({ ...spec, title: e.target.value })} /></label></div>
      <div className="fs-mobile-tabs"><button className={tab === 'edit' ? 'active' : ''} onClick={() => setTab('edit')}>编辑</button><button className={tab === 'preview' ? 'active' : ''} onClick={() => setTab('preview')}>出图预览</button></div>
      <div className={`fs-body fs-show-${tab}`}><div className="fs-edit-area">
        {(spec.kind === 'flow' || spec.kind === 'apparatus') && <FigureGraph spec={spec} busy={busy} onChange={change} onLayout={() => void layout()} />}
        {spec.kind === 'chemical' && <div className="fs-chemical"><div className="fs-inline"><label>输入格式<select aria-label="化学输入格式" disabled={busy} value={chemicalMode} onChange={e => { const mode = e.target.value as typeof chemicalMode; setChemicalMode(mode); change({ ...spec, smiles: '', molblock: mode === 'molblock' ? '' : undefined }) }}><option value="smiles">SMILES</option><option value="molblock">MOL文件内容</option></select></label><button className="button secondary small" disabled={busy} onClick={() => setKetcher(true)}>打开结构绘图器</button></div><label>{chemicalMode === 'smiles' ? 'SMILES结构' : 'MOL结构'}<textarea aria-label="化学结构文本" className="fs-structure-input" spellCheck={false} value={chemicalMode === 'smiles' ? spec.smiles : spec.molblock || ''} disabled={busy} placeholder={chemicalMode === 'smiles' ? '粘贴材料中明确披露的SMILES，或打开绘图器' : '粘贴完整MOL文件内容'} maxLength={chemicalMode === 'smiles' ? 5000 : 100000} onChange={e => change(chemicalMode === 'smiles' ? { ...spec, smiles: e.target.value, molblock: undefined } : { ...spec, smiles: '', molblock: e.target.value })} /></label><p className="fs-hint">本地RDKit按所填结构生成。请核对原子、键型与立体化学。</p></div>}
        {spec.kind === 'chart' && <ChartInput spec={spec} onChange={change} busy={busy} onPending={setPendingData} />}
        <details className="fs-sources"><summary>关联事实来源（{spec.sourceFactIds?.length || 0}）</summary><div>{project.facts.length ? project.facts.map((fact, index) => <label key={fact.id}><input type="checkbox" disabled={busy} checked={spec.sourceFactIds?.includes(fact.id) || false} onChange={e => change({ ...spec, sourceFactIds: e.target.checked ? [...(spec.sourceFactIds || []), fact.id] : spec.sourceFactIds?.filter(id => id !== fact.id) })} /><span>{index + 1}. {fact.text}</span></label>) : <p>暂无事实，可先保存手动绘制的附图。</p>}</div></details>
      </div><aside className="fs-preview-area"><div className="fs-preview-heading"><strong>出图预览</strong><span>{previewing ? '正在渲染…' : preview ? `${preview.width} × ${preview.height}` : '等待内容'}</span></div><div className="fs-preview-image">{preview ? <img alt="附图渲染预览" src={preview.svg ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.svg)}` : preview.png} /> : <p>完成编辑后在此查看黑白附图。</p>}</div>{previewError && <p className="fs-error" role="status">{previewError}{preview ? ' 当前显示上次有效预览。' : ''}</p>}<p className="fs-hint">保存包含SVG、高清PNG和可编辑源。</p></aside></div>
      <footer className="fs-footer"><div>{error ? <p className="fs-error" role="alert">{error}</p> : <span>{busy ? '正在处理，请稍候…' : pendingData ? '请先应用或放弃尚未应用的数据。' : spec.kind === 'chart' ? `真实数据 · ${spec.series.reduce((count, series) => count + series.points.length, 0)}个点` : '附图保存后仍需核对图文对应关系'}</span>}</div><button className="button secondary" disabled={busy} onClick={onClose}>取消</button><button className="button primary" disabled={busy || !validation.success || ketcher || pendingData} onClick={() => void save()}>{busy ? '处理中…' : '保存附图'}</button></footer>
      {ketcher && spec.kind === 'chemical' && <KetcherBoundary onClose={() => setKetcher(false)}><Suspense fallback={<div className="fs-ketcher-overlay"><p>正在加载本地绘图器…</p><button className="button secondary" onClick={() => setKetcher(false)}>返回文本编辑</button></div>}><FigureKetcher initial={spec.molblock || spec.smiles} onApply={molblock => { change({ ...spec, smiles: '', molblock }); setChemicalMode('molblock') }} onClose={() => setKetcher(false)} /></Suspense></KetcherBoundary>}
    </>}
  </section></div>
}

function ChartInput({ spec, onChange, busy, onPending }: { spec: ChartFigureSpec; onChange: (spec: ChartFigureSpec) => void; busy: boolean; onPending: (pending: boolean) => void }) {
  const [selected, setSelected] = useState(0)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const series = spec.series[selected]
  const csv = series?.points.map(point => `${point.x},${point.y}`).join('\n') || ''
  const [draft, setDraft] = useState<string | null>(null)
  const pending = draft !== null || !!text.trim()
  useEffect(() => { onPending(pending) }, [pending, onPending])
  function apply(replace: boolean) {
    try {
      const parsed = parseChartCsv(replace ? text : draft ?? csv)
      if (!replace && parsed.series.length !== 1) throw new Error('编辑当前序列时只填一列X和一列Y；批量导入请使用下方CSV导入。')
      const values = parsed.series.map((value, index) => ({ id: crypto.randomUUID(), ...value, name: replace ? value.name : series?.name || value.name }))
      onChange(replace ? { ...spec, xLabel: parsed.xLabel, series: values } : { ...spec, series: spec.series.length ? spec.series.map((value, index) => index === selected ? { ...values[0], id: value.id } : value) : values })
      setError(''); setDraft(null); if (replace) { setSelected(0); setText('') }
    } catch (reason) { setError(errorText(reason)) }
  }
  async function readFile(input: File) {
    try { if (input.size > 2_000_000) throw new Error('CSV文件不能超过2MB。'); setText(await input.text()); setError('') } catch (reason) { setError(errorText(reason)) }
  }
  return <div className="fs-chart"><div className="fs-inline"><label>X轴名称<input aria-label="X轴名称" value={spec.xLabel} disabled={busy} maxLength={100} onChange={e => onChange({ ...spec, xLabel: e.target.value })} /></label><label>Y轴名称<input aria-label="Y轴名称" value={spec.yLabel} disabled={busy} maxLength={100} onChange={e => onChange({ ...spec, yLabel: e.target.value })} /></label></div>
    <div className="fs-inline"><label>序列<select value={selected} aria-label="选择数据序列" disabled={busy || pending || !spec.series.length} onChange={e => { setSelected(Number(e.target.value)); setDraft(null); setError('') }}>{spec.series.map((value, index) => <option value={index} key={value.id}>{value.name}</option>)}{!spec.series.length && <option value={0}>待输入数据</option>}</select></label><button className="button secondary small" disabled={busy || pending || spec.series.length >= 10} onClick={() => { const index = spec.series.length; onChange({ ...spec, series: [...spec.series, { id: crypto.randomUUID(), name: `序列${index + 1}`, points: [] }] }); setSelected(index); setDraft('') }}>＋序列</button>{series && <button className="button secondary small danger" disabled={busy || pending} onClick={() => { onChange({ ...spec, series: spec.series.filter((_, index) => index !== selected) }); setSelected(0); setDraft(null) }}>删除</button>}</div>
    {series && <label>序列名称<input aria-label="序列名称" maxLength={100} disabled={busy} value={series.name} onChange={e => onChange({ ...spec, series: spec.series.map((value, index) => index === selected ? { ...value, name: e.target.value } : value) })} /></label>}
    <label>当前序列数值（每行X,Y）<textarea aria-label="曲线成对数值" spellCheck={false} rows={5} placeholder="输入至少两行X,Y数值" disabled={busy} value={draft ?? csv} onChange={e => setDraft(e.target.value)} /></label><button className="button secondary small" disabled={busy || !(draft ?? csv).trim()} onClick={() => apply(false)}>应用当前序列数值</button>
    <details className="fs-chart-import" open={!spec.series.length}><summary>从CSV / 粘贴表格导入全部序列</summary><p className="fs-hint">首列X，其余为Y序列；可带唯一列名。支持逗号、Tab和空格。导入将替换当前序列。</p><input type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" aria-label="选择曲线数据文件" hidden ref={file} onChange={e => { const selectedFile = e.target.files?.[0]; if (selectedFile) void readFile(selectedFile); e.target.value = '' }} /><textarea aria-label="CSV数据" rows={4} spellCheck={false} placeholder="粘贴真实数据，或选择CSV文件" disabled={busy} value={text} onChange={e => setText(e.target.value)} /><div className="fs-inline"><button className="button secondary small" disabled={busy} onClick={() => file.current?.click()}>选择CSV文件</button><button className="button secondary small" disabled={busy || !text.trim()} onClick={() => apply(true)}>导入全部序列</button></div></details>
    {pending && <div className="fs-inline"><p className="fs-hint">数值尚未应用，请点击对应的应用或导入按钮。</p><button className="button secondary small" disabled={busy} onClick={() => { setDraft(null); setText(''); setError('') }}>放弃未应用数据</button></div>}{error && <p className="fs-error" role="alert">{error}</p>}
  </div>
}
