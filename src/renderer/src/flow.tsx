import { useState } from 'react'
import { Workflow, Plus } from 'lucide-react'
import { Modal } from './components'
import type { Figure } from '../../shared/types'
import { uid } from '../../core/project'
const escape = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]!))
function buildSVG(nodes: string[]) {
  const height = nodes.length * 106 + 45
  return `<svg xmlns="http://www.w3.org/2000/svg" width="680" height="${height}" viewBox="0 0 680 ${height}"><rect width="680" height="${height}" fill="white"/><defs><marker id="arrow" markerWidth="8" markerHeight="8" refX="6" refY="4" orient="auto"><path d="M0 0 L8 4 L0 8" fill="none" stroke="black" stroke-width="1.4"/></marker></defs>${nodes.map((text, i) => { const y = 25 + i * 106; const label = `S${i + 1} ${text}`; const chars = Array.from(label); const lines = [chars.slice(0, 24).join(''), chars.slice(24, 48).join('')].filter(Boolean); return `<rect x="95" y="${y}" width="490" height="68" fill="white" stroke="black" stroke-width="2"/>${lines.map((line, j) => `<text x="340" y="${y + (lines.length > 1 ? 27 : 40) + j * 25}" text-anchor="middle" font-family="Microsoft YaHei, sans-serif" font-size="18" fill="black">${escape(line)}</text>`).join('')}${i < nodes.length - 1 ? `<path d="M340 ${y + 68} V${y + 98}" stroke="black" stroke-width="2" fill="none" marker-end="url(#arrow)"/>` : ''}` }).join('')}</svg>`
}
export function FlowEditor({ onClose, onSave }: { onClose: () => void; onSave: (figure: Figure) => void }) {
  const [title, setTitle] = useState('方法流程图'); const [steps, setSteps] = useState('接收输入数据\n执行处理步骤\n输出处理结果'); const [error, setError] = useState('')
  const nodes = steps.split('\n').map(s => s.trim()).filter(Boolean)
  const svg = buildSVG(nodes); const src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  async function save() {
    try {
      if (nodes.length < 2 || nodes.length > 12 || nodes.some(n => Array.from(n).length > 44)) throw new Error('请填写2–12个步骤，每步不超过44个字符')
      const image = new Image(); image.src = src; await image.decode()
      const canvas = document.createElement('canvas'); canvas.width = 1360; canvas.height = image.height * 2
      const ctx = canvas.getContext('2d')!; ctx.scale(2, 2); ctx.drawImage(image, 0, 0)
      const png = canvas.toDataURL('image/png'); const data = Uint8Array.from(atob(png.split(',')[1]), c => c.charCodeAt(0))
      const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data))).map(n => n.toString(16).padStart(2, '0')).join('')
      onSave({ id: uid(), title: title || '方法流程图', png, svg, hash, width: canvas.width, height: canvas.height, abstractFigure: false })
    } catch (e: any) { setError(e.message) }
  }
  return <Modal wide title="制作流程附图" subtitle="根据你填写的步骤生成黑白矢量源及清晰图片，不增加未披露的技术内容。" onClose={onClose}><div className="flow-layout"><div><label>附图名称<input aria-label="流程图名称" value={title} onChange={e => setTitle(e.target.value)} maxLength={200} /></label><label>步骤，每行一项<textarea aria-label="流程图步骤" rows={10} value={steps} onChange={e => setSteps(e.target.value)} maxLength={600} /></label><p className="muted">当前版本支持顺序流程，步骤标号自动生成。请核对每一步的技术含义。</p>{error && <p className="form-error" role="alert">{error}</p>}</div><div className="flow-preview"><img src={src} alt="流程图预览" /></div></div><div className="modal-footer"><span><Workflow size={15} />保留 SVG 源，Word 中嵌入 PNG</span><button className="button primary" onClick={save}><Plus size={16} />添加到附图</button></div></Modal>
}
