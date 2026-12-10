import { useMemo, useRef, useState } from 'react'
import { Editor } from 'ketcher-react'
import { StandaloneStructServiceProvider } from 'ketcher-standalone'
import type { Ketcher } from 'ketcher-core'
import 'ketcher-react/dist/index.css'

/** The default standalone provider embeds Indigo locally; it never contacts a structure service. */
export default function FigureKetcher({ initial, onApply, onClose }: { initial: string; onApply: (molblock: string) => void; onClose: () => void }) {
  const provider = useMemo(() => new StandaloneStructServiceProvider(), [])
  const editor = useRef<Ketcher | null>(null)
  const [ready, setReady] = useState(false)
  const [working, setWorking] = useState(false)
  const [error, setError] = useState('')
  async function apply() {
    if (!editor.current) return
    setWorking(true); setError('')
    try { const molecule = await editor.current.getMolfile(); onApply(molecule); onClose() }
    catch (reason) { setError(reason instanceof Error ? reason.message : '读取结构失败。') }
    finally { setWorking(false) }
  }
  return <div className="fs-ketcher-overlay" role="dialog" aria-modal="true" aria-label="本地化学结构绘图器">
    <div className="fs-ketcher-header"><strong>绘制化学结构</strong><span>采用后由RDKit生成附图预览</span><button className="button secondary small" disabled={working} onClick={onClose}>放弃绘图</button><button className="button primary small" disabled={!ready || working} onClick={() => void apply()}>{working ? '读取中…' : '采用结构'}</button></div>
    {error && <p className="fs-error" role="alert">{error}</p>}
    <div className="fs-ketcher-canvas"><Editor staticResourcesUrl="" structServiceProvider={provider} disableMacromoleculesEditor errorHandler={message => setError(message)} onInit={instance => { editor.current = instance; if (initial.trim()) instance.setMolecule(initial).then(() => setReady(true)).catch(reason => { setError(String(reason)); setReady(true) }); else setReady(true) }} /></div>
  </div>
}
