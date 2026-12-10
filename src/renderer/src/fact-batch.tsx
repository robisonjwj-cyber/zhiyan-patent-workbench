import { useId, useState } from 'react'
import type { Project } from '../../shared/types'
import { parseFactSelection, updateFactConfirmation } from '../../core/fact-confirmation'
import { Modal } from './components'
import './fact-batch.css'

export interface FactBatchProps {
  project: Project
  edit: (update: (project: Project) => Project) => void
  disabled?: boolean
}

interface PendingBatch {
  projectId: string
  snapshot: string
  indices: number[]
  confirmed: boolean
  issues: number
  changes: number
}

export function FactBatch({ project, edit, disabled = false }: FactBatchProps) {
  const rangeId = useId(); const hintId = useId(); const errorId = useId()
  const [selection, setSelection] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<PendingBatch | null>(null)
  const total = project.facts.length
  const confirmed = project.facts.filter(fact => fact.confirmed).length
  const locked = disabled || !total
  const stale = pending !== null && (pending.projectId !== project.id || pending.snapshot !== JSON.stringify(project.facts))

  function preview(all: boolean, confirm: boolean) {
    if (locked) return
    setError('')
    try {
      const indices = all ? project.facts.map((_, index) => index) : parseFactSelection(selection, total)
      const selected = indices.map(index => project.facts[index])
      setPending({
        projectId: project.id, snapshot: JSON.stringify(project.facts), indices, confirmed: confirm,
        issues: selected.filter(fact => fact.verification === 'unmatched' || !!fact.issue).length,
        changes: selected.filter(fact => fact.confirmed !== confirm).length
      })
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '编号无效，请重新选择')
    }
  }

  function apply() {
    if (!pending || locked || stale) return
    const operation = pending
    edit(current => {
      // The edit callback can receive a newer project than the preview props.
      if (current.id !== operation.projectId || JSON.stringify(current.facts) !== operation.snapshot) return current
      return { ...current, facts: updateFactConfirmation(current.facts, operation.indices, operation.confirmed) }
    })
    setPending(null)
  }

  return <div className="fact-batch" aria-label="批量事实确认">
    <div className="fact-batch-heading"><strong>批量确认</strong><span>共 {total} 条 · 已确认 {confirmed} 条 · 待确认 {total - confirmed} 条</span></div>
    <div className="fact-batch-all button-row">
      <button type="button" className="button secondary small" disabled={locked} onClick={() => preview(true, true)}>全部确认</button>
      <button type="button" className="button secondary small" disabled={locked} onClick={() => preview(true, false)}>取消全部确认</button>
    </div>
    <form className="fact-batch-selection" onSubmit={event => { event.preventDefault(); preview(false, true) }}>
      <label htmlFor={rangeId}>事实编号范围</label>
      <div className="fact-batch-range">
        <input id={rangeId} value={selection} disabled={locked} placeholder="例如：1,3,8-20" autoComplete="off" aria-describedby={error ? `${hintId} ${errorId}` : hintId} aria-invalid={!!error} onChange={event => { setSelection(event.target.value); setError('') }} />
        <button type="submit" className="button secondary small" disabled={locked}>确认所选</button>
        <button type="button" className="button secondary small" disabled={locked} onClick={() => preview(false, false)}>取消所选确认</button>
      </div>
      <p id={hintId} className="fact-batch-note">{total ? `编号对应下方事实顺序（1-${total}）；支持逗号和连续范围，重复编号只计算一次。` : '添加或提取事实后可使用批量确认。'}{disabled && ' 任务运行中，暂不可修改。'}</p>
      {error && <p id={errorId} className="evidence-error" role="alert">{error}</p>}
    </form>
    <p className="fact-batch-note">请先核对事实与出处。人工确认不会消除原文匹配失败、证据异常或来源问题。</p>
    {pending && <Modal title={pending.confirmed ? '批量确认事实' : '批量取消确认'} subtitle="执行前请核对本次选择。" onClose={() => setPending(null)}>
      <div className="fact-batch-preview">
        <p>已选择 <strong>{pending.indices.length} 条</strong>事实；其中存在异常 <strong>{pending.issues} 条</strong>。</p>
        <p>执行后将{pending.confirmed ? '确认' : '取消确认'}所选事实，实际变更 {pending.changes} 条。</p>
        <p className="evidence-error">人工确认不会清除原文匹配失败或证据异常。来源、摘录、匹配状态和异常记录均会保留；异常项仍需单独核对处理。</p>
        {stale && <p className="evidence-error" role="alert">事实清单已变化，请关闭并重新选择后核对。</p>}
        {disabled && <p className="fact-batch-note" role="status">任务运行中，暂不可修改。</p>}
        <div className="modal-footer"><button type="button" className="button secondary" autoFocus onClick={() => setPending(null)}>返回核对</button><button type="button" className="button primary" disabled={locked || stale} onClick={apply}>确认执行</button></div>
      </div>
    </Modal>}
  </div>
}
