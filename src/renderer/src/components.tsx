import { useEffect, type ReactNode } from 'react'
import { X, ArrowUpRight, Sparkles, FolderOpen } from 'lucide-react'
export function Modal({ title, subtitle, children, onClose, wide = false }: { title: string; subtitle?: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => { const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key) }, [onClose])
  return <div className="modal-backdrop"><section className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title}><header><div><h2>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button className="icon-button" onClick={onClose} aria-label="关闭"><X size={20} /></button></header>{children}</section></div>
}
export function Empty({ title, detail, children }: { title: string; detail: string; children?: ReactNode }) { return <div className="empty"><div className="empty-icon"><FolderOpen size={30} strokeWidth={1.4} /></div><h3>{title}</h3><p>{detail}</p>{children}</div> }
export function GenerateButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) { return <button className="button primary" onClick={onClick} disabled={disabled}><Sparkles size={16} />{label}</button> }
export function ExternalLink({ url, children }: { url: string; children: ReactNode }) { return <button className="text-button" onClick={() => window.desktop.openExternal(url).catch(() => {})}>{children}<ArrowUpRight size={14} /></button> }
export const formatDate = (value: string) => value ? new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '文件异常'
