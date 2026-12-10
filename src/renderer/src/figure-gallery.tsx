import { lazy, Suspense, useRef, useState } from 'react'
import { Download, ImagePlus, Pencil, Plus, Trash2 } from 'lucide-react'
import type { Figure, Project } from '../../shared/types'
const FigureStudio = lazy(() => import('./figure-studio').then(module => ({ default: module.FigureStudio })))

type ExportFormat = 'svg' | 'json' | 'pdf' | 'png'
export function FigureGallery({ project, edit, disabled, importFigures, exportFigure }: { project: Project; edit: (fn: (p: Project) => Project) => void; disabled: boolean; importFigures: () => void; exportFigure: (id: string, format: ExportFormat) => void }) {
  const [editing, setEditing] = useState<Figure | 'new' | null>(null)
  const locked = useRef(disabled); locked.current = disabled
  function save(figure: Figure) {
    if (locked.current) throw new Error('项目任务正在运行，请暂停后再保存附图；当前编辑仍保留')
    edit(p => {
      const index = p.figures.findIndex(item => item.id === figure.id)
      const selected = index < 0 ? !p.figures.length || figure.abstractFigure : figure.abstractFigure
      if (selected) p.figures.forEach(f => { f.abstractFigure = false })
      if (index < 0) p.figures.push({ ...figure, abstractFigure: selected })
      else p.figures[index] = figure
      return p
    }); setEditing(null)
  }
  return <>
    <div className="split-heading"><div><h2>说明书附图</h2><p>流程、装置、化学结构与真实数据曲线，保留可编辑源。</p></div><div className="button-row"><button className="button secondary" disabled={disabled} onClick={importFigures}><ImagePlus size={16} />导入附图</button><button className="button primary" disabled={disabled} onClick={() => setEditing('new')}><Plus size={16} />制作附图</button></div></div>
    <div className="figure-grid">{project.figures.map((figure, index) => <article className="panel figure-card" key={figure.id}>
      <div className="figure-preview"><img src={figure.png} alt={`图${index + 1} ${figure.title}`} /></div>
      <div className="figure-info"><span className="tag">图{index + 1}</span><input aria-label={`附图${index + 1}名称`} value={figure.title} maxLength={200} disabled={disabled} onChange={event => edit(p => { const item = p.figures.find(f => f.id === figure.id)!; item.title = event.target.value; return p })} /><button className="icon-button" aria-label={`移除附图${index + 1}`} disabled={disabled} onClick={() => edit(p => { p.figures = p.figures.filter(f => f.id !== figure.id); return p })}><Trash2 size={15} /></button></div>
      <label className="inline-checkbox"><input type="checkbox" disabled={disabled} checked={figure.abstractFigure} onChange={event => edit(p => { p.figures.forEach(f => { f.abstractFigure = f.id === figure.id && event.target.checked }); return p })} />用作摘要附图</label>
      <div className="figure-actions button-row"><button className="button secondary small" disabled={disabled} onClick={() => setEditing(figure.spec ? { ...figure, spec: { ...figure.spec, title: figure.title } } : figure)}><Pencil size={14} />{figure.spec ? '编辑附图' : '查看原图'}</button>{(['svg', 'json', 'pdf', 'png'] as ExportFormat[]).map(format => <button key={format} className="text-button" disabled={disabled || (format === 'svg' && !figure.svg) || (format === 'json' && !figure.spec)} onClick={() => exportFigure(figure.id, format)}><Download size={12} />{format === 'json' ? '可编辑源' : format.toUpperCase()}</button>)}</div>
      <span className="figure-hash">{figure.spec ? '可编辑 · ' + ({ flow: '流程图', apparatus: '装置示意', chemical: '化学结构', chart: '真实数据曲线' }[figure.spec.kind]) : '原始导入图片'} · {figure.width} × {figure.height}</span>
    </article>)}</div>
    {!project.figures.length && <div className="panel empty"><h3>还没有附图</h3><p>可以导入真实图纸，或制作有出处的矢量附图。</p></div>}
    {editing && <Suspense fallback={<div role="status">正在打开附图编辑器…</div>}><FigureStudio project={project} figure={editing === 'new' ? undefined : editing} onSave={save} onClose={() => setEditing(null)} /></Suspense>}
  </>
}
